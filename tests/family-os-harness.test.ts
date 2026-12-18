// The harness around Bubaly's bots (lib/family-os/harness): handoffs between
// the Chief of Staff and member bots, the repair loop and its three endings,
// safe retries for outside actions, and approval packages that go stale.

import { describe, expect, it } from 'vitest';
import { MockBotEngine, type BotEngine } from '@/lib/family-os/engine';
import {
  ActionLedger, actionId, checkReport, interpretWithRepair, invalidatedBy, packageState, runRepairLoop,
  statusBoard, validateWorkOrder, type ApprovalPackage, type Defect, type InterpretWithFeedback, type WorkOrder,
  type WorkReport,
} from '@/lib/family-os/harness';

const NOW = new Date('2026-12-18T14:00:00Z');

describe('the repair loop', () => {
  const defect = (target: string): Defect => ({ code: 'MISSING_SOURCE', target, action: 'find evidence or remove it' });

  it('accepts only when the check passes, not when the producer stops', async () => {
    const result = await runRepairLoop<string>({
      maxAttempts: 3,
      produce: async () => ({ draft: 'done!' }),
      check: () => ({ verdict: 'repair', defects: [defect('claim-1')] }),
    });
    expect(result.status).toBe('exhausted');
  });

  it('feeds the previous draft and its exact defects into the next attempt', async () => {
    const seen: [string | null, Defect[] | null][] = [];
    const result = await runRepairLoop<string>({
      maxAttempts: 3,
      produce: async (previous, defects, attempt) => {
        seen.push([previous, defects]);
        return { draft: `v${attempt}` };
      },
      check: (draft) => (draft === 'v2' ? { verdict: 'pass' } : { verdict: 'repair', defects: [defect('claim-4')] }),
    });
    expect(result).toMatchObject({ status: 'accepted', artifact: 'v2', attempts: 2 });
    expect(seen).toEqual([[null, null], ['v1', [defect('claim-4')]]]);
  });

  it('stops as blocked when the next step needs a person, instead of guessing', async () => {
    const result = await runRepairLoop<string>({
      maxAttempts: 3,
      produce: async () => ({ draft: 'x' }),
      check: () => ({ verdict: 'blocked', defects: [{ code: 'NEEDS_PERSON', target: 'day', action: 'Which day?' }] }),
    });
    expect(result).toMatchObject({ status: 'blocked', attempts: 1 });
  });

  it('stops as stalled when the same defects come back on an unchanged draft', async () => {
    let calls = 0;
    const result = await runRepairLoop<string>({
      maxAttempts: 5,
      produce: async () => { calls += 1; return { draft: 'same' }; },
      check: () => ({ verdict: 'repair', defects: [defect('claim-9')] }),
    });
    expect(result).toMatchObject({ status: 'exhausted', reason: 'stalled', attempts: 2 });
    expect(calls).toBe(2);
  });

  it('never turns the last draft into an accepted result when tries run out', async () => {
    const result = await runRepairLoop<number>({
      maxAttempts: 3,
      produce: async (_p, _d, attempt) => ({ draft: attempt }),
      check: () => ({ verdict: 'repair', defects: [defect('x')] }),
    });
    expect(result).toMatchObject({ status: 'exhausted', reason: 'attempts', attempts: 3, lastDraft: 3 });
  });

  it('stops when the tool-call budget is spent', async () => {
    const result = await runRepairLoop<number>({
      maxAttempts: 5,
      maxToolCalls: 10,
      produce: async (_p, _d, attempt) => ({ draft: attempt, toolCalls: 6 }),
      check: () => ({ verdict: 'repair', defects: [defect('x')] }),
    });
    expect(result).toMatchObject({ status: 'exhausted', reason: 'tool_budget', attempts: 2, toolCalls: 12 });
  });

  it('checkpoints every attempt and refuses a nonsense budget', async () => {
    const log: number[] = [];
    await runRepairLoop<number>({
      maxAttempts: 2,
      produce: async (_p, _d, attempt) => ({ draft: attempt }),
      check: () => ({ verdict: 'repair', defects: [defect('x')] }),
      checkpoint: ({ attempt }) => { log.push(attempt); },
    });
    expect(log).toEqual([1, 2]);
    await expect(runRepairLoop({ maxAttempts: 0, produce: async () => ({ draft: 1 }), check: () => ({ verdict: 'pass' }) }))
      .rejects.toThrow(RangeError);
    await expect(runRepairLoop({ maxAttempts: 50, produce: async () => ({ draft: 1 }), check: () => ({ verdict: 'pass' }) }))
      .rejects.toThrow(RangeError);
  });
});

