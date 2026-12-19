import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { createServiceClient } from '@/lib/supabase/server';
import { stripeFromKey } from '@/lib/stripe';
import { effectiveSecretKey, getStripeSettings } from '@/lib/stripe/settings';
import { wroteNoRows } from '@/lib/supabase/errors';
import {
  DEFAULT_REFERRAL_CONFIG, MAX_REFERRAL_REWARD_CENTS, resolveReferralConfig, generateReferralCode, normalizeCode,
  REFERRAL_EMAIL_SOURCE, evaluateReferralEmailThrottle, decideReferralEmailAdmission, referralEmailSendTimes, withReferralEmailSent,
  rewardRecordFrom, rewardSidesOwed, withRewardRecord, rewardIdempotencyKey,
  type ReferralConfig, type ReferralRewardSide,
} from '@/lib/referrals/core';

type DB = SupabaseClient<Database>;
type ReferralMetadata = Database['public']['Tables']['referrals']['Update']['metadata'];

const SETTINGS_KEY = 'referral_program';

/**
 * Read the program config from marketing_settings. A missing row is the
 * defaults, on purpose; a FAILED read is `error`, and its `config` is only the
 * defaults as a placeholder. Every caller that acts on the program (applies a
 * code, records an invite's reward, says the program is on) refuses on
 * `error`: taking the defaults there re-enabled a paused program at $10/$10
 * for the length of one failed read.
 */
