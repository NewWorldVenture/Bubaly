import { describe, expect, it } from 'vitest';
import type { ServiceScope } from '@/lib/services/types';
import type { ToolOutcome } from '@/lib/ai/tools/types';
import { SPECIALIST_AGENTS } from '@/lib/family-os/agents';
import {
  AGENT_LIMITS, FALLBACK_AGENT, MockSpecialistEngine, PROPOSAL_TTL_MS, ROUTING_WORDS,
  agentMayUse, checkRequest, decideCall, minLevel, parseProposals, routeRequest,
  runApprovedProposal, runSpecialist, toolsForAgent,
  type RunnerTool, type SpecialistEngine, type SpecialistLevel,
} from '@/lib/family-os/specialists';

// Spec §4: ten specialist agents under the Chief of Staff, each with hard
// limits (Health never diagnoses, Finance never moves money, Shopping never
// buys) and every action through the permission levels of §10. These tests
// pin the limits, the toolboxes, the routing and the runner's honesty about
// what really happened.

const tool = (name: string, domain: string, readOnly: boolean, extra: Partial<RunnerTool> = {}): RunnerTool => ({
  name, domain, readOnly, description: name, capability: readOnly ? 'view' : 'create', risk: 'low', ...extra,
});

const TOOLS: RunnerTool[] = [
  tool('family.listMembers', 'tasks', true),
  tool('family.resolveMember', 'tasks', true),
  tool('calendar.searchEvents', 'calendar', true),
  tool('calendar.findConflicts', 'calendar', true),
  tool('calendar.createEvent', 'calendar', false),
  tool('calendar.deleteEvent', 'calendar', false, { capability: 'delete', risk: 'medium' }),
  tool('reminders.create', 'scheduling', false),
  tool('reminders.listDue', 'scheduling', true),
  tool('finances.spendingByCategory', 'finances', true),
  tool('finances.recurringChanges', 'finances', true),
  tool('finances.updateBudget', 'finances', false),
  tool('finances.payBill', 'finances', false),
  tool('groceries.listOpen', 'shopping', true),
  tool('groceries.addItems', 'shopping', false),
  tool('groceries.orderDelivery', 'shopping', false),
  tool('home.listOpenMaintenance', 'home_maintenance', true),
  tool('tasks.createTodo', 'tasks', false),
  tool('memory.recall', 'tasks', true),
  tool('memory.remember', 'tasks', false),
  tool('documents.expiringBefore', 'documents', true),
  tool('school.listHomeworkDue', 'education', true),
];

