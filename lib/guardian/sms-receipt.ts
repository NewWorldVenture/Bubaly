import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { formatPhone } from './phone';
import { SCREENING_INTENTS } from './handoff';
import { MAX_MEMBER_NAME_CHARS, MAX_ROUTING_GUARDIANS } from './sms-routing';

type Client = SupabaseClient<Database>;
type Options = { signal?: AbortSignal };
const TOOL = 'guardian.sms_intake';
const REQUEST_MS = 5000;
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const inputSchema = z.object({
  smsSid: z.string().regex(/^(SM|MM)[0-9a-f]{32}$/i), familyId: uuid, memberId: uuid,
  from: z.string().min(1).max(64).regex(/^[^\x00-\x1f\x7f]+$/).nullable(),
  to: z.string().regex(/^\+[1-9]\d{7,14}$/), body: z.string().max(4096),
}).strict();
const decisionSchema = z.object({
  // `escalated`: the pipeline detected an emergency from a sender the family
  // has not blocked. Durable here so a retried delivery still escalates.
  status: z.enum(['received', 'blocked', 'escalated']), contact_id: uuid.nullable(), from_name: z.string().nullable(),
  trust_level_at_time: z.enum(['immediate_family', 'close_family', 'trusted_friend', 'known_contact', 'unknown', 'suspected_spam', 'blocked']),
  routing_mode_used: z.enum(['immediate_ring', 'immediate_ai_summary', 'ai_handle_first', 'voicemail_first', 'silent_handling', 'blocked']),
  routing_rule_id: uuid.nullable(), ai_decision_reason: z.string(), scam_detected: z.boolean(),
  scam_type: z.string().nullable(), scam_confidence: z.number().int().min(0).max(100),
}).strict();
const storedInputSchema = inputSchema.extend({ version: z.literal(1), communicationId: uuid }).strict();
/** A user id as `family_members.user_id` holds it; bounded and one line, compared exactly. */
const userId = z.string().min(1).max(64).regex(/^[^\x00-\x1f\x7f]+$/);
const person = z.object({ memberId: uuid, userId }).strict();
const line = (max: number) => z.string().max(max).regex(/^[^\x00-\x1f\x7f]*$/);
/**
 * Version 2: who is told about this text, decided once and frozen with the
 * decision (lib/guardian/sms-routing.ts). The inputs are kept for the record;
 * `deliveries` is what is written and what completion verifies, so a retry or
 * the recovery job writes exactly the rows the first attempt chose, whatever
 * the family's roles or settings have become since.
 */
