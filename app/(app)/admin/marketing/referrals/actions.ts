'use server';

import { revalidatePath } from 'next/cache';
import { requireMarketingAdmin, logMarketingAudit, marketingActionFailure } from '@/lib/marketing/admin';
import { getReferralConfigResult, setReferralConfig } from '@/lib/referrals/server';
import { MAX_REFERRAL_REWARD_CENTS, resolveReferralConfig, rewardCentsFromDollars, rewardLabelMatchesAmounts } from '@/lib/referrals/core';
import { refuseInput } from '@/lib/actions/refusal';
import { getGuestPassConfigResult, setGuestPassConfig } from '@/lib/referrals/guest-passes';
import {
  MAX_GUEST_PASSES_PER_FAMILY, MAX_GUEST_PASS_TRIAL_DAYS, wholeNumberFromField, type GuestPassConfig,
} from '@/lib/referrals/guest-passes-core';

export async function saveReferralConfigAction(formData: FormData) {
  const { supabase, actorId, actorEmail } = await requireMarketingAdmin();

  // Each amount becomes a real Stripe credit to both families on every referral
  // made while it stands, so an amount out of bounds is refused, never clamped.
  const referrerRewardCents = rewardCentsFromDollars(String(formData.get('referrerRewardDollars') ?? ''));
  const referredRewardCents = rewardCentsFromDollars(String(formData.get('referredRewardDollars') ?? ''));
  if (referrerRewardCents === null || referredRewardCents === null) {
    refuseInput(`Each reward must be a whole number of cents from $0 to $${MAX_REFERRAL_REWARD_CENTS / 100}.`);
  }
  const config = resolveReferralConfig({
    enabled: formData.get('enabled') === 'on',
    referrerRewardCents,
    referredRewardCents,
    rewardLabel: String(formData.get('rewardLabel') || ''),
  });
  if (!rewardLabelMatchesAmounts(config)) refuseInput('The reward label states an amount the rewards do not pay.');

  // The audit row is the only history of the amounts, so it records both sides.
  const { config: previous, error: readError } = await getReferralConfigResult(supabase);
  if (readError) marketingActionFailure('read the current referral program settings', readError);

  try {
    await setReferralConfig(supabase, config, actorId);
  } catch (error) {
    marketingActionFailure('save the referral program settings', error);
  }
  await logMarketingAudit(supabase, {
    actorId, actorEmail, action: 'update', resource: 'referral_program', metadata: { previous, next: config },
  });
  revalidatePath('/admin/marketing/referrals');
}

export async function saveGuestPassConfigAction(formData: FormData) {
  const { supabase, actorId, actorEmail } = await requireMarketingAdmin();

  // Each pass is real free time for a new family, and the count is how many a
  // family may hand out, so a number out of bounds is refused, never clamped.
  const passesPerFamily = wholeNumberFromField(String(formData.get('passesPerFamily') ?? ''), 0, MAX_GUEST_PASSES_PER_FAMILY);
  if (passesPerFamily === null) {
    refuseInput(`Passes per family must be a whole number from 0 to ${MAX_GUEST_PASSES_PER_FAMILY}.`);
  }
  const trialDays = wholeNumberFromField(String(formData.get('trialDays') ?? ''), 1, MAX_GUEST_PASS_TRIAL_DAYS);
  if (trialDays === null) {
    refuseInput(`Free trial days per pass must be a whole number from 1 to ${MAX_GUEST_PASS_TRIAL_DAYS}.`);
  }
  const config: GuestPassConfig = { enabled: formData.get('enabled') === 'on', passesPerFamily, trialDays };

  // The audit row is the only history of the settings, so it records both sides.
  const { config: previous, error: readError } = await getGuestPassConfigResult(supabase);
  if (readError) marketingActionFailure('read the current guest pass settings', readError);

  try {
    await setGuestPassConfig(supabase, config, actorId);
  } catch (error) {
    marketingActionFailure('save the guest pass settings', error);
  }
  await logMarketingAudit(supabase, {
    actorId, actorEmail, action: 'update', resource: 'guest_passes', metadata: { previous, next: config },
  });
  revalidatePath('/admin/marketing/referrals');
}
