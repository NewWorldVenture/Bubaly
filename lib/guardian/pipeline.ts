// lib/guardian/pipeline.ts — Communication Decision Pipeline.
// Orchestrates: ID → Trust → Risk → Intent → Urgency → Context → Rules → AI Decision → Action

import type { GuardianRoutingMode } from '@/lib/database.types';
import type { TrustLevel } from './trust';
import { TRUST_LEVELS, explainTrustDecision } from './trust';
import { evaluateRules, buildRuleContext, type GuardianRule } from './rules';
import { detectScamFromText, type ScamType } from './scam';
import { applySeasonalBoost } from './seasonal';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isValidTimezone } from '@/lib/time/zoned';

// Same reason as TrustLevel: `guardian_routing_mode` is a Postgres enum, and a
// second hand-written copy of it is a copy that can disagree.
export type RoutingMode = GuardianRoutingMode;

/** Catalogue KEYS, not copy — resolved by the component that has a reader. */
export const ROUTING_MODE_LABEL_KEYS: Record<RoutingMode, string> = {
  immediate_ring: 'guardian.routeImmediateRing',
  immediate_ai_summary: 'guardian.routeImmediateAiSummary',
  ai_handle_first: 'guardian.routeAiHandleFirst',
  voicemail_first: 'guardian.routeVoicemailFirst',
  silent_handling: 'guardian.routeSilentHandling',
  blocked: 'guardian.routeBlocked',
};

export const ROUTING_MODE_DESCRIPTION_KEYS: Record<RoutingMode, string> = {
  immediate_ring: 'guardian.routeImmediateRingDescription',
  immediate_ai_summary: 'guardian.routeImmediateAiSummaryDescription',
  ai_handle_first: 'guardian.routeAiHandleFirstDescription',
  voicemail_first: 'guardian.routeVoicemailFirstDescription',
  silent_handling: 'guardian.routeSilentHandlingDescription',
  blocked: 'guardian.routeBlockedDescription',
};

export type PipelineInput = {
  callerPhone: string | null;
  callerName: string | null;   // from caller ID / SIP header
  familyId: string;
  memberId: string | null;     // which family member the call is for
  callSid?: string;            // Twilio call SID
  initialTranscript?: string;  // first words detected (if speech-to-text available)
};

export type PipelineResult = {
  routingMode: RoutingMode;
  trustLevel: TrustLevel;
  contactId: string | null;
  contactName: string | null;
  spamScore: number;
  scamDetected: boolean;
  scamType: string | null;
  ruleId: string | null;
  reason: string;              // explainable AI string
  /**
   * True when an emergency was detected from a sender the family has NOT
   * blocked. Callers escalate to the managers (SMS + call) and bypass quiet
   * hours on it. A blocked sender never sets it: the family's block wins.
   */
  shouldEscalate: boolean;
  /** Emergency keywords matched, whoever sent them — recorded for parent review only. */
  emergencyKeywords: boolean;
  memberProfile: MemberProfile | null;
};

export type MemberProfile = {
  id: string;
  member_id: string;
  ai_persona_name: string;
  ai_greeting_template: string | null;
  current_context: string;
  guardian_phone: string | null;
  default_mode_immediate: RoutingMode;
  default_mode_close: RoutingMode;
  default_mode_trusted: RoutingMode;
  default_mode_known: RoutingMode;
  default_mode_unknown: RoutingMode;
  default_mode_suspected_spam: RoutingMode;
  default_mode_blocked: RoutingMode;
  context_overrides: Record<string, RoutingMode>;
  voicemail_greeting: string | null;
  /** 01370: "always ring through regardless of mode" on an emergency. NOT NULL DEFAULT true. */
  emergency_always_ring?: boolean;
  /**
   * 20261218160000: the member's own choice, default true. Off means the bot
   * answers first for everyone, known contacts included, like a personal
   * assistant. Absent on rows read before that migration: treated as on.
   */
  known_contacts_reach_directly?: boolean;
};

export class GuardianPolicyUnavailableError extends Error {
  constructor(public readonly stage: 'contact' | 'profile' | 'rules' | 'timezone') {
    super('Guardian routing policy unavailable');
    this.name = 'GuardianPolicyUnavailableError';
  }
}