describe('specialist limits', () => {
  it('has limits for exactly the ten agents on the dashboard', () => {
    expect(Object.keys(AGENT_LIMITS).sort()).toEqual(SPECIALIST_AGENTS.map((a) => a.key).sort());
    expect(SPECIALIST_AGENTS).toHaveLength(10);
  });

  it('keeps Health from diagnosing or dosing, but lets it book and remind', () => {
    expect(checkRequest('health', 'Is this rash serious?').ok).toBe(false);
    expect(checkRequest('health', 'What dose of ibuprofen should she take?').ok).toBe(false);
    expect(checkRequest('health', 'Can you diagnose why Leo has a fever?').ok).toBe(false);
    expect(checkRequest('health', 'Book Leo a checkup next month').ok).toBe(true);
    expect(checkRequest('health', 'Remind me to ask the doctor about the rash').ok).toBe(true);
    expect(checkRequest('health', 'Refill Maya’s inhaler prescription').ok).toBe(true);
  });

  it('keeps Finance from moving money, but lets it track and remind', () => {
    expect(checkRequest('finance', 'Transfer $200 to savings').ok).toBe(false);
    expect(checkRequest('finance', 'Pay the water bill').ok).toBe(false);
    expect(checkRequest('finance', 'Venmo Sam for the pizza').ok).toBe(false);
    expect(checkRequest('finance', 'Remind me to pay the water bill Friday').ok).toBe(true);
    expect(checkRequest('finance', 'How much did we spend on groceries this month?').ok).toBe(true);
  });

  it('keeps Shopping from buying, but lets it build the list', () => {
    expect(checkRequest('shopping', 'Order more diapers').ok).toBe(false);
    expect(checkRequest('shopping', 'Buy milk and eggs').ok).toBe(false);
    expect(checkRequest('shopping', 'Add milk and eggs to the grocery list').ok).toBe(true);
  });

  it('refuses buying and moving money for every agent, not just its owner', () => {
    for (const agent of SPECIALIST_AGENTS) {
      for (const name of ['finances.payBill', 'groceries.orderDelivery', 'wallet.transferFunds', 'shop.checkout']) {
        const decision = decideCall({ agentKey: agent.key, tool: tool(name, 'shopping', false), grantedLevel: 'preauthorized' });
        expect(decision.kind, `${agent.key} ${name}`).toBe('deny');
      }
    }
  });

  it('never acts above the lower of the agent’s ceiling and the level granted', () => {
    expect(minLevel('preauthorized', 'draft')).toBe('draft');
    expect(minLevel('execute_with_approval', 'preauthorized')).toBe('execute_with_approval');
    const write = tool('finances.updateBudget', 'finances', false);
    expect(decideCall({ agentKey: 'finance', tool: write, grantedLevel: 'preauthorized' }).kind).toBe('needs_approval');
    expect(decideCall({ agentKey: 'health', tool: tool('reminders.create', 'scheduling', false), grantedLevel: 'preauthorized' }).kind).toBe('needs_approval');
  });

  it('maps each permission level to what a write may do', () => {
    const write = tool('calendar.createEvent', 'calendar', false);
    const at = (level: SpecialistLevel) => decideCall({ agentKey: 'calendar', tool: write, grantedLevel: level }).kind;
    expect(at('observe')).toBe('deny');
    expect(at('recommend')).toBe('recommend_only');
    expect(at('draft')).toBe('needs_approval');
    expect(at('execute_with_approval')).toBe('needs_approval');
    expect(at('preauthorized')).toBe('run');
  });

  it('holds deletes and bigger changes even when preauthorized', () => {
    const del = tool('calendar.deleteEvent', 'calendar', false, { capability: 'delete' });
    const big = tool('calendar.createEvent', 'calendar', false, { risk: 'medium' });
    expect(decideCall({ agentKey: 'calendar', tool: del, grantedLevel: 'preauthorized' }).kind).toBe('needs_approval');
    expect(decideCall({ agentKey: 'calendar', tool: big, grantedLevel: 'preauthorized' }).kind).toBe('needs_approval');
  });

  it('lets reads run at any level, and a paused agent only suggest writes', () => {
    const read = tool('calendar.searchEvents', 'calendar', true);
    expect(decideCall({ agentKey: 'calendar', tool: read, grantedLevel: 'observe' }).kind).toBe('run');
    const write = tool('calendar.createEvent', 'calendar', false);
    expect(decideCall({ agentKey: 'calendar', tool: write, grantedLevel: 'preauthorized', paused: true }).kind).toBe('recommend_only');
  });

  it('treats an unknown agent as observe-only', () => {
    const write = tool('calendar.createEvent', 'calendar', false);
    expect(decideCall({ agentKey: 'nobody', tool: write, grantedLevel: 'preauthorized' }).kind).toBe('deny');
  });
});

describe('specialist toolboxes', () => {
  it('gives each agent its own domains plus the shared family reads', () => {
    const calendar = toolsForAgent('calendar', TOOLS).map((t) => t.name);
    expect(calendar).toContain('calendar.createEvent');
    expect(calendar).toContain('family.listMembers');
    expect(calendar).not.toContain('finances.updateBudget');
  });

  it('lets an agent borrow reads from another domain, never writes', () => {
    const school = toolsForAgent('school', TOOLS).map((t) => t.name);
    expect(school).toContain('calendar.searchEvents');
    expect(school).not.toContain('calendar.createEvent');
    expect(school).not.toContain('calendar.deleteEvent');
  });

  it('gives an unknown agent nothing but the shared reads', () => {
    expect(toolsForAgent('nobody', TOOLS).map((t) => t.name)).toEqual(['family.listMembers', 'family.resolveMember']);
    expect(agentMayUse('nobody', 'calendar.createEvent', TOOLS)).toBe(false);
  });

  it('lets Family Memory keep memories although their tools sit in the tasks domain', () => {
    expect(agentMayUse('memory', 'memory.remember', TOOLS)).toBe(true);
    expect(agentMayUse('memory', 'tasks.createTodo', TOOLS)).toBe(false);
  });
});