const routingSchema = z.object({
  /** Unguessable to anyone who cannot read this receipt (managers only): seeds the notification ids. */
  seed: uuid,
  stage: z.enum(['adult', 'teen', 'child']),
  memberUserId: userId.nullable(),
  memberName: line(MAX_MEMBER_NAME_CHARS).min(1),
  parents: z.array(person).max(MAX_ROUTING_GUARDIANS),
  adults: z.array(person).max(MAX_ROUTING_GUARDIANS),
  knownContact: z.boolean(), knownReachDirectly: z.boolean(), teenUnknownMayConnect: z.boolean(),
  classification: z.object({
    action: z.enum(['transfer', 'voicemail', 'hang_up', 'notify']), urgency: z.enum(['low', 'medium', 'high', 'emergency']),
    risk: z.enum(['safe', 'suspicious', 'likely_scam', 'definite_scam']), intent: z.enum(SCREENING_INTENTS),
    needsParent: z.boolean(), summary: line(280),
  }).strict().nullable(),
  handoff: line(64).min(1),
  deliveries: z.array(z.object({
    // A title carries the sender's contact name, which nothing upstream bounds
    // (the decision's from_name is not bounded either); the body is a bounded preview.
    memberId: uuid.nullable(), userId: userId.nullable(), title: z.string().min(1).max(65_536), body: z.string().max(512).nullable(),
    urgent: z.boolean(),
  }).strict().refine(delivery => (delivery.userId === null) === (delivery.memberId === null))).max(MAX_ROUTING_GUARDIANS + 2)
    .refine(deliveries => new Set(deliveries.map(delivery => delivery.userId ?? '')).size === deliveries.length),
}).strict();
const completedAt = z.string().refine(value => Number.isFinite(Date.parse(value)));
const outputSchema = z.union([
  z.discriminatedUnion('phase', [
    z.object({ version: z.literal(1), revision: uuid, phase: z.literal('captured'), decision: z.null() }).strict(),
    z.object({ version: z.literal(1), revision: uuid, phase: z.literal('decided'), decision: decisionSchema }).strict(),
    z.object({ version: z.literal(1), revision: uuid, phase: z.literal('completed'), decision: decisionSchema, completedAt }).strict(),
  ]),
  // A capture carries no decision, so it stays version 1; the decision makes it version 2.
  z.discriminatedUnion('phase', [
    z.object({ version: z.literal(2), revision: uuid, phase: z.literal('decided'), decision: decisionSchema, routing: routingSchema }).strict(),
    z.object({ version: z.literal(2), revision: uuid, phase: z.literal('completed'), decision: decisionSchema, routing: routingSchema, completedAt }).strict(),
  ]),
]);
const NULL_METADATA = ['requested_by', 'requested_by_member_id', 'run_id', 'plan_step_id', 'request_id', 'conversation_id', 'message_id', 'locked_at', 'duration_ms', 'error'] as const;
const COLUMNS = 'id,family_id,tool_name,actor_kind,requested_by,requested_by_member_id,run_id,plan_step_id,request_id,conversation_id,message_id,inputs,outputs,state,attempt,locked_at,duration_ms,error,idempotency_key,resource_table,resource_id,finished_at,created_at,updated_at';
export type GuardianSmsReceiptInput = z.infer<typeof inputSchema>;
export type GuardianSmsDecision = z.infer<typeof decisionSchema>;
export type GuardianSmsRouting = z.infer<typeof routingSchema>;
export type GuardianSmsReceipt = {
  id: string; revision: string; input: GuardianSmsReceiptInput; communicationId: string; decision: GuardianSmsDecision | null;
  phase: 'captured' | 'decided' | 'completed'; completedAt: string | null;
  /** 1: one family-wide notice (receipts decided before per-person routing). 2: `routing.deliveries`. */
  version: 1 | 2; routing: GuardianSmsRouting | null;
};
export class GuardianSmsReceiptUnavailableError extends Error {
  constructor() { super('Guardian SMS receipt unavailable'); this.name = 'GuardianSmsReceiptUnavailableError'; }
}
function unavailable(): never { throw new GuardianSmsReceiptUnavailableError(); }
function identity(smsSid: string) {
  const key = `${TOOL}:v1:${smsSid.toLowerCase()}`;
  const hex = createHash('sha256').update(key).digest('hex');
  return { key, id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}` };
}
/** Find retained intake before resolving a destination that may have changed. */
export function guardianSmsReceiptId(smsSid: string): string {
  return identity(inputSchema.shape.smsSid.parse(smsSid)).id;
}
/** A retry writes the same notification primary key, including across workers. */
export function guardianSmsNotificationId(receiptId: string): string {
  const hex = createHash('sha256').update(`${uuid.parse(receiptId).toLowerCase()}:guardian-sms:notification`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
/** Version 2: one stable row id per receipt AND recipient, unguessable without the receipt's seed. */
export function guardianSmsDeliveryId(receiptId: string, seed: string, recipientUserId: string | null): string {
  const key = `${uuid.parse(receiptId).toLowerCase()}:${uuid.parse(seed).toLowerCase()}:guardian-sms:notification:${recipientUserId === null ? 'family' : `user:${userId.parse(recipientUserId)}`}`;
  const hex = createHash('sha256').update(key).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export type GuardianSmsDelivery = {
  id: string; memberId: string | null; userId: string | null; title: string; body: string | null; urgent: boolean;
};
/**
 * Exactly the notification rows this decided receipt owes, for the lane to
 * write and for completion to verify. Version 1 keeps its one family-wide
 * notice (and nothing for a blocked text), byte for byte as before; version 2
 * is the frozen routing.
 */
export function guardianSmsDeliveries(receipt: GuardianSmsReceipt): GuardianSmsDelivery[] {
  const { input, decision } = receipt;
  if (!decision) return unavailable();
  if (receipt.version === 2) {
    const routing = routingSchema.parse(receipt.routing);
    return routing.deliveries.map(delivery => ({ id: guardianSmsDeliveryId(receipt.id, routing.seed, delivery.userId), ...delivery }));
  }
  if (receipt.routing !== null) return unavailable();
  // The same test sms-processing applied before it notified: an emergency is
  // announced whatever its scam score; everything blocked is not announced.
  const emergency = decision.status === 'escalated';
  const blocked = !emergency && (decision.status === 'blocked' || decision.routing_mode_used === 'blocked'
    || decision.scam_detected && decision.scam_confidence >= 80);
  if (blocked) return [];
  const preview = input.body.length > 100 ? `${input.body.slice(0, 100)}…` : input.body;
  const sender = decision.from_name ?? formatPhone(input.from);
  return [{ id: guardianSmsNotificationId(receipt.id), memberId: null, userId: null,
    title: (emergency ? `🚨 Emergency text from ${sender}` : `💬 Text from ${sender}`).trim(), body: preview, urgent: emergency }];
}
const canonicalRouting = (routing: GuardianSmsRouting | null): string => (routing === null ? 'null' : JSON.stringify(routingSchema.parse(routing)));
function sameInput(a: GuardianSmsReceiptInput, b: GuardianSmsReceiptInput): boolean {
  return (Object.keys(inputSchema.shape) as Array<keyof GuardianSmsReceiptInput>).every(key => a[key] === b[key]);
}
function sameDecision(a: GuardianSmsDecision | null, b: GuardianSmsDecision): boolean {
  return a !== null && (Object.keys(decisionSchema.shape) as Array<keyof GuardianSmsDecision>).every(key => a[key] === b[key]);
}
const timestamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

function validate(raw: unknown, input: GuardianSmsReceiptInput): GuardianSmsReceipt {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return unavailable();
  const row = raw as Record<string, unknown>;
  const stored = storedInputSchema.parse(row.inputs), output = outputSchema.parse(row.outputs), expected = identity(input.smsSid);
  if (!sameInput(stored, input) || row.id !== expected.id || row.family_id !== input.familyId
    || row.idempotency_key !== expected.key || row.tool_name !== TOOL || row.actor_kind !== 'system'
    || NULL_METADATA.some(key => row[key] !== null) || row.resource_table !== 'guardian_communications' || row.resource_id !== stored.communicationId
    || !timestamp(row.created_at) || !timestamp(row.updated_at)
    || (output.phase === 'captured'
      ? row.state !== 'reserved' || row.attempt !== 0 || row.finished_at !== null
      : row.state !== 'succeeded' || row.attempt !== 1 || !timestamp(row.finished_at))) return unavailable();
  return { id: expected.id, revision: output.revision, input, communicationId: stored.communicationId, decision: output.decision,
    phase: output.phase, completedAt: output.phase === 'completed' ? output.completedAt : null,
    version: output.version, routing: output.version === 2 ? output.routing : null };
}

/** One deadline covers read/write/reconciliation; late transports cannot resume the caller. */
async function bounded<T>(options: Options | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort(new DOMException('SMS receipt interrupted', 'AbortError'));
  options?.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, REQUEST_MS);
  try {
    if (options?.signal?.aborted) abort();
    if (controller.signal.aborted) return unavailable();
    const result = await run(controller.signal);
    if (controller.signal.aborted) return unavailable();
    return result;
  } catch { return unavailable(); }
  finally { clearTimeout(timer); options?.signal?.removeEventListener('abort', abort); }
}
async function request<T>(signal: AbortSignal, run: () => PromiseLike<T>): Promise<T> {
  let abort: () => void = () => {};
  try {
    if (signal.aborted) return unavailable();
    const interrupted = new Promise<never>((_resolve, reject) => {
      abort = () => reject(new GuardianSmsReceiptUnavailableError());
      signal.addEventListener('abort', abort, { once: true });
    });
    const result = await Promise.race([Promise.resolve().then(() => { if (signal.aborted) return unavailable(); return run(); }), interrupted]);
    if (signal.aborted) return unavailable();
    return result;
  } finally { signal.removeEventListener('abort', abort); }
}
async function read(client: Client, input: GuardianSmsReceiptInput, signal: AbortSignal): Promise<GuardianSmsReceipt | null> {
  const saved = await readById(client, identity(input.smsSid).id, signal);
  if (saved && !sameInput(saved.input, input)) return unavailable();
  return saved;
}
async function readById(client: Client, id: string, signal: AbortSignal): Promise<GuardianSmsReceipt | null> {
  const result = await request(signal, () => client.from('ai_tool_calls').select(COLUMNS, { count: 'exact' })
    .eq('id', id).limit(2).retry(false).abortSignal(signal));
  if (result.error || !Array.isArray(result.data) || result.count !== result.data.length || result.data.length > 1) return unavailable();
  if (!result.data.length) return null;
  const row = result.data[0];
  if (!row || typeof row !== 'object' || row.id !== id) return unavailable();
  const { version: _version, communicationId: _pointer, ...input } = storedInputSchema.parse(row.inputs);
  return validate(row, input);
}

/** Read authorship from the service-writable ledger, never from a communication row. */
export function readGuardianSmsReceipt(client: Client, input: GuardianSmsReceiptInput, options?: Options): Promise<GuardianSmsReceipt | null> {
  return bounded(options, signal => read(client, inputSchema.parse(input), signal));
}

/** Recovery obtains its payload only from a fully validated service-owned receipt. */
export function readGuardianSmsReceiptById(client: Client, id: string, options?: Options): Promise<GuardianSmsReceipt | null> {
  return bounded(options, signal => readById(client, uuid.parse(id), signal));
}

/** Called only after authenticating the inbound payload. Capture carries no decision. */
export function captureGuardianSmsReceipt(client: Client, input: GuardianSmsReceiptInput, communicationId: string, options?: Options): Promise<GuardianSmsReceipt> {
  return bounded(options, async signal => {
    const parsed = inputSchema.parse(input), pointer = uuid.parse(communicationId), expected = identity(parsed.smsSid);
    let saved = await read(client, parsed, signal);
    if (!saved) {
      try {
        await request(signal, () => client.from('ai_tool_calls').insert({
          id: expected.id, family_id: parsed.familyId, tool_name: TOOL, idempotency_key: expected.key, actor_kind: 'system',
          requested_by: null, requested_by_member_id: null, run_id: null, plan_step_id: null, request_id: null, conversation_id: null, message_id: null,
          inputs: { ...parsed, version: 1, communicationId: pointer },
          outputs: { version: 1, revision: randomUUID(), phase: 'captured', decision: null },
          state: 'reserved', attempt: 0, resource_table: 'guardian_communications', resource_id: pointer,
          locked_at: null, duration_ms: null, error: null, finished_at: null,
        }).select('id').retry(false).abortSignal(signal));
      } catch { /* A lost response is recoverable only through the exact saved receipt. */ }
      saved = await read(client, parsed, signal);
    }
    if (!saved || saved.communicationId !== pointer) return unavailable();
    return saved;
  });
}

/**
 * Persist the fresh decision before updating the communication; a decided
 * receipt is immutable. With `routing` (the lane always passes it) the receipt
 * becomes version 2 and the routing is frozen with the decision; without it, a
 * version 1 decision as before.
 */
export function saveGuardianSmsDecision(client: Client, receipt: GuardianSmsReceipt, decision: GuardianSmsDecision,
  options?: Options & { routing?: GuardianSmsRouting }): Promise<GuardianSmsReceipt> {
  return bounded(options, async signal => {
    const input = inputSchema.parse(receipt.input), nextDecision = decisionSchema.parse(decision), pointer = uuid.parse(receipt.communicationId);
    const nextRouting = options?.routing === undefined ? null : routingSchema.parse(options.routing);
    const expected = identity(input.smsSid);
    if (receipt.id !== expected.id || !uuid.safeParse(receipt.revision).success) return unavailable();
    const current = await read(client, input, signal);
    if (!current || current.communicationId !== pointer) return unavailable();
    const same = (saved: GuardianSmsReceipt | null) => !!saved && sameDecision(saved.decision, nextDecision)
      && canonicalRouting(saved.routing) === canonicalRouting(nextRouting);
    if (current.decision) { if (!same(current)) return unavailable(); return current; }
    if (current.revision !== receipt.revision || receipt.decision !== null) return unavailable();
    try {
      await request(signal, () => client.from('ai_tool_calls').update({
        outputs: nextRouting
          ? { version: 2, revision: randomUUID(), phase: 'decided', decision: nextDecision, routing: nextRouting }
          : { version: 1, revision: randomUUID(), phase: 'decided', decision: nextDecision },
        state: 'succeeded', attempt: 1, finished_at: new Date().toISOString(),
      }).eq('id', expected.id).eq('family_id', input.familyId).eq('tool_name', TOOL).eq('actor_kind', 'system')
        .eq('resource_table', 'guardian_communications').eq('resource_id', pointer).eq('state', 'reserved').eq('attempt', 0)
        .is('requested_by', null).is('requested_by_member_id', null).is('run_id', null).is('plan_step_id', null)
        .is('request_id', null).is('conversation_id', null).is('message_id', null).is('locked_at', null)
        .is('duration_ms', null).is('error', null).is('finished_at', null)
        .contains('outputs', { version: 1, phase: 'captured', revision: current.revision, decision: null })
        .select('id').retry(false).abortSignal(signal));
    } catch { /* Reconcile a lost response; never replace a competing decision. */ }
    const saved = await read(client, input, signal);
    if (!saved || saved.communicationId !== pointer || !same(saved)) return unavailable();
    return saved;
  });
}

const COMM_COLUMNS = `id,family_id,member_id,comm_type,direction,from_number,to_number,body,twilio_sms_sid,${Object.keys(decisionSchema.shape).join(',')}`;
function onlyRow(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return unavailable();
  const result = raw as { data: unknown; error: unknown; count: number | null };
  if (result.error || result.count !== 1 || !Array.isArray(result.data) || result.data.length !== 1
    || !result.data[0] || typeof result.data[0] !== 'object' || Array.isArray(result.data[0])) return unavailable();
  return result.data[0] as Record<string, unknown>;
}
/**
 * How many notifications one communication may carry before completion refuses
 * to reason about it: the text's own notice, a screened call's, an emergency
 * escalation's push. Fails closed past this.
 */
const RELATED_NOTIFICATIONS = 10;
/** Every row of a relation read, or unavailable: a page the count says is partial is not the relation. */
function relatedRows(raw: unknown): Array<Record<string, unknown>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return unavailable();
  const result = raw as { data: unknown; error: unknown; count: number | null };
  if (result.error || !Array.isArray(result.data) || result.count !== result.data.length
    || result.data.some(row => !row || typeof row !== 'object' || Array.isArray(row))) return unavailable();
  return result.data as Array<Record<string, unknown>>;
}

/** Completion follows the processed callback, never merely a saved decision. */
async function verifyCompletion(client: Client, receipt: GuardianSmsReceipt, signal: AbortSignal): Promise<void> {
  const { input, communicationId, decision } = receipt;
  if (!decision) return unavailable();
  const [communication, callback] = await Promise.all([
    request(signal, () => client.from('guardian_communications').select(COMM_COLUMNS, { count: 'exact' })
      .eq('id', communicationId).eq('family_id', input.familyId).limit(2).retry(false).abortSignal(signal)),
    request(signal, () => client.from('guardian_callback_events').select('event_id,callback_type,status,error,received_at,processed_at', { count: 'exact' })
      .eq('event_id', input.smsSid).limit(2).retry(false).abortSignal(signal)),
  ]);
  const comm = onlyRow(communication), event = onlyRow(callback);
  const deliveries = guardianSmsDeliveries(receipt);
  if (comm.id !== communicationId || comm.family_id !== input.familyId || comm.member_id !== input.memberId
    || comm.comm_type !== 'sms_inbound' || comm.direction !== 'inbound' || comm.from_number !== input.from
    || comm.to_number !== input.to || comm.body !== input.body || comm.twilio_sms_sid !== input.smsSid
    || !sameDecision(comm as GuardianSmsDecision, decision)
    || event.event_id !== input.smsSid || event.callback_type !== 'inbound_sms' || event.status !== 'processed'
    || event.error !== null || !timestamp(event.received_at) || !timestamp(event.processed_at)) return unavailable();
  // Exactly the rows the decided receipt owes (guardianSmsDeliveries): none
  // for a version 1 blocked text; for version 2, the frozen routing's, a scam
  // report to a minor's parents included. Each is read on the relation and its
  // own recipient rather than only by the deterministic ID: a matching row
  // written before recovery (or before the ID scheme) still counts as this one
  // and must not cause a second alert. But only a row carrying THIS notice's
  // title is this one. Other notifications legitimately share the
  // communication (an emergency escalation's push, a screened call's "📞 Call
  // from …") and reading one of them as a mismatched copy of this notice
  // failed every completion for ever. A family-wide notice reads family-wide
  // rows only: a member's session can file rows addressed only to themselves
  // (0388), and theirs are never this notice. A notice to one person reads only
  // rows addressed to that person, which nobody but Bubaly and that person can
  // write.
  await Promise.all(deliveries.map(async delivery => {
    const related = relatedRows(await request(signal, () => {
      const query = client.from('notifications')
        .select('id,family_id,user_id,type,title,body,related_type,related_id', { count: 'exact' })
        .eq('family_id', input.familyId).eq('related_type', 'guardian_communications').eq('related_id', communicationId);
      return (delivery.userId === null ? query.is('user_id', null) : query.eq('user_id', delivery.userId))
        .limit(RELATED_NOTIFICATIONS).retry(false).abortSignal(signal);
    }));
    const mine = related.filter(row => row.title === delivery.title);
    if (mine.length !== 1) return unavailable();
    const notification = mine[0];
    if (!uuid.safeParse(notification.id).success || notification.family_id !== input.familyId || notification.user_id !== delivery.userId
      || notification.type !== 'system' || notification.title !== delivery.title
      || notification.body !== (delivery.body?.trim() || null) || notification.related_type !== 'guardian_communications'
      || notification.related_id !== communicationId) return unavailable();
  }));
}

/** Verify every required durable effect, then preserve the decision in a terminal receipt. */
export function markGuardianSmsCompleted(client: Client, receipt: GuardianSmsReceipt, options?: Options): Promise<GuardianSmsReceipt> {
  return bounded(options, async signal => {
    const input = inputSchema.parse(receipt.input), pointer = uuid.parse(receipt.communicationId);
    const decision = decisionSchema.parse(receipt.decision), expected = identity(input.smsSid);
    const routing = receipt.version === 2 ? routingSchema.parse(receipt.routing) : null;
    if ((receipt.version !== 1 && receipt.version !== 2) || (receipt.version === 1 && receipt.routing !== null)) return unavailable();
    if (receipt.id !== expected.id || !uuid.safeParse(receipt.revision).success
      || !['decided', 'completed'].includes(receipt.phase)
      || (receipt.phase === 'decided' ? receipt.completedAt !== null : !timestamp(receipt.completedAt))) return unavailable();
    const current = await read(client, input, signal);
    if (!current || current.communicationId !== pointer || !sameDecision(current.decision, decision)
      || current.version !== receipt.version || canonicalRouting(current.routing) !== canonicalRouting(routing)) return unavailable();
    if (current.phase === 'completed') {
      if (receipt.phase === 'completed' && (receipt.revision !== current.revision || receipt.completedAt !== current.completedAt)) return unavailable();
      await verifyCompletion(client, current, signal);
      return current;
    }
    if (current.phase !== 'decided' || receipt.phase !== 'decided' || current.revision !== receipt.revision) return unavailable();
    await verifyCompletion(client, current, signal);
    try {
      await request(signal, () => client.from('ai_tool_calls').update({
        outputs: routing
          ? { version: 2, revision: randomUUID(), phase: 'completed', decision, routing, completedAt: new Date().toISOString() }
          : { version: 1, revision: randomUUID(), phase: 'completed', decision, completedAt: new Date().toISOString() },
      }).eq('id', expected.id).eq('family_id', input.familyId).eq('tool_name', TOOL).eq('actor_kind', 'system')
        .eq('resource_table', 'guardian_communications').eq('resource_id', pointer).eq('state', 'succeeded').eq('attempt', 1)
        .eq('idempotency_key', expected.key)
        .is('requested_by', null).is('requested_by_member_id', null).is('run_id', null).is('plan_step_id', null)
        .is('request_id', null).is('conversation_id', null).is('message_id', null).is('locked_at', null)
        .is('duration_ms', null).is('error', null)
        .contains('outputs', { version: current.version, phase: 'decided', revision: current.revision })
        .select('id').retry(false).abortSignal(signal));
    } catch { /* Reconcile a committed terminal transition after a lost response. */ }
    const saved = await read(client, input, signal);
    if (!saved || saved.communicationId !== pointer || saved.phase !== 'completed' || !sameDecision(saved.decision, decision)
      || saved.version !== current.version || canonicalRouting(saved.routing) !== canonicalRouting(routing)) return unavailable();
    return saved;
  });
}
