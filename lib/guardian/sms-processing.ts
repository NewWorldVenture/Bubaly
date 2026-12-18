import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { runDecisionPipeline } from './pipeline';
import { detectScamWithAI } from './scam-ai';
import { formatPhone } from './phone';
import { shouldRingImmediately } from './trust';
import { claimGuardianSms, finishGuardianSms, releaseGuardianSms, type GuardianSmsLease } from './sms-intake';
import { captureGuardianSmsReceipt, readGuardianSmsReceipt, readGuardianSmsReceiptById, saveGuardianSmsDecision,
  markGuardianSmsCompleted, guardianSmsReceiptId, guardianSmsDeliveries, type GuardianSmsReceipt, type GuardianSmsReceiptInput,
  type GuardianSmsDecision } from './sms-receipt';
import { classifyInboundMessageWithAI } from './message-classify-ai';
import type { MessageClassification } from './message-screen';
import { MAX_ROUTING_GUARDIANS, memberStage, needsClassification, planGuardianSmsRouting, routingMemberName,
  type SmsRoutingContext, type SmsRoutingPerson } from './sms-routing';
import type { MemberRole } from '@/lib/constants/roles';
import { guardianSmsScope, notifyGuardianSms } from './sms-notification';
import { smsStep } from './sms-deadline';
import { escalateGuardianEmergency } from './escalate';
import { guardianEscalationDescription } from './escalation';
import {
  GUARDIAN_INBOUND_CAP_REASON, GUARDIAN_INBOUND_CLOCK_SKEW_MS, GUARDIAN_INBOUND_FAMILY_CAP, GUARDIAN_INBOUND_SENDER_CAP, GUARDIAN_INBOUND_WINDOW_MS,
} from './inbound-caps';
import { runUnderLearningLease } from './learning-lease';

type Client = SupabaseClient<Database>;
type Options = { signal?: AbortSignal };
export type GuardianSmsProcessingResult = 'completed' | 'busy' | 'unavailable';
type SignedInput = Pick<GuardianSmsReceiptInput, 'smsSid' | 'from' | 'to' | 'body'>;
type Destination = { id: string; family_id: string; member_id: string; guardian_phone: string; is_active: boolean };
const TOTAL_MS = 45_000;
/**
 * The emergency escalation texts AND calls every manager (two Twilio requests
 * of up to 15 s each, fanned out together) around five database round-trips,
 * so the step's default 5 s budget was a timeout waiting to happen. The step's
 * signal is handed to the escalation and from there into every Twilio request,
 * so when this budget runs out the sends stop with it — they used to keep going
 * out detached while the route answered 503 and Twilio retried into the
 * escalation's own claim. Bounded by the message's total budget either way.
 */
const ESCALATION_MS = 30_000;
const MAX_DECISION_FILTER_CHARS = 4096;
/** How long a filed "add to contacts?" suggestion keeps the same sender from being suggested again. */
const SUGGESTION_MEMORY_MS = 60 * 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROUTING_MODES = ['immediate_ring', 'immediate_ai_summary', 'ai_handle_first', 'voicemail_first', 'silent_handling', 'blocked'];
const TRUST_LEVELS = ['immediate_family', 'close_family', 'trusted_friend', 'known_contact', 'unknown', 'suspected_spam', 'blocked'];
const COMM_COLUMNS = 'id,family_id,member_id,comm_type,direction,from_number,to_number,body,from_name,contact_id,trust_level_at_time,routing_mode_used,routing_rule_id,ai_decision_reason,scam_detected,scam_type,scam_confidence,status,twilio_sms_sid';
type SavedSms = {
  id: string; family_id: string; member_id: string; comm_type: string; direction: string; from_number: string | null; to_number: string; body: string;
  from_name: string | null; contact_id: string | null; trust_level_at_time: string | null; routing_mode_used: string | null;
  routing_rule_id: string | null; ai_decision_reason: string | null; scam_detected: boolean; scam_type: string | null;
  scam_confidence: number | null; status: string; twilio_sms_sid: string;
};
const validId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const PENDING_DECISION = {
  status: 'screening', contact_id: null, from_name: null, trust_level_at_time: null, routing_mode_used: null,
  routing_rule_id: null, ai_decision_reason: null, scam_detected: false, scam_type: null, scam_confidence: null,
} as const;
type SmsDecision = Pick<SavedSms, keyof typeof PENDING_DECISION>;
const DECISION_COLUMNS = Object.keys(PENDING_DECISION) as Array<keyof SmsDecision>;
const sameDecision = (row: SavedSms, decision: SmsDecision): boolean => DECISION_COLUMNS.every(key => row[key] === decision[key]);
const pendingDecision = (row: SavedSms): boolean => sameDecision(row, PENDING_DECISION);
const observedDecision = (row: SavedSms): boolean => ['received', 'screening', 'handled', 'escalated', 'blocked', 'missed', 'failed'].includes(row.status)
  && (row.routing_mode_used === null || typeof row.routing_mode_used === 'string' && ROUTING_MODES.includes(row.routing_mode_used))
  && (row.trust_level_at_time === null || typeof row.trust_level_at_time === 'string' && TRUST_LEVELS.includes(row.trust_level_at_time))
  && (row.ai_decision_reason === null || typeof row.ai_decision_reason === 'string') && typeof row.scam_detected === 'boolean'
  && (row.scam_confidence === null || Number.isInteger(row.scam_confidence) && row.scam_confidence >= 0 && row.scam_confidence <= 100)
  && (row.routing_rule_id === null || validId(row.routing_rule_id)) && (row.scam_type === null || typeof row.scam_type === 'string')
  && (row.from_name === null || typeof row.from_name === 'string') && (row.contact_id === null || validId(row.contact_id));