const order = (overrides: Partial<WorkOrder> = {}): WorkOrder => ({
  id: 'wo-1', familyId: 'fam-1', workflowId: 'wf-1', from: 'chief_of_staff', ownerMemberId: 'm-sarah',
  task: 'Share when Sarah is busy next Friday between 5pm and 9pm.',
  inputs: [{ label: 'window', value: '2026-12-25 17:00-21:00 America/New_York' }],
  completedSoFar: ['Request understood: family dinner next Friday.'],
  openQuestions: [],
  expectedOutput: 'Busy blocks only, no titles or attendees.',
  doneWhen: ['Every block is inside the window', 'No event titles are included'],
  forbidden: ['share event titles', 'contact anyone outside the family'],
  stopAndAskFor: ['share_private_info'],
  limits: { attempts: 2, toolCalls: 5 },
  version: 1,
  ...overrides,
});

const report = (overrides: Partial<WorkReport> = {}): WorkReport => ({
  workOrderId: 'wo-1', workOrderVersion: 1, familyId: 'fam-1', fromMemberId: 'm-sarah', status: 'ready',
  completed: ['Read Sarah\'s calendar for the window.'], resultRef: 'busy:wo-1:v1', openQuestions: [], needsAPerson: [], defects: [],
  ...overrides,
});

const codes = (v: ReturnType<typeof validateWorkOrder>) => (v.ok ? [] : v.defects.map((d) => d.code));

describe('work orders from the Chief of Staff to a member bot', () => {
  it('accepts a complete handoff', () => {
    expect(validateWorkOrder(order())).toEqual({ ok: true });
  });

  it('refuses a weak handoff with no output, no definition of done and an empty input', () => {
    const weak = order({ task: 'Research is done. Start planning.', expectedOutput: '', doneWhen: [], inputs: [{ label: 'research', value: '' }] });
    expect(codes(validateWorkOrder(weak))).toEqual(expect.arrayContaining(['MISSING_FIELD']));
    expect(validateWorkOrder(weak).ok).toBe(false);
  });

  it('refuses bracketed placeholders the next bot would have to guess at', () => {
    const v = validateWorkOrder(order({ inputs: [{ label: 'sources', value: '[Insert the actual source table]' }] }));
    expect(codes(v)).toContain('UNFILLED_PLACEHOLDER');
  });

  it('refuses out-of-range limits', () => {
    expect(codes(validateWorkOrder(order({ limits: { attempts: 9, toolCalls: -1 } })))).toEqual(['BAD_LIMIT', 'BAD_LIMIT']);
  });
});

describe('reports from a member bot to the Chief of Staff', () => {
  const reportCodes = (r: WorkReport, o = order()) => { const v = checkReport(o, r); return v.ok ? [] : v.defects.map((d) => d.code); };

  it('accepts a ready report with a result from the owner\'s bot', () => {
    expect(checkReport(order(), report())).toEqual({ ok: true });
  });

  it('refuses a report from a bot that does not own the task', () => {
    expect(reportCodes(report({ fromMemberId: 'm-john' }))).toContain('NOT_THE_OWNER');
  });

  it('refuses "ready" with no result, or with open defects', () => {
    expect(reportCodes(report({ resultRef: null }))).toContain('NO_RESULT');
    expect(reportCodes(report({ defects: [{ code: 'X', target: 'y', action: 'z' }] }))).toContain('READY_WITH_DEFECTS');
  });

  it('refuses a report on an older version of the order', () => {
    expect(reportCodes(report(), order({ version: 2 }))).toContain('STALE_ORDER');
  });

  it('refuses "blocked" without saying what would unblock it', () => {
    expect(reportCodes(report({ status: 'blocked', resultRef: null }))).toContain('BLOCKED_WITHOUT_REASON');
  });

  it('refuses a report for another family\'s order', () => {
    expect(reportCodes(report({ familyId: 'fam-2' }))).toEqual(['WRONG_ORDER']);
  });
});