describe('routing a request', () => {
  it('sends a request to the agent whose work it names', () => {
    expect(routeRequest('When is Leo’s next dentist checkup?').lead).toBe('health');
    expect(routeRequest('Which subscriptions went up this month?').lead).toBe('finance');
    expect(routeRequest('Add diapers to the grocery list').lead).toBe('shopping');
    expect(routeRequest('Who is doing pickup and drop-off for soccer practice?').lead).toBe('transport');
    expect(routeRequest('Do our passports expire before the trip?').lead).toBe('travel');
    expect(routeRequest('The furnace filter needs changing').lead).toBe('home');
    expect(routeRequest('Save the photo from Maya’s first recital').lead).toBe('memory');
  });

  it('keeps Calendar as a helper when a more specific agent also matches', () => {
    const plan = routeRequest('Move the dentist appointment to tomorrow');
    expect(plan.lead).toBe('health');
    expect(plan.helpers).toContain('calendar');
  });

  it('sends what nobody recognises to the Personal Assistant', () => {
    const plan = routeRequest('hmm');
    expect(plan).toMatchObject({ lead: FALLBACK_AGENT, fallback: true, helpers: [] });
  });

  it('has routing words for every agent', () => {
    for (const agent of SPECIALIST_AGENTS) expect(ROUTING_WORDS[agent.key]?.length ?? 0, agent.key).toBeGreaterThan(0);
  });
});

describe('reading an engine’s answer', () => {
  it('drops calls to tools the agent was not given', () => {
    const parsed = parseProposals({
      message: 'On it',
      calls: [
        { tool: 'calendar.searchEvents', args: { q: 'x' }, why: 'look' },
        { tool: 'finances.payBill', args: {}, why: 'pay' },
        'garbage',
      ],
    }, ['calendar.searchEvents']);
    expect(parsed.calls.map((c) => c.tool)).toEqual(['calendar.searchEvents']);
    expect(parsed.dropped).toEqual(['finances.payBill', '(malformed call)']);
  });

  it('turns nonsense into no calls, never a guess', () => {
    expect(parseProposals(null, ['x']).calls).toEqual([]);
    expect(parseProposals({ calls: 'all of them' }, ['x']).calls).toEqual([]);
  });

  it('caps the calls in one turn', () => {
    const calls = Array.from({ length: 9 }, () => ({ tool: 'a.read', args: {} }));
    expect(parseProposals({ calls }, ['a.read']).calls).toHaveLength(5);
  });

  it('has a mock engine that only ever proposes reads', async () => {
    const engine = new MockSpecialistEngine();
    for (const agent of SPECIALIST_AGENTS) {
      const tools = toolsForAgent(agent.key, TOOLS);
      const answer = await engine.propose({ agentKey: agent.key, text: 'what is due', tools, timezone: 'UTC', now: new Date() });
      for (const call of answer.calls) expect(tools.find((t) => t.name === call.tool)?.readOnly, `${agent.key} ${call.tool}`).toBe(true);
    }
  });
});

const scope = { familyId: 'fam-1', userId: 'u-1', memberId: 'm-1', role: 'parent', actorKind: 'ai', tz: 'UTC', db: {} } as unknown as ServiceScope;
const on = { enabled: true, behavior: 'execute' as const, categoryBehavior: {} as Record<string, 'recommend' | 'prepare' | 'execute'> };
const NOW = new Date('2026-12-18T15:00:00Z');

function scripted(answer: unknown): SpecialistEngine {
  return { kind: 'mock', propose: async () => answer };
}

function recorder(outcome: (name: string) => ToolOutcome) {
  const calls: string[] = [];
  return {
    calls,
    execute: async (_scope: ServiceScope, name: string) => { calls.push(name); return outcome(name); },
  };
}

const ok = (summary: string, verified?: boolean): ToolOutcome => ({ status: 'ok', data: {}, summary, toolCallId: null, verified });