function unavailable(): never { throw new Error('Guardian SMS processing unavailable'); }
// The eight guardian_* tables are declared in database.types.ts, so these reads
// go through the generated types rather than a hand-rolled cast layer. The name
// is constrained to the generated table list, so a typo is a compile error.
type GuardianTable = Extract<keyof Database['public']['Tables'], `guardian_${string}`>;
const table = (client: Client, name: GuardianTable) => client.from(name) as ReturnType<Client['from']>;
function resultEnvelope(raw: unknown): { data: unknown; error: unknown; count: unknown } {
  if (!raw || typeof raw !== 'object' || !('data' in raw) || !('error' in raw) || !('count' in raw)) return unavailable();
  return { data: raw.data, error: raw.error, count: raw.count };
}

async function destination(client: Client, to: string, signal: AbortSignal): Promise<Destination | null> {
  const result = resultEnvelope(await smsStep(signal, current => table(client, 'guardian_member_profiles')
    .select('id,family_id,member_id,guardian_phone,is_active', { count: 'exact' }).eq('guardian_phone', to)
    .eq('is_active', true).limit(2).retry(false).abortSignal(current)));
  if (result.error || !Array.isArray(result.data) || result.count !== result.data.length || result.data.length > 1) return unavailable();
  const row = result.data[0] as unknown as Destination | undefined;
  if (!row) return null;
  if (!validId(row.id) || !validId(row.family_id) || !validId(row.member_id) || row.guardian_phone !== to || row.is_active !== true) return unavailable();
  return row;
}
async function ownsDestination(client: Client, input: GuardianSmsReceiptInput, signal: AbortSignal): Promise<void> {
  const target = await destination(client, input.to, signal);
  if (!target || target.family_id !== input.familyId || target.member_id !== input.memberId) return unavailable();
  const member = await smsStep(signal, current => client.from('family_members').select('id,family_id,is_active', { count: 'exact' })
    .eq('id', input.memberId).eq('family_id', input.familyId).eq('is_active', true).limit(2).retry(false).abortSignal(current));
  if (member.error || !Array.isArray(member.data) || member.count !== 1 || member.data.length !== 1
    || member.data[0].id !== input.memberId || member.data[0].family_id !== input.familyId || member.data[0].is_active !== true) return unavailable();
}
const MEMBER_ROLES: readonly MemberRole[] = ['parent', 'adult', 'teen', 'child', 'caregiver', 'guest'];
/** How many active members one family may have before routing refuses to reason about it. Fails closed past this. */
const MAX_ROUTING_MEMBERS = 50;
const validUserId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 64
  && !/[\x00-\x1f\x7f]/.test(value);

/**
 * Who this text may be told to, read once when the lane decides and then
 * frozen in the receipt: the member's role and login, the family's active
 * parents (and adults, the stand-ins when no parent has a login), and the two
 * profile settings. Every read is bounded, counted and checked; a read that
 * fails or does not check out is `unavailable` (the delivery is retried), never
 * "no parents", which would hide a minor's text from everyone.
 */
