// The family hub (owner's diagram, December 18): each person talks to their
// own bot, each bot talks only to the Chief of Staff, and bots never talk to
// each other. These tests read the message trail a request leaves behind.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChiefOfStaff } from '@/lib/family-os/chief-of-staff';
import { DEMO_JOHN_ID, DEMO_SARAH_ID, demoFamily, runFamilyDinnerDemo, setUpDemo } from '@/lib/family-os/demo';
import { InMemoryFamilyOsStore, TenantMismatchError } from '@/lib/family-os/store';
import { MESSAGE_EDGES, type BotMessage, type Family } from '@/lib/family-os/types';

const NOW = new Date('2026-12-18T14:00:00Z');
const ASK = 'Bubaly, schedule a family dinner next Friday.';
const PRIVATE_TITLES = ['Quarterly review prep', 'Call with Mom'];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const trail = (messages: BotMessage[], family: Family) =>
  messages.map((m) => `${family.members.find((p) => p.id === m.memberId)?.name}:${m.edge}`);

function withMember(base: Family, member: Family['members'][number], bot = false): Family {
  return {
    ...base,
    members: [...base.members, member],
    memberBots: bot
      ? [...base.memberBots, { ...base.memberBots[0], id: `bot-${member.id}`, memberId: member.id, displayName: `${member.name}'s Bubaly`, paused: true }]
      : base.memberBots,
  };
}

describe('the family hub', () => {
  it('takes a request up through the asker\'s bot, asks each bot, and tells each person through their own bot', async () => {
    const { request, decision, store, family } = await runFamilyDinnerDemo(NOW);
    expect(request.status).toBe('awaiting_approval');
    expect(decision?.status).toBe('completed');
    if (request.status !== 'awaiting_approval') return;

    const messages = await store.listMessages(family.id, { workflowId: request.workflow.id });
    expect(trail(messages, family)).toEqual([
      'Sarah:member_to_bot', 'Sarah:bot_to_chief',
      'John:chief_to_bot', 'John:bot_to_chief', 'Sarah:chief_to_bot', 'Sarah:bot_to_chief',
      'Sarah:chief_to_bot', 'Sarah:bot_to_member',
      'John:chief_to_bot', 'John:bot_to_member', 'Sarah:chief_to_bot', 'Sarah:bot_to_member',
    ]);
    for (const m of messages) {
      expect(MESSAGE_EDGES).toContain(m.edge);
      expect(family.members.map((p) => p.id)).toContain(m.memberId);
      for (const title of PRIVATE_TITLES) expect(m.body).not.toContain(title);
    }
    expect(messages[0].body).toBe(ASK);
    expect(messages.at(-1)?.body).toContain('Family dinner is on the family calendar');
  });

  it('gives every member a bot: a child without one gets one that only recommends and shares nothing', async () => {
    const store = new InMemoryFamilyOsStore();
    const base = withMember(demoFamily(), { id: 'kid', familyId: 'x', name: 'Emma', role: 'child', shareFreeBusyWithChiefOfStaff: false });
    store.addFamily({ ...base, members: base.members.map((m) => ({ ...m, familyId: base.id })) });
    const result = await createChiefOfStaff({ store, now: () => NOW }).handleRequest({ familyId: base.id, requestedBy: 'kid', text: ASK });
    expect(result.status).toBe('awaiting_approval');
    const kidBot = (await store.getFamily(base.id))?.memberBots.find((b) => b.memberId === 'kid');
    expect(kidBot).toMatchObject({ permissionLevel: 'recommend', paused: false });
    const kidTrail = (await store.listMessages(base.id, { memberId: 'kid' })).map((m) => m.edge);
    expect(kidTrail).toEqual(['member_to_bot', 'bot_to_chief', 'chief_to_bot', 'bot_to_member']);
  });

  it('a paused bot does not pass the request up, and says so itself', async () => {
    const store = new InMemoryFamilyOsStore();
    const base = demoFamily();
    store.addFamily({ ...base, memberBots: base.memberBots.map((b) => (b.memberId === DEMO_SARAH_ID ? { ...b, paused: true } : b)) });
    const result = await createChiefOfStaff({ store, now: () => NOW }).handleRequest({ familyId: base.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    expect(result.status).toBe('refused');
    expect(result.message).toContain('paused');
    const edges = (await store.listMessages(base.id)).map((m) => m.edge);
    expect(edges).toEqual(['member_to_bot', 'bot_to_member']);
    expect(result.workflow.steps.at(-1)?.actor).toBe(`bot:${DEMO_SARAH_ID}`);
  });

  it('a guest\'s bot turns the request down before it reaches the Chief of Staff', async () => {
    const store = new InMemoryFamilyOsStore();
    const base = demoFamily();
    store.addFamily(withMember(base, { id: 'guest', familyId: base.id, name: 'Visitor', role: 'guest', shareFreeBusyWithChiefOfStaff: false }));
    const result = await createChiefOfStaff({ store, now: () => NOW }).handleRequest({ familyId: base.id, requestedBy: 'guest', text: ASK });
    expect(result.status).toBe('refused');
    const edges = (await store.listMessages(base.id)).map((m) => m.edge);
    expect(edges).not.toContain('bot_to_chief');
    expect(edges).toEqual(['member_to_bot', 'bot_to_member']);
  });

  it('someone outside the family gets no bot and leaves no message', async () => {
    const { store, family, chief } = await setUpDemo(NOW);
    const result = await chief.handleRequest({ familyId: family.id, requestedBy: 'stranger', text: ASK });
    expect(result.status).toBe('refused');
    expect(await store.listMessages(family.id)).toEqual([]);
  });

  it('tells the asker through their bot when a parent declines', async () => {
    const { store, family, chief } = await setUpDemo(NOW);
    const request = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected approval');
    await chief.decide({ familyId: family.id, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'reject' });
    const last = (await store.listMessages(family.id, { memberId: DEMO_SARAH_ID })).at(-1);
    expect(last).toMatchObject({ edge: 'bot_to_member' });
    expect(last?.body).toContain('decided not to add family dinner');
  });

  it('a member whose bot has not shared busy time is asked, and their bot says no', async () => {
    const store = new InMemoryFamilyOsStore();
    const base = demoFamily();
    store.addFamily({ ...base, members: base.members.map((m) => (m.id === DEMO_JOHN_ID ? { ...m, shareFreeBusyWithChiefOfStaff: false } : m)) });
    await createChiefOfStaff({ store, now: () => NOW }).handleRequest({ familyId: base.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    const john = await store.listMessages(base.id, { memberId: DEMO_JOHN_ID });
    expect(john.map((m) => m.edge)).toEqual(['chief_to_bot', 'bot_to_chief']);
    expect(john[1].body).toContain("hasn't agreed");
  });

  it('refuses a message that names a member of another family', async () => {
    const { store, family } = await setUpDemo(NOW);
    await expect(store.insertMessage({
      id: 'm1', familyId: family.id, memberId: 'someone-else', edge: 'chief_to_bot', workflowId: null, body: 'hi', at: NOW.toISOString(),
    })).rejects.toBeInstanceOf(TenantMismatchError);
  });
});