describe('one specialist turn', () => {
  it('refuses a diagnosis before the engine is even asked', async () => {
    let asked = false;
    const engine: SpecialistEngine = { kind: 'mock', propose: async () => { asked = true; return {}; } };
    const rec = recorder(() => ok('x'));
    const report = await runSpecialist(
      { scope, agentKey: 'health', text: 'Is this rash serious?', grantedLevel: 'preauthorized', settings: on, timezone: 'UTC' },
      { engine, tools: TOOLS, execute: rec.execute, now: () => NOW },
    );
    expect(asked).toBe(false);
    expect(rec.calls).toEqual([]);
    expect(report.refusal).toMatch(/diagnos|doctor/i);
  });

  it('does nothing when Bubaly is off for the family', async () => {
    const rec = recorder(() => ok('x'));
    const report = await runSpecialist(
      { scope, agentKey: 'calendar', text: 'Any clashes this week?', grantedLevel: 'preauthorized', settings: { ...on, enabled: false }, timezone: 'UTC' },
      { engine: new MockSpecialistEngine(), tools: TOOLS, execute: rec.execute, now: () => NOW },
    );
    expect(report.state).toBe('off');
    expect(rec.calls).toEqual([]);
  });

  it('runs reads, holds writes for a person, refuses buying, and reports only real changes as done', async () => {
    const engine = scripted({
      message: 'Here’s the plan',
      calls: [
        { tool: 'groceries.listOpen', args: {}, why: 'see the list' },
        { tool: 'groceries.addItems', args: { items: ['milk'] }, why: 'add milk' },
        { tool: 'groceries.orderDelivery', args: {}, why: 'order it' },
        { tool: 'calendar.deleteEvent', args: {}, why: 'not my tool' },
      ],
    });
    const rec = recorder((name) => ok(name === 'groceries.listOpen' ? '3 items open' : 'Added milk'));
    const report = await runSpecialist(
      { scope, agentKey: 'shopping', text: 'We need milk', grantedLevel: 'execute_with_approval', settings: on, timezone: 'UTC' },
      { engine, tools: TOOLS, execute: rec.execute, now: () => NOW },
    );
    expect(rec.calls).toEqual(['groceries.listOpen']);
    expect(report.results.map((r) => [r.tool, r.status])).toEqual([
      ['groceries.listOpen', 'looked_up'],
      ['groceries.addItems', 'needs_your_ok'],
      ['groceries.orderDelivery', 'refused'],
    ]);
    expect(report.dropped).toEqual(['calendar.deleteEvent']);
    expect(report.proposals).toHaveLength(1);
    expect(report.proposals[0]).toMatchObject({ tool: 'groceries.addItems', familyId: 'fam-1', agentKey: 'shopping' });
    expect(report.done).toEqual([]);
    expect(report.engine).toBe('mock');
  });

  it('does not call a change done when the re-read says it is not there, or the family’s settings held it', async () => {
    const engine = scripted({ calls: [
      { tool: 'calendar.createEvent', args: { title: 'Dinner' }, why: 'a' },
      { tool: 'reminders.create', args: { title: 'Call' }, why: 'b' },
    ] });
    const rec = recorder((name) => name === 'calendar.createEvent'
      ? ok('Added Dinner', false)
      : { status: 'pending_approval', approvalId: 'ap-1', summary: 'Reminder waits for a parent', toolCallId: null });
    const report = await runSpecialist(
      { scope, agentKey: 'calendar', text: 'Plan dinner', grantedLevel: 'preauthorized', settings: on, timezone: 'UTC' },
      { engine, tools: TOOLS, execute: rec.execute, now: () => NOW },
    );
    expect(report.results.map((r) => r.status)).toEqual(['done', 'held_by_family_settings']);
    expect(report.done).toEqual([]);
  });

  it('counts a verified write as done', async () => {
    const engine = scripted({ calls: [{ tool: 'calendar.createEvent', args: { title: 'Dinner' }, why: 'a' }] });
    const rec = recorder(() => ok('Added Dinner Friday 6 PM', true));
    const report = await runSpecialist(
      { scope, agentKey: 'calendar', text: 'Plan dinner', grantedLevel: 'preauthorized', settings: on, timezone: 'UTC' },
      { engine, tools: TOOLS, execute: rec.execute, now: () => NOW },
    );
    expect(report.done).toEqual(['Added Dinner Friday 6 PM']);
  });

  it('only suggests writes in a domain the family paused', async () => {
    const engine = scripted({ calls: [
      { tool: 'calendar.searchEvents', args: {}, why: 'look' },
      { tool: 'calendar.createEvent', args: {}, why: 'add' },
    ] });
    const rec = recorder(() => ok('found'));
    const report = await runSpecialist(
      { scope, agentKey: 'calendar', text: 'Plan dinner', grantedLevel: 'preauthorized', settings: { ...on, categoryBehavior: { calendar: 'recommend' } }, timezone: 'UTC' },
      { engine, tools: TOOLS, execute: rec.execute, now: () => NOW },
    );
    expect(report.state).toBe('limited');
    expect(report.results.map((r) => r.status)).toEqual(['looked_up', 'suggestion']);
    expect(rec.calls).toEqual(['calendar.searchEvents']);
  });

  it('does not prepare a proposal whose details fail the tool’s own check', async () => {
    const strict: RunnerTool = { ...TOOLS.find((t) => t.name === 'groceries.addItems')!, input: { safeParse: () => ({ success: false }) } };
    const tools = TOOLS.map((t) => (t.name === strict.name ? strict : t));
    const engine = scripted({ calls: [{ tool: 'groceries.addItems', args: {}, why: 'add' }] });
    const report = await runSpecialist(
      { scope, agentKey: 'shopping', text: 'add stuff to the list', grantedLevel: 'draft', settings: on, timezone: 'UTC' },
      { engine, tools, execute: recorder(() => ok('x')).execute, now: () => NOW },
    );
    expect(report.proposals).toEqual([]);
    expect(report.results[0].status).toBe('failed');
  });

  it('says so when the engine cannot be reached, and does nothing', async () => {
    const engine: SpecialistEngine = { kind: 'bubaly_bot_runtime', propose: async () => { throw new Error('down'); } };
    const rec = recorder(() => ok('x'));
    const report = await runSpecialist(
      { scope, agentKey: 'calendar', text: 'any clashes', grantedLevel: 'preauthorized', settings: on, timezone: 'UTC' },
      { engine, tools: TOOLS, execute: rec.execute, now: () => NOW },
    );
    expect(rec.calls).toEqual([]);
    expect(report.message).toMatch(/couldn’t reach/);
  });
});

