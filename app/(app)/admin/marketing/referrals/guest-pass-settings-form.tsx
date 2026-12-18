'use client';

import { useState } from 'react';
import {
  MAX_GUEST_PASSES_PER_FAMILY, MAX_GUEST_PASS_TRIAL_DAYS, type GuestPassConfig,
} from '@/lib/referrals/guest-passes-core';
import { useTranslations } from '@/components/i18n/locale-provider';
import { SubmitButton } from '@/components/ui/submit-button';

export function GuestPassSettingsForm({ config, action }: {
  config: GuestPassConfig;
  action: (formData: FormData) => Promise<void>;
}) {
  const t = useTranslations();
  const [saved, setSaved] = useState(false);

  return (
    <form
      action={async (fd) => { await action(fd); setSaved(true); setTimeout(() => setSaved(false), 2000); }}
      className="space-y-3 text-sm"
    >
      <label className="flex items-center justify-between gap-2">
        <span>{t('adminGuestPassSettings.guestPassesEnabled')}</span>
        <input type="checkbox" name="enabled" defaultChecked={config.enabled} className="h-4 w-4 accent-[var(--brand)]" />
      </label>
      <label className="block">
        <span className="text-xs text-muted">{t('adminGuestPassSettings.passesPerFamily', { max: MAX_GUEST_PASSES_PER_FAMILY })}</span>
        <input type="number" name="passesPerFamily" min="0" max={MAX_GUEST_PASSES_PER_FAMILY} step="1" required defaultValue={config.passesPerFamily.toString()}
          className="mt-1 h-9 w-full rounded-lg border border-border bg-bg px-3" />
      </label>
      <label className="block">
        <span className="text-xs text-muted">{t('adminGuestPassSettings.trialDaysPerPass', { max: MAX_GUEST_PASS_TRIAL_DAYS })}</span>
        <input type="number" name="trialDays" min="1" max={MAX_GUEST_PASS_TRIAL_DAYS} step="1" required defaultValue={config.trialDays.toString()}
          className="mt-1 h-9 w-full rounded-lg border border-border bg-bg px-3" />
      </label>
      <p className="text-xs text-muted">{t('adminGuestPassSettings.sharerRewardIsTheReferrerReward')}</p>
      <SubmitButton className="w-full rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-white hover:brightness-95">
        {saved ? t('adminGuestPassSettings.saved') : t('adminGuestPassSettings.saveGuestPassSettings')}
      </SubmitButton>
    </form>
  );
}
