// Roadmap phase 3: the Chief of Staff hands requests that are not a family
// event to the specialists (spec §4). Owner's diagram, December 18: the
// specialists work for the Chief of Staff, and the answer goes back down to
// the asker through their own bot. No bot talks to another bot on the way.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChiefOfStaff, ONLY_FAMILY_EVENTS_FOR_NOW } from '@/lib/family-os/chief-of-staff';
import { DEMO_SARAH_ID, demoFamily } from '@/lib/family-os/demo';
import { parseFamilyIntent } from '@/lib/family-os/engine';
import {
  deskReply, fromSpecialistReport, type SpecialistDesk, type SpecialistDeskAnswer, type SpecialistDeskInput,
} from '@/lib/family-os/specialist-desk';
import { InMemoryFamilyOsStore } from '@/lib/family-os/store';
import type { Family } from '@/lib/family-os/types';

const NOW = new Date('2026-12-18T14:00:00Z');
const GROCERIES = 'Bubaly, add milk and eggs to the grocery list.';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const ANSWER: SpecialistDeskAnswer = {
  agentName: 'Grocery', engine: 'mock', refused: false, message: 'I looked at the grocery list.',
  done: ['Read the list (4 items)'], waitingForYes: 1, suggested: [],
};

function recordingDesk(answer: SpecialistDeskAnswer | Error = ANSWER) {
  const calls: SpecialistDeskInput[] = [];
  const desk: SpecialistDesk = {
    async handle(input) {
      calls.push(input);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return { desk, calls };
}

function familyWithChild(): Family {
  const base = demoFamily();
  return { ...base, members: [...base.members, { id: 'kid', familyId: base.id, name: 'Emma', role: 'child', shareFreeBusyWithChiefOfStaff: false }] };
}

async function ask(text: string, opts: { desk?: SpecialistDesk; family?: Family; who?: string } = {}) {
  const store = new InMemoryFamilyOsStore();
  const family = opts.family ?? demoFamily();
  store.addFamily(family);
  const chief = createChiefOfStaff({ store, now: () => NOW, specialists: opts.desk });
  const result = await chief.handleRequest({ familyId: family.id, requestedBy: opts.who ?? DEMO_SARAH_ID, text });
  return { store, family, result };
}

describe('the Chief of Staff hands other requests to the specialists', () => {
  it('passes the request on and sends the answer back down through the asker\'s bot', async () => {
    const { desk, calls } = recordingDesk();
    const { store, family, result } = await ask(GROCERIES, { desk });
    expect(result.status).toBe('answered');
    expect(result.workflow).toMatchObject({ kind: 'specialist_request', state: 'answered' });
    expect(result.workflow.steps.map((s) => s.kind)).toEqual([
      'request_received', 'forwarded_by_member_bot', 'requester_authorized', 'handed_to_specialist', 'specialist_answered',
    ]);
    expect(calls).toEqual([expect.objectContaining({ familyId: family.id, memberId: DEMO_SARAH_ID, text: GROCERIES, level: 'draft', timezone: family.timezone })]);

    const edges = (await store.listMessages(family.id)).map((m) => `${m.memberId}:${m.edge}`);
    expect(edges).toEqual([
      `${DEMO_SARAH_ID}:member_to_bot`, `${DEMO_SARAH_ID}:bot_to_chief`, `${DEMO_SARAH_ID}:chief_to_bot`, `${DEMO_SARAH_ID}:bot_to_member`,
    ]);
    expect(result.message).toBe('I looked at the grocery list.\n\nDone: Read the list (4 items).\n\nOne change is waiting for your yes.');
    expect((await store.getWorkflow(family.id, result.workflow.id))?.state).toBe('answered');
  });

  it('runs a child\'s request at their bot\'s level and says the parents decide', async () => {
    const { desk, calls } = recordingDesk({ ...ANSWER, done: [], waitingForYes: 2 });
    const { result } = await ask(GROCERIES, { desk, family: familyWithChild(), who: 'kid' });
    expect(calls[0].level).toBe('observe');
    expect(calls[0].role).toBe('child');
    expect(result.status).toBe('answered');
    expect(result.message).toContain('2 changes are waiting for John and Sarah to say yes.');
  });

  it('still schedules a family event itself, without the specialists', async () => {
    const { desk, calls } = recordingDesk();
    const { result } = await ask('Bubaly, schedule a family dinner next Friday.', { desk });
    expect(result.status).toBe('awaiting_approval');
    expect(result.workflow.kind).toBe('schedule_family_event');
    expect(calls).toEqual([]);
  });

  it('says nothing happened when the specialists cannot be reached', async () => {
    const { desk } = recordingDesk(new Error('runtime down'));
    const { store, family, result } = await ask(GROCERIES, { desk });
    expect(result.status).toBe('refused');
    expect(result.message).toContain("couldn't reach the specialists");
    expect(result.message).toContain('nothing was looked up or changed');
    expect(result.message).not.toContain('runtime down');
    expect((await store.listMessages(family.id)).at(-1)).toMatchObject({ edge: 'bot_to_member', memberId: DEMO_SARAH_ID });
  });

  it('passes on a specialist\'s no as a refusal', async () => {
    const { desk } = recordingDesk({ ...ANSWER, refused: true, message: 'Ordering delivery needs a person to do it.', done: [], waitingForYes: 0 });
    const { result } = await ask('Order pizza delivery tonight.', { desk });
    expect(result).toMatchObject({ status: 'refused', message: 'Ordering delivery needs a person to do it.' });
    expect(result.workflow).toMatchObject({ kind: 'specialist_request', state: 'refused' });
  });

  it('without specialists, says it can plan family events for now', async () => {
    const { result } = await ask(GROCERIES);
    expect(result).toMatchObject({ status: 'needs_details', message: ONLY_FAMILY_EVENTS_FOR_NOW });
    expect(result.workflow.kind).toBe('specialist_request');
  });

  it('a paused bot keeps the request from ever reaching the specialists', async () => {
    const { desk, calls } = recordingDesk();
    const base = demoFamily();
    const family = { ...base, memberBots: base.memberBots.map((b) => (b.memberId === DEMO_SARAH_ID ? { ...b, paused: true } : b)) };
    const { result } = await ask(GROCERIES, { desk, family });
    expect(result.status).toBe('refused');
    expect(calls).toEqual([]);
  });

  it('a guest cannot use the specialists', async () => {
    const { desk, calls } = recordingDesk();
    const base = demoFamily();
    const family = { ...base, members: [...base.members, { id: 'guest', familyId: base.id, name: 'Visitor', role: 'guest' as const, shareFreeBusyWithChiefOfStaff: false }] };
    const { result } = await ask(GROCERIES, { desk, family, who: 'guest' });
    expect(result.status).toBe('refused');
    expect(calls).toEqual([]);
  });
});

describe('the desk contract', () => {
  it('reads a specialist report: refusals, what was done and what waits', () => {
    const answer = fromSpecialistReport({
      agentName: 'Calendar', engine: 'bubaly_bot_runtime', refusal: null, message: 'Here is the week.',
      done: ['a', 'b', 'c', 'd', 'e', 'f'],
      results: [{ status: 'ran' }, { status: 'needs_your_ok', why: 'Add a reminder' }, { status: 'held_by_family_settings' }, { status: 'refused' }],
    });
    expect(answer).toMatchObject({ refused: false, waitingForYes: 1, suggested: ['Add a reminder'], engine: 'bubaly_bot_runtime' });
    expect(answer.done).toHaveLength(5);
    expect(fromSpecialistReport({ agentName: 'x', engine: 'mock', refusal: 'No.', message: 'ignored', done: [], results: [] }))
      .toMatchObject({ refused: true, message: 'No.' });
  });

  it('writes nothing about changes when none wait', () => {
    expect(deskReply({ ...ANSWER, done: [], waitingForYes: 0 }, null)).toBe('I looked at the grocery list.');
  });

  it('the offline engine sends everything that is not a meal plan to the specialists', () => {
    expect(parseFamilyIntent({ kind: 'other' })).toEqual({ kind: 'other' });
  });
});
