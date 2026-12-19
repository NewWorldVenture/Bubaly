// Routines that run only as often as the result is used, and say nothing when
// nothing changed.
//
// From the Grok Bot playbook Daniel shared (December 18): every start of a
// routine reads context and spends model calls, even when nothing changed. A
// routine every 15 minutes starts 96 times a day; if the family acts on the
// result once a day, run it once a day. And "if nothing changed since the
// last run, say nothing" is the line that keeps a family from learning to
// ignore Bubaly. When something does need them, one message: what happened,
// what Bubaly did, and what it needs. When a step fails, name the step and stop.
//
// Bubaly_Bot runs on OpenRouter's free tier (50 requests a day), so the run
// budget here is a real limit, not only a nicety.

import type { Defect } from './defects';
import { fingerprint } from './actions';

export type Schedule =
  | { kind: 'interval'; minutes: number }
  | { kind: 'daily'; times: readonly string[]; weekdaysOnly?: boolean }
  | { kind: 'event'; expectedPerDay: number };

/** How many times a day the routine starts, on an average day. */
export function runsPerDay(schedule: Schedule): number {
  switch (schedule.kind) {
    case 'interval':
      return schedule.minutes > 0 ? Math.ceil((24 * 60) / schedule.minutes) : Infinity;
    case 'daily': {
      const perDay = new Set(schedule.times.map((t) => t.trim())).size;
      return schedule.weekdaysOnly ? (perDay * 5) / 7 : perDay;
    }
    case 'event':
      return Math.max(0, schedule.expectedPerDay);
  }
}

/**
 * Schedule from the deadline, not from worry. Flags a routine that starts
 * more often than the family acts on it, and one that would use more than
 * its share of the day's model calls.
 */
export function checkCadence(opts: {
  schedule: Schedule;
  /** How many times a day someone acts on the result. */
  actedOnPerDay: number;
  /** Model calls one run makes. */
  callsPerRun?: number;
  /** Model calls this routine may use in a day. */
  dailyCallBudget?: number;
}): { ok: true; runsPerDay: number } | { ok: false; runsPerDay: number; defects: Defect[] } {
  const runs = runsPerDay(opts.schedule);
  const defects: Defect[] = [];
  const needed = Math.max(opts.actedOnPerDay, 1);
  if (runs > needed) {
    defects.push({
      code: 'TOO_FREQUENT',
      target: 'schedule',
      action: `Runs ${formatRuns(runs)} a day but is used ${formatRuns(needed)}; run it ${formatRuns(needed)} a day.`,
    });
  }
  if (opts.dailyCallBudget !== undefined) {
    const calls = runs * Math.max(opts.callsPerRun ?? 1, 0);
    if (calls > opts.dailyCallBudget) {
      defects.push({ code: 'OVER_BUDGET', target: 'schedule', action: `Needs ${formatRuns(calls)} model calls a day; the budget is ${opts.dailyCallBudget}.` });
    }
  }
  return defects.length ? { ok: false, runsPerDay: runs, defects } : { ok: true, runsPerDay: runs };
}

const formatRuns = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 10) / 10) : 'unlimited');

/** What one run found. `items` are the things it would report, already in a stable order. */
export type RunFindings = {
  items: readonly string[];
  /** What Bubaly did on its own this run (within what the family allowed). */
  did: readonly string[];
  /** Decisions only a person can make. */
  needs: readonly string[];
  /** The first step that failed, if any. */
  failedStep?: { step: string; error: string } | null;
};

export type RunOutcome =
  | { kind: 'silent'; fingerprint: string }
  | { kind: 'post'; fingerprint: string; message: { happened: string[]; did: string[]; need: string[] } }
  | { kind: 'stopped'; fingerprint: string; step: string; error: string };

/**
 * Decide what a run says. Silent when the findings match the last run and
 * nothing needs a person; one message otherwise; a failed step stops the run
 * with the step named. Keep the returned fingerprint for the next run.
 */
export function runOutcome(findings: RunFindings, lastFingerprint: string | null): RunOutcome {
  const print = fingerprint(JSON.stringify([...findings.items]));
  if (findings.failedStep) {
    return { kind: 'stopped', fingerprint: lastFingerprint ?? print, step: findings.failedStep.step, error: findings.failedStep.error };
  }
  const unchanged = lastFingerprint !== null && print === lastFingerprint;
  if (findings.needs.length === 0 && findings.did.length === 0 && (unchanged || findings.items.length === 0)) {
    return { kind: 'silent', fingerprint: print };
  }
  return {
    kind: 'post',
    fingerprint: print,
    message: { happened: unchanged ? [] : [...findings.items], did: [...findings.did], need: [...findings.needs] },
  };
}