describe('running an approved proposal', () => {
  const proposal = {
    tool: 'groceries.addItems', args: { items: ['milk'] }, why: 'add milk',
    agentKey: 'shopping', familyId: 'fam-1', reason: 'ask first', createdAt: NOW.toISOString(),
  };

  it('runs it with the trust gate still on after a person says yes', async () => {
    const rec = recorder(() => ok('Added milk', true));
    const run = await runApprovedProposal(scope, proposal, { approvedBy: 'm-1', grantedLevel: 'execute_with_approval' }, { tools: TOOLS, execute: rec.execute, now: () => NOW });
    expect(run).toMatchObject({ status: 'ran', done: 'Added milk' });
    expect(rec.calls).toEqual(['groceries.addItems']);
  });

  it('refuses a stale yes, another family’s proposal, or a missing approver', async () => {
    const rec = recorder(() => ok('x'));
    const d = { tools: TOOLS, execute: rec.execute, now: () => new Date(NOW.getTime() + PROPOSAL_TTL_MS + 1) };
    expect((await runApprovedProposal(scope, proposal, { approvedBy: 'm-1', grantedLevel: 'preauthorized' }, d)).status).toBe('refused');
    const today = { ...d, now: () => NOW };
    expect((await runApprovedProposal(scope, { ...proposal, familyId: 'other' }, { approvedBy: 'm-1', grantedLevel: 'preauthorized' }, today)).status).toBe('refused');
    expect((await runApprovedProposal(scope, proposal, { approvedBy: '', grantedLevel: 'preauthorized' }, today)).status).toBe('refused');
    expect(rec.calls).toEqual([]);
  });

  it('never buys, even with a yes', async () => {
    const rec = recorder(() => ok('x'));
    const run = await runApprovedProposal(scope, { ...proposal, tool: 'groceries.orderDelivery' }, { approvedBy: 'm-1', grantedLevel: 'preauthorized' }, { tools: TOOLS, execute: rec.execute, now: () => NOW });
    expect(run.status).toBe('refused');
    expect(rec.calls).toEqual([]);
  });
});

describe('the exemptions stay narrow', () => {
  it('does not let a "when is" question slip a medical decision past Health', () => {
    expect(checkRequest('health', 'When is it safe to double the dose?').ok).toBe(false);
    expect(checkRequest('health', 'When is the right dose for a 6 year old?').ok).toBe(false);
    expect(checkRequest('health', 'What’s wrong with Leo?').ok).toBe(false);
  });
});

describe('a reminder is not a back door', () => {
  it('still refuses a dosing question phrased as a reminder', () => {
    expect(checkRequest('health', 'Remind me what dose he should take').ok).toBe(false);
    expect(checkRequest('health', 'Remind me to call the pediatrician about the dose').ok).toBe(true);
  });
});
