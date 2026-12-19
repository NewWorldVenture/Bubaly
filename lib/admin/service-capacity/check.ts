import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/server';
import { recordAdminNotification } from '@/lib/admin/notify';
import { readSuperAdminRecipients } from '@/lib/feedback/notify';
import { sendEmail } from '@/lib/server/email';
import { serviceById } from './catalog';
import { alertDay, alertDecision, alertKey } from './alerts';
import { loadCapacity } from './collect';
import { fmtPct } from './format';
import { claimAlert, clearAlert, pruneSnapshots, readAlertState } from './store';
import { headline, noteText, planName, priceText, valueText, type Fmt, type T } from './present';

/**
 * The daily early-warning run (app/api/cron/service-capacity).
 *
 * Reads every provider, stores the numbers, and for each metric at 70 % or
 * more, or whose trend reaches its limit within 14 days, tells the super
 * admins once: a bell notification and an email, each linking to
 * /admin/growth where the Upgrade button is. It never upgrades anything.
 *
 * Twice-safe: the alert record is claimed with a compare-and-swap before
 * anything is sent, and each email carries an idempotency key for its alert
 * and day, so a second run of the same day sends nothing new.
 */

export type CheckSummary = {
  readings: number;
  live: number;
  alertsSent: number;
  /** Emails sent to the email provider. */
  emailsSent: number;
  /** Emails not sent because no email provider is set up (the bell alert still went). */
  emailsSkipped: number;
  failures: number;
  storageReady: boolean;
};

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'https://www.bubaly.com').replace(/\/$/, '');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function runCapacityCheck(t: T, fmt: Fmt, now = new Date()): Promise<CheckSummary> {
  const typed = createServiceClient();
  const admin = typed as unknown as SupabaseClient;
  const capacity = await loadCapacity(admin, { live: true, store: 'force', now });
  const summary: CheckSummary = {
    readings: capacity.readings?.length ?? 0,
    live: (capacity.readings ?? []).filter((r) => r.status === 'live').length,
    alertsSent: 0,
    emailsSent: 0,
    emailsSkipped: 0,
    failures: 0,
    storageReady: capacity.storageReady,
  };
  // Without the alert table there is no way to keep an alert to once a day,
  // so nothing is sent; the screen and the banner still work.
  if (!capacity.storageReady) return summary;
  const state = await readAlertState(admin);
  if (!state.ready) return summary;

  const recipients = await readSuperAdminRecipients(typed);
  const url = `${appUrl()}/admin/growth`;

  for (const view of capacity.views) {
    const a = view.assessment;
    if (!a) continue;
    const key = alertKey(view.serviceId, view.metricId);
    const prevRow = state.rows.get(key);
    if (a.level === 'ok') {
      if (prevRow && prevRow.level !== 'ok') await clearAlert(admin, key);
      continue;
    }
    const prev = prevRow ? { level: prevRow.level, lastSentAt: new Date(prevRow.last_sent_at) } : null;
    const decision = alertDecision(prev, a.level, now);
    if (!decision.send) continue;
    // Claim first: of two runs reading the same state, only one gets the row.
    if (!(await claimAlert(admin, key, a.level, prevRow, now))) continue;

    const service = serviceById(view.serviceId)!;
    const plan = capacity.plans[service.id] ?? service.defaultPlan;
    const step = service.upgrade.next[plan];
    const title = headline(t, fmt, view);
    const lines = [
      `${t(view.labelKey)}: ${valueText(t, fmt, view)}`,
      noteText(t, fmt, view, service, true),
      step
        ? t('serviceGrowth.alertConsider', { plan: t(step.toPlanKey), price: priceText(t, fmt, step), current: planName(t, plan) })
        : t('serviceGrowth.alertNoStep'),
      t('serviceGrowth.alertNothingAutomatic'),
    ].filter(Boolean);

    await recordAdminNotification(typed, {
      kind: 'info',
      title,
      body: lines.join(' '),
      url: '/admin/growth',
      meta: {
        source: 'service_capacity',
        alert_key: key,
        service: service.id,
        metric: view.metricId,
        level: a.level,
        pct: a.fraction === null ? null : fmtPct(a.fraction),
      },
    });

    summary.alertsSent += 1;
    for (const to of recipients.emails ?? []) {
      const html = `
<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
  <h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(title)}</h1>
  ${lines.map((l) => `<p style="margin:0 0 10px;font-size:15px;line-height:1.5;color:#333">${escapeHtml(l)}</p>`).join('')}
  <p style="margin:20px 0 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#111;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:600">${escapeHtml(t('serviceGrowth.bannerCta'))}</a></p>
</div>`;
      const sent = await sendEmail({
        to,
        subject: title,
        html,
        idempotencyKey: `service-capacity/${key}/${a.level}/${alertDay(now)}/${to}`.slice(0, 256),
      });
      if (!sent.ok) summary.failures += 1;
      else if (sent.skipped) summary.emailsSkipped += 1;
      else summary.emailsSent += 1;
    }
    if (recipients.failure) summary.failures += 1;
  }

  if ((await pruneSnapshots(admin, now)) === null) summary.failures += 1;
  return summary;
}
