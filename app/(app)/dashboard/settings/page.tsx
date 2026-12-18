import type { Metadata } from 'next';
import { getTranslations } from '@/lib/i18n/server';
import { SettingsModule } from '@/components/modules/settings-module';
import { ProfileNudge } from '@/components/marketing/profile-nudge';
import { DisplayComfort } from '@/components/app/display-comfort';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { getReferralConfigResult } from '@/lib/referrals/server';
import type { ReferralConfig } from '@/lib/referrals/core';
import { unstable_rethrow } from 'next/navigation';
import { requireUserContext } from '@/lib/supabase/auth';
import { resolveFeatureEntitlement } from '@/lib/server/feature-entitlement';
import { GuestPassSection } from '@/components/referrals/guest-pass-section';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.settings') };
}
export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  // The invite-success referral prompt quotes the program's real amounts. A
  // failed settings read is logged and the prompt falls back to the defaults
  // inside the module (this read decorates a promo; it gates nothing).
  let referralConfig: ReferralConfig | undefined;
  try {
    const result = await getReferralConfigResult(createServiceClient());
    if (result.error) console.error('[settings] referral config read failed', result.error);
    else referralConfig = result.config;
  } catch (err) {
    console.error('[settings] referral config read failed', err);
  }

  // The guest-pass card is a promo too: shown only where /referrals itself is
  // open to the family, and left out (logged) when the context cannot be read.
  // Resolved here rather than rendered as an async child, so the page renders
  // in one pass (the section renders null on a failed read of its own).
  let guestPasses: Awaited<ReturnType<typeof GuestPassSection>> = null;
  try {
    const ctx = await requireUserContext();
    const entitlement = await resolveFeatureEntitlement(await createServer(), ctx.active.familyId, '/referrals');
    if (entitlement.allowed) {
      guestPasses = await GuestPassSection({ familyId: ctx.active.familyId, familyName: ctx.active.family.name, userId: ctx.user.id });
    }
  } catch (err) {
    unstable_rethrow(err);
    console.error('[settings] guest pass context unavailable', err);
  }

  return (
    <div className="space-y-4">
      <div className="mx-auto w-full max-w-3xl space-y-4 px-4 pt-4 sm:px-6">
        <ProfileNudge />
        <DisplayComfort />
        {guestPasses}
      </div>
      <SettingsModule referralConfig={referralConfig} />
    </div>
  );
}
