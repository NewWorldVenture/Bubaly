// The second half of the harness (lib/family-os/harness), from the Grok Bot
// playbook: no proof no done, the reversibility ladder and real proposals,
// typed forks, quiet routines, batches that keep finished work, and the
// weekly review.

import { describe, expect, it } from 'vitest';
import {
  buildMenu, checkCadence, decideFork, decideWhich, gateFor, isRealSource, judgeProof, proposalLines, proveThenReport,
  readForkAnswer, runBatch, runOutcome, runsPerDay, validateProposal, weeklyReview, type Defect, type ProofLine,
  type Proposal,
} from '@/lib/family-os/harness';

const line = (id: string, verdict: ProofLine['verdict'], source: string | null = 'msg-1'): ProofLine => ({ id, claim: id, verdict, source });

describe('no proof, no done', () => {
  it('is complete only when every line passed with a real source', () => {
    expect(judgeProof([line('names-thread', 'pass'), line('price-from-source', 'pass', 'quote-7')]).status).toBe('complete');
    expect(judgeProof([]).status).toBe('needs_review');
  });

  it('does not take the bot\'s own word as a source', () => {
    expect(isRealSource('verified')).toBe(false);
    expect(isRealSource('  ')).toBe(false);
    expect(isRealSource('calendar:evt_42')).toBe(true);
    const result = judgeProof([line('slot-free', 'pass', 'checked')]);
    expect(result).toMatchObject({ status: 'needs_review', issues: [{ code: 'NO_SOURCE', target: 'slot-free' }] });
  });

  it('names every failed, unknown and missing line', () => {
    const result = judgeProof([line('a', 'fail'), line('b', 'unknown')], { required: ['a', 'c'] });
    expect(result.status).toBe('needs_review');
    if (result.status === 'needs_review') {
      expect(result.issues.map((d) => `${d.code}:${d.target}`)).toEqual(['FAILED_CHECK:a', 'UNVERIFIED:b', 'MISSING_CHECK:c']);
    }
  });

  it('makes one correction pass on the failed lines only, then reports', async () => {
    const told: Defect[][] = [];
    const result = await proveThenReport<string>({
      draft: async () => 'v1',
      check: (a) => (a === 'v1' ? [line('a', 'fail'), line('b', 'pass')] : [line('a', 'pass'), line('b', 'pass')]),
      correct: async (_a, failed) => { told.push(failed); return 'v2'; },
    });
    expect(result).toMatchObject({ status: 'complete', artifact: 'v2', corrected: true });
    expect(told).toEqual([[expect.objectContaining({ code: 'FAILED_CHECK', target: 'a' })]]);
  });

  it('never calls it done after one correction that did not work', async () => {
    let corrections = 0;
    const result = await proveThenReport<string>({
      draft: async () => 'v1',
      check: () => [line('a', 'fail')],
      correct: async () => { corrections += 1; return 'v2'; },
    });
    expect(result).toMatchObject({ status: 'needs_review', corrected: true });
    expect(corrections).toBe(1);
  });

  it('does not guess at unknown lines: they go straight to review', async () => {
    let corrections = 0;
    const result = await proveThenReport<string>({
      draft: async () => 'v1',
      check: () => [line('a', 'unknown')],
      correct: async () => { corrections += 1; return 'v2'; },
    });
    expect(result).toMatchObject({ status: 'needs_review', corrected: false });
    expect(corrections).toBe(0);
  });
});

