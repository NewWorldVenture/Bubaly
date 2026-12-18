import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { at } from './helpers/source-order';
import {
  RENEWAL_NOTICE_LATEST_DAYS,
  RENEWAL_NOTICE_LEAD_DAYS,
  decideRenewalNotice,
  formatRenewalAmount,
  renewalNoticeEmail,
  renewalNoticeIdempotencyKey,
} from '@/lib/billing/renewal-notice';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2027-03-01T15:00:00Z');
const inDays = (d: number) => Math.floor((NOW + d * DAY) / 1000);
const yearly = (periodEnd: number | null, extra: Partial<Parameters<typeof decideRenewalNotice>[0]> = {}) => ({
  status: 'active', cancelAtPeriodEnd: false, interval: 'year', periodEnd, alreadySentFor: null, ...extra,
});

describe('a yearly renewal notice', () => {
  it('sits inside California’s 15 to 45 day window', () => {
    expect(RENEWAL_NOTICE_LEAD_DAYS).toBeLessThanOrEqual(45);
    expect(RENEWAL_NOTICE_LATEST_DAYS).toBeGreaterThanOrEqual(15);
    expect(RENEWAL_NOTICE_LATEST_DAYS).toBeLessThan(RENEWAL_NOTICE_LEAD_DAYS);
  });

  it('goes out 30 days ahead, and still goes out on a later day while 15 or more remain', () => {
    expect(decideRenewalNotice(yearly(inDays(30)), NOW).send).toBe(true);
    expect(decideRenewalNotice(yearly(inDays(20)), NOW).send).toBe(true);
    expect(decideRenewalNotice(yearly(inDays(15)), NOW).send).toBe(true);
  });

  it('does not go out too early or too late', () => {
    expect(decideRenewalNotice(yearly(inDays(31)), NOW)).toEqual({ send: false, reason: 'outside_window' });
    expect(decideRenewalNotice(yearly(inDays(14)), NOW)).toEqual({ send: false, reason: 'outside_window' });
  });

  it('goes once per renewal, and again for next year’s', () => {
    const end = inDays(30);
    expect(decideRenewalNotice(yearly(end, { alreadySentFor: String(end) }), NOW)).toEqual({ send: false, reason: 'already_sent' });
    expect(decideRenewalNotice(yearly(end, { alreadySentFor: String(end - 365 * 86400) }), NOW).send).toBe(true);
  });

  it('skips monthly plans, cancelling plans and anything not active', () => {
    expect(decideRenewalNotice(yearly(inDays(30), { interval: 'month' }), NOW)).toEqual({ send: false, reason: 'not_yearly' });
    expect(decideRenewalNotice(yearly(inDays(30), { cancelAtPeriodEnd: true }), NOW)).toEqual({ send: false, reason: 'cancelling' });
    expect(decideRenewalNotice(yearly(inDays(30), { status: 'past_due' }), NOW)).toEqual({ send: false, reason: 'not_active' });
    expect(decideRenewalNotice(yearly(null), NOW)).toEqual({ send: false, reason: 'no_period_end' });
  });

  it('keys each send to one subscription’s one renewal', () => {
    expect(renewalNoticeIdempotencyKey('sub_1', '1800000000')).toBe('renewal-notice:sub_1:1800000000');
  });

  it('formats an amount in its own currency', () => {
    expect(formatRenewalAmount(12345, 'usd')).toBe('$123.45');
    expect(formatRenewalAmount(500, 'jpy')).toBe('¥500');
  });

  it('says the date, the amount, how to cancel and that there is no refund, with every value escaped', () => {
    const t = (key: string, values?: Record<string, string>) =>
      `${key}${values ? `[${Object.values(values).join('|')}]` : ''}`;
    const { subject, html } = renewalNoticeEmail(t, { date: 'June 1, 2027', amount: '<b>$1</b>', billingUrl: 'https://example.test/dashboard/billing?a=1&b=2' });
    expect(subject).toBe('renewalNotice.subject[June 1, 2027|<b>$1</b>]');
    expect(html).toContain('renewalNotice.renews[June 1, 2027|&lt;b&gt;$1&lt;/b&gt;]');
    expect(html).toContain('renewalNotice.cancel[');
    expect(html).toContain('renewalNotice.noRefund');
    expect(html).toContain('href="https://example.test/dashboard/billing?a=1&amp;b=2"');
    expect(html).not.toContain('<b>');
  });

  it('the route reads Bubaly’s own rows, stays off until the one plan is on, and claims before sending', () => {
    const src = readFileSync('app/api/cron/renewal-notices/route.ts', 'utf8');
    expect(src).toContain(".from('subscriptions')");
    expect(src).toContain('if (!isSinglePlanMode())');
    expect(at(src, 'subscriptions.update(sub.id')).toBeLessThan(at(src, 'await sendEmail('));
    expect(src).toContain('idempotencyKey: renewalNoticeIdempotencyKey(');
    expect(src, 'never lists the Stripe account’s subscriptions').not.toContain('subscriptions.list(');
  });

  it('has its message in every main locale', () => {
    for (const locale of ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT']) {
      const messages = JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
      for (const key of ['subject', 'renews', 'keep', 'cancel', 'billingLink', 'noRefund']) {
        expect(messages[`renewalNotice.${key}`], `${locale} renewalNotice.${key}`).toBeTruthy();
      }
    }
  });
});
