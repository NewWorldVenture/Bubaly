/**
 * The notice a yearly subscriber gets before their plan renews.
 *
 * California's automatic-renewal law (as amended from July 1, 2025) asks for a
 * notice between 15 and 45 days before a renewal of a year or longer. Stripe can
 * send its own upcoming-renewal email, but that setting covers every product on
 * the Stripe account and fires only 7 days ahead, so Bubaly sends its own: aimed
 * at 30 days before the renewal, and never later than 15 days before it, so a
 * day the scheduler misses still lands inside the window.
 *
 * One notice per renewal. The renewal it was sent for is stamped on the Stripe
 * subscription's metadata (RENEWAL_NOTICE_METADATA_KEY), which survives every
 * deploy and needs no table; the send itself goes under an idempotency key for
 * that renewal, so two runs that read the stamp before either wrote it are
 * folded into one email by the provider.
 */

export const RENEWAL_NOTICE_LEAD_DAYS = 30;
export const RENEWAL_NOTICE_LATEST_DAYS = 15;
export const RENEWAL_NOTICE_METADATA_KEY = 'bubaly_renewal_notice_for';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The earliest and latest renewal time (ms) a run at `now` should send for. */
export function renewalNoticeWindow(now: number): { from: number; to: number } {
  return { from: now + RENEWAL_NOTICE_LATEST_DAYS * DAY_MS, to: now + RENEWAL_NOTICE_LEAD_DAYS * DAY_MS };
}

export type RenewalCandidate = {
  /** Stripe subscription status. */
  status: string;
  cancelAtPeriodEnd: boolean;
  /** The billing interval of the subscription's price, as Stripe names it. */
  interval: string | null;
  /** When the current period ends and the renewal charge is made, in Unix seconds. */
  periodEnd: number | null;
  /** The renewal a notice was already sent for (the stamp's value), if any. */
  alreadySentFor: string | null;
};

export type RenewalDecision =
  | { send: true; renewalKey: string }
  | { send: false; reason: 'not_active' | 'cancelling' | 'not_yearly' | 'no_period_end' | 'outside_window' | 'already_sent' };

/** Whether this subscription gets its renewal notice now. */
export function decideRenewalNotice(sub: RenewalCandidate, now: number): RenewalDecision {
  if (sub.status !== 'active') return { send: false, reason: 'not_active' };
  if (sub.cancelAtPeriodEnd) return { send: false, reason: 'cancelling' };
  if (sub.interval !== 'year') return { send: false, reason: 'not_yearly' };
  if (sub.periodEnd === null || !Number.isFinite(sub.periodEnd)) return { send: false, reason: 'no_period_end' };
  const at = sub.periodEnd * 1000;
  const { from, to } = renewalNoticeWindow(now);
  if (at < from || at > to) return { send: false, reason: 'outside_window' };
  const renewalKey = String(Math.trunc(sub.periodEnd));
  if (sub.alreadySentFor === renewalKey) return { send: false, reason: 'already_sent' };
  return { send: true, renewalKey };
}

/** The provider's idempotency key for one subscription's one renewal. */
export function renewalNoticeIdempotencyKey(subscriptionId: string, renewalKey: string): string {
  return `renewal-notice:${subscriptionId}:${renewalKey}`;
}

/** An amount in the price's own currency, e.g. "$100.00". */
export function formatRenewalAmount(minorUnits: number, currency: string, locale = 'en-US'): string {
  const code = currency.toUpperCase();
  const digits = new Intl.NumberFormat(locale, { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
  return new Intl.NumberFormat(locale, { style: 'currency', currency: code }).format(minorUnits / 10 ** digits);
}

/** The renewal day, written out. Stripe's clock is UTC, so the day is UTC's. */
export function formatRenewalDate(periodEnd: number, locale = 'en-US'): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(periodEnd * 1000));
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

type Translate = (key: string, values?: Record<string, string>) => string;

/** The email itself. Every value is escaped; the link is the app's own billing page. */
export function renewalNoticeEmail(t: Translate, input: { date: string; amount: string; billingUrl: string }): { subject: string; html: string } {
  const values = { date: input.date, amount: input.amount };
  const p = (text: string) => `<p>${escapeHtml(text)}</p>`;
  const html = [
    p(t('renewalNotice.renews', values)),
    p(t('renewalNotice.keep')),
    `<p>${escapeHtml(t('renewalNotice.cancel', values))} <a href="${escapeHtml(input.billingUrl)}">${escapeHtml(t('renewalNotice.billingLink'))}</a></p>`,
    p(t('renewalNotice.noRefund')),
  ].join('\n');
  return { subject: t('renewalNotice.subject', values), html };
}
