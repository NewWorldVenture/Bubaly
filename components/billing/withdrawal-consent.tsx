'use client';

// Asks a buyer in the EU/EEA or the UK to start the one plan inside their
// 14-day cancellation period (lib/billing/withdrawal-consent.ts). Shown when
// checkout or change-plan answers WITHDRAWAL_CONSENT_CODE; the buyer ticks the
// box themselves, and only then is the request sent again with startNow.
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/components/i18n/locale-provider';

export { WITHDRAWAL_CONSENT_CODE } from '@/lib/billing/withdrawal-consent';

export function WithdrawalConsent({ pending, onContinue, onBack }: {
  pending: boolean;
  onContinue: () => void;
  onBack: () => void;
}) {
  const t = useTranslations();
  const [ticked, setTicked] = useState(false);
  const id = useId();
  return (
    <div className="space-y-3 rounded-2xl border border-border bg-surface/40 p-4 text-left">
      <p className="text-sm font-semibold text-fg">{t('withdrawalConsent.title')}</p>
      <p className="text-xs text-muted">{t('withdrawalConsent.body')}</p>
      <label htmlFor={id} className="flex items-start gap-2 text-sm text-fg">
        <input id={id} type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} className="mt-1 h-4 w-4 shrink-0" />
        <span>{t('withdrawalConsent.checkbox')}</span>
      </label>
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onBack} disabled={pending}>{t('withdrawalConsent.back')}</Button>
        <Button size="sm" onClick={onContinue} disabled={!ticked || pending} loading={pending}>{t('withdrawalConsent.continue')}</Button>
      </div>
    </div>
  );
}
