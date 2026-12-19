/**
 * When the early-warning system speaks up.
 *
 * Pure. The daily cron asks `alertDecision` for every metric and sends only
 * when it says so, then records what it sent, so a second run of the same day
 * (the two schedulers can both fire it) stays quiet.
 *
 * - A metric that rises to "watch" (70 %) or "act" (90 %, or the trend reaches
 *   the ceiling within 14 days) alerts at once.
 * - The same alert is never sent twice within a day; a rise from watch to act
 *   is a new alert and goes at once.
 * - While it stays at "act" it reminds once a day; at "watch", once a week.
 * - When it falls back to "ok" the record is cleared, so the next rise alerts again.
 */
import { levelRank, type Level } from './forecast';

export const MIN_GAP_MS = 24 * 60 * 60 * 1000;
export const WATCH_REMINDER_MS = 7 * MIN_GAP_MS;

export type AlertState = { level: Level; lastSentAt: Date };

export type AlertDecision =
  | { send: true; why: 'new' | 'worse' | 'reminder' }
  | { send: false; why: 'ok' | 'too_soon' | 'not_due' };

export function alertKey(serviceId: string, metricId: string): string {
  return `${serviceId}:${metricId}`;
}

export function alertDecision(prev: AlertState | null, level: Level, now: Date): AlertDecision {
  if (level === 'ok') return { send: false, why: 'ok' };
  if (!prev || prev.level === 'ok') return { send: true, why: 'new' };
  // A rise from watch to act is a new alert, not a repeat, so it goes at once.
  if (levelRank(level) > levelRank(prev.level)) return { send: true, why: 'worse' };
  const since = now.getTime() - prev.lastSentAt.getTime();
  if (since < MIN_GAP_MS) return { send: false, why: 'too_soon' };
  const every = level === 'act' ? MIN_GAP_MS : WATCH_REMINDER_MS;
  return since >= every ? { send: true, why: 'reminder' } : { send: false, why: 'not_due' };
}

/** The UTC day an alert belongs to, for the email provider's idempotency key. */
export function alertDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}
