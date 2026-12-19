import 'server-only';

// lib/services/snap — "snap it and Bubaly takes care of it".
//
// One photo (or a few pages, or a PDF) in; the thing handled out:
//   1. keep the original privately (documents bucket, adults-only row),
//   2. read it with a free vision model (lib/snap/vision.ts),
//   3. decide what it is and what to do, by rules (lib/snap/plan.ts),
//   4. do the safe steps through executeTool, the same gate every AI write
//      passes (roles, kids' limits, the family's own trust settings, audit),
//   5. put the money, signature and health steps on a parent's approval card,
//   6. file it in Paperwork with a record of everything done, so one tap undoes it.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/database.types';
import type { DocumentInput } from '@/lib/ai/document-text';
import { sanitizeUntrusted } from '@/lib/ai/safety/untrusted';
import { executeTool } from '@/lib/ai/tools/execute';
import { getTool } from '@/lib/ai/tools/registry';
import { paperworkKindFields, triagePaperwork } from '@/lib/paperwork/triage';
import { SNAP_CATALOG, storedKindForSnap, type SnapKind } from '@/lib/snap/catalog';
import { planSnap, type SnapStep } from '@/lib/snap/plan';
import { createdRows, snapId, snapMessage, type SnapStepResult } from '@/lib/snap/result';

export { createdRows, snapId, snapMessage, type SnapStepResult };
import { readSnapFile, type SnapReadResult } from '@/lib/snap/vision';
import { getMembers } from '@/lib/services/family';
import { dayKeyInTz } from '@/lib/services/scope';
import type { ServiceScope } from '@/lib/services/types';
import { ledgerWriter } from '@/lib/trust/ledger';
import { openApprovalRequest, roleOf } from '@/lib/trust/server';
import { deleteEvent } from '@/lib/services/calendar';
import { deleteReminder } from '@/lib/services/reminders';
import { deleteTodo } from '@/lib/services/tasks';
import { removeItem } from '@/lib/services/groceries';
import { deleteTransaction } from '@/lib/services/finances';
import { deleteNote } from '@/lib/services/notes';

export const MAX_SNAP_FILES = 6;
const SNAP_FOLDER = 'Snaps';
const BUCKET = 'documents';

export type SnapSource = 'app' | 'email' | 'text';

export type SnapResult = {
  id: string;
  kind: SnapKind;
  kindLabel: string;
  agent: string;
  title: string;
  /** One short line for the family: what happened. */
  message: string;
  done: string[];
  asked: string[];
  failed: string[];
  undoable: boolean;
  /** True when this capture was already handled and this is the saved answer. */
  replay?: boolean;
  /** The vision model that read it, for the family's AI usage record. */
  model?: string | null;
};

export type SnapFailure = { ok: false; reason: 'bad_request' | 'unreadable' | 'not_configured' | 'unavailable'; message: string; retryable: boolean };

export type SnapDeps = {
  /** Service client, for private storage writes. Never handed to the tools. */
  service: SupabaseClient<Database>;
  read?: typeof readSnapFile;
  execute?: typeof executeTool;
};

function resultFromMeta(id: string, meta: Record<string, unknown>): SnapResult | null {
  const r = (meta.snap as Record<string, unknown> | undefined)?.result as SnapResult | undefined;
  return r && r.id === id ? { ...r, replay: true } : null;
}

const WHY_TEXT: Record<string, string> = {
  money: 'It involves paying money, and Bubaly never pays for anyone.',
  signature: 'It needs a parent\'s signature, and Bubaly never signs for anyone.',
  health: 'It holds health information, so a parent decides who sees it.',
};

