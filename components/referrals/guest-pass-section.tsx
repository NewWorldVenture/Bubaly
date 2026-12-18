import { unstable_rethrow } from 'next/navigation';
import { createServiceClient } from '@/lib/supabase/server';
import { getOrCreateReferralCode, getReferralConfigResult } from '@/lib/referrals/server';
import { referralLink } from '@/lib/referrals/core';
import { getGuestPassSummary } from '@/lib/referrals/guest-passes';
import { guestPassSlots } from '@/lib/referrals/guest-passes-core';
import { GuestPassCard } from '@/components/referrals/guest-pass-card';

/**
 * The guest-pass card, loaded on the server. It decorates the page it sits on
 * and gates nothing, so any failure is logged and the card is simply left out:
 * an unreadable pass count is never shown as a full set of passes, and a page
 * never fails because its promo could not load.
 */
export async function GuestPassSection({ familyId, familyName, userId }: {
  familyId: string;
  familyName: string | null;
  userId: string;
}) {
  try {
    const summary = await getGuestPassSummary(familyId);
    const { config } = summary;
    if (!config.enabled || config.passesPerFamily <= 0) return null;

    const [code, rewardResult] = await Promise.all([
      getOrCreateReferralCode(familyId, { familyName, userId }),
      getReferralConfigResult(createServiceClient()).catch((err: unknown) => {
        console.error('[guest-passes] referral reward read threw', { familyId, err });
        return null;
      }),
    ]);
    if (typeof code !== 'string' || !code.trim()) throw new Error('Referral code is unavailable.');

    // A failed reward read promises nothing rather than a placeholder amount.
    let rewardLabel: string | null = null;
    if (rewardResult && !rewardResult.error) {
      const reward = rewardResult.config;
      rewardLabel = reward.enabled && reward.referrerRewardCents > 0 ? reward.rewardLabel : null;
    } else if (rewardResult?.error) {
      console.error('[guest-passes] referral reward read failed', { familyId, error: rewardResult.error });
    }

    return (
      <GuestPassCard
        link={referralLink(code)}
        trialDays={config.trialDays}
        slots={guestPassSlots(config, summary.used)}
        left={summary.left}
        rewardLabel={rewardLabel}
      />
    );
  } catch (err) {
    unstable_rethrow(err);
    console.error('[guest-passes] card unavailable', { familyId, err });
    return null;
  }
}