async function readRoutingContext(client: Client, input: GuardianSmsReceiptInput, signal: AbortSignal): Promise<SmsRoutingContext> {
  const [members, profiles] = await Promise.all([
    smsStep(signal, current => client.from('family_members').select('id,family_id,user_id,role,display_name,is_active', { count: 'exact' })
      .eq('family_id', input.familyId).eq('is_active', true).limit(MAX_ROUTING_MEMBERS + 1).retry(false).abortSignal(current)),
    // `*`, as the pipeline reads the profile: on a database the 20261218160000
    // migration has not reached, the two settings are absent and read as their
    // defaults (known contacts reach directly on; unknown senders to a teen off).
    smsStep(signal, current => table(client, 'guardian_member_profiles').select('*', { count: 'exact' })
      .eq('family_id', input.familyId).eq('member_id', input.memberId).eq('is_active', true).limit(2).retry(false).abortSignal(current)),
  ]);
  const read = resultEnvelope(members);
  if (read.error || !Array.isArray(read.data) || read.count !== read.data.length || read.data.length > MAX_ROUTING_MEMBERS) return unavailable();
  const rows = read.data as Array<Record<string, unknown>>;
  if (rows.some(row => !row || typeof row !== 'object' || !validId(row.id) || row.family_id !== input.familyId || row.is_active !== true
    || !MEMBER_ROLES.includes(row.role as MemberRole) || (row.user_id !== null && !validUserId(row.user_id)))
    || new Set(rows.map(row => row.id)).size !== rows.length) return unavailable();
  const member = rows.filter(row => row.id === input.memberId);
  if (member.length !== 1) return unavailable();
  const people = (role: MemberRole): SmsRoutingPerson[] => rows
    .filter(row => row.role === role && row.id !== input.memberId && row.user_id !== null)
    .map(row => ({ memberId: row.id as string, userId: row.user_id as string }))
    .sort((a, b) => (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0))
    .slice(0, MAX_ROUTING_GUARDIANS);
  const profile = resultEnvelope(profiles);
  if (profile.error || !Array.isArray(profile.data) || profile.count !== 1 || profile.data.length !== 1) return unavailable();
  const settings = profile.data[0] as Record<string, unknown>;
  const setting = (key: string, fallback: boolean): boolean => {
    const value = settings[key];
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') return unavailable();
    return value;
  };
  if (settings.family_id !== input.familyId || settings.member_id !== input.memberId || settings.is_active !== true) return unavailable();
  return {
    stage: memberStage(member[0].role as MemberRole), memberId: input.memberId,
    memberUserId: member[0].user_id as string | null, memberName: routingMemberName(member[0].display_name),
    parents: people('parent'), adults: people('adult'),
    knownReachDirectly: setting('known_contacts_reach_directly', true),
    teenUnknownMayConnect: setting('teen_unknown_callers_may_connect', false),
  };
}

async function ownsLease(client: Client, lease: GuardianSmsLease, signal: AbortSignal): Promise<void> {
  const result = await smsStep(signal, current => client.from('guardian_callback_events')
    .select('event_id,callback_type,status,error,processed_at', { count: 'exact' }).eq('event_id', lease.eventId)
    .limit(2).retry(false).abortSignal(current));
  if (result.error || !Array.isArray(result.data) || result.data.length !== 1 || result.count !== 1) return unavailable();
  const row = result.data[0];
  if (row.event_id !== lease.eventId || row.callback_type !== 'inbound_sms' || row.status !== 'processing'
    || row.error !== `sms-lease:${lease.token}` || row.processed_at !== null) return unavailable();
}
async function readSaved(client: Client, input: GuardianSmsReceiptInput, signal: AbortSignal): Promise<SavedSms | null> {
  const result = resultEnvelope(await smsStep(signal, current => table(client, 'guardian_communications').select(COMM_COLUMNS, { count: 'exact' })
    .eq('twilio_sms_sid', input.smsSid).limit(2).retry(false).abortSignal(current)));
  if (result.error || !Array.isArray(result.data) || result.count !== result.data.length || result.data.length > 1) return unavailable();
  if (!result.data.length) return null;
  const row = result.data[0] as unknown as SavedSms;
  if (!validId(row.id) || row.family_id !== input.familyId || row.member_id !== input.memberId || row.to_number !== input.to
    || row.from_number !== input.from || row.body !== input.body || row.twilio_sms_sid !== input.smsSid
    || row.comm_type !== 'sms_inbound' || row.direction !== 'inbound' || !observedDecision(row)) return unavailable();
  return row;
}
async function retain(client: Client, input: GuardianSmsReceiptInput, id: string, signal: AbortSignal): Promise<SavedSms> {
  try {
    await smsStep(signal, current => table(client, 'guardian_communications').insert({
      id, family_id: input.familyId, member_id: input.memberId, comm_type: 'sms_inbound', direction: 'inbound',
      from_number: input.from, to_number: input.to, body: input.body, twilio_sms_sid: input.smsSid, ...PENDING_DECISION,
    }).select('id').retry(false).abortSignal(current));
  } catch { /* Reconcile lost retention responses through the exact signed SID. */ }
  const row = await readSaved(client, input, signal);
  if (!row || row.id !== id || !pendingDecision(row)) return unavailable();
  return row;
}

