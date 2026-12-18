'use client';

// The guest-pass card: "Give friends N free days". It shows how many passes the
// family still has (one ticket per pass, solid while it is left, dashed once it
// is used) and the family's referral link to share. A pass is only the referral
// link with a gift attached, so the link stays copyable after every pass is
// used: a family that signs up through it is still an ordinary referral.

import { useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Ticket } from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { usePlural, useTranslations } from '@/components/i18n/locale-provider';

export type GuestPassCardProps = {
  link: string;
  trialDays: number;
  /** One per pass: true = still available. */
  slots: boolean[];
  left: number;
  /** The referral reward to the sharer, or null when there is none to promise. */
  rewardLabel: string | null;
};

export function GuestPassCard({ link, trialDays, slots, left, rewardLabel }: GuestPassCardProps) {
  const t = useTranslations();
  const plural = usePlural();
  const { error: toastError } = useToast();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toastError(t('guestPassCard.couldNotCopy'));
    }
  }

  return (
    <section className="rounded-3xl border border-border bg-surface/40 p-6" data-testid="guest-pass-card">
      <h2 className="text-base font-semibold">{plural('guestPassCard.heading', trialDays)}</h2>
      <p className="mt-1 text-sm text-muted">
        {plural('guestPassCard.body', trialDays)}
        {rewardLabel ? <> {t('guestPassCard.reward', { reward: rewardLabel })}</> : null}{' '}
        <Link href="/terms/guest-passes" className="underline underline-offset-2 hover:text-fg">
          {t('guestPassCard.termsApply')}
        </Link>
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-bg px-4 py-3">
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="sr-only">{plural('guestPassCard.passesLeft', slots.length, { left })}</span>
          {slots.map((available, i) => (
            <Ticket
              key={i}
              aria-hidden="true"
              data-pass={available ? 'left' : 'used'}
              className={available ? 'h-5 w-5 fill-brand text-brand-text' : 'h-5 w-5 text-muted'}
              strokeDasharray={available ? undefined : '3 2'}
            />
          ))}
        </div>
        <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-border sm:block" />
        <span className="order-last min-w-0 basis-full truncate text-sm text-muted sm:order-none sm:basis-0 sm:flex-1" title={link}>
          {link}
        </span>
        <button
          type="button"
          onClick={copy}
          className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-semibold hover:bg-elevated"
        >
          {copied ? <Check aria-hidden="true" className="h-4 w-4 text-emerald-400" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
          {copied ? t('guestPassCard.copied') : t('guestPassCard.copyLink')}
        </button>
      </div>

      {left === 0 && slots.length > 0 && (
        <p className="mt-3 text-xs text-muted" data-testid="guest-pass-all-used">{t('guestPassCard.allUsed')}</p>
      )}
    </section>
  );
}
