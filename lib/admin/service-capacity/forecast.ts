/**
 * How close each service is to its ceiling, and when it will get there.
 *
 * Pure: readings in, a verdict out. The screen, the banner and the cron all
 * call `assess`, so the 70 % / 90 % / 14-day rules live in one place.
 */
import type { MetricKind } from './catalog';

export type Level = 'ok' | 'watch' | 'act';

/** Warn at 70 % used. */
export const WATCH_AT = 0.7;
/** Ask for action at 90 % used. */
export const ACT_AT = 0.9;
/** Also ask for action when the trend reaches the ceiling within this many days. */
export const SOON_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export type Point = { at: Date; used: number };

export type Assessment = {
  used: number;
  limit: number | null;
  /** 0..n, where 1 is the ceiling. null when there is no ceiling. */
  fraction: number | null;
  level: Level;
  /** When the trend reaches the ceiling, if it does and the ceiling is not passed already. */
  projectedAt: Date | null;
  /** Whole days from now to projectedAt, rounded up. */
  daysLeft: number | null;
  /** Why the level is what it is. */
  reason: 'no_limit' | 'under' | 'pct_watch' | 'pct_act' | 'soon' | 'over';
};

/**
 * Least-squares slope in units per day over the points given. Needs two points
 * at least a few hours apart; otherwise there is no trend to speak of.
 */
export function slopePerDay(points: Point[]): number | null {
  if (points.length < 2) return null;
  const xs = points.map((p) => p.at.getTime() / DAY_MS);
  const span = Math.max(...xs) - Math.min(...xs);
  if (span < 0.25) return null;
  const n = points.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = points.reduce((a, p) => a + p.used, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (points[i].used - my);
    den += (xs[i] - mx) ** 2;
  }
  return den === 0 ? null : num / den;
}

/** First instant of the next calendar month, UTC. */
function nextMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * When the ceiling will be reached, or null when the trend does not get there
 * (flat, shrinking, or, for a monthly metric, not before the month resets).
 */
export function projectHit(
  kind: MetricKind,
  used: number,
  limit: number,
  now: Date,
  history: Point[],
): Date | null {
  if (used >= limit) return null;
  if (kind === 'daily') return null; // today's count alone; resets tonight
  if (kind === 'monthly') {
    const elapsedDays = (now.getTime() - monthStart(now).getTime()) / DAY_MS;
    if (elapsedDays < 1 || used <= 0) return null;
    const perDay = used / elapsedDays;
    const at = new Date(now.getTime() + ((limit - used) / perDay) * DAY_MS);
    return at < nextMonthStart(now) ? at : null;
  }
  // cumulative: the slope over the recent readings, plus the reading in hand.
  const points = [...history.filter((p) => p.at < now), { at: now, used }];
  const slope = slopePerDay(points);
  if (slope === null || slope <= 0) return null;
  return new Date(now.getTime() + ((limit - used) / slope) * DAY_MS);
}

export function assess(input: {
  kind: MetricKind;
  used: number;
  limit: number | null;
  now: Date;
  history?: Point[];
}): Assessment {
  const { kind, used, limit, now } = input;
  if (limit === null || limit <= 0) {
    return { used, limit: null, fraction: null, level: 'ok', projectedAt: null, daysLeft: null, reason: 'no_limit' };
  }
  const fraction = used / limit;
  const projectedAt = projectHit(kind, used, limit, now, input.history ?? []);
  const daysLeft = projectedAt ? Math.max(0, Math.ceil((projectedAt.getTime() - now.getTime()) / DAY_MS)) : null;
  let level: Level = 'ok';
  let reason: Assessment['reason'] = 'under';
  if (fraction >= 1) {
    level = 'act';
    reason = 'over';
  } else if (fraction >= ACT_AT) {
    level = 'act';
    reason = 'pct_act';
  } else if (daysLeft !== null && daysLeft <= SOON_DAYS) {
    level = 'act';
    reason = 'soon';
  } else if (fraction >= WATCH_AT) {
    level = 'watch';
    reason = 'pct_watch';
  }
  return { used, limit, fraction, level, projectedAt, daysLeft, reason };
}

const RANK: Record<Level, number> = { ok: 0, watch: 1, act: 2 };

export function worstLevel(levels: Level[]): Level {
  return levels.reduce<Level>((w, l) => (RANK[l] > RANK[w] ? l : w), 'ok');
}

export function levelRank(level: Level): number {
  return RANK[level];
}