async function askParent(scope: ServiceScope, step: SnapStep, snap: { id: string; title: string }): Promise<SnapStepResult> {
  const tool = getTool(step.tool);
  if (!tool) return { label: step.label, tool: step.tool, gate: 'parent', status: 'failed' };
  const amount = step.why === 'money' ? Number((step.label.match(/\$(\d+(?:\.\d{2})?)/) ?? [])[1]) : NaN;
  const opened = await openApprovalRequest(scope.db, scope.familyId, {
    actor: { kind: 'ai_agent', id: 'bubaly', role: roleOf(scope.role) },
    onBehalfOfMemberId: scope.memberId,
    domain: tool.domain,
    capability: tool.capability,
    agent: 'Bubaly',
    title: `From a photo: ${step.label}`,
    summary: `${WHY_TEXT[step.why ?? 'money']} Approving adds it to your list; it does not pay or sign anything.`,
    payload: { name: tool.name, args: step.args, snap_id: snap.id },
    context: {
      tags: ['snap', `snap:${snap.id}`, `why:${step.why ?? 'other'}`],
      ...(Number.isFinite(amount) ? { amountCents: Math.round(amount * 100) } : {}),
    },
  }, {
    effect: 'require_approval',
    reason: `A snapped photo asked for something a parent decides (${step.why ?? 'other'}).`,
    // Same basis lib/trust/ai-gate.ts gives an approval the caller asked for.
    basis: 'fallback',
  });
  if (!opened) return { label: step.label, tool: step.tool, gate: 'parent', status: 'failed' };
  if (!opened.alreadyPending) {
    // The ledger line is what marks the card as Bubaly's own ask
    // (approvals.filedByBubaly): without it, a parent who snapped the photo
    // could not approve it, and the yes would run as the person who asked.
    const writer = await ledgerWriter(scope.db);
    const { error } = await writer.from('trust_audit_logs').insert({
      family_id: scope.familyId,
      actor_kind: 'ai_agent',
      actor_id: 'bubaly',
      domain: tool.domain,
      capability: tool.capability,
      decision: 'require_approval',
      reason: `A snapped photo asked for something a parent decides (${step.why ?? 'other'}).`,
      approval_id: opened.id,
      context: { basis: 'snap', why: step.why ?? null, snap_id: snap.id },
    });
    if (error) console.error('[snap] approval opened but not recorded', { code: error.code });
  }
  return { label: step.label, tool: step.tool, gate: 'parent', status: 'asked', approvalId: opened.id };
}

async function storeOriginals(
  deps: SnapDeps, scope: ServiceScope, id: string, title: string, files: DocumentInput[],
): Promise<{ path: string; media_type: string; bytes: number }[]> {
  const stored: { path: string; media_type: string; bytes: number }[] = [];
  for (const [index, file] of files.entries()) {
    const ext = file.mediaType === 'application/pdf' ? 'pdf' : file.mediaType.split('/')[1] ?? 'bin';
    const path = `${scope.familyId}/${SNAP_FOLDER}/${id}-${index + 1}.${ext.replace(/[^a-z0-9]/g, '')}`;
    // The adults-only row goes in FIRST: an object with no row is readable by
    // the whole family (0303), and a snap can be a prescription.
    const row = await deps.service.from('documents').insert({
      family_id: scope.familyId, storage_path: path, title: sanitizeUntrusted(`Snap: ${title}${files.length > 1 ? ` (${index + 1})` : ''}`, 200),
      category: SNAP_FOLDER, is_secure: true, mime_type: file.mediaType, size_bytes: file.bytes.byteLength, created_by: scope.userId,
    });
    if (row.error && row.error.code !== '23505') {
      console.error('[snap] could not reserve a private row for the photo', { code: row.error.code });
      continue;
    }
    const up = await deps.service.storage.from(BUCKET).upload(path, file.bytes, { contentType: file.mediaType, upsert: true });
    if (up.error) {
      console.error('[snap] could not keep the original photo', { message: up.error.message });
      continue;
    }
    stored.push({ path, media_type: file.mediaType, bytes: file.bytes.byteLength });
  }
  return stored;
}

/**
 * Handle a snap end to end. `scope` is the signed-in member's own scope; every
 * write the snap makes runs as Bubaly acting for that member.
 */