describe('the status board', () => {
  it('moves a task only on a valid report and lists tasks waiting on a person first', () => {
    const second = order({ id: 'wo-2', ownerMemberId: 'm-john', task: 'Share when John is busy.' });
    const third = order({ id: 'wo-3', ownerMemberId: 'm-teen', task: 'Ask Alex about the guest list.' });
    const rows = statusBoard([order(), second, third], [
      report(),
      report({ workOrderId: 'wo-2', fromMemberId: 'm-sarah' }),
      report({
        workOrderId: 'wo-3', fromMemberId: 'm-teen', status: 'blocked', resultRef: null,
        needsAPerson: [{ action: 'share_private_info', question: 'Can Bubaly share Alex\'s friends\' names with the other parents?' }],
      }),
    ]);
    expect(rows.map((r) => [r.workOrderId, r.status, r.needsAPerson])).toEqual([
      ['wo-3', 'blocked', true],
      ['wo-1', 'ready', false],
      ['wo-2', 'not_started', false],
    ]);
    expect(rows[0].nextAction).toMatch(/Alex/);
  });
});

describe('outside actions with safe retries', () => {
  const base = { familyId: 'fam-1', workflowId: 'wf-1', kind: 'email', target: 'grandma@example.com', content: 'Dinner Friday at 6?' };

  it('gives the same action the same id, and a changed message a new one', () => {
    expect(actionId(base)).toBe(actionId({ ...base }));
    expect(actionId(base)).not.toBe(actionId({ ...base, content: 'Dinner Friday at 7?' }));
    const ledger = new ActionLedger();
    expect(ledger.prepare(base).id).toBe(ledger.prepare(base).id);
  });

  it('sends once, and a second commit returns the first receipt without sending again', async () => {
    const ledger = new ActionLedger();
    const { id } = ledger.prepare(base);
    let sends = 0;
    const send = async () => { sends += 1; return { ok: true as const, receipt: `r-${sends}` }; };
    expect(await ledger.commit('fam-1', id, send)).toEqual({ status: 'committed', receipt: 'r-1', alreadyDone: false });
    expect(await ledger.commit('fam-1', id, send)).toEqual({ status: 'committed', receipt: 'r-1', alreadyDone: true });
    expect(sends).toBe(1);
  });

  it('does not send an action on the person-decides list without a recorded yes', async () => {
    const ledger = new ActionLedger();
    const { id } = ledger.prepare({ ...base, needsApproval: 'send_outside_family' });
    const send = async () => ({ ok: true as const, receipt: 'r' });
    expect(await ledger.commit('fam-1', id, send)).toEqual({ status: 'needs_approval', action: 'send_outside_family' });
    expect(ledger.approve('fam-1', id, 'm-sarah')).toBe(true);
    expect((await ledger.commit('fam-1', id, send)).status).toBe('committed');
  });

  it('reconciles an action whose outcome is unknown instead of sending it again', async () => {
    const ledger = new ActionLedger();
    const { id } = ledger.prepare(base);
    let sends = 0;
    const crash = async () => { sends += 1; throw new Error('timeout'); };
    expect((await ledger.commit('fam-1', id, crash)).status).toBe('needs_reconcile');
    expect((await ledger.commit('fam-1', id, crash)).status).toBe('needs_reconcile');
    expect(sends).toBe(1);

    const settled = await ledger.reconcile('fam-1', id, async () => ({ done: true, receipt: 'provider-123' }));
    expect(settled).toMatchObject({ state: 'committed', receipt: 'provider-123' });
    expect(await ledger.commit('fam-1', id, crash)).toEqual({ status: 'committed', receipt: 'provider-123', alreadyDone: true });
  });

  it('lets an action that the provider says never went out be sent again', async () => {
    const ledger = new ActionLedger();
    const { id } = ledger.prepare(base);
    await ledger.commit('fam-1', id, async () => ({ ok: false, error: 'gateway timeout', maybeDone: true }));
    expect((await ledger.reconcile('fam-1', id, async () => ({ done: false })))?.state).toBe('prepared');
    expect((await ledger.commit('fam-1', id, async () => ({ ok: true, receipt: 'r2' }))).status).toBe('committed');
  });

  it('keeps one family out of another family\'s actions', async () => {
    const ledger = new ActionLedger();
    const { id } = ledger.prepare(base);
    expect(ledger.get('fam-2', id)).toBeNull();
    expect(ledger.approve('fam-2', id, 'intruder')).toBe(false);
    expect((await ledger.commit('fam-2', id, async () => ({ ok: true, receipt: 'r' }))).status).toBe('failed');
  });
});

