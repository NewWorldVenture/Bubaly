// Roadmap phase 3, part two: the Chief of Staff's hand-off bound to the real
// specialist agents. One lead agent per request, at the asker's own bot level,
// through the asker's own session only.

import { describe, expect, it } from 'vitest';
import type { ServiceScope } from '@/lib/services/types';
import { createChiefOfStaff } from '@/lib/family-os/chief-of-staff';
import { DEMO_SARAH_ID, demoFamily } from '@/lib/family-os/demo';
import { deskReply, fromSpecialistReport, type SpecialistDeskInput } from '@/lib/family-os/specialist-desk';
import { createSpecialistDesk, type DeskCaller } from '@/lib/family-os/specialist-desk-runner';
import type { SpecialistLevel } from '@/lib/family-os/specialists/guardrails';
import type { AgentReport } from '@/lib/family-os/specialists/runner';
import { InMemoryFamilyOsStore } from '@/lib/family-os/store';

const DB = { tag: 'caller-session' } as unknown as ServiceScope['db'];
const CALLER: DeskCaller = { familyId: 'fam', memberId: 'mem', userId: 'user', role: 'parent', db: DB };

function report(over: Partial<AgentReport> = {}): AgentReport {
  return {
    agentKey: 'health', agentName: 'Health', engine: 'mock', state: 'active', refusal: null,
    message: 'Dr. Lee has Tuesday at 9.', results: [], proposals: [], dropped: [], done: [], ...over,
  };
}

function input(over: Partial<SpecialistDeskInput> = {}): SpecialistDeskInput {
  return {
    familyId: 'fam', workflowId: 'wf', memberId: 'mem', role: 'parent',
    text: 'Book the dentist tomorrow', level: 'draft', timezone: 'America/New_York', ...over,
  };
}

function recordingRun(result: AgentReport | { error: string } = report()) {
  const calls: Array<{ scope: ServiceScope; agentKey: string; text: string; level: SpecialistLevel }> = [];
  return {
    calls,
    run: async (scope: ServiceScope, agentKey: string, text: string, level: SpecialistLevel) => {
      calls.push({ scope, agentKey, text, level });
      return result;
    },
  };
}

describe('the specialist desk', () => {
  it('runs the lead agent for the request through the caller\'s own session', async () => {
    const { calls, run } = recordingRun();
    const answer = await createSpecialistDesk({ caller: CALLER, run }).handle(input());
    expect(calls).toHaveLength(1);
    expect(calls[0].agentKey).toBe('health');
    expect(calls[0].level).toBe('draft');
    expect(calls[0].scope).toMatchObject({
      db: DB, familyId: 'fam', memberId: 'mem', userId: 'user', role: 'parent', actorKind: 'ai', tz: 'America/New_York',
    });
    expect(answer).toMatchObject({ agentName: 'Health', refused: false, message: 'Dr. Lee has Tuesday at 9.' });
  });

  it('sends what no agent recognises to the Personal Assistant', async () => {
    const { calls, run } = recordingRun();
    await createSpecialistDesk({ caller: CALLER, run }).handle(input({ text: 'What is going on?' }));
    expect(calls[0].agentKey).toBe('assistant');
  });

  it('runs a child\'s request at their bot\'s level', async () => {
    const { calls, run } = recordingRun();
    await createSpecialistDesk({ caller: { ...CALLER, role: 'child' }, run }).handle(input({ role: 'child', level: 'observe' }));
    expect(calls[0].level).toBe('observe');
  });

  it('never runs for someone other than the signed-in caller', async () => {
    const { calls, run } = recordingRun();
    const desk = createSpecialistDesk({ caller: CALLER, run });
    expect((await desk.handle(input({ memberId: 'someone-else' }))).refused).toBe(true);
    expect((await desk.handle(input({ familyId: 'other-family' }))).refused).toBe(true);
    expect(calls).toEqual([]);
  });

  it('falls back to looking only when the level is not one it knows', async () => {
    const { calls, run } = recordingRun();
    await createSpecialistDesk({ caller: CALLER, run }).handle(input({ level: 'admin' as never }));
    expect(calls[0].level).toBe('observe');
  });

  it('turns a runner error into a plain refusal', async () => {
    const { run } = recordingRun({ error: 'Couldn’t read your family’s Bubaly settings, so nothing was done.' });
    const answer = await createSpecialistDesk({ caller: CALLER, run }).handle(input());
    expect(answer).toMatchObject({ refused: true, done: [], waitingForYes: 0 });
    expect(answer.message).toMatch(/nothing was done/);
  });
});

describe('what the asker hears', () => {
  it('counts only changes the family\'s settings saved for a yes, and calls the rest suggestions', () => {
    const answer = fromSpecialistReport(report({
      results: [
        { tool: 'calendar.create', why: 'Add the dentist on Tuesday at 9', status: 'needs_your_ok', reason: 'A write needs a yes.' },
        { tool: 'reminders.create', why: 'Remind you Monday night', status: 'held_by_family_settings', summary: 'Held', approvalId: 'ap1' },
        { tool: 'calendar.list', why: 'Read the week', status: 'looked_up', summary: '3 events' },
      ],
    }));
    expect(answer.waitingForYes).toBe(1);
    expect(answer.suggested).toEqual(['Add the dentist on Tuesday at 9']);
    expect(deskReply(answer, null)).toBe(
      'Dr. Lee has Tuesday at 9.\n\nNot done, only suggested: Add the dentist on Tuesday at 9.\n\nOne change is waiting for your yes.',
    );
  });

  it('suggests nothing after a refusal', () => {
    const answer = fromSpecialistReport(report({
      refusal: 'Health never prescribes.',
      results: [{ tool: 'x', why: 'Something', status: 'needs_your_ok', reason: 'r' }],
    }));
    expect(answer).toMatchObject({ refused: true, suggested: [] });
  });
});

describe('the Chief of Staff with the real desk', () => {
  it('answers a non-event request from the lead specialist and leaves a record', async () => {
    const family = demoFamily();
    const store = new InMemoryFamilyOsStore();
    store.addFamily(family);
    const { calls, run } = recordingRun(report({ agentKey: 'shopping', agentName: 'Shopping', message: 'Milk and eggs are not on the list yet.' }));
    const desk = createSpecialistDesk({ caller: { ...CALLER, familyId: family.id, memberId: DEMO_SARAH_ID }, run });
    const chief = createChiefOfStaff({ store, specialists: desk });
    const result = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: 'Restock the pantry with snacks' });
    expect(result.status).toBe('answered');
    expect(calls[0].agentKey).toBe('shopping');
    expect(calls[0].scope.memberId).toBe(DEMO_SARAH_ID);
    expect(result.message).toContain('Milk and eggs are not on the list yet.');
  });
});