type PolicyStage = GuardianPolicyUnavailableError['stage'];
type Contact = { id: string; name: string | null; trust_level: TrustLevel; spam_score: number };
const POLICY_READ_MS = 5000;
const MAX_RULES = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTEXTS = ['normal', 'driving', 'meeting', 'sleeping', 'vacation', 'do_not_disturb'];
const validId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const nullableString = (value: unknown): value is string | null => value === null || typeof value === 'string';
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const routing = (value: unknown): value is RoutingMode => typeof value === 'string' && Object.hasOwn(ROUTING_MODE_LABEL_KEYS, value);
const trust = (value: unknown): value is TrustLevel => typeof value === 'string' && TRUST_LEVELS.includes(value as TrustLevel);
const nullableArray = (value: unknown, valid: (item: unknown) => boolean): boolean => value === null || Array.isArray(value) && value.every(valid);
const clockTime = (value: unknown): boolean => value === null || typeof value === 'string'
  && /^(?:(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?|24:00(?::00(?:\.0{1,6})?)?)$/.test(value);

/** Abort the transport and settle even if a custom fetch ignores cancellation. */
async function policyRows(
  stage: PolicyStage,
  signal: AbortSignal,
  maxRows: number,
  run: () => PromiseLike<{ data: unknown; error: unknown; count: number | null }>,
): Promise<Record<string, unknown>[]> {
  let abort: () => void = () => {};
  try {
    if (signal.aborted) throw new GuardianPolicyUnavailableError(stage);
    const interrupted = new Promise<never>((_resolve, reject) => {
      abort = () => reject(new GuardianPolicyUnavailableError(stage));
      signal.addEventListener('abort', abort, { once: true });
    });
    const result = await Promise.race([Promise.resolve().then(run), interrupted]);
    if (signal.aborted || result.error || !Array.isArray(result.data) || !Number.isInteger(result.count)
      || result.count !== result.data.length || result.data.length > maxRows || !result.data.every(record)) {
      throw new GuardianPolicyUnavailableError(stage);
    }
    return result.data;
  } catch {
    // Do not expose database errors or caller content in callback responses/logs.
    throw new GuardianPolicyUnavailableError(stage);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

/** Look up a contact in the family trust graph by phone number. */
async function lookupContact(
  supabase: SupabaseClient,
  familyId: string,
  phone: string | null,
  signal: AbortSignal,
): Promise<Contact | null> {
  if (!phone) return null;
  const data = await policyRows('contact', signal, 1, () => supabase
    .from('guardian_contacts')
    .select('id, family_id, phone, name, trust_level, spam_score', { count: 'exact' })
    .eq('family_id', familyId)
    .eq('phone', phone)
    .limit(2).abortSignal(signal).retry(false));
  if (!data.length) return null;
  const row = data[0];
  if (!validId(row.id) || row.family_id !== familyId || row.phone !== phone || !nullableString(row.name)
    || !trust(row.trust_level) || !Number.isInteger(row.spam_score) || (row.spam_score as number) < 0 || (row.spam_score as number) > 100) {
    throw new GuardianPolicyUnavailableError('contact');
  }
  return row as Contact;
}

/** Load member routing profile. */
async function loadMemberProfile(
  supabase: SupabaseClient,
  familyId: string,
  memberId: string | null,
  signal: AbortSignal,
): Promise<MemberProfile | null> {
  if (!memberId) return null;
  const data = await policyRows('profile', signal, 1, () => supabase
    .from('guardian_member_profiles')
    .select('*', { count: 'exact' })
    .eq('family_id', familyId)
    .eq('member_id', memberId)
    .eq('is_active', true)
    .limit(2).abortSignal(signal).retry(false));
  if (!data.length) return null;
  const row = data[0];
  if (!validId(row.id) || row.family_id !== familyId || row.member_id !== memberId || row.is_active !== true
    || typeof row.ai_persona_name !== 'string' || !nullableString(row.ai_greeting_template)
    || !nullableString(row.guardian_phone) || !nullableString(row.voicemail_greeting)
    || (row.emergency_always_ring !== undefined && typeof row.emergency_always_ring !== 'boolean')
    || (row.known_contacts_reach_directly !== undefined && typeof row.known_contacts_reach_directly !== 'boolean')
    || (row.current_context !== null && !CONTEXTS.includes(row.current_context as string))
    || !record(row.context_overrides) || !Object.values(row.context_overrides).every(routing)
    || !['default_mode_immediate', 'default_mode_close', 'default_mode_trusted', 'default_mode_known', 'default_mode_unknown', 'default_mode_suspected_spam', 'default_mode_blocked'].every(key => routing(row[key]))) {
    throw new GuardianPolicyUnavailableError('profile');
  }
  return {
    ...(row as MemberProfile),
    // The schema permits an unset context; no context override then applies.
    current_context: row.current_context as string | null ?? 'normal',
  };
}

/** Load active routing rules for this family/member. */
async function loadRules(
  supabase: SupabaseClient,
  familyId: string,
  memberId: string | null,
  signal: AbortSignal,
): Promise<GuardianRule[]> {
  const data = await policyRows('rules', signal, MAX_RULES, () => supabase
    .from('guardian_routing_rules')
    .select('*', { count: 'exact' })
    .eq('family_id', familyId)
    .eq('is_active', true)
    .or(memberId ? `member_id.is.null,member_id.eq.${memberId}` : 'member_id.is.null')
    .order('priority', { ascending: true }).limit(MAX_RULES).abortSignal(signal).retry(false));
  const ids = new Set<string>();
  for (const row of data) {
    if (!validId(row.id) || ids.has(row.id) || row.family_id !== familyId || (row.member_id !== null && row.member_id !== memberId)
      || row.is_active !== true || typeof row.name !== 'string' || !Number.isInteger(row.priority)
      || (row.condition_contact_id !== null && !validId(row.condition_contact_id))
      || !nullableArray(row.condition_trust_levels, trust) || !clockTime(row.condition_time_start) || !clockTime(row.condition_time_end)
      || !nullableArray(row.condition_days_of_week, day => Number.isInteger(day) && (day as number) >= 0 && (day as number) <= 6)
      || !nullableArray(row.condition_contexts, context => typeof context === 'string') || !nullableString(row.condition_caller_pattern)
      || !routing(row.action_routing_mode) || !nullableArray(row.action_notify_members, validId)) {
      throw new GuardianPolicyUnavailableError('rules');
    }
    ids.add(row.id);
  }
  return data as unknown as GuardianRule[];
}

/**
 * The family's IANA zone, which every time and day condition is evaluated in.
 * Required policy like the other three reads: a missing, unreadable or
 * unusable zone stops routing rather than falling back to someone else's clock.
 */
async function loadTimezone(
  supabase: SupabaseClient,
  familyId: string,
  signal: AbortSignal,
): Promise<string> {
  const data = await policyRows('timezone', signal, 1, () => supabase
    .from('families')
    .select('id, timezone', { count: 'exact' })
    .eq('id', familyId)
    .limit(2).abortSignal(signal).retry(false));
  const row = data[0];
  if (!row || row.id !== familyId || typeof row.timezone !== 'string' || !row.timezone || !isValidTimezone(row.timezone)) {
    throw new GuardianPolicyUnavailableError('timezone');
  }
  return row.timezone;
}

/** Resolve routing mode from profile based on trust level + current context. */
function resolveFromProfile(profile: MemberProfile, trust: TrustLevel): RoutingMode {
  // Check context overrides first
  const ctx = profile.current_context;
  if (ctx !== 'normal' && profile.context_overrides[ctx]) {
    return profile.context_overrides[ctx];
  }
  const map: Record<TrustLevel, RoutingMode> = {
    immediate_family: profile.default_mode_immediate,
    close_family: profile.default_mode_close,
    trusted_friend: profile.default_mode_trusted,
    known_contact: profile.default_mode_known,
    unknown: profile.default_mode_unknown,
    suspected_spam: profile.default_mode_suspected_spam,
    blocked: profile.default_mode_blocked,
  };
  return map[trust];
}

/** Fallback routing when no profile exists. */
function defaultRouting(trust: TrustLevel): RoutingMode {
  if (['immediate_family', 'close_family', 'trusted_friend'].includes(trust)) return 'immediate_ring';
  if (trust === 'blocked') return 'blocked';
  if (trust === 'suspected_spam') return 'silent_handling';
  return 'ai_handle_first';
}

/**
 * The Communication Decision Pipeline.
 * Called at the start of every inbound call/SMS to determine how to handle it.
 */
export async function runDecisionPipeline(
  supabase: SupabaseClient,
  input: PipelineInput,
): Promise<PipelineResult> {
  const { callerPhone, callerName, familyId, memberId, initialTranscript } = input;

  if (!validId(familyId)) throw new GuardianPolicyUnavailableError('contact');
  if (memberId !== null && !validId(memberId)) throw new GuardianPolicyUnavailableError('profile');
  // All required policy must be available before screening or choosing a route.
  // Independent reads share one deadline; a late response cannot resume routing.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POLICY_READ_MS);
  let contact: Contact | null, profile: MemberProfile | null, rules: GuardianRule[], timezone: string;
  try {
    [contact, profile, rules, timezone] = await Promise.all([
      lookupContact(supabase, familyId, callerPhone, controller.signal),
      loadMemberProfile(supabase, familyId, memberId, controller.signal),
      loadRules(supabase, familyId, memberId, controller.signal),
      loadTimezone(supabase, familyId, controller.signal),
    ]);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timer);
  }

  // Step 2: Determine trust level
  let trust: TrustLevel = contact?.trust_level ?? 'unknown';
  let spamScore = contact?.spam_score ?? 0;

  // Step 3: Quick scam check on any initial transcript
  let scamDetected = false;
  let scamType: string | null = null;
  let seasonalNote = '';
  if (initialTranscript) {
    const scamResult = detectScamFromText(initialTranscript, callerPhone ?? undefined);
    if (scamResult.isScam) {
      // Seasonal Intelligence — boost confidence for scams that are "in season"
      // (IRS in tax season, charity/gift-card over the holidays, etc.).
      const seasonal = applySeasonalBoost(scamResult.scamType as ScamType | null, scamResult.confidence);
      scamDetected = true;
      scamType = scamResult.scamType;
      spamScore = Math.max(spamScore, seasonal.confidence);
      if (seasonal.boosted) seasonalNote = seasonal.note;
      if (seasonal.confidence >= 80) trust = 'suspected_spam';
    }
  }

  // Step 5: Evaluate the verified rules
  const ruleCtx = buildRuleContext({
    contactId: contact?.id ?? null,
    trustLevel: trust,
    callerPhone,
    callerName,
    memberContext: profile?.current_context ?? 'normal',
    // The family's own clock. loadTimezone has already refused an unusable one.
    timezone,
  });
  const ruleResult = evaluateRules(rules, ruleCtx);

  // Step 6: Determine final routing mode
  let routingMode: RoutingMode;
  let ruleId: string | null = null;

  if (ruleResult.matched && ruleResult.routingMode) {
    routingMode = ruleResult.routingMode;
    ruleId = ruleResult.rule?.id ?? null;
  } else if (profile) {
    routingMode = resolveFromProfile(profile, trust);
  } else {
    routingMode = defaultRouting(trust);
  }

  // Step 6b: the member's own "known contacts reach me directly" choice. Off,
  // the bot answers first for everyone, known contacts included. A family rule
  // that matched is a deliberate route and keeps its mode; the emergency
  // override below still rings through.
  if (!ruleResult.matched && profile?.known_contacts_reach_directly === false
    && (routingMode === 'immediate_ring' || routingMode === 'immediate_ai_summary')) {
    routingMode = 'ai_handle_first';
  }

  // Step 7: Emergency override.
  //
  // The keyword list is broad on purpose ("hurt", "fire", "police"), which is
  // exactly why it must never outrank the family's own block: "you'll get
  // hurt" from a number a parent blocked would otherwise ring straight through
  // and notify the house. A blocked contact, or a route that resolved to
  // `blocked`, keeps its block; the match is only recorded for parent review.
  // Ringing through is further governed by the member's own
  // `emergency_always_ring` setting (01370, default true).
  const emergencyKeywords = Boolean(
    initialTranscript &&
    /\b(911|emergency|help me|heart attack|stroke|fire|crash|accident|hospital|police|hurt|dying)\b/i.test(initialTranscript)
  );
  const blockedSender = contact?.trust_level === 'blocked' || routingMode === 'blocked';
  const shouldEscalate = emergencyKeywords && !blockedSender;
  const emergencyRingsThrough = profile ? profile.emergency_always_ring !== false : true;
  if (shouldEscalate && emergencyRingsThrough) routingMode = 'immediate_ring';

  let reason = ruleResult.matched
    ? ruleResult.reason
    : explainTrustDecision(trust, contact?.name ?? callerName, spamScore);
  if (seasonalNote) reason = `${reason} ${seasonalNote}`;

  return {
    routingMode,
    trustLevel: trust,
    contactId: contact?.id ?? null,
    contactName: contact?.name ?? callerName,
    spamScore,
    scamDetected,
    scamType,
    ruleId,
    reason,
    shouldEscalate,
    emergencyKeywords,
    memberProfile: profile,
  };
}
