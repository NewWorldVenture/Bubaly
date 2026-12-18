// The weekly review: keep what earns its place.
//
// From the Grok Bot playbook Daniel shared (December 18): automation rots
// quietly. Once a week, list every routine, how often it fired, what it
// produced, what it skipped, failed or guessed at, and anything waiting on an
// approval nobody answered. Group the outputs as used, reworked or ignored,
// say "unknown" rather than guess, and recommend keep, fix or pause. Then
// spot-check one output per routine by hand, because a bot reporting on its
// own work has the same blind spot the bot does.

export type Usage = 'used' | 'reworked' | 'ignored' | 'unknown';

export type RoutineRun = {
  routineId: string;
  at: string;
  outcome: 'posted' | 'silent' | 'stopped';
  /** The run filled a gap with a guess rather than a source. */
  guessed?: boolean;
  /** What the family did with a posted run. Unknown unless someone saw it used. */
  usage?: Usage;
  /** Where the output is, for the spot check. */
  outputRef?: string;
};

export type ApprovalAsk = { routineId: string; askedAt: string; answeredAt: string | null };

export type Recommendation = 'keep' | 'fix' | 'pause' | 'ask';

export type ReviewRow = {
  routineId: string;
  fired: number;
  posted: number;
  silent: number;
  stopped: number;
  guessed: number;
  usage: Record<Usage, number>;
  unansweredApprovals: number;
  recommendation: Recommendation;
  why: string;
  /** One posted output to check by hand, the latest. */
  spotCheck: string | null;
};

/** One row per routine, routines that need attention first. */
export function weeklyReview(runs: readonly RoutineRun[], approvals: readonly ApprovalAsk[] = []): ReviewRow[] {
  const ids = [...new Set([...runs.map((r) => r.routineId), ...approvals.map((a) => a.routineId)])];
  const rows = ids.map((routineId): ReviewRow => {
    const mine = runs.filter((r) => r.routineId === routineId).sort((a, b) => a.at.localeCompare(b.at));
    const posted = mine.filter((r) => r.outcome === 'posted');
    const usage: Record<Usage, number> = { used: 0, reworked: 0, ignored: 0, unknown: 0 };
    for (const run of posted) usage[run.usage ?? 'unknown'] += 1;
    const stopped = mine.filter((r) => r.outcome === 'stopped').length;
    const guessed = mine.filter((r) => r.guessed).length;
    const unansweredApprovals = approvals.filter((a) => a.routineId === routineId && !a.answeredAt).length;
    const latest = [...posted].reverse().find((r) => r.outputRef);
    const [recommendation, why] = recommend({ fired: mine.length, posted: posted.length, stopped, guessed, usage, unansweredApprovals });
    return {
      routineId, fired: mine.length, posted: posted.length, silent: mine.filter((r) => r.outcome === 'silent').length,
      stopped, guessed, usage, unansweredApprovals, recommendation, why, spotCheck: latest?.outputRef ?? null,
    };
  });
  const rank: Record<Recommendation, number> = { fix: 0, pause: 1, ask: 2, keep: 3 };
  return rows.sort((a, b) => rank[a.recommendation] - rank[b.recommendation] || a.routineId.localeCompare(b.routineId));
}

function recommend(r: { fired: number; posted: number; stopped: number; guessed: number; usage: Record<Usage, number>; unansweredApprovals: number }): [Recommendation, string] {
  if (r.fired > 0 && r.stopped * 2 >= r.fired) return ['fix', `It stopped on a failed step in ${r.stopped} of ${r.fired} runs.`];
  if (r.guessed > 0) return ['fix', `It guessed in ${r.guessed} run${r.guessed === 1 ? '' : 's'} instead of naming the gap.`];
  const known = r.usage.used + r.usage.reworked + r.usage.ignored;
  if (r.posted > 0 && known === 0) return ['ask', 'Nobody has said whether its messages were used.'];
  if (r.usage.ignored > r.usage.used + r.usage.reworked) return ['pause', `Most of what it posted (${r.usage.ignored} of ${known}) was ignored.`];
  if (r.usage.reworked > 0 && r.usage.reworked >= r.usage.used) return ['fix', `People reworked ${r.usage.reworked} of its ${known} messages.`];
  if (r.unansweredApprovals > 0) return ['ask', `${r.unansweredApprovals} approval${r.unansweredApprovals === 1 ? ' is' : 's are'} still waiting.`];
  if (r.fired === 0) return ['ask', 'It did not run this week.'];
  return ['keep', r.posted === 0 ? 'Nothing changed, so it stayed quiet.' : `Its messages were used ${r.usage.used} time${r.usage.used === 1 ? '' : 's'}.`];
}
