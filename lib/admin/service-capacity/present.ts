/**
 * Words for the capacity numbers, shared by the Services & Growth screen, the
 * admin banner and the alert email, so the three always say the same thing.
 * Pure: the caller hands in its translator and formatters.
 */
import { serviceById, type ServiceDef, type UpgradeStep } from './catalog';
import { fmtPct, fmtUsage } from './format';
import type { MetricView } from './store';

export type T = (key: string, params?: Record<string, string | number>) => string;

export type Fmt = {
  fmtDate: (value: string | Date | null | undefined, pattern?: string) => string;
  fmtNumber: (value: number) => string;
  fmtTimeAgo: (value: string | Date | null | undefined) => string;
  fmtMoney: (cents: number, currency?: string) => string;
};

/** A list price in US dollars, written the way the reader's locale writes money. */
export function usd(fmt: Fmt, amount: number): string {
  return fmt.fmtMoney(Math.round(amount * 100), 'USD');
}

const PLAN_KEYS: Record<string, string> = {
  free: 'serviceGrowth.planName.free',
  pro: 'serviceGrowth.planName.pro',
  hobby: 'serviceGrowth.planName.hobby',
  credits: 'serviceGrowth.planName.credits',
  payg: 'serviceGrowth.planName.payg',
  trial: 'serviceGrowth.planName.trial',
  paid: 'serviceGrowth.planName.paid',
  standard: 'serviceGrowth.planName.standard',
  testing: 'serviceGrowth.planName.testing',
  published: 'serviceGrowth.planName.published',
  pro_budget: 'serviceGrowth.planName.proBudget',
};

export function planName(t: T, plan: string): string {
  const key = PLAN_KEYS[plan];
  return key ? t(key) : plan;
}

export function priceText(t: T, fmt: Fmt, step: UpgradeStep): string {
  if (step.oneTimeUsd !== undefined) return t('serviceGrowth.priceOneTime', { price: usd(fmt, step.oneTimeUsd) });
  if (step.monthlyUsd !== null) return t('serviceGrowth.priceMonthly', { price: usd(fmt, step.monthlyUsd) });
  return t('serviceGrowth.priceByUse');
}

/** "410 MB of 500 MB", or just "410 MB" when there is no ceiling, or "—". */
export function valueText(t: T, fmt: Fmt, view: MetricView): string {
  const a = view.assessment;
  if (!a) return '—';
  const used = fmtUsage(view.unit, a.used, fmt.fmtNumber);
  if (a.limit === null || a.fraction === null) return used;
  return t('serviceGrowth.usedOf', {
    used,
    limit: fmtUsage(view.unit, a.limit, fmt.fmtNumber),
    pct: fmtPct(a.fraction),
  });
}

/** The one line under a metric's bar. */
export function noteText(t: T, fmt: Fmt, view: MetricView, service: ServiceDef, storageReady: boolean): string {
  const a = view.assessment;
  if (!a) {
    if (view.status === 'not_set_up') {
      return t('serviceGrowth.notSetUp', { vars: service.envVars.join(', ') });
    }
    if (view.detail === 'migration_missing') return t('serviceGrowth.needsDatabaseUpdate');
    if (view.status === 'error') return t('serviceGrowth.readError');
    return t('serviceGrowth.noReadingYet');
  }
  const parts: string[] = [];
  if (a.reason === 'over') parts.push(t('serviceGrowth.overLimit'));
  else if (a.projectedAt) parts.push(t('serviceGrowth.fullAround', { date: fmt.fmtDate(a.projectedAt), days: a.daysLeft ?? 0 }));
  else if (a.limit !== null) {
    const kind = service.metrics.find((m) => m.id === view.metricId)?.kind;
    if (kind === 'daily') parts.push(t('serviceGrowth.resetsDaily'));
    else if (kind === 'monthly') parts.push(t('serviceGrowth.resetsMonthly'));
    else parts.push(storageReady ? t('serviceGrowth.noTrendYet') : t('serviceGrowth.needsDatabaseUpdate'));
  }
  if (view.status === 'error') parts.push(t('serviceGrowth.showingLastReading', { when: fmt.fmtTimeAgo(view.capturedAt) }));
  else if (view.status === 'from_history' && view.capturedAt) parts.push(t('serviceGrowth.lastReading', { when: fmt.fmtTimeAgo(view.capturedAt) }));
  return parts.join(' ');
}

/** One sentence naming the service, the metric and how close it is, for the banner and the alert. */
export function headline(t: T, fmt: Fmt, view: MetricView): string {
  const service = serviceById(view.serviceId);
  const a = view.assessment;
  const name = service?.name ?? view.serviceId;
  const metric = t(view.labelKey);
  if (!a || a.fraction === null) return t('serviceGrowth.headlineUnknown', { service: name, metric });
  if (a.reason === 'over') return t('serviceGrowth.headlineOver', { service: name, metric });
  if (a.reason === 'soon' && a.projectedAt) {
    return t('serviceGrowth.headlineSoon', { service: name, metric, pct: fmtPct(a.fraction), date: fmt.fmtDate(a.projectedAt) });
  }
  return t('serviceGrowth.headlinePct', { service: name, metric, pct: fmtPct(a.fraction) });
}