type InboundCap = { sender: boolean; family: boolean; unreadable: boolean };
const UNDER_CAP: InboundCap = { sender: false, family: false, unreadable: false };
/** A count that could not be read: the model call is withheld, the delivery is not. */
const UNREADABLE_CAP: InboundCap = { sender: false, family: false, unreadable: true };

/**
 * Whether this sender, and whether this family, is past its rolling inbound
 * cap. The count includes the message being processed (it was retained
 * first). A count that cannot be read used to read as zero — under the cap —
 * which bought the model call exactly when the database was slow or refusing,
 * so the cap was a cap only while the count worked. It now reads as
 * unreadable: the model call is withheld (the pattern detector decides alone)
 * and nothing else changes — the message is still recorded and, unless the
 * pipeline said otherwise, still announced.
 */
async function overInboundCap(client: Client, input: GuardianSmsReceiptInput, signal: AbortSignal): Promise<InboundCap> {
  // The last hour, and nothing dated after now. Only the provider webhooks
  // write this table (service role, started_at defaulting to now()), but 0453
  // still lets a parent or an adult insert a record with any started_at, and a
  // record dated in the future counted in every window until that date: a
  // family cap's worth dated 2100 held every routine text to the family,
  // unannounced, for good. "Now" with the clock-skew allowance: the message's
  // own record was dated by the database's clock, which may run ahead of this
  // host's (GUARDIAN_INBOUND_CLOCK_SKEW_MS).
  const nowMs = Date.now();
  const since = new Date(nowMs - GUARDIAN_INBOUND_WINDOW_MS).toISOString();
  const until = new Date(nowMs + GUARDIAN_INBOUND_CLOCK_SKEW_MS).toISOString();
  const count = async (sender: boolean): Promise<number | null> => {
    try {
      const result = resultEnvelope(await smsStep(signal, current => {
        let query = table(client, 'guardian_communications').select('id', { count: 'exact', head: true })
          .eq('family_id', input.familyId).eq('comm_type', 'sms_inbound').gte('started_at', since).lte('started_at', until);
        if (sender) query = input.from === null ? query.is('from_number', null) : query.eq('from_number', input.from);
        return query.retry(false).abortSignal(current);
      }));
      return !result.error && typeof result.count === 'number' ? result.count : null;
    } catch { return null; }
  };
  const [fromSender, forFamily] = await Promise.all([count(true), count(false)]);
  if (fromSender === null || forFamily === null) return UNREADABLE_CAP;
  return { sender: fromSender > GUARDIAN_INBOUND_SENDER_CAP, family: forFamily > GUARDIAN_INBOUND_FAMILY_CAP, unreadable: false };
}