describe('approval packages', () => {
  const pkg: ApprovalPackage = {
    workflowId: 'wf-1', familyId: 'fam-1', title: 'Family dinner', summary: 'Friday 6pm, everyone free.',
    artifactId: 'plan-1', artifactVersion: 2, inputVersions: { 'busy:m-sarah': 1, 'busy:m-john': 3 },
    checks: [
      { name: 'slot_still_free', passed: true, artifactVersion: 2, at: NOW.toISOString() },
      { name: 'no_private_titles', passed: true, artifactVersion: 1, at: NOW.toISOString() },
    ],
    caveats: ['John\'s work calendar is not linked.'],
  };
  const current = { artifactVersion: 2, inputVersions: { 'busy:m-sarah': 1, 'busy:m-john': 3 } };

  it('is ready only when every required check passed on this exact version', () => {
    expect(packageState(pkg, current, ['slot_still_free'])).toEqual({ status: 'ready' });
    expect(packageState(pkg, current, ['slot_still_free', 'no_private_titles']).status).toBe('not_checked');
  });

  it('goes stale when the plan or any input changes after it was built', () => {
    expect(packageState(pkg, { ...current, artifactVersion: 3 }, []).status).toBe('stale');
    const moved = packageState(pkg, { ...current, inputVersions: { ...current.inputVersions, 'busy:m-john': 4 } }, []);
    expect(moved).toEqual({ status: 'stale', reasons: ['busy:m-john changed since the plan was made.'] });
  });

  it('redoes only what depended on the changed input', () => {
    const graph = {
      request: [], 'busy:sarah': ['request'], 'busy:john': ['request'],
      slots: ['busy:sarah', 'busy:john'], approval: ['slots'], 'grocery-list': ['request'],
    };
    expect(invalidatedBy(graph, ['busy:john'])).toEqual(['approval', 'slots']);
  });
});

describe('reading a request with repair', () => {
  const input = { text: 'Bubaly, schedule a family dinner next Friday.', now: NOW, timezone: 'America/New_York' };

  const scripted = (answers: unknown[]) => {
    const calls: InterpretWithFeedback[] = [];
    const engine: BotEngine = {
      kind: 'bubaly_bot_runtime',
      async interpret(request) { calls.push(request as InterpretWithFeedback); return answers[Math.min(calls.length - 1, answers.length - 1)]; },
    };
    return { engine, calls };
  };
  const good = { kind: 'schedule_family_event', title: 'Family dinner', dayKey: '2026-12-25', window: { startHour: 17, endHour: 21 }, durationMin: 90, participants: 'adults' };

  it('understands a clear request on the first try with the mock engine', async () => {
    const out = await interpretWithRepair(new MockBotEngine(), input);
    expect(out).toMatchObject({ status: 'understood', attempts: 1, intent: { title: 'Family dinner', dayKey: '2026-12-25' } });
  });

  it('asks the person when a detail is missing, without retrying', async () => {
    const out = await interpretWithRepair(new MockBotEngine(), { ...input, text: 'Bubaly, schedule a family dinner.' });
    expect(out).toMatchObject({ status: 'needs_person', attempts: 1 });
  });

  it('sends a malformed answer back with its exact defect and accepts the repaired one', async () => {
    const { engine, calls } = scripted([{ ...good, dayKey: '25/12/2026' }, good]);
    const out = await interpretWithRepair(engine, input);
    expect(out).toMatchObject({ status: 'understood', attempts: 2 });
    expect(calls[0].feedback).toBeUndefined();
    expect(calls[1].feedback).toEqual([{ code: 'MALFORMED_ANSWER', target: 'intent', action: 'The engine named an invalid day.' }]);
  });

  it('gives up rather than act when the engine keeps answering with something it was never asked for', async () => {
    const { engine, calls } = scripted([{ kind: 'buy_gift_cards', amount: 500 }]);
    const out = await interpretWithRepair(engine, input, { maxAttempts: 3 });
    expect(out.status).toBe('not_understood');
    expect(calls).toHaveLength(2);
  });
});
