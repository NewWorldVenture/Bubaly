'use client';

// One outside service on Admin → Services & Growth: how close it is to its
// limit, and the one button that upgrades it. Every text arrives already
// translated from the server page; the buttons ask before they act.

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ExternalLink, Zap, CheckCircle2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm';
import { useToast } from '@/components/ui/toast';
import { useTranslations } from '@/components/i18n/locale-provider';
import { cn } from '@/lib/utils/cn';
import { safeWebLink } from '@/lib/utils/safe-link';
import {
  applySupabaseComputeAction, logUpgradeLinkAction, markUpgradedAction,
} from '@/app/(app)/admin/growth/actions';

export type Level = 'ok' | 'watch' | 'act';

export type MetricRow = {
  id: string;
  label: string;
  value: string;
  fraction: number | null;
  level: Level;
  /** "Full around Jan 9", "No trend yet", or why there is no number. */
  note: string;
};

export type ServiceCardProps = {
  serviceId: string;
  name: string;
  role: string;
  planLabel: string;
  planNote: string | null;
  level: Level;
  metrics: MetricRow[];
  /** The next step up, when there is one. */
  upgrade: {
    url: string;
    toPlan: string;
    toPlanLabel: string;
    price: string;
    gain: string;
  } | null;
  /** Supabase only, once its organization is on a paid plan: the true one-click upgrade. */
  compute: {
    currentName: string;
    nextId: string;
    nextName: string;
    nextMonthlyUsd: number | null;
    price: string;
  } | null;
  /** False until the database update for this screen is applied. */
  canMark: boolean;
  /** No billing page to open (Stripe charges per payment). */
  billingUrl: string;
};

const TONE: Record<Level, 'success' | 'warning' | 'danger'> = { ok: 'success', watch: 'warning', act: 'danger' };
const BAR: Record<Level, string> = { ok: 'bg-success', watch: 'bg-warning', act: 'bg-danger' };

export function ServiceCard(props: ServiceCardProps) {
  const t = useTranslations();
  const router = useRouter();
  const confirm = useConfirm();
  const { success, error: toastError } = useToast();
  const [pending, start] = useTransition();
  const [opened, setOpened] = useState(false);

  const levelLabel = {
    ok: t('serviceGrowth.level.ok'),
    watch: t('serviceGrowth.level.watch'),
    act: t('serviceGrowth.level.act'),
  }[props.level];

  function openBilling(toPlan: string) {
    setOpened(true);
    // The link opens on its own; this only records the press in the audit log,
    // and says so if the record could not be written.
    void logUpgradeLinkAction(props.serviceId, toPlan)
      .then((res) => { if (!res.ok) toastError(res.error); })
      .catch(() => toastError(t('serviceGrowth.actionFailed')));
  }

  async function markUpgraded() {
    if (!props.upgrade) return;
    const ok = await confirm({
      title: t('serviceGrowth.markConfirmTitle', { service: props.name, plan: props.upgrade.toPlanLabel }),
      body: t('serviceGrowth.markConfirmBody', { service: props.name, plan: props.upgrade.toPlanLabel }),
      confirmLabel: t('serviceGrowth.markConfirmYes'),
      destructive: false,
    });
    if (!ok) return;
    const toPlan = props.upgrade.toPlan;
    start(async () => {
      const res = await markUpgradedAction(props.serviceId, toPlan);
      if (res.ok) {
        success(res.message ?? t('serviceGrowth.markedDone'));
        setOpened(false);
        router.refresh();
      } else toastError(res.error);
    });
  }

  async function upgradeCompute() {
    const c = props.compute;
    if (!c) return;
    const ok = await confirm({
      title: t('serviceGrowth.computeConfirmTitle', { service: props.name, size: c.nextName }),
      body: t('serviceGrowth.computeConfirmBody', { price: c.price }),
      confirmLabel: t('serviceGrowth.upgradeNow'),
      destructive: false,
    });
    if (!ok) return;
    start(async () => {
      const res = await applySupabaseComputeAction(props.serviceId, c.nextId, c.nextMonthlyUsd);
      if (res.ok) success(res.message ?? t('serviceGrowth.computeDone'));
      else toastError(res.error);
      router.refresh();
    });
  }

  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{props.name}</h2>
          <p className="text-sm text-muted">{props.role}</p>
        </div>
        <Badge tone={TONE[props.level]} className="shrink-0">{levelLabel}</Badge>
      </div>

      <p className="text-xs text-muted">
        {props.planLabel}
        {props.planNote ? <span> · {props.planNote}</span> : null}
      </p>

      {props.metrics.length > 0 ? (
        <ul className="space-y-3">
          {props.metrics.map((m) => (
            <li key={m.id} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium">{m.label}</span>
                <span className="tabular-nums text-muted">{m.value}</span>
              </div>
              {m.fraction !== null ? (
                <div
                  className="h-2 w-full overflow-hidden rounded-full bg-elevated"
                  role="progressbar"
                  aria-label={m.label}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.min(100, Math.round(m.fraction * 100))}
                >
                  <div className={cn('h-full rounded-full', BAR[m.level])} style={{ width: `${Math.min(100, Math.max(2, m.fraction * 100))}%` }} />
                </div>
              ) : null}
              <p className="text-xs text-muted">{m.note}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{t('serviceGrowth.noMeter')}</p>
      )}

      {props.compute ? (
        <div className="space-y-2 rounded-xl border border-border/60 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand"><Zap className="h-3 w-3" /> {t('serviceGrowth.oneClick')}</Badge>
            <span className="text-sm">{t('serviceGrowth.computeNow', { size: props.compute.currentName })}</span>
          </div>
          <Button className="w-full sm:w-auto" onClick={upgradeCompute} disabled={pending}>
            {t('serviceGrowth.computeUpgrade', { size: props.compute.nextName, price: props.compute.price })}
          </Button>
        </div>
      ) : null}

      {props.upgrade ? (
        <div className="space-y-2 rounded-xl border border-border/60 p-3">
          <p className="text-sm">
            <span className="font-medium">{t('serviceGrowth.upgradeTo', { plan: props.upgrade.toPlanLabel })}</span>
            <span className="text-muted"> · {props.upgrade.price}</span>
          </p>
          <p className="text-xs text-muted">{props.upgrade.gain}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <a
              href={safeWebLink(props.upgrade.url) ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => openBilling(props.upgrade!.toPlan)}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-brand-fg shadow-glow transition hover:brightness-95"
            >
              {t('serviceGrowth.upgradeOn', { service: props.name })} <ExternalLink className="h-4 w-4" />
            </a>
            {props.canMark ? (
              <Button variant={opened ? 'primary' : 'outline'} onClick={markUpgraded} disabled={pending}>
                <CheckCircle2 className="h-4 w-4" /> {t('serviceGrowth.markUpgraded')}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <a
          href={safeWebLink(props.billingUrl) ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-brand-text hover:underline"
        >
          {t('serviceGrowth.openBilling', { service: props.name })} <ExternalLink className="h-4 w-4" />
        </a>
      )}
    </Card>
  );
}