describe('the reversibility ladder', () => {
  it('lets reading run, and never lets outside or permanent actions run alone', () => {
    expect(gateFor('read', 'observe')).toBe('run');
    expect(gateFor('prepare', 'observe')).toBe('refuse');
    expect(gateFor('prepare', 'recommend')).toBe('run');
    expect(gateFor('edit', 'draft')).toBe('ask_first');
    expect(gateFor('edit', 'preauthorized')).toBe('run_logged');
    expect(gateFor('external', 'preauthorized')).toBe('ask_first');
    expect(gateFor('irreversible', 'preauthorized')).toBe('ask_first');
    expect(gateFor('irreversible', 'draft')).toBe('refuse');
  });

  const proposal: Proposal = {
    action: 'Send this reply to the soccer coach',
    target: 'Coach at the club address',
    reason: 'The coach asked which Saturday works',
    source: 'message msg-88',
    cost: 'No cost',
    consequence: 'The coach will plan around the 14th',
    level: 'external',
  };

  it('accepts a real proposal and writes three plain lines for the card', () => {
    expect(validateProposal(proposal)).toEqual({ ok: true });
    const lines = proposalLines(proposal);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain('Other people will see this.');
  });

  it('refuses a bare "approve?" and a proposal with a hole in it', () => {
    const result = validateProposal({ ...proposal, action: 'Approve?', cost: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.defects.map((d) => d.code).sort()).toEqual(['MISSING_FIELD', 'VAGUE_ACTION']);
  });

  it('does not ask for approval to read or prepare', () => {
    const result = validateProposal({ ...proposal, level: 'prepare' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.defects[0].code).toBe('NO_APPROVAL_NEEDED');
  });
});

describe('typed forks', () => {
  it('only offers what exists right now, and always a person on route', () => {
    expect(buildMenu('route', 'Who acts next?', { available: ['calendar', 'school', 'calendar'] }).options).toEqual(['calendar', 'school', 'human_review']);
    expect(buildMenu('guard', 'May this run?', { gate: 'ask_first' }).options).not.toContain('allow');
    expect(buildMenu('guard', 'May this run?', { gate: 'refuse' }).options).toEqual(['deny']);
    expect(buildMenu('guard', 'May this run?', { gate: 'run' }).options).toContain('allow');
  });

  it('reads a bare pick or JSON, and refuses anything off the menu', () => {
    const menu = buildMenu('check', 'Use this research?');
    expect(readForkAnswer(' Accept ', menu)).toEqual({ ok: true, answer: { choice: 'accept', probability: null } });
    expect(readForkAnswer('{"choice":"reject","probability":0.9}', menu)).toEqual({ ok: true, answer: { choice: 'reject', probability: 0.9 } });
    expect(readForkAnswer('I think we should accept it', menu).ok).toBe(false);
  });

  it('sends an off-menu answer back once, then takes the careful default', async () => {
    const menu = buildMenu('done', 'Is it finished?');
    const seen: Defect[][] = [];
    const decision = await decideFork(menu, async (_m, feedback) => { seen.push(feedback); return 'probably'; });
    expect(decision).toMatchObject({ choice: 'incomplete', fallback: true, attempts: 2 });
    expect(seen[1][0].code).toBe('NOT_ON_MENU');
  });

  it('treats an unsure pick as no pick', async () => {
    const menu = buildMenu('guard', 'May this run?', { gate: 'run' });
    const decision = await decideFork(menu, async () => '{"choice":"allow","probability":0.4}', { minProbability: 0.7 });
    expect(decision).toMatchObject({ choice: 'human_review', fallback: true });
  });

  it('asks whether any option is worth doing before asking which', async () => {
    const asked: string[] = [];
    const none = await decideWhich('Which venue?', ['park', 'mall'], async (menu) => { asked.push(menu.question); return 'no'; });
    expect(none.worthIt).toBe(false);
    expect(asked).toHaveLength(1);

    const answers = ['yes', 'park'];
    const some = await decideWhich('Which venue?', ['park', 'mall'], async () => answers.shift() as string);
    expect(some).toMatchObject({ worthIt: true, decision: { choice: 'park' } });
  });
});

describe('quiet routines', () => {
  it('counts starts per day the way the bill does', () => {
    expect(runsPerDay({ kind: 'interval', minutes: 15 })).toBe(96);
    expect(runsPerDay({ kind: 'interval', minutes: 60 })).toBe(24);
    expect(runsPerDay({ kind: 'daily', times: ['07:30'] })).toBe(1);
  });

  it('flags a routine that runs more often than anyone uses it, or past the free model budget', () => {
    const result = checkCadence({ schedule: { kind: 'interval', minutes: 60 }, actedOnPerDay: 1, callsPerRun: 3, dailyCallBudget: 50 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.defects.map((d) => d.code)).toEqual(['TOO_FREQUENT', 'OVER_BUDGET']);
    expect(checkCadence({ schedule: { kind: 'daily', times: ['07:30'] }, actedOnPerDay: 1 }).ok).toBe(true);
  });

  it('says nothing when nothing changed, and one message when something did', () => {
    const findings = { items: ['Soccer moved to 5pm'], did: [], needs: [] };
    const first = runOutcome(findings, null);
    expect(first).toMatchObject({ kind: 'post', message: { happened: ['Soccer moved to 5pm'], did: [], need: [] } });
    expect(runOutcome(findings, first.fingerprint)).toMatchObject({ kind: 'silent' });
    expect(runOutcome({ items: [], did: [], needs: [] }, null)).toMatchObject({ kind: 'silent' });
  });

  it('still speaks up when a person is needed, even if nothing else changed', () => {
    const findings = { items: ['Soccer moved to 5pm'], did: [], needs: [] };
    const print = runOutcome(findings, null).fingerprint;
    const outcome = runOutcome({ ...findings, needs: ['Who drives on Saturday?'] }, print);
    expect(outcome).toMatchObject({ kind: 'post', message: { happened: [], need: ['Who drives on Saturday?'] } });
  });

  it('names the failed step and keeps the last good fingerprint', () => {
    const outcome = runOutcome({ items: ['x'], did: [], needs: [], failedStep: { step: 'read school mail', error: 'timeout' } }, 'abc');
    expect(outcome).toEqual({ kind: 'stopped', fingerprint: 'abc', step: 'read school mail', error: 'timeout' });
  });
});

describe('batches that keep finished work', () => {
  it('leaves one item open when it fails, and finishes everything that does not depend on it', async () => {
    const saved: string[] = [];
    const result = await runBatch<string, string>({
      items: [{ id: 'a', input: 'a' }, { id: 'b', input: 'b' }, { id: 'c', input: 'c', dependsOn: ['b'] }, { id: 'd', input: 'd' }],
      work: async (item) => { if (item.id === 'b') throw new Error('page did not load'); return item.input.toUpperCase(); },
      onDone: (id) => { saved.push(id); },
    });
    expect(result.done).toEqual({ a: 'A', d: 'D' });
    expect(result.failed).toEqual([{ id: 'b', error: 'page did not load', attempts: 1, nextStep: 'Look at "b": page did not load' }]);
    expect(result.waiting).toEqual([{ id: 'c', blockedBy: ['b'] }]);
    expect(saved).toEqual(['a', 'd']);
  });

  it('tries a second time only when something specific changed', async () => {
    let calls = 0;
    const result = await runBatch<string, string>({
      items: [{ id: 'a', input: 'a' }],
      work: async (_item, attempt, changed) => { calls += 1; if (attempt === 1) throw new Error('signed out'); return `ok after ${changed}`; },
      whatChanged: (_item, error) => (error === 'signed out' ? 'the parent signed back in' : null),
    });
    expect(result.done).toEqual({ a: 'ok after the parent signed back in' });
    expect(calls).toBe(2);

    calls = 0;
    const again = await runBatch<string, string>({
      items: [{ id: 'a', input: 'a' }],
      work: async () => { calls += 1; throw new Error('timeout'); },
      whatChanged: () => null,
    });
    expect(calls).toBe(1);
    expect(again.failed[0]).toMatchObject({ id: 'a', attempts: 1 });
  });

  it('never repeats work that was already saved', async () => {
    const ran: string[] = [];
    const result = await runBatch<string, string>({
      items: [{ id: 'a', input: 'a' }, { id: 'b', input: 'b', dependsOn: ['a'] }],
      saved: { a: 'A' },
      work: async (item) => { ran.push(item.id); return item.input.toUpperCase(); },
    });
    expect(ran).toEqual(['b']);
    expect(result.done).toEqual({ a: 'A', b: 'B' });
  });

  it('refuses a circular dependency rather than looping', async () => {
    const result = await runBatch<string, string>({
      items: [{ id: 'a', input: 'a', dependsOn: ['b'] }, { id: 'b', input: 'b', dependsOn: ['a'] }],
      work: async (item) => item.input,
    });
    expect(result.failed.map((f) => f.id).sort()).toEqual(['a', 'b']);
  });
});

describe('the weekly review', () => {
  const run = (routineId: string, day: number, outcome: 'posted' | 'silent' | 'stopped', extra: object = {}) =>
    ({ routineId, at: `2026-12-${String(10 + day).padStart(2, '0')}T12:00:00Z`, outcome, ...extra });

  it('recommends fix, pause, ask or keep, worst first, with one output to spot-check', () => {
    const rows = weeklyReview([
      run('brief', 1, 'posted', { usage: 'used', outputRef: 'b1' }),
      run('brief', 2, 'posted', { usage: 'used', outputRef: 'b2' }),
      run('brief', 3, 'silent'),
      run('school', 1, 'stopped'),
      run('school', 2, 'stopped'),
      run('school', 3, 'posted', { usage: 'used' }),
      run('chores', 1, 'posted', { usage: 'ignored' }),
      run('chores', 2, 'posted', { usage: 'ignored' }),
      run('meals', 1, 'posted', { outputRef: 'm1' }),
    ]);
    expect(rows.map((r) => [r.routineId, r.recommendation])).toEqual([
      ['school', 'fix'], ['chores', 'pause'], ['meals', 'ask'], ['brief', 'keep'],
    ]);
    expect(rows.find((r) => r.routineId === 'brief')).toMatchObject({ fired: 3, posted: 2, silent: 1, spotCheck: 'b2' });
  });

  it('flags guesses and approvals nobody answered', () => {
    const rows = weeklyReview(
      [run('bills', 1, 'posted', { usage: 'used', guessed: true }), run('trips', 1, 'posted', { usage: 'used' })],
      [{ routineId: 'trips', askedAt: '2026-12-11T12:00:00Z', answeredAt: null }],
    );
    expect(rows.find((r) => r.routineId === 'bills')?.recommendation).toBe('fix');
    expect(rows.find((r) => r.routineId === 'trips')).toMatchObject({ recommendation: 'ask', unansweredApprovals: 1 });
  });
});