async function processOwned(client: Client, input: GuardianSmsReceiptInput, lease: GuardianSmsLease,
  trusted: GuardianSmsReceipt | null, allowCapture: boolean, signal: AbortSignal): Promise<GuardianSmsProcessingResult> {
  await ownsDestination(client, input, signal);
  let comm = await readSaved(client, input, signal);
  let receipt = trusted;
  if (!receipt) {
    if (!allowCapture) return unavailable();
    try { receipt = await readGuardianSmsReceipt(client, input, { signal }); }
    catch {
      if (!comm) { await ownsLease(client, lease, signal); await retain(client, input, randomUUID(), signal); }
      return unavailable();
    }
  }
  if (receipt?.phase === 'completed') {
    if (!comm || comm.id !== receipt.communicationId || !receipt.decision || !sameDecision(comm, receipt.decision)) return unavailable();
    await ownsDestination(client, input, signal);
    await ownsLease(client, lease, signal);
    if (!await finishGuardianSms(client, lease, signal)) return 'unavailable';
    await ownsDestination(client, input, signal);
    await markGuardianSmsCompleted(client, receipt, { signal });
    return 'completed';
  }
  if (!comm) {
    await ownsLease(client, lease, signal);
    comm = await retain(client, input, receipt?.communicationId ?? randomUUID(), signal);
  }
  if (!receipt) {
    await ownsLease(client, lease, signal);
    receipt = await captureGuardianSmsReceipt(client, input, comm.id, { signal });
  }
  if (receipt.communicationId !== comm.id) return unavailable();
  const fence = async () => {
    signal.throwIfAborted();
    await ownsDestination(client, input, signal);
    await ownsLease(client, lease, signal);
  };
  if (!receipt.decision) {
    await fence();
    const decision = await smsStep(signal, () => runDecisionPipeline(client, {
      callerPhone: input.from, callerName: null, familyId: input.familyId, memberId: input.memberId, initialTranscript: input.body,
    }));
    await fence();
    // Who this text may be told to, read before any model call: whether the
    // classifier is worth asking depends on it.
    const routingContext = await readRoutingContext(client, input, signal);
    await fence();
    // No model call where the answer cannot change anything: the family has
    // already blocked this sender, or the pattern detector is already sure.
    // And none past the rolling cap, which is what kept a blocked or spamming
    // sender from buying one LLM request per text.
    const settled = decision.routingMode === 'blocked' || (decision.scamDetected === true && decision.spamScore >= 80);
    const cap = settled ? UNDER_CAP : await overInboundCap(client, input, signal);
    // Past either cap — or with a cap that could not be read — the pattern
    // detector decides alone, whoever is texting: that is the bound on model
    // spend. But only a sender the family has not vouched for is HELD. A
    // contact at a ring-through trust level (immediate family, close family,
    // trusted friend) is who the Guardian number exists to let through, and
    // their eleventh text in an hour is still a text from them. The family-wide
    // flood cap holds for everyone; an unreadable count holds nobody.
    const modelCapped = cap.sender || cap.family || cap.unreadable;
    const throttled = cap.family || (cap.sender && !shouldRingImmediately(decision.trustLevel));
    // What the text is about matters only for a teen or a child the bot
    // screens (a school or doctor's text goes to a parent). That classifier
    // call sits under exactly the same conditions as the scam call (never for a
    // settled sender, never past or without a readable cap) and never for an
    // emergency, which is escalated whatever it says; it runs beside the scam
    // call, not after it. Without an answer (not asked, no key, failed, slow)
    // the screen fails safe: a minor's unknown sender is kept and parents told.
    const classify = !settled && !modelCapped && decision.shouldEscalate !== true && TRUST_LEVELS.includes(decision.trustLevel)
      && needsClassification({ stage: routingContext.stage, trust: decision.trustLevel, knownReachDirectly: routingContext.knownReachDirectly });
    const [scam, classification] = await Promise.all([
      settled || modelCapped
        ? { isScam: decision.scamDetected === true, scamType: decision.scamType ?? null,
          confidence: decision.scamDetected === true && Number.isFinite(decision.spamScore) ? Math.min(100, Math.max(0, decision.spamScore)) : 0 }
        : smsStep(signal, current => detectScamWithAI(input.body, input.from, `Family ID: ${input.familyId}`, current), 15_000),
      classify
        ? smsStep(signal, current => classifyInboundMessageWithAI({ channel: 'text', from: input.from, body: input.body, stage: routingContext.stage }, current), 15_000)
          .catch((): MessageClassification | null => { signal.throwIfAborted(); return null; })
        : null,
    ]);
    if (!ROUTING_MODES.includes(decision.routingMode) || !TRUST_LEVELS.includes(decision.trustLevel)
      || (decision.contactId !== null && !validId(decision.contactId)) || (decision.ruleId !== null && !validId(decision.ruleId))
      || (decision.contactName !== null && typeof decision.contactName !== 'string') || typeof decision.reason !== 'string'
      || typeof scam.isScam !== 'boolean' || typeof scam.confidence !== 'number' || !Number.isFinite(scam.confidence)
      || scam.confidence < 0 || scam.confidence > 100 || (scam.scamType !== null && typeof scam.scamType !== 'string')) return unavailable();
    const confidence = Math.floor(scam.confidence);
    const preliminary: GuardianSmsDecision = {
      contact_id: decision.contactId, from_name: decision.contactName, trust_level_at_time: decision.trustLevel,
      routing_mode_used: decision.routingMode, routing_rule_id: decision.ruleId,
      // A routine message past the cap is held as `blocked`, and the record
      // says why: that is what keeps the family unpinged on a flood, and the
      // one durable answer a retried delivery (which cannot recount the window)
      // completes against.
      ai_decision_reason: throttled ? `${decision.reason} ${GUARDIAN_INBOUND_CAP_REASON}` : decision.reason,
      scam_detected: scam.isScam, scam_type: scam.scamType, scam_confidence: confidence,
      // An emergency from a sender the family has not blocked is never
      // discarded on a scam score: a real "help me" can read like a scam.
      status: decision.shouldEscalate === true ? 'escalated' : (scam.isScam && confidence >= 80) || throttled ? 'blocked' : 'received',
    };
    // Who is told, decided once and frozen with the decision (version 2), so
    // a retry or the recovery job writes and verifies the same rows.
    const plan = planGuardianSmsRouting({ decision: preliminary, from: input.from, body: input.body, context: routingContext, classification });
    const fields: GuardianSmsDecision = plan.stoppedAsScam
      ? { ...preliminary, status: plan.status, ai_decision_reason: `${preliminary.ai_decision_reason} Held as a likely scam.` }
      : preliminary;
    if (plan.unreachable) {
      console.error('[guardian-sms] nobody the routing rules allow has a login to be told of this text; it stays in the Guardian log', {
        familyId: input.familyId, communicationId: receipt.communicationId, handoff: plan.handoff,
      });
    }
    await fence();
    receipt = await saveGuardianSmsDecision(client, receipt, fields, { signal, routing: {
      seed: randomUUID(), stage: routingContext.stage, memberUserId: routingContext.memberUserId, memberName: routingContext.memberName,
      parents: routingContext.parents, adults: routingContext.adults, knownContact: plan.knownContact,
      knownReachDirectly: routingContext.knownReachDirectly, teenUnknownMayConnect: routingContext.teenUnknownMayConnect,
      classification, handoff: plan.handoff, deliveries: plan.deliveries,
    } });
  }
  const fields = receipt.decision;
  if (!fields) return unavailable();
  if (!sameDecision(comm, fields)) {
    const observed = comm;
    const size = DECISION_COLUMNS.reduce((total, key) => total + (typeof observed[key] === 'string' ? encodeURIComponent(observed[key] as string).length : 0), 0);
    if (size > MAX_DECISION_FILTER_CHARS) return unavailable();
    await fence();
    try {
      await smsStep(signal, current => {
        let update = table(client, 'guardian_communications').update(fields)
          .eq('id', observed.id).eq('family_id', input.familyId).eq('member_id', input.memberId).eq('twilio_sms_sid', input.smsSid)
          .eq('comm_type', 'sms_inbound').eq('direction', 'inbound').eq('to_number', input.to);
        for (const key of DECISION_COLUMNS) update = observed[key] === null ? update.is(key, null) : update.eq(key, observed[key]);
        update = input.from === null ? update.is('from_number', null) : update.eq('from_number', input.from);
        return update.select('id').retry(false).abortSignal(current);
      });
    } catch { /* Exact readback reconciles a lost decision response. */ }
  }
  const exactDecision = async () => {
    const saved = await readSaved(client, input, signal);
    if (!saved || saved.id !== receipt.communicationId || !sameDecision(saved, fields)) return unavailable();
    return saved;
  };
  comm = await exactDecision();
  if (comm.contact_id) {
    try {
      await fence();
      await smsStep(signal, current => table(client, 'guardian_contacts').update({ last_contact_at: new Date().toISOString() })
        .eq('family_id', input.familyId).eq('id', comm!.contact_id!).retry(false).abortSignal(current));
    } catch { /* Optional contact recency cannot establish message completion. */ }
  }
  const emergency = fields.status === 'escalated';
  const blocked = !emergency && (fields.status === 'blocked' || fields.routing_mode_used === 'blocked' || fields.scam_detected && fields.scam_confidence >= 80);
  // Exactly the rows the saved decision owes: a version 1 receipt's one
  // family-wide notice (none when blocked), or a version 2 receipt's frozen
  // routing (the member, a parent, or a minor's parents told of a stopped scam).
  const deliveries = guardianSmsDeliveries(receipt);
  if (deliveries.length) {
    const scope = await smsStep(signal, current => guardianSmsScope(client, input.familyId, current));
    if (!scope || scope.familyId !== input.familyId) return unavailable();
    for (const delivery of deliveries) {
      await fence();
      if (delivery.userId !== null && (delivery.memberId === null || !validId(delivery.memberId))) return unavailable();
      const notified = await smsStep(signal, current => notifyGuardianSms(scope, {
        recipients: delivery.userId === null ? 'family' : [delivery.memberId as string], type: 'system', title: delivery.title,
        body: delivery.body, relatedType: 'guardian_communications', relatedId: receipt.communicationId, once: true,
        // Quiet hours hold a routine text until morning; they must not hold an
        // emergency. Every row of an escalated text is urgent (delivery.urgent
        // says the same), and no row of any other text is.
        ...(emergency ? { urgent: true } : {}),
      }, {
        receiptId: receipt.id, signal: current, beforeWrite: async () => { await fence(); await exactDecision(); },
        ...(receipt.version === 2 ? { notificationId: delivery.id } : {}),
        ...(delivery.userId === null ? {} : { userId: delivery.userId }),
      }), 15_000);
      if (!notified.ok || !Number.isInteger(notified.data.created) || !Number.isInteger(notified.data.duplicates)
        || notified.data.created < 0 || notified.data.duplicates < 0 || notified.data.created + notified.data.duplicates !== 1
        || !Array.isArray(notified.data.ids) || notified.data.ids.length !== notified.data.created || !notified.data.ids.every(validId)) return unavailable();
    }
  }
  if (!blocked) {
    // Preserve the existing optional suggestion for repeated unknown callers.
    if (fields.trust_level_at_time === 'unknown' && input.from) {
      try {
        const count = resultEnvelope(await smsStep(signal, current => table(client, 'guardian_communications').select('*', { count: 'exact', head: true })
          .eq('family_id', input.familyId).eq('from_number', input.from!).retry(false).abortSignal(current)));
        if (!count.error && typeof count.count === 'number' && count.count >= 3) {
          const messageCount = count.count;
          // Keyed on THIS sender: any one update_trust row used to stop every
          // other repeat sender from ever being suggested (and two of them made
          // maybeSingle fail). A dismissed suggestion for this sender is
          // remembered for the same window the learning run looks back over.
          const remembered = new Date(Date.now() - SUGGESTION_MEMORY_MS).toISOString();
          const unsuggested = async (parent: AbortSignal) => {
            const existing = resultEnvelope(await smsStep(parent, current => table(client, 'guardian_suggestions').select('id')
              .eq('family_id', input.familyId).eq('suggestion_type', 'update_trust').eq('evidence->>phone', input.from!)
              .or(`status.eq.pending,created_at.gte.${remembered}`).limit(1).retry(false).abortSignal(current)));
            return !existing.error && Array.isArray(existing.data) && existing.data.length === 0;
          };
          // The learning run files this same suggestion (trust:<phone>:known_contact),
          // and both dedupe by reading and then inserting. So the read that
          // decides is taken again under the family's learning lease
          // (lib/guardian/learning-lease.ts): a text inside a learning run's
          // read-to-insert span, or two texts from this sender at once, no longer
          // both insert, and the one that finds the lease held leaves it to the
          // holder or to the sender's next text. The first read keeps a sender
          // who is already suggested from taking the lease on every text; the
          // leased steps stop with the lease's own deadline, not after it.
          if (await unsuggested(signal)) {
            await smsStep(signal, leased => runUnderLearningLease(client, input.familyId, async () => {
              if (!await unsuggested(leased)) return;
              await fence();
              await exactDecision();
              const filed = resultEnvelope(await smsStep(leased, current => table(client, 'guardian_suggestions').insert({
                family_id: input.familyId, suggestion_type: 'update_trust', title: `Add ${formatPhone(input.from)} to your contacts?`,
                reasoning: `${formatPhone(input.from)} has contacted you ${messageCount + 1} times but isn't in your trust graph. Adding them would let you customize how Bubaly handles their messages.`,
                evidence: { phone: input.from, message_count: messageCount }, proposed_trust_level: 'known_contact',
              }).select('id').retry(false).abortSignal(current)));
              // 23505 is the pending suggestion's unique key (the owner's index)
              // refusing a second copy: it is already suggested, not a failure.
              // Anything else is said; neither one decides the message.
              const code = (filed.error as { code?: unknown } | null)?.code;
              if (filed.error ? code !== '23505' : !Array.isArray(filed.data) || filed.data.length !== 1) {
                console.error('[guardian-sms] the "add to contacts?" suggestion was not filed', { familyId: input.familyId, code: code ?? null });
              }
            }), 15_000);
          }
        }
      } catch { /* Optional suggestions never establish receipt or completion. */ }
    }
  }
  if (emergency) {
    // Text and call the managers. Keyed on the communication, so a retried
    // delivery is answered by the escalation's own claim instead of alarming
    // twice. The step's signal goes in with it, so the fan-out stops at the
    // step's deadline instead of running on detached. The description is cut
    // to what the retry sweep reads back: it names the contact, whose name
    // nothing bounds, and a record with a longer one could not be rebuilt, so
    // an emergency that reached nobody at first — completed here, its retry
    // left to the sweep — was never sent.
    await fence();
    const escalation = await smsStep(signal, current => escalateGuardianEmergency(client, {
      familyId: input.familyId, commId: receipt.communicationId, escalationType: 'urgent_personal', severity: 'critical',
      description: guardianEscalationDescription(`Emergency text from ${fields.from_name ?? formatPhone(input.from)}: "${input.body.slice(0, 300)}"`),
      ...(input.from ? { callerNumber: input.from.slice(0, 64) } : {}),
    }, { signal: current }), ESCALATION_MS);
    // A storage failure before anything was sent, one cut off before anyone
    // was confirmed reached, and one that reached nobody AND could not be
    // recorded all ask for a retry the same way: the lease is released as
    // `error`, the route answers 503, and the receipt stays `decided`, so
    // Twilio's redelivery or the recovery cron re-runs this step. That is the
    // lane's own retry, for storage, and it has no deadline of its own.
    //
    // An escalation that reached nobody but IS on record is not that. It
    // completes here, and the retry sweep on the recovery cron (lib/guardian/
    // escalation-retry.ts) re-attempts it from its record until a manager is
    // reached, the escalation is acknowledged, or its window passes. Answering
    // 503 for it instead made the whole lane re-run on every recovery tick with
    // no end — the sweep is bounded, the receipt drain is not — and when the
    // cause was permanent (no manager with a phone on file) the recovery cron
    // was red for as long. That case is now `unreachable`, which nothing
    // retries: nobody could be told, and a retry would find the same. The
    // escalation's own claim and stable ids keep every retry from texting
    // twice; an alert that DID reach someone is `delivered`, never retried, and
    // `record_failed` means the alerts went out and only the record did not.
    if (escalation.kind === 'claim_unavailable' || escalation.kind === 'read_failed' || escalation.kind === 'interrupted') return unavailable();
    if (escalation.kind === 'undelivered' && !escalation.recorded) return unavailable();
    if (escalation.kind === 'undelivered') {
      console.error('[guardian-sms] emergency escalation reached no manager; left for the retry sweep', { familyId: input.familyId, communicationId: receipt.communicationId });
    } else if (escalation.kind === 'unreachable') {
      console.error('[guardian-sms] emergency escalation had nobody to text or call; recorded with nobody reached', { familyId: input.familyId, communicationId: receipt.communicationId });
    } else if (escalation.kind === 'record_failed') {
      console.error('[guardian-sms] emergency escalation went out but could not be recorded', { familyId: input.familyId, communicationId: receipt.communicationId });
    }
  }
  await fence();
  await exactDecision();
  if (!await finishGuardianSms(client, lease, signal)) return 'unavailable';
  await ownsDestination(client, input, signal);
  await markGuardianSmsCompleted(client, receipt, { signal });
  return 'completed';
}

