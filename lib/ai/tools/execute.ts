// The single choke point every AI write goes through.
//
// ORDER IS THE DESIGN. Each step exists to make a specific failure impossible:
//
//   1. Look the tool up. An unknown name is DENIED, never a silent no-op —
//      a hallucinated `finances.transferMoney` must read as a refusal in the
//      transcript, not as nothing happening (§43 default deny).
//   2. Parse the arguments with the tool's zod schema. Invalid arguments end
//      the call before a single query runs, so a malformed model reply can
//      never leave a half-written row behind.
//   3. Trust. Writes are evaluated as `automate` for AI and system actors —
//      every `subject_kind='ai'` policy (the autopilot dial, §4.6's category
//      policies) is written against `automate`, and evaluating a write as
//      `create` would fall through to ROLE_DEFAULTS where parents may do
//      everything and "Recommend only" would not block a thing. The risk tier
//      (§12) is applied after the family's own policies and grants, so a
//      household's explicit decision always wins.
//   4. Idempotency. `ai_tool_calls` is reserved under a deterministic key
//      before execution; a retried run finds the earlier row and returns its
//      result instead of creating a fifth soccer practice.
//   5. Execute, validate the output, record the ledger row and (for writes)
//      the family-visible activity line.
//   6. Verify. §13: execution is not success. The verdict rides along on the
//      outcome rather than turning a committed write back into a failure.
//
// WHY THE LEDGER USES THE SERVICE CLIENT: migration 0250 gives members SELECT
// on `ai_tool_calls` and no write policy at all, precisely so a family member
// cannot forge or erase the record of what the AI did. Server code writes it
// with `createServiceClient()` and filters `family_id` itself.
//
// WHAT IS DELIBERATELY *NOT* LEDGERED: read-only tools (nothing to
// deduplicate, nothing to undo — the audit value does not justify storing a
// copy of every list the model read), and denied or pending-approval calls.
// A reserved key for a call that never executed would block the approved
// retry from running; those paths are recorded in `trust_audit_logs` and
// `approval_requests`, which is where a reviewer looks for them.
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TrailAction } from '@/lib/activity/trail';
import { conformNulls } from '@/lib/ai/schema-to-json';
import type { Database, Json } from '@/lib/database.types';
import { recordActivity } from '@/lib/services/activity';
import { makeKey, scopeKey } from '@/lib/services/idempotency';
import type { ServiceScope } from '@/lib/services/types';
import { createServiceClient } from '@/lib/supabase/server';
import { describeActionError, describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import {
  readSkipsTrustGate, riskToDecision, riskTierStance, toolTags,
  type Capability, type Decision, type TrustRole,
} from '@/lib/trust/engine';
import { readAmountCents } from '@/lib/trust/amount';
import { approvalDedupeKey, evaluateTrust, fileOrReusePendingApproval, roleOf } from '@/lib/trust/server';
import { behaviorForDomain, DEFAULT_AI_SETTINGS, effectiveRisk } from '@/lib/ai/family-settings';
import { loadAISettings } from '@/lib/services/ai-settings';
import { getTranslations } from '@/lib/i18n/server';
import { getTool } from './registry';
import { admitRuntimeTool, confirmRuntimeEffect, runtimeRoute, RuntimeRequestError, type RuntimeAdmission } from '@/lib/bubaly-runtime/dispatch-client';
import type { ToolDefinition, ToolOutcome } from './types';

type DB = SupabaseClient<Database>;

/** A reservation older than this is assumed abandoned (0250's documented semantics). */
const STALE_RESERVATION_MS = 2 * 60_000;

/**
 * The trail verb for a tool, from what the tool already declares about itself.
 *
 * Read-only tools get `null`: Bubaly reads far more than it writes, and the
 * household trail is a log of CHANGES — 40 read tools would bury every real one.
 * `automate` has no honest mapping (`routines.create` and `routines.pause`
 * share it), so such a tool must declare `trailAction`; one that does not
 * records no trail row rather than a wrong verb, and
 * `tests/household-trail.test.ts` fails on any write tool in that state.
 */
export function trailActionFor(tool: Pick<ToolDefinition, 'readOnly' | 'capability' | 'trailAction'>): TrailAction | null {
  if (tool.readOnly) return null;
  if (tool.trailAction) return tool.trailAction;
  const fromCapability: Partial<Record<Capability, TrailAction>> = { create: 'create', edit: 'update', delete: 'delete' };
  return fromCapability[tool.capability] ?? null;
}

/** Deep links used for the activity feed, per trust domain. */
const DOMAIN_HREF: Record<string, string> = {
  calendar: '/dashboard/calendar',
  scheduling: '/dashboard/reminders',
  tasks: '/dashboard/todos',
  chores: '/dashboard/chores',
  shopping: '/dashboard/grocery',
  messaging: '/dashboard/notifications',
};

export type ExecuteToolOptions = {
  runId?: string | null;
  stepId?: string | null;
  requestId?: string | null;
  /** Planner/extraction confidence, fed to policy conditions like `minConfidence`. */
  confidence?: number;
  idempotencyKey?: string | null;
  /**
   * Skip the trust gate. The ONLY legitimate caller is the run executor
   * replaying a step whose `approval_requests` row is already approved: the
   * approval was the gate, and re-evaluating it would open a second approval
   * row for work a parent has already said yes to.
   */
  skipTrust?: boolean;
};

/** `role` is the requester's, re-read at claim time by the executor; a pure cron has none. */
function trustRoleFor(role: ServiceScope['role']): TrustRole {
  // A cron or the run executor with no human behind it is still doing the
  // household's own work, so it is evaluated as the least-privileged role that
  // can act at all — `adult`. That keeps banking, passports, emergency and
  // every HIGH_STAKES domain behind approval while letting routine calendar
  // and task work run unattended, and it never inherits a parent's authority.
  if (role === 'system') return 'adult';
  return roleOf(role);
}

/** The first sentence of a description, for approval titles. */
function firstSentence(text: string): string {
  const match = /^(.*?[.!?])(\s|$)/.exec(text.trim());
  return (match?.[1] ?? text.trim()).replace(/[.]$/, '');
}

/** Pick the label a person would recognise out of the arguments. */
function argLabel(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  for (const key of ['title', 'task', 'item', 'name', 'query']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

/** `approval_requests.title` is CHECKed to 200 characters (0093); a longer one fails the insert and files nothing. */
const MAX_APPROVAL_TITLE = 200;

function approvalTitle(tool: ToolDefinition, input: unknown): string {
  const label = argLabel(input);
  const title = label ? `${firstSentence(tool.description)} — "${label}"` : firstSentence(tool.description);
  if (title.length <= MAX_APPROVAL_TITLE) return title;
  const cut = title.slice(0, MAX_APPROVAL_TITLE - 1);
  // Never leave half of a surrogate pair behind.
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`;
}

function issueSummary(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues
    .slice(0, 6)
    .map((issue) => `${issue.path.length ? issue.path.map(String).join('.') : 'input'}: ${issue.message}`)
    .join('; ');
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: string }).code === '23505');
}

/**
 * The client the ledger is written with.
 *
 * Not cached: constructing it is cheap next to the round trips it makes, and a
 * cached instance would outlive a configuration change. A deployment missing
 * the service-role key gets an honest failure at the first write rather than a
 * silently unaudited one.
 */
function ledgerClient(): DB | null {
  try {
    return createServiceClient();
  } catch (error) {
    console.error('[tool-exec] service client unavailable — no tool call can be recorded', error);
    return null;
  }
}

/**
 * The key two calls must share to count as the same call.
 *
 * A caller-supplied key wins outright (the chat route derives one from the
 * originating message). Otherwise the key is only ever composed INSIDE a
 * run/request context, and that is the whole point: a retried step, a
 * double-submitted request or two steps of one plan that both want the same
 * soccer practice collapse to one write, while "add milk" typed again on a
 * later turn is a different context, a different key, and a second carton of
 * milk — which is what the person meant. A bare chat call therefore gets a
 * unique key: nothing is deduplicated, and the ledger row still exists for the
 * audit.
 *
 * Within a context, the tool's own natural key (title + time, the shape of the
 * thing being created) beats the argument hash, because two steps can ask for
 * the same event with differently-spelled arguments.
 */
function resolveIdempotencyKey(scope: ServiceScope, tool: ToolDefinition, input: unknown, opts: ExecuteToolOptions): string {
  const supplied = opts.idempotencyKey ?? scope.idempotencyKey ?? null;
  if (supplied) return supplied;

  if (scope.runId || scope.stepId || scope.requestId) {
    const natural = tool.idempotencyFrom?.(input, scope) ?? null;
    // Deliberately keyed by the run/request and NOT the step: the duplicate a
    // plan actually produces is two steps creating the same thing.
    if (natural) return makeKey([scope.familyId, scope.runId ?? scope.requestId ?? null, tool.name, natural]);
    return scopeKey(scope, tool.name, input);
  }
  return makeKey([scope.familyId, tool.name, 'once', crypto.randomUUID()]);
}

type Reservation =
  | { status: 'reserved'; id: string; attempt: number }
  | { status: 'duplicate'; id: string; outputs: Json | null }
  | { status: 'in_progress' }
  | { status: 'error'; error: string };

type ToolCallIdentity = { id: string; familyId: string; key: string; toolName: string; attempt: number };

async function reserveCall(
  ledger: DB,
  scope: ServiceScope,
  tool: ToolDefinition,
  key: string,
  input: unknown,
): Promise<Reservation> {
  const nowIso = new Date().toISOString();
  const row = {
    family_id: scope.familyId,
    run_id: scope.runId ?? null,
    plan_step_id: scope.stepId ?? null,
    request_id: scope.requestId ?? null,
    tool_name: tool.name,
    requested_by: scope.userId,
    requested_by_member_id: scope.memberId,
    actor_kind: scope.actorKind,
    inputs: (input ?? {}) as Json,
    state: 'reserved' as const,
    attempt: 1,
    locked_at: nowIso,
    idempotency_key: key,
  };

  const { data, error } = await ledger.from('ai_tool_calls').insert(row).select('id').single();
  if (!error && data) return { status: 'reserved', id: data.id, attempt: row.attempt };

  if (!isUniqueViolation(error)) {
    console.error('[tool-exec] could not reserve a tool call', error);
    return { status: 'error', error: describeDbError(error, 'Bubaly could not record that action, so it did not run.') };
  }

  // Someone already holds this key. 0250's semantics decide what that means.
  const { data: existing, error: readError } = await ledger
    .from('ai_tool_calls')
    .select('id, tool_name, state, attempt, locked_at, outputs')
    .eq('family_id', scope.familyId)
    .eq('idempotency_key', key)
    .maybeSingle();
  if (readError || !existing) {
    console.error('[tool-exec] could not read the conflicting tool call', readError);
    return { status: 'error', error: describeDbError(readError, 'Bubaly could not confirm whether that already happened.') };
  }

  // Other server-owned operations share this ledger. A matching key is not
  // authority to replay their result or reclaim their reservation.
  if (existing.tool_name !== tool.name) {
    console.error('[tool-exec] conflicting receipt does not belong to the requested tool');
    return { status: 'error', error: 'Bubaly could not confirm that this saved action belongs to the requested tool, so nothing was done.' };
  }

  if (existing.state === 'succeeded') return { status: 'duplicate', id: existing.id, outputs: existing.outputs };

  const lockedAt = existing.locked_at ? Date.parse(existing.locked_at) : Number.NaN;
  const stale = !Number.isFinite(lockedAt) || Date.now() - lockedAt > STALE_RESERVATION_MS;
  if (existing.state !== 'failed' && !stale) return { status: 'in_progress' };

  // Take the row over, conditional on the row this worker read, so exactly one
  // of two workers doing the same thing matches. `state` alone did not do that:
  // taking over an abandoned `reserved` row writes `reserved` again, so the
  // second worker's guard still matched and the tool ran twice. `attempt` moves
  // on every takeover, which makes it the token.
  const { data: taken, error: takeError } = await ledger
    .from('ai_tool_calls')
    .update({ state: 'reserved', attempt: existing.attempt + 1, locked_at: nowIso, error: null, outputs: null, finished_at: null })
    .eq('id', existing.id)
    .eq('family_id', scope.familyId)
    .eq('idempotency_key', key)
    .eq('tool_name', tool.name)
    .eq('state', existing.state)
    .eq('attempt', existing.attempt)
    .select('id')
    .maybeSingle();
  if (takeError) {
    console.error('[tool-exec] could not take over a stale tool call', takeError);
    return { status: 'error', error: describeDbError(takeError, 'Bubaly could not record that action, so it did not run.') };
  }
  if (!taken) return { status: 'in_progress' };
  return { status: 'reserved', id: taken.id, attempt: existing.attempt + 1 };
}

/** Close out a ledger row. Never throws: the household write already happened. */
async function finalizeCall(
  ledger: DB,
  identity: ToolCallIdentity,
  patch: { state: 'succeeded' | 'failed'; outputs?: Json | null; error?: string | null; durationMs: number; resource?: { table: string; id: string | null } | null },
): Promise<void> {
  // Never throws — the household write already happened — but a finalize that
  // is LOST is worse than its old log line said: the row stays `reserved`, and
  // once stale a retry with the same key takes it over and RE-EXECUTES a write
  // that already landed (a second calendar event). Zero rows is lost as surely
  // as an error, so it reaches the same log, which now names that consequence.
  // Audit C1-S9-66.
  const { data: finalized, error } = await ledger
    .from('ai_tool_calls')
    .update({
      state: patch.state,
      outputs: patch.outputs ?? null,
      error: patch.error ?? null,
      duration_ms: patch.durationMs,
      finished_at: new Date().toISOString(),
      resource_table: patch.resource?.table ?? null,
      resource_id: patch.resource?.id ?? null,
    })
    .eq('id', identity.id)
    .eq('family_id', identity.familyId)
    .eq('idempotency_key', identity.key)
    .eq('tool_name', identity.toolName)
    // A stale but live worker must not finish the newer attempt's receipt.
    .eq('attempt', identity.attempt)
    .select('id');
  if (error || wroteNoRows(finalized)) {
    console.error('[tool-exec] could not finalize the tool call ledger row; a stale retry may re-execute it', {
      toolCallId: identity.id, state: patch.state, error: error ?? 'no rows updated',
    });
  }
}

type Gate =
  | { kind: 'allow' }
  | { kind: 'denied'; reason: string }
  | { kind: 'pending'; approvalId: string | null; summary: string }
  /** The gate could not read what it needs to decide, so nothing runs — and a retry may succeed. */
  | { kind: 'unverified'; reason: string };

/**
 * Everything between "the arguments are valid" and "the service may run".
 *
 * Read-only tools skip the gate for a parent, an adult or the system — the
 * roles `riskToDecision`'s view rule never denies — unless their domain is one
 * where a read is itself high-stakes (finances, medical, documents…). For a
 * restricted-read role (teen, child, caregiver, guest) EVERY read is evaluated
 * as `view`: the view-sensitivity rule denies a read in a domain the role
 * treats as sensitive, and any tool marked `sensitiveRead` regardless of
 * domain. The early allow used to apply to every read in a non-high-stakes
 * domain, and 'travel' and 'education' hold reads that are anything but
 * harmless — bills due during a trip, each traveller's passport expiry, a
 * child's teacher, coach and practice location — so a guest's assistant
 * answered with all of it.
 */
async function gate(
  scope: ServiceScope,
  tool: ToolDefinition,
  input: unknown,
  opts: ExecuteToolOptions,
): Promise<Gate> {
  if (opts.skipTrust) return { kind: 'allow' };
  const role = trustRoleFor(scope.role);
  const actorKind = scope.actorKind === 'member' ? 'member' : 'ai_agent';
  const actorId = actorKind === 'member' ? (scope.memberId ?? scope.userId ?? 'unknown') : 'bubaly';
  // The view rule is pure, so it is asked first without a query: it has
  // nothing to say for a parent, an adult or the system, nor for a restricted
  // role reading a harmless domain, and those reads stay as cheap as they
  // were. Only a read it WOULD deny goes through the full gate below. The same
  // helper is the planner's dry run (lib/ai/planner/validate.ts), so a plan
  // cannot promise a read this refuses.
  //
  // What can lift that denial in the full gate is a household rule that
  // reaches the AI ACTOR every surface here runs as: a trust policy whose
  // subject is the role or everyone; one addressed to the AI speaks for the
  // managers only (`allowReachesAssistant`, lib/trust/engine.ts). A per-member permission grant,
  // a delegation, or a policy naming one member does NOT — the engine matches
  // those to a member actor only — so a parent who wants one teen's assistant
  // to read the practice schedule has to allow it for the role.
  if (readSkipsTrustGate(tool, { kind: actorKind, id: actorId, role })) return { kind: 'allow' };

  const capability: Capability = actorKind === 'ai_agent' && !tool.readOnly ? 'automate' : tool.capability;
  const confidence = opts.confidence ?? 0.85;
  // The money this call moves, for a policy capped by `maxAmountCents`. Left
  // out, the engine reads 0 (`conditionsSatisfied`), so "Bubaly may spend up
  // to $50" was an uncapped allow here: a $900 `finances.updateBudget` ran
  // with nobody asked. The planner's dry run and the rule a held step is filed
  // under read it the same way (lib/trust/amount.ts).
  const amountCents = readAmountCents(input);
  const title = approvalTitle(tool, input);
  const consequences = tool.consequences?.(input) ?? [];

  // What this household said Bubaly may do (0257), read STRICTLY. This used to
  // be the forgiving read, which answers the DEFAULTS (Bubaly on, `execute`)
  // when the row cannot be read — so for a family that had switched Bubaly
  // off, a timeout on this one query switched it back on and the write below
  // went ahead (SEC-009). Bubaly's own write now fails closed: nothing runs,
  // and the outcome is a retryable error that says why, not a "switched off"
  // the family never chose.
  const read = await loadAISettings(scope);
  const agentWrite = actorKind === 'ai_agent' && !tool.readOnly;
  if (!read.ok && agentWrite) {
    const t = await getTranslations();
    return { kind: 'unverified', reason: t('aiSettings.readFailedNothingChanged') };
  }
  // Past this point a failed read is only possible for two callers the switch
  // does not govern: a READ in a sensitive domain (Settings promises "requests
  // still answer", and `riskToDecision`'s view rule takes neither tier nor
  // dial), and a PERSON's own write replayed under an approver's authority
  // (a member-filed approval). For the second, the family's per-tool tier and
  // dial are unknown, so it is gated at the registry's own tier and the trust
  // engine's decision — which is what a family with no overrides gets.
  const settings = read.ok ? read.data : { familyId: scope.familyId, ...DEFAULT_AI_SETTINGS };
  const risk = effectiveRisk(settings, tool);
  const behavior = behaviorForDomain(settings, tool.domain);
  if (!settings.enabled && agentWrite) {
    // Switched off means switched off: no approval is opened, because there is
    // nothing for a parent to release — the family turned Bubaly's hands off.
    return { kind: 'denied', reason: 'Bubaly is switched off for this family in Settings → Bubaly AI.' };
  }

  const { decision: engineDecision, approvalId: engineApprovalId } = await evaluateTrust(scope.db, scope.familyId, {
    actor: { kind: actorKind, id: actorId, role },
    onBehalfOfMemberId: scope.memberId,
    domain: tool.domain,
    capability,
    agent: 'Bubaly',
    title,
    summary: consequences[0] ?? tool.description,
    // Stored so an approved request can execute later without the model.
    payload: { name: tool.name, args: input as Record<string, unknown> },
    context: {
      confidence,
      // The tool's own name first: a policy Autopilot learned from repeated
      // approvals is scoped by `conditions.tags` to exactly one tool, and
      // must not reach its neighbours in the same domain.
      tags: [...toolTags(tool.name), `op:${tool.capability}`, `risk:${risk}`, `domain:${tool.domain}`],
      ...(amountCents !== null ? { amountCents } : {}),
    },
  });

  let decision: Decision = engineDecision;
  let approvalId = engineApprovalId ?? null;

  // The risk tier speaks where the answer came from the generic role matrix —
  // a household's own grant, delegation or emergency elevation is a deliberate
  // decision about this action and keeps the floor.
  //
  // A POLICY is only such a decision when it names the area it is talking
  // about. "Bubaly may act on the calendar" is a family's real choice and still
  // wins. A row saved with domain `all` and effect `allow` names nothing — and
  // the Trust form lets any manager save one, after which every `high` tool
  // (spend money, submit an order, delete records, share a document) executed
  // with nobody asked. So a blanket allow is re-checked against the tier and
  // may be tightened, never loosened.
  const stance = riskTierStance(decision);
  if (stance !== 'silent') {
    const risked = riskToDecision({
      // The family's own override, floored for money and documents.
      risk,
      actor: { kind: actorKind, id: actorId, role },
      domain: tool.domain,
      capability,
      behavior,
      explicitAllow: false,
      sensitiveRead: tool.sensitiveRead === true,
    });
    // Safety rail: a tier must never release work that already has an approval
    // waiting on a person. (`riskToDecision` cannot produce that today; this
    // keeps it true if its rules are ever widened.)
    const usable = risked && !(approvalId && risked.effect === 'allow');
    // Over a blanket allow the tier may only tighten: an `allow` from the tier
    // would be no change, and letting it through would rewrite the basis.
    if (usable && (stance === 'speaks' || risked!.effect !== 'allow')) decision = risked!;
  }

  if (decision.basis === 'risk_tier') {
    if (decision.effect === 'require_approval' && !approvalId) {
      approvalId = await openApproval(scope, tool, input, decision, { title, consequences, confidence, capability, actorKind, actorId });
    }
    await recordRiskAudit(scope, tool, decision, approvalId, { confidence, capability, actorKind, actorId });
  } else if (approvalId && consequences.length > 0) {
    // The trust bridge opens approvals without knowing what the tool would do;
    // the card (§31) needs the consequences, so they are attached here.
    // Logged on zero rows too: without them the approval card asks a parent to
    // decide with no statement of what the tool would do. Never raised — the
    // approval itself exists. Audit C1-S9-66.
    const { data: attached, error } = await (await trustWriter(scope)).from('approval_requests')
      .update({ consequences: consequences as unknown as Json }).eq('id', approvalId).eq('family_id', scope.familyId).select('id');
    if (error || wroteNoRows(attached)) {
      console.error('[tool-exec] could not attach consequences to the approval', error ?? { approvalId, error: 'no rows updated' });
    }
  }

  if (decision.effect === 'deny') return { kind: 'denied', reason: decision.reason };
  if (decision.effect === 'require_approval') {
    if (tool.name === 'finances.advisePurchase' && (!approvalId || !await associatePurchaseRequest(scope, approvalId))) {
      // The card is already in the parents' queue. Left pending with no
      // request attached, an approval of it could never be delivered
      // (scopeForApprovedPurchase refuses a row without request_id), so it is
      // withdrawn rather than left for a parent to approve into nothing.
      if (approvalId) await withdrawUnassociatedPurchaseApproval(scope, approvalId);
      const t = await getTranslations();
      return { kind: 'denied', reason: t('purchaseAdvice.privateUnavailable') };
    }
    // "Waiting for a parent" is only true when a row exists for a parent to
    // find. A failed approval insert filed nothing, so the honest answer is a
    // retryable failure, not a pending card nobody can see.
    if (!approvalId) return { kind: 'unverified', reason: (await getTranslations())('aiRuns.approvalNotFiled') };
    return {
      kind: 'pending',
      approvalId,
      summary: `${title} — waiting for a parent to approve. ${decision.reason}`,
    };
  }
  return { kind: 'allow' };
}

type GateMeta = {
  title?: string;
  consequences?: string[];
  confidence: number;
  capability: Capability;
  actorKind: 'member' | 'ai_agent';
  actorId: string;
};

/**
 * Open the approval row for a decision the RISK TIER reached.
 *
 * `evaluateTrust` opens one only for decisions the pure engine reached, and
 * the tier is applied after it — so this is the one path that has to write the
 * row itself. It uses the same columns plus the two the bridge cannot know
 * about (`payload_kind`, `consequences`), so both kinds of approval render and
 * execute identically.
 */
/**
 * The client that files approval requests and audit rows on Bubaly's behalf.
 * 0252 lets a member INSERT only their own member-kind approval row, so the
 * AI-filed rows this module writes must go through the service client; a
 * system scope already holds it, and when no service credentials exist (unit
 * tests) the caller's client is used, which is what the recorder tests see.
 */
async function trustWriter(scope: ServiceScope): Promise<ServiceScope['db']> {
  if (scope.actorKind === 'system') return scope.db;
  try {
    const { createServiceClient } = await import('@/lib/supabase/server');
    return createServiceClient();
  } catch {
    return scope.db;
  }
}

/** Both engine and risk-tier approvals need the original, owned request for
 * private delivery. A repeated question may reuse an existing pending card;
 * preserve its first valid association instead of moving its answer. */
async function associatePurchaseRequest(scope: ServiceScope, approvalId: string): Promise<boolean> {
  if (!scope.requestId || !scope.userId || !scope.memberId) return false;
  const writer = await trustWriter(scope);
  const ownsRequest = async (requestId: string) => {
    const result = await writer.from('ai_requests').select('id').eq('id', requestId)
      .eq('family_id', scope.familyId).eq('requested_by', scope.userId!).eq('requested_by_member_id', scope.memberId!);
    if (result.error) throw result.error;
    return result.data?.length === 1;
  };
  try {
    if (!await ownsRequest(scope.requestId)) return false;
    const approval = await writer.from('approval_requests').select('request_id').eq('id', approvalId)
      .eq('family_id', scope.familyId).eq('requested_by_kind', 'ai').eq('requested_by_member_id', scope.memberId).maybeSingle();
    if (approval.error) throw approval.error;
    if (!approval.data) return false;
    if (approval.data.request_id) return await ownsRequest(approval.data.request_id);
    const attached = await writer.from('approval_requests').update({ request_id: scope.requestId, payload_kind: 'tool' })
      .eq('id', approvalId).eq('family_id', scope.familyId).eq('requested_by_kind', 'ai')
      .eq('requested_by_member_id', scope.memberId).is('request_id', null).select('request_id').maybeSingle();
    if (attached.error) throw attached.error;
    if (attached.data?.request_id) return await ownsRequest(attached.data.request_id);
    const raced = await writer.from('approval_requests').select('request_id').eq('id', approvalId)
      .eq('family_id', scope.familyId).eq('requested_by_kind', 'ai').eq('requested_by_member_id', scope.memberId).maybeSingle();
    if (raced.error) throw raced.error;
    return !!raced.data?.request_id && await ownsRequest(raced.data.request_id);
  } catch (error) {
    console.error('[tool-exec] could not associate a private purchase request', error);
    return false;
  }
}

/** Cancel a still-pending purchase approval that never got a request attached.
 * A card that already carries a request (a reused, validly associated one) is
 * untouched: the fence on `request_id is null` keeps someone else's question. */
async function withdrawUnassociatedPurchaseApproval(scope: ServiceScope, approvalId: string): Promise<void> {
  try {
    const writer = await trustWriter(scope);
    let query = writer.from('approval_requests')
      .update({ status: 'cancelled', decided_at: (scope.now ?? new Date()).toISOString() })
      .eq('id', approvalId).eq('family_id', scope.familyId).eq('requested_by_kind', 'ai')
      .eq('status', 'pending').is('request_id', null);
    if (scope.memberId) query = query.eq('requested_by_member_id', scope.memberId);
    const { error } = await query.select('id');
    if (error) console.error('[tool-exec] could not withdraw an unassociated purchase approval', { approvalId, error });
  } catch (error) {
    console.error('[tool-exec] could not withdraw an unassociated purchase approval', { approvalId, error });
  }
}

async function openApproval(
  scope: ServiceScope,
  tool: ToolDefinition,
  input: unknown,
  decision: Decision,
  meta: GateMeta,
): Promise<string | null> {
  const writer = await trustWriter(scope);
  // The SECOND filer of approval_requests. `openApprovalRequest` (lib/trust/
  // server.ts) is the other, and 0273 deduped it — but this one opens a row when
  // the RISK TIER tightened an `allow` the engine had already permitted, so
  // without the same key a resend on that path still files two identical cards.
  // The key is computed by the same function on purpose: one definition of what
  // makes two requests the same action.
  const dedupeKey = approvalDedupeKey(scope.familyId, {
    actor: { kind: meta.actorKind, id: meta.actorId, role: roleOf(scope.role) },
    domain: tool.domain,
    capability: meta.capability,
    agent: meta.actorKind === 'ai_agent' ? 'Bubaly' : undefined,
    onBehalfOfMemberId: scope.memberId,
    payload: { name: tool.name, args: input as Record<string, unknown> },
  });

  const requestedByKind = meta.actorKind === 'ai_agent' ? 'ai' as const : 'member' as const;
  const payload = { name: tool.name, args: input as Record<string, unknown> } as unknown as Json;
  // A pending row under this key is reused only when it is this ask — same
  // filer, same payload. `dedupe_key` is member-writable on a member's own row,
  // so a key match alone would let a planted row collect Bubaly's audit line
  // (see `pendingRowIsThisAsk`).
  const opened = await fileOrReusePendingApproval(writer, scope.familyId, dedupeKey, {
    requestedByKind, requestedByMemberId: scope.memberId ?? null, domain: tool.domain, capability: meta.capability, payload,
  }, (key) => writer
    .from('approval_requests')
    .insert({
      family_id: scope.familyId,
      domain: tool.domain,
      capability: meta.capability,
      requested_by_kind: requestedByKind,
      requested_by_member_id: scope.memberId,
      agent: meta.actorKind === 'ai_agent' ? 'Bubaly' : null,
      title: meta.title ?? tool.name,
      summary: meta.consequences?.[0] ?? tool.description,
      payload,
      payload_kind: 'tool',
      consequences: (meta.consequences ?? []) as unknown as Json,
      confidence: meta.confidence,
      reasoning: decision.reason,
      approval_model: decision.approvalModel ?? 'single',
      required_approvals: decision.requiredApprovals ?? 1,
      status: 'pending',
      dedupe_key: key,
    })
    .select('id')
    .single());
  if (opened.id) return opened.id;
  console.error('[tool-exec] could not open an approval request', 'error' in opened ? opened.error : null);
  return null;
}

/**
 * The tier's own audit line. `evaluateTrust` already wrote the engine's
 * decision; this records that the risk tier changed it, and to what, so the
 * "why did Bubaly ask?" answer is complete rather than contradicted by the
 * earlier row.
 */
async function recordRiskAudit(
  scope: ServiceScope,
  tool: ToolDefinition,
  decision: Decision,
  approvalId: string | null,
  meta: GateMeta,
): Promise<void> {
  const { error } = await (await trustWriter(scope)).from('trust_audit_logs').insert({
    family_id: scope.familyId,
    actor_kind: meta.actorKind,
    actor_id: meta.actorId,
    domain: tool.domain,
    capability: meta.capability,
    decision: decision.effect,
    reason: decision.reason,
    confidence: meta.confidence,
    approval_id: approvalId,
    context: { basis: 'risk_tier', risk: tool.risk, tool: tool.name } as unknown as Json,
  });
  if (error) console.error('[tool-exec] could not record the risk-tier audit row', error);
}

/**
 * Run one tool for one family.
 *
 * Never throws: every failure — unknown tool, bad arguments, a denied policy, a
 * database error inside the service — comes back as a `ToolOutcome` the caller
 * can put in front of a person.
 */
export async function executeTool(
  scope: ServiceScope,
  name: string,
  rawArgs: unknown,
  opts: ExecuteToolOptions = {},
): Promise<ToolOutcome> {
  // ── 1. Look it up ─────────────────────────────────────────────────────────
  const tool = getTool(name);
  if (!tool) {
    console.error(`[tool-exec] unknown tool "${name}" requested`);
    return { status: 'denied', reason: `Bubaly has no tool called "${name}", so nothing was done.`, toolCallId: null };
  }

  const callScope: ServiceScope = {
    ...scope,
    runId: opts.runId ?? scope.runId ?? null,
    stepId: opts.stepId ?? scope.stepId ?? null,
    requestId: opts.requestId ?? scope.requestId ?? null,
    idempotencyKey: opts.idempotencyKey ?? scope.idempotencyKey ?? null,
  };

  // ── 2. Validate the arguments (nothing has touched the database yet) ──────
  const parsed = tool.input.safeParse(conformNulls(tool.input, rawArgs));
  if (!parsed.success) {
    return {
      status: 'error',
      error: `${tool.name} was called with arguments it cannot use — ${issueSummary(parsed.error)}.`,
      retryable: false,
      toolCallId: null,
    };
  }
  let input = parsed.data;

  // ── 3. Trust ─────────────────────────────────────────────────────────────
  let gated: Gate;
  try {
    gated = await gate(callScope, tool, input, opts);
  } catch (error) {
    // The gate is the safety boundary: if it cannot be evaluated, nothing runs.
    console.error(`[tool-exec] trust evaluation failed for ${tool.name}`, error);
    return {
      status: 'error',
      error: describeActionError(error, 'Bubaly could not check whether it was allowed to do that, so it did nothing.'),
      retryable: true,
      toolCallId: null,
    };
  }
  if (gated.kind === 'denied') return { status: 'denied', reason: gated.reason, toolCallId: null };
  if (gated.kind === 'unverified') return { status: 'error', error: gated.reason, retryable: true, toolCallId: null };
  if (gated.kind === 'pending') {
    return { status: 'pending_approval', approvalId: gated.approvalId, summary: gated.summary, toolCallId: null };
  }

  // ── Read-only tools: no ledger, no activity, no duplicate guard ───────────
  if (tool.readOnly) {
    const result = await runService(callScope, tool, input);
    if (!result.ok) return { status: 'error', error: result.error, retryable: result.retryable ?? false, toolCallId: null };
    const validated = tool.output.safeParse(result.data);
    if (!validated.success) {
      console.error(`[tool-exec] ${tool.name} returned an unexpected shape`, validated.error.issues);
      return { status: 'error', error: `${tool.name} returned something Bubaly could not read.`, retryable: false, toolCallId: null };
    }
    return { status: 'ok', data: validated.data, summary: tool.summarize(input, validated.data), toolCallId: null };
  }

  // Only a family an operator enrolled for a rehearsal, or whose parent turned
  // Bubaly Bot on where the deployment allows it, sends this call to the bot.
  // Every other family's write runs here exactly as before.
  let runtimeAdmission: RuntimeAdmission | null = null;
  const route = await runtimeRoute(callScope, tool.name);
  if (route === 'unavailable') {
    return { status: 'error', error: 'Bubaly could not check your bot setting, so it did nothing. Try again in a moment.', retryable: true, toolCallId: null };
  }
  if (route === 'runtime') {
  try {
    const admitted = await admitRuntimeTool(callScope, tool.name, input);
    runtimeAdmission = admitted;
    if (admitted) {
      input = tool.input.parse(admitted.args);
      // An already-approved step is not silently re-authorized after waiting
      // for a native task. Until that approval replay is bound by this bridge,
      // only the normal current trust gate can permit an effect.
      if (opts.skipTrust) return { status: 'error', error: 'Runtime approval reconciliation is required.', retryable: true, toolCallId: null };
      const currentGate = await gate(callScope, tool, input, opts);
      if (currentGate.kind === 'denied') return { status: 'denied', reason: currentGate.reason, toolCallId: null };
      if (currentGate.kind === 'unverified') return { status: 'error', error: currentGate.reason, retryable: true, toolCallId: null };
      if (currentGate.kind === 'pending') return { status: 'pending_approval', approvalId: currentGate.approvalId, summary: currentGate.summary, toolCallId: null };
    }
  } catch (error) {
    if (error instanceof RuntimeRequestError) return { status: 'error', error: error.sentence, retryable: false, toolCallId: null };
    return { status: 'error', error: 'Your bot has not confirmed this task yet. Retry the same request.', retryable: true, toolCallId: null };
  }
  }

  // ── 4. Idempotency ───────────────────────────────────────────────────────
  const ledger = ledgerClient();
  if (!ledger) {
    return {
      status: 'error',
      error: 'Bubaly cannot record what it does right now, so it did not make that change.',
      retryable: true,
      toolCallId: null,
    };
  }

  const key = resolveIdempotencyKey(callScope, tool, input, opts);
  const reservation = await reserveCall(ledger, callScope, tool, key, input);
  if (reservation.status === 'error') {
    return { status: 'error', error: reservation.error, retryable: true, toolCallId: null };
  }
  if (reservation.status === 'in_progress') {
    return {
      status: 'error',
      error: 'Bubaly is already doing that — give it a moment rather than asking twice.',
      retryable: true,
      toolCallId: null,
    };
  }
  if (reservation.status === 'duplicate') {
    const replayed = await replayDuplicate(tool, input, reservation.id, reservation.outputs);
    return runtimeAdmission ? confirmRuntimeEffect(callScope, runtimeAdmission, replayed) : replayed;
  }

  // ── 5. Execute ───────────────────────────────────────────────────────────
  const identity: ToolCallIdentity = {
    id: reservation.id, familyId: callScope.familyId, key, toolName: tool.name, attempt: reservation.attempt,
  };
  const startedAt = Date.now();
  const result = await runService({
    ...callScope,
    toolOperation: { id: reservation.id, db: ledger },
  }, tool, input);
  const durationMs = Date.now() - startedAt;

  if (!result.ok) {
    await finalizeCall(ledger, identity, { state: 'failed', error: result.error, durationMs });
    return { status: 'error', error: result.error, retryable: result.retryable ?? false, toolCallId: reservation.id };
  }

  const validated = tool.output.safeParse(result.data);
  if (!validated.success) {
    // The write has committed, so the ledger row must say `succeeded` — marking
    // it failed would invite a retry that duplicates the row. The caller is
    // told honestly that the result could not be read.
    console.error(`[tool-exec] ${tool.name} returned an unexpected shape`, validated.error.issues);
    await finalizeCall(ledger, identity, {
      state: 'succeeded',
      outputs: { result: result.data as Json, verified: null, detail: 'output failed schema validation' } as unknown as Json,
      error: `output schema mismatch: ${issueSummary(validated.error)}`,
      durationMs,
    });
    return {
      status: 'error',
      error: `${tool.name} made the change but returned something Bubaly could not read. Check it before trying again.`,
      retryable: false,
      toolCallId: reservation.id,
    };
  }
  const output = validated.data;

  // ── 6. Verify (§13) ──────────────────────────────────────────────────────
  let verified: boolean | undefined;
  let verificationDetail: string | null = null;
  if (tool.verify) {
    try {
      const check = await tool.verify(callScope, input, output);
      if (check.ok) {
        verified = check.data.verified;
        verificationDetail = check.data.detail;
      } else {
        verified = false;
        verificationDetail = check.error;
      }
    } catch (error) {
      console.error(`[tool-exec] ${tool.name} verification threw`, error);
      verified = false;
      verificationDetail = describeActionError(error, 'The change could not be confirmed.');
    }
    if (verified === false) console.error(`[tool-exec] ${tool.name} could not be verified: ${verificationDetail}`);
  }

  await finalizeCall(ledger, identity, {
    state: 'succeeded',
    outputs: { result: output as Json, verified: verified ?? null, detail: verificationDetail } as unknown as Json,
    durationMs,
    resource: tool.resource?.(output) ?? null,
  });

  const summary = tool.summarize(input, output);

  // The domain services that already write a feed line say so on their
  // definition; everything else gets its line from here, so the family sees
  // every change Bubaly made in one place.
  if (tool.activityFrom !== 'service') {
    const activity = await recordActivity(callScope, {
      agent: tool.domain,
      action: trailActionFor(tool),
      // The feed is every member's; the summary above is the requester's.
      title: tool.activityTitle ? tool.activityTitle(input, output) : summary,
      detail: verificationDetail,
      href: DOMAIN_HREF[tool.domain] ?? null,
    });
    if (!activity.ok) console.error(`[tool-exec] activity entry dropped for ${tool.name}`, activity.error);
  }

  const outcome: ToolOutcome = { status: 'ok', data: output, summary, toolCallId: reservation.id, ...(verified === undefined ? {} : { verified }) };
  return runtimeAdmission ? confirmRuntimeEffect(callScope, runtimeAdmission, outcome) : outcome;
}

/** Run the tool's service, turning an unexpected throw into an honest failure. */
async function runService(scope: ServiceScope, tool: ToolDefinition, input: unknown) {
  try {
    return await tool.execute(scope, input);
  } catch (error) {
    console.error(`[tool-exec] ${tool.name} threw`, error);
    return {
      ok: false as const,
      error: describeActionError(error, `${tool.name} could not be completed.`),
      retryable: true,
    };
  }
}

/**
 * A call that already succeeded under this key. The stored outputs are
 * re-validated because the tool's schema may have changed since; when they no
 * longer fit, the family still gets the truth — it happened — without a made-up
 * summary.
 */
function replayDuplicate(tool: ToolDefinition, input: unknown, toolCallId: string, outputs: Json | null): ToolOutcome {
  const envelope = (outputs && typeof outputs === 'object' && !Array.isArray(outputs))
    ? (outputs as { result?: Json; verified?: Json })
    : null;
  const stored = envelope?.result ?? null;
  const validated = stored === null ? null : tool.output.safeParse(stored);

  if (validated?.success) {
    const verified = typeof envelope?.verified === 'boolean' ? envelope.verified : undefined;
    return {
      status: 'ok',
      data: validated.data,
      summary: tool.summarize(input, validated.data),
      toolCallId,
      ...(verified === undefined ? {} : { verified }),
    };
  }
  return {
    status: 'ok',
    data: stored,
    summary: 'Bubaly had already done this, so nothing was repeated.',
    toolCallId,
  };
}
