'use client';

// components/helpers/helper-pass-closed.tsx — what a helper pass link shows
// when it does not open now: not yet, over, turned off by the parents, or
// unknown. It names no family, no child and no helper: a guessed or forwarded
// link learns nothing from it.

import { CalendarClock, Clock, Link2Off, ShieldOff, Hand, CheckCircle2 } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';

export type ClosedKind = 'not_found' | 'scheduled' | 'ended' | 'revoked' | 'locked' | 'unavailable' | 'rate_limited' | 'done';

const ICON: Record<ClosedKind, typeof Clock> = {
  not_found: Link2Off,
  scheduled: CalendarClock,
  ended: Clock,
  revoked: ShieldOff,
  locked: ShieldOff,
  unavailable: Clock,
  rate_limited: Hand,
  done: CheckCircle2,
};

type T = ReturnType<typeof useTranslations>;

/**
 * Each kind's words, as literal keys: this is a public surface with a scoped
 * catalogue (HELPER_PASS_SCOPE), where every key must be readable statically
 * (tests/i18n-client-scope.test.ts).
 */
function copyFor(t: T, kind: ClosedKind): { title: string; body: string } {
  switch (kind) {
    case 'scheduled': return { title: t('helpers.closedScheduledTitle'), body: t('helpers.closedScheduledBody') };
    case 'ended': return { title: t('helpers.closedEndedTitle'), body: t('helpers.closedEndedBody') };
    case 'revoked': return { title: t('helpers.closedRevokedTitle'), body: t('helpers.closedRevokedBody') };
    case 'locked': return { title: t('helpers.closedLockedTitle'), body: t('helpers.closedLockedBody') };
    case 'unavailable': return { title: t('helpers.closedUnavailableTitle'), body: t('helpers.closedUnavailableBody') };
    case 'rate_limited': return { title: t('helpers.closedRateLimitedTitle'), body: t('helpers.closedRateLimitedBody') };
    case 'done': return { title: t('helpers.closedDoneTitle'), body: t('helpers.closedDoneBody') };
    default: return { title: t('helpers.closedNotFoundTitle'), body: t('helpers.closedNotFoundBody') };
  }
}

export function HelperPassClosed({ kind, startsAt }: { kind: ClosedKind; startsAt?: string | null }) {
  const t = useTranslations();
  const copy = copyFor(t, kind);
  const { fmtDateTime } = useFormat();
  const Icon = ICON[kind];
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-4 py-10 text-center">
      <div className="grid h-14 w-14 place-items-center rounded-2xl bg-brand/15">
        <Icon className="h-7 w-7 text-brand-text" aria-hidden />
      </div>
      <h1 className="text-2xl font-bold">{copy.title}</h1>
      <p className="rounded-2xl border border-border bg-surface/40 p-5 text-sm text-muted">{copy.body}</p>
      {kind === 'scheduled' && startsAt && (
        <p className="text-sm font-semibold">{t('helpers.opensAt', { time: fmtDateTime(startsAt) })}</p>
      )}
      <p className="text-xs text-muted">{t('helpers.closedFooter')}</p>
    </main>
  );
}
