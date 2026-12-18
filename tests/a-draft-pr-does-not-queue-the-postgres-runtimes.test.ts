// CI queue — a push to a draft PR queued about forty Postgres runtime workflows.
//
// Each SQL runtime workflow starts its own Postgres, and nearly all of them
// watch `supabase/migrations/**`. On 2026-12-18 three accounts' draft PRs kept
// the Actions queue at 162 runs with 10 running. These workflows now skip
// drafts, and run when the PR is marked ready and, where they watch it, on main.
//
// The case below is the guard. It covers the pull_request workflows that cause
// the queue: those that run on EVERY pull request (no `paths:`) and those that
// watch `supabase/migrations/**`, which nearly every feature PR touches. A
// workflow scoped to its own few files queues only for PRs that touch them, so
// it is left alone. Apart from CI itself (which drafts still use for fast
// feedback) and the one-step braces guard, each one covered must
//   1. list `ready_for_review` among its pull_request types, or marking a PR
//      ready would never run it; and
//   2. gate its job on `!github.event.pull_request.draft`.
// A floor keeps it honest: a scan that finds no runtime workflow must not pass.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), '.github/workflows');
const EXEMPT = new Set(['ci.yml', 'mobile-braces-depth-guard.yml']);

/** The pull_request trigger block, from `  pull_request:` to the next trigger. */
function prTrigger(text: string): string | null {
  const m = /^ {2}pull_request:[ \t]*\n((?: {4}.*\n|\s*\n)*)/m.exec(text);
  return m ? m[1] : null;
}

/** Each job's header: its lines from the job key to its `steps:` or `services:`. */
function jobHeaders(text: string): { job: string; header: string }[] {
  const jobs = text.slice(text.indexOf('\njobs:\n'));
  return [...jobs.matchAll(/^ {2}([A-Za-z0-9_-]+):[ \t]*\n([\s\S]*?)(?=^ {4}(?:steps|services|strategy):)/gm)]
    .map((m) => ({ job: m[1], header: m[2] }));
}

function prWorkflows() {
  return readdirSync(DIR)
    .filter((name) => name.endsWith('.yml') && !EXEMPT.has(name))
    .map((name) => ({ name, text: readFileSync(join(DIR, name), 'utf8') }))
    .filter(({ text }) => {
      const trigger = prTrigger(text);
      if (trigger === null) return false;
      return !/^ {4}paths:/m.test(trigger) || trigger.includes("'supabase/migrations/**'");
    });
}

describe('a draft PR does not queue the Postgres runtimes', () => {
  it('finds the runtime workflows it guards', () => {
    expect(prWorkflows().length).toBeGreaterThan(30);
  });

  it('runs each one when a PR is marked ready', () => {
    const missing = prWorkflows()
      .filter(({ text }) => !/^ {4}types:.*\bready_for_review\b/m.test(prTrigger(text) ?? ''))
      .map(({ name }) => name);
    expect(missing).toEqual([]);
  });

  it('skips each job while the PR is a draft', () => {
    const headers = prWorkflows().map(({ name, text }) => ({ name, jobs: jobHeaders(text) }));
    expect(headers.every(({ jobs }) => jobs.length > 0)).toBe(true);
    const ungated = headers.flatMap(({ name, jobs }) => jobs
      .filter(({ header }) => !/^ {4}if:[\s\S]*!\s*github\.event\.pull_request\.draft\b/m.test(header))
      .map(({ job }) => `${name}#${job}`));
    expect(ungated).toEqual([]);
  });
});