export async function getReferralConfigResult(supabase: DB): Promise<{ config: ReferralConfig; error: Error | null }> {
  const { data, error } = await supabase.from('marketing_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
  return {
    config: data ? resolveReferralConfig(data.value) : DEFAULT_REFERRAL_CONFIG,
    error: error ? new Error('Referral program settings read failed') : null,
  };
}

/** Persist program config (admin only — caller must be gated). */
export async function setReferralConfig(supabase: DB, config: ReferralConfig, actorId: string | null): Promise<void> {
  const { data, error } = await supabase.from('marketing_settings').upsert(
    { key: SETTINGS_KEY, value: config as unknown as Database['public']['Tables']['marketing_settings']['Insert']['value'], updated_by: actorId },
    { onConflict: 'key' },
  ).select('key').maybeSingle();
  if (error || !data) throw error ?? new Error('Referral program settings were not saved');
}

/**
 * Return a family's referral code, creating one on first use. Uses the
 * service-role client because referral_codes has no client write policy.
 * Retries on the (rare) unique-code collision.
 */
export async function getOrCreateReferralCode(
  familyId: string,
  opts: { familyName?: string | null; userId?: string | null } = {},
): Promise<string> {
  const service = createServiceClient();

  const { data: existing } = await service.from('referral_codes').select('code').eq('family_id', familyId).maybeSingle();
  if (existing) return existing.code;

  for (let attempt = 0; attempt < 6; attempt++) {
    const code = generateReferralCode(opts.familyName ?? undefined);
    const { data, error } = await service
      .from('referral_codes')
      .insert({ family_id: familyId, code, created_by: opts.userId ?? null })
      .select('code')
      .maybeSingle();
    if (data) return data.code;
    // 23505 = unique_violation: either the family row was just created (race) or
    // the code collided. Re-read the family's code; if present, use it.
    if (error?.code === '23505') {
      const { data: now } = await service.from('referral_codes').select('code').eq('family_id', familyId).maybeSingle();
      if (now) return now.code;
      continue; // code collision — try a fresh code
    }
    if (error) throw new Error(error.message);
  }
  throw new Error('Could not allocate a referral code');
}

export type ReferralListRow = Database['public']['Tables']['referrals']['Row'];

/** Referrals a family has made (as the referrer), newest first. */
export async function listReferralsForFamily(supabase: DB, familyId: string): Promise<ReferralListRow[]> {
  const { data, error } = await supabase
    .from('referrals')
    .select('*')
    .eq('referrer_family_id', familyId)
    .order('created_at', { ascending: false });
  // Fail closed: the referrals page is source-of-truth. A swallowed read error
  // would show "no referrals yet" when the list is merely unreadable.
  if (error) {
    console.error('[referrals/server] referrals read failed', { familyId, error });
    throw new Error('Could not load your referrals from Supabase. Refresh and try again.');
  }
  return data ?? [];
}

export type ApplyFailureCode = 'empty' | 'paused' | 'not_found' | 'own_code' | 'already_referred' | 'lookup_failed' | 'write_failed' | 'denied';
export type ApplyResult = { ok: true } | { ok: false; reason: string; code: ApplyFailureCode };

/**
 * Attribute the current family to a referrer's code. Service-role write, but the
 * caller must have already verified the user belongs to `referredFamilyId`.
 *
 * A family the referrer already emailed from the referral panel has a
 * 'pending' row carrying their address; that row is upgraded rather than
 * duplicated, so the referrer's list shows one family moving through the
 * funnel instead of an emailed ghost beside a signed-up twin.
 */
export async function applyReferralCode(input: {
  rawCode: string;
  referredFamilyId: string;
  referredEmail?: string | null;
  source?: string;
}): Promise<ApplyResult> {
  const code = normalizeCode(input.rawCode);
  if (!code) return { ok: false, reason: 'Enter a referral code.', code: 'empty' };

  const service = createServiceClient();
  const lookupFailed: ApplyResult = { ok: false, reason: 'We could not apply that referral code right now. Please try again.', code: 'lookup_failed' };
  const { config, error: configError } = await getReferralConfigResult(service);
  if (configError) {
    console.error('[referrals/server] referral settings read failed', { familyId: input.referredFamilyId });
    return lookupFailed;
  }
  if (!config.enabled) return { ok: false, reason: 'The referral program is currently paused.', code: 'paused' };

  const { data: codeRow, error: codeError } = await service.from('referral_codes').select('family_id, code').eq('code', code).maybeSingle();
  if (codeError) {
    console.error('[referrals/server] referral code read failed', { code, error: codeError });
    return lookupFailed;
  }
  if (!codeRow) return { ok: false, reason: 'That referral code was not found.', code: 'not_found' };
  if (codeRow.family_id === input.referredFamilyId) return { ok: false, reason: 'You cannot use your own referral code.', code: 'own_code' };

  // No self-referral through a second household: a person who is, or was, in
  // the referring family cannot use its code for another family they are in.
  // Both sides of the reward are real Stripe credit, so this is checked on the
  // members, not just the family ids.
  const sharedMember = await familiesShareAMember(service, codeRow.family_id, input.referredFamilyId);
  if (sharedMember === null) return lookupFailed;
  if (sharedMember) return { ok: false, reason: 'You cannot use your own referral code.', code: 'own_code' };

  // One referral per referred family (enforced by a unique constraint too).
  const { data: already, error: alreadyError } = await service.from('referrals').select('id').eq('referred_family_id', input.referredFamilyId).maybeSingle();
  if (alreadyError) {
    console.error('[referrals/server] existing referral read failed', { familyId: input.referredFamilyId, error: alreadyError });
    return lookupFailed;
  }
  if (already) return { ok: false, reason: 'Your family has already used a referral code.', code: 'already_referred' };

  const email = input.referredEmail?.trim().toLowerCase() || null;
  const source = input.source ?? 'apply_code';

  // An emailed invite to this address from the same referrer becomes the
  // signed-up row (keeps the referrer's list honest: one family, one row).
  if (email) {
    const { data: emailed, error: emailedError } = await service
      .from('referrals')
      .select('id')
      .eq('code', codeRow.code)
      .eq('status', 'pending')
      .is('referred_family_id', null)
      .eq('referred_email', email)
      .limit(1)
      .maybeSingle();
    if (emailedError) {
      console.error('[referrals/server] emailed referral read failed', { code, error: emailedError });
      return lookupFailed;
    }
    if (emailed) {
      const { data: upgraded, error: upgradeError } = await service
        .from('referrals')
        .update({ referred_family_id: input.referredFamilyId, status: 'signed_up', source })
        .eq('id', emailed.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
      if (upgradeError || !upgraded) {
        console.error('[referrals/server] emailed referral upgrade failed', { id: emailed.id, error: upgradeError });
        return { ok: false, reason: 'We could not apply that referral code right now. Please try again.', code: 'write_failed' };
      }
      return { ok: true };
    }
  }

  const { error } = await service.from('referrals').insert({
    code: codeRow.code,
    referrer_family_id: codeRow.family_id,
    referred_family_id: input.referredFamilyId,
    referred_email: email,
    status: 'signed_up',
    source,
    referrer_reward_cents: config.referrerRewardCents,
    referred_reward_cents: config.referredRewardCents,
  });
  if (error) {
    // 23505 = the unique (referred_family_id) constraint won a race with a
    // concurrent apply — the family IS referred, just not by this call.
    if (error.code === '23505') return { ok: false, reason: 'Your family has already used a referral code.', code: 'already_referred' };
    console.error('[referrals/server] referral insert failed', { code, familyId: input.referredFamilyId, error });
    return { ok: false, reason: 'We could not apply that referral code right now. Please try again.', code: 'write_failed' };
  }
  return { ok: true };
}

/**
 * Does any account belong (now or in the past) to both families? null when the
 * membership could not be read, which the caller treats as a failed lookup.
 */
export async function familiesShareAMember(service: DB, referrerFamilyId: string, referredFamilyId: string): Promise<boolean | null> {
  const { data, error } = await service
    .from('family_members')
    .select('family_id, user_id')
    .in('family_id', [referrerFamilyId, referredFamilyId]);
  if (error) {
    console.error('[referrals/server] membership read failed', { referrerFamilyId, referredFamilyId, error });
    return null;
  }
  const referrerUsers = new Set<string>();
  const referredUsers = new Set<string>();
  for (const row of data ?? []) {
    if (!row.user_id) continue;
    if (row.family_id === referrerFamilyId) referrerUsers.add(row.user_id);
    else if (row.family_id === referredFamilyId) referredUsers.add(row.user_id);
  }
  for (const user of referredUsers) if (referrerUsers.has(user)) return true;
  return false;
}

/**
 * Mark a referred family's referral as converted when it first becomes paid.
 * Safe to call from the Stripe webhook on every subscription event — it only
 * acts on a still-'signed_up' referral and is otherwise a no-op.
 */
export async function markReferralConverted(service: DB, referredFamilyId: string): Promise<void> {
  const { data: ref, error: readError } = await service
    .from('referrals')
    .select('id, status')
    .eq('referred_family_id', referredFamilyId)
    .maybeSingle();
  if (readError) throw new Error('Referral lookup failed');
  if (!ref || ref.status !== 'signed_up') return;
  const { data: updated, error } = await service
    .from('referrals')
    .update({ status: 'converted', converted_at: new Date().toISOString() })
    .eq('id', ref.id).eq('status', 'signed_up').select('id').maybeSingle();
  if (error || !updated) throw new Error('Referral conversion persistence failed');
}

// ── Reward fulfilment ─────────────────────────────────────────────────────────

/**
 * The slice of the Stripe client the reward needs. Narrow so a test can hand
 * in a recorder; the real client (`stripeFromKey(...)`) satisfies it structurally.
 */
export type StripeCustomerCredits = {
  customers: {
    retrieve(id: string): Promise<{ id: string; deleted?: boolean | void; currency?: string | null }>;
    createBalanceTransaction(
      id: string,
      params: { amount: number; currency: string; description?: string; metadata?: Record<string, string> },
      options?: { idempotencyKey?: string },
    ): Promise<{ id: string }>;
    listBalanceTransactions(
      id: string,
      params?: { limit?: number; starting_after?: string; created?: { gte?: number } },
    ): Promise<{ data: { id: string; metadata?: Record<string, string> | null }[]; has_more: boolean }>;
  };
};

export type RewardOutcome =
  | { outcome: 'rewarded'; referralId: string }
  | { outcome: 'already_rewarded'; referralId: string }
  | { outcome: 'not_converted'; referralId: string; status: string }
  | { outcome: 'not_found'; referralId: string }
  | { outcome: 'read_failed'; referralId: string }
  | { outcome: 'missing_customer'; referralId: string; side: ReferralRewardSide }
  | { outcome: 'credit_failed'; referralId: string; side: ReferralRewardSide; error: string }
  | { outcome: 'persist_failed'; referralId: string; error: string };

export type RewardDeps = {
  stripe?: StripeCustomerCredits;
  /** The referred family's Stripe customer from the subscription event, used when billing_customers has no ref yet. */
  referredCustomerRef?: string | null;
  now?: Date;
};

/** Pages of a customer's balance history read before giving up (100 each). */
const REWARD_LOOKUP_PAGES = 10;
/** How far before the conversion the lookup starts, for clock skew between us and Stripe. */
const REWARD_LOOKUP_MARGIN_SECONDS = 24 * 60 * 60;

/**
 * The credit this referral already made to this side's customer, if Stripe
 * holds one. The idempotency key does not cover a retry on its own: Stripe keeps
 * keys for about 24 hours, and a side left owed (Stripe made the credit but the
 * answer was lost, or its id never reached the row) is retried by the referred
 * family's next subscription event, usually the renewal a month or a year later.
 * Each credit carries `referral_id` and `side` metadata (below), which is what
 * this matches. Only transactions from a day before the referral converted are
 * read (`since`): no credit for it can be older, and a long history from before
 * cannot block it. Throws when Stripe cannot be asked, or when the history is
 * longer than it reads, so the caller credits nobody rather than guessing.
 */
async function existingRewardCredit(
  stripe: StripeCustomerCredits, customerRef: string, referralId: string, side: ReferralRewardSide, since: number | null,
): Promise<string | null> {
  let startingAfter: string | undefined;
  for (let page = 0; page < REWARD_LOOKUP_PAGES; page++) {
    const listed = await stripe.customers.listBalanceTransactions(customerRef, {
      limit: 100,
      ...(since !== null ? { created: { gte: since } } : {}),
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    const found = listed.data.find((txn) => txn.metadata?.referral_id === referralId && txn.metadata?.side === side);
    if (found) return found.id;
    if (!listed.has_more) return null;
    // "More" with nothing on this page gives no cursor to go on from.
    if (listed.data.length === 0) throw new Error('Stripe reported more balance transactions but returned none');
    startingAfter = listed.data[listed.data.length - 1].id;
  }
  throw new Error(`more than ${REWARD_LOOKUP_PAGES * 100} balance transactions; cannot tell whether this referral was already credited`);
}

type RewardAttempt = {
  customer: string;
  params: { amount: number; currency: string; description: string; metadata: { referral_id: string; family_id: string; side: ReferralRewardSide } };
  idempotencyKey: string;
};

function rewardAttemptsFrom(metadata: unknown): Record<string, unknown> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  const raw = (metadata as Record<string, unknown>).reward_attempts;
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Referral attempt ownership is malformed');
  return raw as Record<string, unknown>;
}

function rewardAttemptFrom(metadata: unknown, referralId: string, familyId: string, side: ReferralRewardSide): RewardAttempt | null {
  const raw = rewardAttemptsFrom(metadata)[side];
  if (raw === undefined) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Referral attempt is malformed');
  const value = raw as Partial<RewardAttempt>;
  const params = value.params;
  if (typeof value.customer !== 'string' || !value.customer || value.idempotencyKey !== rewardIdempotencyKey(referralId, side)
    || !params || typeof params !== 'object' || Array.isArray(params) || !Number.isSafeInteger(params.amount) || params.amount >= 0
    || typeof params.currency !== 'string' || !params.currency || typeof params.description !== 'string'
    || params.metadata?.referral_id !== referralId || params.metadata?.family_id !== familyId || params.metadata?.side !== side) {
    throw new Error('Referral attempt ownership does not match this reward');
  }
  return { customer: value.customer, idempotencyKey: value.idempotencyKey, params: {
    amount: params.amount, currency: params.currency, description: params.description,
    metadata: { referral_id: referralId, family_id: familyId, side },
  } };
}

async function customerRefForFamily(service: DB, familyId: string): Promise<{ ref: string | null; error: unknown }> {
  const { data, error } = await service.from('billing_customers').select('customer_ref').eq('family_id', familyId).maybeSingle();
  return { ref: data?.customer_ref ?? null, error };
}

/**
 * Credit both families' Stripe customer balances for a 'converted' referral and
 * flip it to 'rewarded' — only once Stripe has confirmed BOTH credits.
 *
 * Idempotent for webhook retries: a 'rewarded' row is a no-op; a side already
 * credited (its balance-transaction id is on the row's metadata) is skipped;
 * a side whose credit Stripe already holds but the row never recorded takes
 * that credit's id instead of a second one (existingRewardCredit); and each
 * Stripe call carries a per-side idempotency key for deliveries that overlap
 * within Stripe's 24 hours. A family with no
 * Stripe customer yet leaves the row 'converted' for the next event to retry.
 * A negative customer balance is a credit that Stripe applies to the next
 * invoice automatically.
 */
export async function rewardReferral(service: DB, referralId: string, deps: RewardDeps = {}): Promise<RewardOutcome> {
  const now = deps.now ?? new Date();
  const { data: row, error: readError } = await service
    .from('referrals')
    .select('id, code, status, referrer_family_id, referred_family_id, referrer_reward_cents, referred_reward_cents, metadata, converted_at')
    .eq('id', referralId)
    .maybeSingle();
  if (readError) {
    console.error('[referrals/reward] referral read failed', { referralId, error: readError });
    return { outcome: 'read_failed', referralId };
  }
  if (!row) return { outcome: 'not_found', referralId };
  if (row.status === 'rewarded') return { outcome: 'already_rewarded', referralId };
  if (row.status !== 'converted') return { outcome: 'not_converted', referralId, status: row.status };

  const convertedAt = row.converted_at ? Date.parse(row.converted_at) : Number.NaN;
  const since = Number.isFinite(convertedAt) ? Math.floor(convertedAt / 1000) - REWARD_LOOKUP_MARGIN_SECONDS : null;

  let metadata: unknown = row.metadata;
  const persistMetadata = async (next: Record<string, unknown>): Promise<string | null> => {
    const query = service.from('referrals').update({ metadata: next as ReferralMetadata })
      .eq('id', referralId).eq('status', 'converted');
    // Compare the whole previous JSON document, not just converted status: an
    // overlapping worker must not replace either side's saved attempt or id.
    const guarded = metadata == null ? query.is('metadata', null) : query.eq('metadata', JSON.stringify(metadata));
    const { data, error } = await guarded.select('id').maybeSingle();
    if (error || !data) return error?.message ?? 'referral row vanished';
    metadata = next;
    return null;
  };

  for (const side of rewardSidesOwed(rewardRecordFrom(metadata))) {
    // A same-attempt CAS loser can refresh the entire record below; another
    // side already settled in that refresh must stay settled.
    if (!rewardSidesOwed(rewardRecordFrom(metadata)).includes(side)) continue;
    const amount = side === 'referrer' ? row.referrer_reward_cents : row.referred_reward_cents;
    const familyId = side === 'referrer' ? row.referrer_family_id : row.referred_family_id;
    const creditFailed = (err: unknown): RewardOutcome => {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[referrals/reward] Stripe credit failed', { referralId, side, familyId, error: message });
      return { outcome: 'credit_failed', referralId, side, error: message };
    };
    let ownedRaw: unknown;
    try { ownedRaw = rewardAttemptsFrom(metadata)[side]; } catch (err) { return creditFailed(err); }
    // A config edit to zero cannot erase a possibly submitted positive credit.
    const previousCustomer = side === 'referrer' ? rewardRecordFrom(metadata).referrer_customer : rewardRecordFrom(metadata).referred_customer;
    if ((!Number.isFinite(amount) || amount <= 0) && ownedRaw === undefined && !previousCustomer) {
      const err = await persistMetadata(withRewardRecord(metadata, { [`${side}_skipped`]: 'zero_amount' }));
      if (err) return { outcome: 'persist_failed', referralId, error: err };
      continue;
    }
    if (!familyId) {
      console.warn('[referrals/reward] referral has no family on this side; leaving converted', { referralId, side });
      return { outcome: 'missing_customer', referralId, side };
    }

    const record = rewardRecordFrom(metadata);
    const attempted = (side === 'referrer' ? record.referrer_customer : record.referred_customer) ?? null;
    let attempt: RewardAttempt | null;
    try { attempt = rewardAttemptFrom(metadata, referralId, familyId, side); } catch (err) { return creditFailed(err); }
    // An unresolved owned attempt remains on its original customer even when
    // a later checkout changes (or temporarily removes) the billing reference.
    const { ref: storedRef, error: customerError } = attempt
      ? { ref: attempt.customer, error: null }
      : await customerRefForFamily(service, familyId);
    if (customerError) {
      console.error('[referrals/reward] billing customer read failed', { referralId, side, familyId, error: customerError });
      return { outcome: 'read_failed', referralId };
    }
    const customerRef = storedRef ?? (side === 'referred' ? deps.referredCustomerRef ?? null : null);
    if (!customerRef) {
      console.warn('[referrals/reward] family has no Stripe customer yet; leaving converted', { referralId, side, familyId });
      return { outcome: 'missing_customer', referralId, side };
    }

    let creditCustomer = customerRef;
    let stripe: StripeCustomerCredits;
    let currency: string;
    let txnId: string | null = null;
    try {
      // The key the billing routes use: Super Admin → Stripe Setup first, then
      // the environment. getStripe() read only the environment, so a deployment
      // configured in Stripe Setup alone failed every reward.
      stripe = deps.stripe ?? stripeFromKey(effectiveSecretKey(await getStripeSettings()));
      const customer = await stripe.customers.retrieve(customerRef);
      if (customer.deleted) {
        console.warn('[referrals/reward] Stripe customer is deleted; leaving converted', { referralId, side, familyId });
        return { outcome: 'missing_customer', referralId, side };
      }
      currency = attempt?.params.currency ?? customer.currency ?? 'usd';
      // Every known prior customer must be reconciled. An unavailable legacy
      // history cannot prove the old request made no credit: leave converted
      // for manual reconciliation instead of replacing that unknown attempt.
      for (const ref of [...new Set((attempt ? [attempt.customer] : [attempted, customerRef]).filter((c): c is string => Boolean(c)))]) {
        txnId = await existingRewardCredit(stripe, ref, referralId, side, since);
        if (txnId) break;
        if (ref === attempted) creditCustomer = ref;
      }
      if (!attempt && creditCustomer !== customerRef) {
        const prior = await stripe.customers.retrieve(creditCustomer);
        if (prior.deleted) throw new Error('Prior referral customer is unavailable; reconcile its attempt before replacement');
        currency = prior.currency ?? 'usd';
      }
    } catch (err) {
      return creditFailed(err);
    }

    if (!txnId) {
      // A prior pointer with no observable transaction is an unknown outcome,
      // not proof that the provider never received the old request.
      if (!attempt && attempted) return creditFailed(new Error('Prior referral attempt has no confirmed outcome; manual reconciliation required'));
      let maySubmit = false;
      // A row keeps the amounts the program had when it was made, so one made
      // under a mistyped config still asks for them. Above the cap it is not
      // credited at all: it stays converted for manual reconciliation.
      if (!attempt && amount > MAX_REFERRAL_REWARD_CENTS) {
        return creditFailed(new Error('Referral reward is above the per-side cap; manual reconciliation required'));
      }
      if (!attempt) {
        const wanted: RewardAttempt = { customer: creditCustomer, params: {
          amount: -Math.round(amount), currency, description: `Bubaly referral credit (${row.code})`,
          metadata: { referral_id: referralId, family_id: familyId, side },
        }, idempotencyKey: rewardIdempotencyKey(referralId, side) };
        const next = withRewardRecord(metadata, { [`${side}_customer`]: creditCustomer });
        next.reward_attempts = { ...rewardAttemptsFrom(metadata), [side]: wanted };
        const recordError = await persistMetadata(next);
        if (recordError) {
          const { data: current, error } = await service.from('referrals').select('status, metadata').eq('id', referralId).maybeSingle();
          if (error || !current || current.status !== 'converted') return { outcome: 'persist_failed', referralId, error: recordError };
          let owned: RewardAttempt | null;
          try { owned = rewardAttemptFrom(current.metadata, referralId, familyId, side); } catch (err) { return creditFailed(err); }
          if (!owned || owned.customer !== wanted.customer || owned.idempotencyKey !== wanted.idempotencyKey
            || JSON.stringify(owned.params) !== JSON.stringify(wanted.params)) return creditFailed(new Error('Another worker owns this referral attempt; retry from its saved record'));
          // A same-attempt worker may continue with the immutable provider
          // parameters, but only from the current whole-metadata snapshot.
          metadata = current.metadata;
          txnId = (side === 'referrer' ? rewardRecordFrom(metadata).referrer_txn : rewardRecordFrom(metadata).referred_txn) ?? null;
          attempt = owned;
          // Our first history snapshot may predate the winning worker's credit.
          // Reconcile fresh history, but never submit the saved attempt again.
          if (!txnId) {
            try { txnId = await existingRewardCredit(stripe, owned.customer, referralId, side, since); }
            catch (err) { return creditFailed(err); }
          }
        } else { attempt = wanted; maySubmit = true; }
      }
      if (!txnId) {
        // Only the worker that acquired this attempt may submit it once. Key
        // retention cannot prove an old request is absent after a lost answer.
        if (!maySubmit) return creditFailed(new Error('Saved referral attempt has no confirmed outcome; manual reconciliation required'));
        try {
          const txn = await stripe.customers.createBalanceTransaction(
            attempt.customer, attempt.params,
            { idempotencyKey: rewardIdempotencyKey(referralId, side) },
          );
          txnId = txn.id;
        } catch (err) {
          return creditFailed(err);
        }
      }
    }

    const err = await persistMetadata(withRewardRecord(metadata, { [`${side}_txn`]: txnId }));
    if (err) {
      // The credit exists in Stripe. A retry within Stripe's 24 hours gets the
      // same transaction back for the idempotency key; a later one finds it with
      // existingRewardCredit and records it instead of making a second.
      console.error('[referrals/reward] credit persisted in Stripe but not on the referral row', { referralId, side, txnId, error: err });
      return { outcome: 'persist_failed', referralId, error: err };
    }
  }

  // Both sides confirmed by Stripe (or deliberately skipped) → rewarded. The
  // status guard keeps a concurrent retry from double-flipping.
  const flipQuery = service.from('referrals')
    .update({ status: 'rewarded', rewarded_at: now.toISOString(), metadata: metadata as ReferralMetadata })
    .eq('id', referralId).eq('status', 'converted');
  const flipGuard = metadata == null ? flipQuery.is('metadata', null) : flipQuery.eq('metadata', JSON.stringify(metadata));
  const { data: flipped, error: flipError } = await flipGuard.select('id').maybeSingle();
  if (flipError || !flipped) {
    const message = flipError?.message ?? 'referral was no longer converted';
    console.error('[referrals/reward] rewarded flip failed', { referralId, error: message });
    return { outcome: 'persist_failed', referralId, error: message };
  }
  return { outcome: 'rewarded', referralId };
}

/**
 * Webhook entry point: reward the referred family's referral if it is
 * 'converted'. Nothing to do (no referral, or already rewarded) answers null.
 */
export async function rewardConvertedReferral(service: DB, referredFamilyId: string, deps: RewardDeps = {}): Promise<RewardOutcome | null> {
  const { data: ref, error } = await service
    .from('referrals')
    .select('id, status')
    .eq('referred_family_id', referredFamilyId)
    .maybeSingle();
  if (error) throw new Error('Referral lookup failed');
  if (!ref || ref.status !== 'converted') return null;
  return rewardReferral(service, ref.id, deps);
}

// ── Referral email invites ────────────────────────────────────────────────────

export type EmailInviteRecord =
  | { ok: true; rowId: string; created: boolean; remaining: number }
  | { ok: false; reason: 'throttled'; retryAfterSec: number }
  | { ok: false; reason: 'read_failed' | 'write_failed' };

/** Rows asked for per page of a family's referrals. The server may answer with fewer (db-max-rows). */
const REFERRAL_PAGE_ROWS = 1000;

/**
 * Every referral row of one family, for a decision about the family's daily
 * email limit. One unpaged read is answered with at most db-max-rows and no
 * error, so a family with enough old invitations had its recent sends cut
 * from the read, and both the limit check and the admission counted a
 * budget with sends missing.
 *
 * Keyset pages in `id` order (`page` adds `.gt('id', cursor)` after the
 * first): another request's rollback deleting a row while this one pages
 * cannot shift a later row out of view, which an offset would. A row written
 * behind the cursor meanwhile is missed, and that is safe: its own request
 * read after it wrote, so it counts this one. Each page asks for its `count`,
 * taken in the same statement as its rows, so a page holding every row past
 * the cursor ends the read without a second round trip, while one cut short
 * by the server's cap reads on. Any failed page fails the whole read: a part
 * of the family's sends is not a budget.
 */
async function readEveryReferralPage<Row extends { id: string }>(
  page: (cursor: string | null) => PromiseLike<{ data: Row[] | null; count: number | null; error: unknown }>,
): Promise<{ rows: Row[]; error: unknown }> {
  const rows: Row[] = [];
  let cursor: string | null = null;
  for (;;) {
    const { data, count, error } = await page(cursor);
    if (error) return { rows: [], error };
    if (!Array.isArray(data)) return { rows: [], error: new Error('Referral page unavailable') };
    if (data.length === 0) return { rows, error: null };
    let last: string | null = cursor;
    for (const row of data) {
      if (typeof row.id !== 'string' || (cursor !== null && row.id <= cursor)) {
        return { rows: [], error: new Error('Referral page did not advance') };
      }
      if (last === null || row.id > last) last = row.id;
    }
    rows.push(...data);
    if (typeof count === 'number' && data.length >= count) return { rows, error: null };
    cursor = last;
  }
}

/**
 * Record that the referrer is emailing `email` their code, subject to the
 * per-family daily limit. Every send is a timestamp on the invited family's
 * row (`metadata.email_sent_at`), which is also what the limit is counted
 * from — so the state lives in a column that already exists. A repeat send
 * to the same address reuses that row rather than adding a second family.
 *
 * The first read only turns away a family that is already at the limit. The
 * compare-and-set below guards one row, and two invitations to different
 * addresses write different rows. So a written send is admitted only by
 * `admitWrittenReferralEmail`, from a read taken after the write. `ok: true`
 * means admitted, and only then may the caller send the email.
 */
export async function recordReferralEmailInvite(service: DB, input: {
  referrerFamilyId: string;
  code: string;
  email: string;
  config: ReferralConfig;
  now?: Date;
}): Promise<EmailInviteRecord> {
  const now = input.now ?? new Date();
  const email = input.email.trim().toLowerCase();
  const { rows, error } = await readEveryReferralPage((cursor) => {
    const page = service.from('referrals').select('id, referred_email, status, metadata', { count: 'exact' })
      .eq('referrer_family_id', input.referrerFamilyId).order('id', { ascending: true }).limit(REFERRAL_PAGE_ROWS);
    return cursor === null ? page : page.gt('id', cursor);
  });
  if (error) {
    console.error('[referrals/email] referral rows read failed', { familyId: input.referrerFamilyId, error });
    return { ok: false, reason: 'read_failed' };
  }
  const decision = evaluateReferralEmailThrottle(rows, now);
  if (!decision.allowed) return { ok: false, reason: 'throttled', retryAfterSec: decision.retryAfterSec };

  const existing = rows.find((r) => (r.referred_email ?? '').toLowerCase() === email);
  if (existing) {
    const query = service.from('referrals')
      .update({ metadata: withReferralEmailSent(existing.metadata, now) as ReferralMetadata })
      .eq('id', existing.id).eq('status', existing.status);
    // A send read may predate a reward claim, transaction or final status.
    // Never erase that newer record with a stale whole-metadata document.
    const guarded = existing.metadata == null ? query.is('metadata', null) : query.eq('metadata', JSON.stringify(existing.metadata));
    const { data, error: updateError } = await guarded.select('id').maybeSingle();
    if (updateError || !data) {
      console.error('[referrals/email] referral send record failed', { id: existing.id, error: updateError });
      return { ok: false, reason: 'write_failed' };
    }
    return admitWrittenReferralEmail(service, { referrerFamilyId: input.referrerFamilyId, rowId: existing.id, created: false, sentAt: now });
  }

  const { data, error: insertError } = await service
    .from('referrals')
    .insert({
      code: input.code,
      referrer_family_id: input.referrerFamilyId,
      referred_family_id: null,
      referred_email: email,
      status: 'pending',
      source: REFERRAL_EMAIL_SOURCE,
      referrer_reward_cents: input.config.referrerRewardCents,
      referred_reward_cents: input.config.referredRewardCents,
      metadata: withReferralEmailSent({}, now) as ReferralMetadata,
    })
    .select('id')
    .maybeSingle();
  if (insertError || !data) {
    console.error('[referrals/email] referral invite insert failed', { familyId: input.referrerFamilyId, error: insertError });
    return { ok: false, reason: 'write_failed' };
  }
  return admitWrittenReferralEmail(service, { referrerFamilyId: input.referrerFamilyId, rowId: data.id, created: true, sentAt: now });
}

/**
 * Pauses before reading again while a send ranked past the limit withdraws.
 * Bounded: a send that never withdraws leaves this one throttled instead of
 * sent. That happens when an admitted send ranks after this one because this
 * request's clock is behind, or when another request's rollback failed.
 */
const ADMISSION_RECHECK_MS = [25, 50, 100, 200] as const;

/**
 * Admit a send that is already written, or withdraw it. Each racer reads
 * after its own write, so it sees its own send, and every racer ranks sends
 * the same way (see `decideReferralEmailAdmission`). Only this request's own
 * send is ever rolled back: its row by id, or its stamp on a reused row.
 */
async function admitWrittenReferralEmail(service: DB, input: {
  referrerFamilyId: string; rowId: string; created: boolean; sentAt: Date;
}): Promise<EmailInviteRecord> {
  const own = { rowId: input.rowId, created: input.created, sentAt: input.sentAt };
  for (let attempt = 0; ; attempt++) {
    const { rows, error } = await readEveryReferralPage((cursor) => {
      const page = service.from('referrals').select('id, metadata', { count: 'exact' })
        .eq('referrer_family_id', input.referrerFamilyId).order('id', { ascending: true }).limit(REFERRAL_PAGE_ROWS);
      return cursor === null ? page : page.gt('id', cursor);
    });
    if (error) {
      console.error('[referrals/email] referral admission read failed', { familyId: input.referrerFamilyId, error });
      await rollbackReferralEmailInvite(service, own);
      return { ok: false, reason: 'read_failed' };
    }
    const admission = decideReferralEmailAdmission(rows, { rowId: input.rowId, sentAt: input.sentAt });
    if (admission.verdict === 'admit') return { ok: true, rowId: input.rowId, created: input.created, remaining: admission.remaining };
    if (admission.verdict === 'missing') {
      console.error('[referrals/email] referral send missing after write', { id: input.rowId });
      return { ok: false, reason: 'write_failed' };
    }
    if (admission.verdict === 'wait' && attempt < ADMISSION_RECHECK_MS.length) {
      await new Promise((resolve) => setTimeout(resolve, ADMISSION_RECHECK_MS[attempt]));
      continue;
    }
    // A failed rollback is logged inside and leaves the send counted; either way no email goes.
    await rollbackReferralEmailInvite(service, own);
    return { ok: false, reason: 'throttled', retryAfterSec: admission.retryAfterSec };
  }
}

/**
 * Undo a recorded send whose email never left: this request's own send, and
 * nothing another request wrote. Uncertain cases leave the send counted.
 *
 * A fresh row is deleted only while it still holds exactly what its insert
 * wrote. A repeat invitation to the same address appends its send to this
 * row, and may already be admitted and emailed; deleting the row then took
 * that send out of the count, and the family could be emailed past its limit.
 * Otherwise, and on a reused row, ONE copy of this request's timestamp is
 * removed: two sends stamped in the same millisecond each own one copy.
 */
export async function rollbackReferralEmailInvite(service: DB, input: { rowId: string; created: boolean; sentAt: Date }): Promise<void> {
  if (input.created) {
    // A rollback of a row this request inserted, fenced on what the insert
    // wrote. An error leaves the invite recorded as sent, counted against the
    // family's limit for an email that never left. Logged, not raised, like
    // the update below. Audit C1-S9-64.
    const { data: dropped, error } = await service.from('referrals').delete()
      .eq('id', input.rowId).eq('status', 'pending')
      .eq('metadata', JSON.stringify(withReferralEmailSent({}, input.sentAt)))
      .select('id');
    if (error) {
      console.error('[referrals/email] invite rollback delete failed', { id: input.rowId, error });
      return;
    }
    if (wroteNoRows(dropped)) {
      // The row changed after the insert: another send landed on it (a repeat
      // to the same address), or it left `pending`. It is not this request's
      // alone to delete, so only this request's own timestamp comes off it.
      console.error('[referrals/email] invite rollback found its row changed; withdrawing only its own send', { id: input.rowId });
      await withdrawOwnReferralSend(service, input);
    }
    return;
  }
  await withdrawOwnReferralSend(service, input);
}

/** Take ONE copy of this request's timestamp off its row, under the row's full-metadata compare-and-set. */
async function withdrawOwnReferralSend(service: DB, input: { rowId: string; sentAt: Date }): Promise<void> {
  const { data, error } = await service.from('referrals').select('status, metadata').eq('id', input.rowId).maybeSingle();
  if (error || !data) {
    console.error('[referrals/email] invite rollback read failed', { id: input.rowId, error });
    return;
  }
  const times = referralEmailSendTimes(data.metadata);
  const own = times.lastIndexOf(input.sentAt.toISOString());
  if (own < 0) return;
  const kept = [...times.slice(0, own), ...times.slice(own + 1)];
  const base = data.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata) ? { ...(data.metadata as Record<string, unknown>) } : {};
  const query = service.from('referrals')
    .update({ metadata: { ...base, email_sent_at: kept } as ReferralMetadata })
    .eq('id', input.rowId).eq('status', data.status);
  // Failed delivery cannot undo a newer reward or another send's timestamp.
  const guarded = data.metadata == null ? query.is('metadata', null) : query.eq('metadata', JSON.stringify(data.metadata));
  const { data: unstamped, error: updateError } = await guarded.select('id');
  if (updateError || wroteNoRows(unstamped)) {
    console.error('[referrals/email] invite rollback update failed', { id: input.rowId, error: updateError ?? 'no rows updated' });
  }
}