/** Called only by the route after its real signature and payload checks. */
export async function receiveGuardianSms(client: Client, signed: SignedInput, options: Options = {}): Promise<GuardianSmsProcessingResult | 'invalid'> {
  return smsStep(options.signal, async signal => {
    let lease: GuardianSmsLease | undefined;
    try {
      const claim = await claimGuardianSms(client, signed.smsSid, signal);
      if (claim.kind === 'busy' || claim.kind === 'invalid' || claim.kind === 'unavailable') return claim.kind;
      if (claim.kind === 'claimed') lease = claim.lease;
      const target = await destination(client, signed.to, signal);
      if (!target) {
        // An unavailable former destination must not poison an authenticated
        // pending receipt by declaring its callback processed without effects.
        if (await readGuardianSmsReceiptById(client, guardianSmsReceiptId(signed.smsSid), { signal })) return unavailable();
        if (lease && !await finishGuardianSms(client, lease, signal)) return 'unavailable';
        return 'completed';
      }
      const input = { ...signed, familyId: target.family_id, memberId: target.member_id };
      if (!lease) {
        await ownsDestination(client, input, signal);
        const receipt = await readGuardianSmsReceipt(client, input, { signal });
        if (!receipt) return 'unavailable';
        await markGuardianSmsCompleted(client, receipt, { signal });
        return 'completed';
      }
      return await processOwned(client, input, lease, null, true, signal);
    } catch {
      if (lease && !signal.aborted) await releaseGuardianSms(client, lease, signal);
      return 'unavailable';
    }
  }, TOTAL_MS).catch(() => 'unavailable');
}

/** Recovery starts exclusively from service-authored input, never raw messages. */
export async function resumeGuardianSms(client: Client, receiptId: string, options: Options = {}): Promise<GuardianSmsProcessingResult> {
  return smsStep(options.signal, async signal => {
    let lease: GuardianSmsLease | undefined;
    try {
      const receipt = await readGuardianSmsReceiptById(client, receiptId, { signal });
      if (!receipt) return 'unavailable';
      await ownsDestination(client, receipt.input, signal);
      const claim = await claimGuardianSms(client, receipt.input.smsSid, signal);
      if (claim.kind === 'busy') return 'busy';
      if (claim.kind === 'invalid' || claim.kind === 'unavailable') return 'unavailable';
      if (claim.kind === 'processed') {
        await markGuardianSmsCompleted(client, receipt, { signal });
        return 'completed';
      }
      if (claim.kind !== 'claimed') return 'unavailable';
      lease = claim.lease;
      return await processOwned(client, receipt.input, lease, receipt, false, signal);
    } catch {
      if (lease && !signal.aborted) await releaseGuardianSms(client, lease, signal);
      return 'unavailable';
    }
  }, TOTAL_MS).catch(() => 'unavailable');
}