export async function handleSnap(
  scope: ServiceScope,
  input: { captureId: string; files: DocumentInput[]; source?: SnapSource; sender?: string | null; money?: (amount: number) => string },
  deps: SnapDeps,
): Promise<{ ok: true; data: SnapResult } | SnapFailure> {
  if (!scope.userId || !scope.memberId || scope.actorKind !== 'member') {
    return { ok: false, reason: 'bad_request', message: 'Sign in to snap.', retryable: false };
  }
  if (input.files.length === 0 || input.files.length > MAX_SNAP_FILES) {
    return { ok: false, reason: 'bad_request', message: `Send 1 to ${MAX_SNAP_FILES} photos or PDFs at a time.`, retryable: false };
  }
  const id = snapId(scope.familyId, scope.userId, input.captureId);

  const existing = await scope.db.from('paperwork_items').select('id, created_by, meta')
    .eq('id', id).eq('family_id', scope.familyId).maybeSingle();
  if (existing.error) return { ok: false, reason: 'unavailable', message: 'Bubaly could not check that photo. Try again.', retryable: true };
  if (existing.data) {
    const saved = existing.data.created_by === scope.userId ? resultFromMeta(id, (existing.data.meta ?? {}) as Record<string, unknown>) : null;
    if (saved) return { ok: true, data: saved };
    return { ok: false, reason: 'unavailable', message: 'That photo is still being handled.', retryable: true };
  }

  // ── Read every page ───────────────────────────────────────────────────────
  const read = deps.read ?? readSnapFile;
  const reads: SnapReadResult[] = await Promise.all(input.files.map((file) => read(file, { db: scope.db })));
  const texts = reads.flatMap((r) => (r.ok && r.text.trim() ? [r.text.replace(/\u0000/g, '')] : []));
  if (texts.length === 0) {
    const notConfigured = reads.some((r) => !r.ok && r.reason === 'not_configured');
    const retryable = reads.some((r) => !r.ok && r.retryable);
    return notConfigured
      ? { ok: false, reason: 'not_configured', message: 'Photo reading is not switched on yet.', retryable: true }
      : { ok: false, reason: 'unreadable', message: retryable ? 'Bubaly could not read that just now. Try again in a minute.' : 'Bubaly could not read any words in that. Try a closer, brighter photo.', retryable };
  }
  const text = texts.join('\n\n');
  const hint = reads.map((r) => (r.ok ? r.hint : null)).find((h) => h) ?? null;
  const model = reads.map((r) => (r.ok ? r.model : null)).find((m) => m) ?? null;
  const today = dayKeyInTz(scope.now ?? new Date(), scope.tz);

  // ── Decide ────────────────────────────────────────────────────────────────
  const members = await getMembers(scope);
  const plan = planSnap({
    text, hint, today, money: input.money,
    members: members.ok ? members.data.map((m) => ({ id: m.id, name: m.displayName })) : [],
  });
  const info = SNAP_CATALOG[plan.kind];
  const triage = triagePaperwork(text, today);

  // ── Keep it ───────────────────────────────────────────────────────────────
  const stored = await storeOriginals(deps, scope, id, plan.title, input.files);
  const baseMeta = {
    ...paperworkKindFields(triage.kind).meta,
    source: input.source === 'email' ? 'snap_email' : input.source === 'text' ? 'snap_text' : 'snap',
    capture_id: input.captureId,
    snap: { kind: plan.kind, agent: info.agent, hint, model, files: stored, pages: input.files.length },
  };
  const inserted = await scope.db.from('paperwork_items').insert({
    id, family_id: scope.familyId, created_by: scope.userId,
    kind: storedKindForSnap(plan.kind), title: sanitizeUntrusted(plan.title, 200) || info.label,
    summary: triage.summary, raw_text: text,
    sender: sanitizeUntrusted(input.sender ?? '', 200) || null,
    due_on: triage.due_on, amount: triage.amount, urgency: triage.urgency, status: 'in_progress',
    actions: triage.actions as unknown as Json,
    meta: baseMeta as unknown as Json,
  }).select('id').maybeSingle();
  if (inserted.error?.code === '23505') {
    return { ok: false, reason: 'unavailable', message: 'That photo is already being handled.', retryable: true };
  }
  if (inserted.error) {
    console.error('[snap] could not file the snap', { code: inserted.error.code });
    return { ok: false, reason: 'unavailable', message: 'Bubaly could not save that photo. Try again.', retryable: true };
  }

  // ── Act or ask ────────────────────────────────────────────────────────────
  const execute = deps.execute ?? executeTool;
  const aiScope: ServiceScope = { ...scope, actorKind: 'ai' };
  const results: SnapStepResult[] = [];
  for (const [index, step] of plan.steps.entries()) {
    if (step.gate === 'parent') {
      results.push(await askParent(aiScope, step, { id, title: plan.title }));
      continue;
    }
    const outcome = await execute(aiScope, step.tool, step.args, { idempotencyKey: `snap:${id}:${index}`, confidence: 0.8 });
    if (outcome.status === 'ok') {
      results.push({ label: step.label, tool: step.tool, gate: 'auto', status: 'done', summary: outcome.summary, created: createdRows(step.tool, outcome.data) });
    } else if (outcome.status === 'pending_approval') {
      // The family's own rules (a kid's limits, a cautious setting) wanted a
      // parent for this one; the card is already in their queue.
      results.push({ label: step.label, tool: step.tool, gate: 'auto', status: 'asked', approvalId: outcome.approvalId, summary: outcome.summary });
    } else {
      results.push({ label: step.label, tool: step.tool, gate: 'auto', status: outcome.status === 'denied' ? 'denied' : 'failed' });
    }
  }

  const result: SnapResult = {
    id,
    kind: plan.kind,
    kindLabel: info.label,
    agent: info.agent,
    title: plan.title,
    message: snapMessage(plan, results),
    done: results.filter((r) => r.status === 'done').map((r) => r.summary || r.label),
    asked: results.filter((r) => r.status === 'asked').map((r) => r.label),
    failed: results.filter((r) => r.status === 'denied' || r.status === 'failed').map((r) => r.label),
    undoable: results.some((r) => (r.created?.length ?? 0) > 0 || (r.status === 'asked' && r.approvalId)),
    model,
  };
  const allDone = results.length > 0 && results.every((r) => r.status === 'done');
  const updated = await scope.db.from('paperwork_items').update({
    status: allDone ? 'done' : results.length === 0 ? 'needs_action' : 'in_progress',
    meta: { ...baseMeta, snap: { ...baseMeta.snap, steps: results, result } } as unknown as Json,
  }).eq('id', id).eq('family_id', scope.familyId).select('id');
  if (updated.error || !updated.data?.length) {
    // The steps already ran; this only records them. Say so in the log and
    // still answer with what was done, because the family's calendar and lists
    // are the truth, and a second snap of the same photo replays from them.
    console.error('[snap] could not record what the snap did', { code: updated.error?.code ?? 'no_row' });
  }
  return { ok: true, data: result };
}

