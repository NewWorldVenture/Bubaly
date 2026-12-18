import 'server-only';

// lib/referrals/guest-passes.ts — read the guest-pass settings, count a
// family's passes, and grant one to a newly referred family.
//
// The grant itself is `redeem_guest_pass` in the database (migration
// 20261218161000): it checks every abuse rule and extends the trial in one
// locked transaction. This module only supplies the settings and reads the
// answer. Granting is best-effort, like the referral capture it follows: a
// pass that cannot be granted is logged and never blocks onboarding.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { createServiceClient } from '@/lib/supabase/server';
import {
  DEFAULT_GUEST_PASS_CONFIG, GUEST_PASS_SETTINGS_KEY, guestPassesLeft, parseGuestPassRedemption, resolveGuestPassConfig,
  type GuestPassConfig, type GuestPassRedemption,
} from '@/lib/referrals/guest-passes-core';

type DB = SupabaseClient<Database>;
// guest_pass_redemptions and redeem_guest_pass are newer than the generated
// types; reached through the untyped client until types are regenerated.
type Untyped = SupabaseClient;

/**
 * The guest-pass settings. A missing row is the defaults (switched off); a
 * FAILED read is `error`, and every caller that would show or grant a pass
 * refuses on it rather than acting on placeholder numbers.
 */
export async function getGuestPassConfigResult(supabase: DB): Promise<{ config: GuestPassConfig; error: Error | null }> {
  const { data, error } = await supabase.from('marketing_settings').select('value').eq('key', GUEST_PASS_SETTINGS_KEY).maybeSingle();
  return {
    config: data ? resolveGuestPassConfig(data.value) : DEFAULT_GUEST_PASS_CONFIG,
    error: error ? new Error('Guest pass settings read failed') : null,
  };
}

/** Persist the settings (admin only — the caller must be gated). */
export async function setGuestPassConfig(supabase: DB, config: GuestPassConfig, actorId: string | null): Promise<void> {
  const { data, error } = await supabase.from('marketing_settings').upsert(
    { key: GUEST_PASS_SETTINGS_KEY, value: config as unknown as Database['public']['Tables']['marketing_settings']['Insert']['value'], updated_by: actorId },
    { onConflict: 'key' },
  ).select('key').maybeSingle();
  if (error || !data) throw error ?? new Error('Guest pass settings were not saved');
}

/** How many passes a family has given. Throws on a failed read: an unreadable count is not zero. */
export async function countGuestPassesUsed(service: DB, familyId: string): Promise<number> {
  const { count, error } = await (service as unknown as Untyped)
    .from('guest_pass_redemptions')
    .select('id', { count: 'exact', head: true })
    .eq('referrer_family_id', familyId);
  if (error) throw new Error('Guest pass count read failed');
  return typeof count === 'number' ? count : 0;
}

export type GuestPassSummary = {
  config: GuestPassConfig;
  used: number;
  left: number;
};

/** What the share card needs: the settings and how many passes this family has left. */
export async function getGuestPassSummary(familyId: string): Promise<GuestPassSummary> {
  const service = createServiceClient();
  const { config, error } = await getGuestPassConfigResult(service);
  if (error) throw error;
  const used = config.enabled ? await countGuestPassesUsed(service, familyId) : 0;
  return { config, used, left: guestPassesLeft(config, used) };
}

/**
 * Give a newly referred family its guest pass, if it may have one. Call after
 * the family's referral is recorded. Never throws.
 */
export async function grantGuestPass(input: { referredFamilyId: string; redeemedBy: string | null }): Promise<GuestPassRedemption> {
  try {
    const service = createServiceClient();
    const { config, error } = await getGuestPassConfigResult(service);
    if (error) {
      console.error('[guest-passes] settings read failed', { familyId: input.referredFamilyId });
      return { ok: false, reason: 'failed' };
    }
    if (!config.enabled) return { ok: false, reason: 'off' };
    const { data, error: rpcError } = await (service as unknown as Untyped).rpc('redeem_guest_pass', {
      p_referred_family_id: input.referredFamilyId,
      p_redeemed_by: input.redeemedBy,
      p_passes_per_family: config.passesPerFamily,
      p_trial_days: config.trialDays,
    });
    if (rpcError) {
      console.error('[guest-passes] redeem failed', { familyId: input.referredFamilyId, error: rpcError });
      return { ok: false, reason: 'failed' };
    }
    const outcome = parseGuestPassRedemption(data);
    if (!outcome.ok && outcome.reason !== 'no_referral') {
      console.info('[guest-passes] no pass granted', { familyId: input.referredFamilyId, reason: outcome.reason });
    }
    return outcome;
  } catch (err) {
    console.error('[guest-passes] redeem threw', { familyId: input.referredFamilyId, err });
    return { ok: false, reason: 'failed' };
  }
}