const UNDO: Record<string, (scope: ServiceScope, id: string) => Promise<{ ok: boolean }>> = {
  calendar_events: deleteEvent,
  family_reminders: deleteReminder,
  todo_items: deleteTodo,
  grocery_items: removeItem,
  transactions: deleteTransaction,
  notes: deleteNote,
};

/** Take back everything a snap did, and withdraw any card still waiting. */
export async function undoSnap(
  scope: ServiceScope, id: string, deps: Pick<SnapDeps, 'service'>,
): Promise<{ ok: true; data: { undone: number; kept: number } } | SnapFailure> {
  const row = await scope.db.from('paperwork_items').select('id, created_by, meta, status')
    .eq('id', id).eq('family_id', scope.familyId).maybeSingle();
  if (row.error) return { ok: false, reason: 'unavailable', message: 'Bubaly could not find that snap. Try again.', retryable: true };
  if (!row.data) return { ok: false, reason: 'bad_request', message: 'That snap is not here any more.', retryable: false };
  const meta = (row.data.meta ?? {}) as Record<string, unknown>;
  const snap = (meta.snap ?? {}) as { steps?: SnapStepResult[]; undone_at?: string };
  if (snap.undone_at) return { ok: true, data: { undone: 0, kept: 0 } };
  if (row.data.created_by !== scope.userId && !['parent', 'adult'].includes(String(scope.role))) {
    return { ok: false, reason: 'bad_request', message: 'Only the person who snapped it or a parent can undo it.', retryable: false };
  }

  let undone = 0;
  let kept = 0;
  const memberScope: ServiceScope = { ...scope, actorKind: 'member' };
  for (const step of snap.steps ?? []) {
    for (const created of step.created ?? []) {
      const remove = UNDO[created.table];
      if (!remove) { kept += 1; continue; }
      const res = await remove(memberScope, created.id);
      if (res.ok) undone += 1; else kept += 1;
    }
    if (step.status === 'asked' && step.approvalId) {
      // Only a card this snap filed, only while nobody has answered it.
      const { data } = await deps.service.from('approval_requests')
        .update({ status: 'cancelled', decided_at: new Date().toISOString(), decided_by: scope.userId })
        .eq('id', step.approvalId).eq('family_id', scope.familyId).eq('status', 'pending').select('id');
      if (data?.length) undone += 1; else kept += 1;
    }
  }
  const updated = await scope.db.from('paperwork_items').update({
    status: 'archived',
    meta: { ...meta, snap: { ...snap, undone_at: new Date().toISOString(), undone_by: scope.userId } } as unknown as Json,
  }).eq('id', id).eq('family_id', scope.familyId).select('id');
  if (updated.error || !updated.data?.length) {
    console.error('[snap] could not mark the snap undone', { code: updated.error?.code ?? 'no_row' });
  }
  return { ok: true, data: { undone, kept } };
}
