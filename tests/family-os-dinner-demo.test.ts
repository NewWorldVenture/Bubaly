import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChiefOfStaff, memberBotFreeBusy } from '@/lib/family-os/chief-of-staff';
import {
  DEMO_FAMILY_ID, DEMO_JOHN_ID, DEMO_SARAH_ID, demoFamily, familyEmail, memberEmail, runFamilyDinnerDemo, setUpDemo,
} from '@/lib/family-os/demo';
import { MockBotEngine, nextWeekday, parseFamilyIntent, upcomingWeekday } from '@/lib/family-os/engine';
import { InMemoryFamilyOsStore, TenantMismatchError } from '@/lib/family-os/store';
import type { BotEngine } from '@/lib/family-os/engine';
import type { Family } from '@/lib/family-os/types';

// Friday 18 Dec 2026, 9:00 AM in New York. "Next Friday" is 25 Dec.
const NOW = new Date('2026-12-18T14:00:00Z');
const PRIVATE_TITLES = ['Quarterly review prep', 'Call with Mom'];
const ASK = 'Bubaly, schedule a family dinner next Friday.';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('family dinner demo (spec §18)', () => {
  it('runs end to end: request, two free times, approval, event, notices, recorded workflow', async () => {
    const { request, decision, store } = await runFamilyDinnerDemo(NOW);
    expect(request.status).toBe('awaiting_approval');
    if (request.status !== 'awaiting_approval') return;
    expect(request.approval.options.map((o) => o.label)).toEqual([
      'Friday, December 25, 5:30 PM to 7:00 PM',
      'Friday, December 25, 7:30 PM to 9:00 PM',
    ]);
    expect(request.message).toContain('Which one should I put on the family calendar?');

    expect(decision?.status).toBe('completed');
    if (decision?.status !== 'completed') return;
    expect(decision.event).toMatchObject({
      title: 'Family dinner', startsAt: '2026-12-25T22:30:00.000Z', endsAt: '2026-12-26T00:00:00.000Z',
      visibility: 'shared', provider: 'demo', ownerMemberId: null,
    });
    expect(decision.event.attendeeMemberIds.sort()).toEqual([DEMO_JOHN_ID, DEMO_SARAH_ID].sort());
    expect(decision.message).toContain('no email or text went out');

    const notices = await store.listNotifications(DEMO_FAMILY_ID, decision.workflow.id);
    expect(notices).toHaveLength(2);
    expect(notices.every((n) => n.delivery === 'demo_recorded' && n.channel === 'in_app')).toBe(true);

    const workflow = await store.getWorkflow(DEMO_FAMILY_ID, decision.workflow.id);
    expect(workflow?.state).toBe('completed');
    expect(workflow?.steps.map((s) => s.kind)).toEqual([
      'request_received', 'forwarded_by_member_bot', 'requester_authorized', 'request_interpreted', 'availability_requested',
      'availability_received', 'availability_received', 'slots_suggested', 'approval_requested',
      'slot_rechecked', 'approval_decided', 'event_created', 'members_notified', 'workflow_completed',
    ]);
    const audit = (await store.listAudit(DEMO_FAMILY_ID)).map((a) => a.action);
    expect(audit).toEqual(['workflow.requested', 'approval.requested', 'approval.approved', 'event.created', 'workflow.completed']);
  });

  it('writes nothing to the calendar until someone approves', async () => {
    const { store, family, chief } = await setUpDemo(NOW);
    const request = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    expect(request.status).toBe('awaiting_approval');
    const events = await store.listEvents(family.id, { from: '2026-12-01T00:00:00Z', to: '2027-01-31T00:00:00Z' });
    expect(events.some((e) => e.createdByWorkflowId)).toBe(false);
  });

  it('never moves a private event title, only busy time, from a member bot to the Chief of Staff', async () => {
    const { store, family } = await setUpDemo(NOW);
    const blocks = await memberBotFreeBusy(store, family, family.members[0], { from: '2026-12-25T00:00:00Z', to: '2026-12-27T00:00:00Z' });
    expect(blocks).not.toBeNull();
    for (const block of blocks!) expect(Object.keys(block).sort()).toEqual(['endsAt', 'startsAt']);

    const { request, decision } = await runFamilyDinnerDemo(NOW);
    const everything = JSON.stringify([request, decision]);
    for (const title of PRIVATE_TITLES) expect(everything).not.toContain(title);
  });

  it("works around a member who has not shared their busy time, and says so", async () => {
    const { store, family, chief } = await setUpDemo(NOW);
    const hidden: Family = { ...family, members: family.members.map((m) => m.id === DEMO_SARAH_ID ? { ...m, shareFreeBusyWithChiefOfStaff: false } : m) };
    const isolated = new InMemoryFamilyOsStore();
    isolated.addFamily(hidden);
    for (const e of await store.listEvents(family.id, { from: '2026-12-01T00:00:00Z', to: '2027-01-31T00:00:00Z' })) await isolated.insertEvent(e);
    const result = await createChiefOfStaff({ store: isolated, now: () => NOW }).handleRequest({ familyId: family.id, requestedBy: DEMO_JOHN_ID, text: ASK });
    expect(result.status).toBe('awaiting_approval');
    expect(result.message).toContain("Sarah hasn't shared when they're busy");
    void chief;
  });

  it('approving twice creates one event and one set of notices', async () => {
    const { store, family, chief } = await setUpDemo(NOW);
    const request = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected approval');
    const args = { familyId: family.id, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'approve' as const, option: 1 };
    const first = await chief.decide(args);
    const second = await chief.decide({ ...args, decidedBy: DEMO_SARAH_ID });
    expect(first.status).toBe('completed');
    expect(second.status).toBe('completed');
    if (first.status !== 'completed' || second.status !== 'completed') return;
    expect(second.event.id).toBe(first.event.id);
    const created = (await store.listEvents(family.id, { from: '2026-12-25T00:00:00Z', to: '2026-12-27T00:00:00Z' })).filter((e) => e.createdByWorkflowId);
    expect(created).toHaveLength(1);
    expect(await store.listNotifications(family.id)).toHaveLength(2);
  });

  it('a declined plan adds nothing and stays declined', async () => {
    const { store, family, chief } = await setUpDemo(NOW);
    const request = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected approval');
    const rejected = await chief.decide({ familyId: family.id, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'reject' });
    expect(rejected.status).toBe('rejected');
    const late = await chief.decide({ familyId: family.id, approvalId: request.approval.id, decidedBy: DEMO_SARAH_ID, decision: 'approve' });
    expect(late.status).toBe('rejected');
    expect((await store.listEvents(family.id, { from: '2026-12-01T00:00:00Z', to: '2027-01-31T00:00:00Z' })).some((e) => e.createdByWorkflowId)).toBe(false);
    expect(await store.listNotifications(family.id)).toHaveLength(0);
  });

  it('an approval left too long expires instead of booking', async () => {
    const { store, family } = await setUpDemo(NOW);
    let clock = NOW;
    const chief = createChiefOfStaff({ store, now: () => clock });
    const request = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected approval');
    clock = new Date(NOW.getTime() + 49 * 3600_000);
    const result = await chief.decide({ familyId: family.id, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'approve' });
    expect(result.status).toBe('expired');
    expect((await store.getApproval(family.id, request.approval.id))?.status).toBe('expired');
  });

  it('re-checks the chosen time before writing and stops if someone got busy', async () => {
    const { store, family, chief } = await setUpDemo(NOW);
    const request = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected approval');
    const first = request.approval.options[0];
    await store.insertEvent({ id: 'evt-new', familyId: family.id, title: 'Late meeting', startsAt: first.startsAt, endsAt: first.endsAt,
      ownerMemberId: DEMO_JOHN_ID, attendeeMemberIds: [DEMO_JOHN_ID], visibility: 'private', provider: 'demo' });
    const result = await chief.decide({ familyId: family.id, approvalId: request.approval.id, decidedBy: DEMO_SARAH_ID, decision: 'approve', option: 0 });
    expect(result.status).toBe('slot_taken');
    expect(result.message).not.toContain('Late meeting');
    expect((await store.getApproval(family.id, request.approval.id))?.status).toBe('pending');
  });

  it('says plainly when nobody has a free stretch', async () => {
    const { store, family, chief } = await setUpDemo(NOW);
    await store.insertEvent({ id: 'evt-busy', familyId: family.id, title: 'Recital', startsAt: '2026-12-25T21:00:00.000Z', endsAt: '2026-12-26T03:00:00.000Z',
      ownerMemberId: null, attendeeMemberIds: [], visibility: 'shared', provider: 'demo' });
    const result = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    expect(result.status).toBe('no_slots');
  });
});

describe('who may ask and who may approve', () => {
  it('refuses someone outside the family', async () => {
    const { family, chief } = await setUpDemo(NOW);
    const result = await chief.handleRequest({ familyId: family.id, requestedBy: 'stranger', text: ASK });
    expect(result.status).toBe('refused');
  });

  it('passes a child request to the adults instead of scheduling it', async () => {
    const store = new InMemoryFamilyOsStore();
    const base = demoFamily();
    store.addFamily({ ...base, members: [...base.members, { id: 'kid', familyId: base.id, name: 'Emma', role: 'child', shareFreeBusyWithChiefOfStaff: true }] });
    const chief = createChiefOfStaff({ store, now: () => NOW });
    const result = await chief.handleRequest({ familyId: base.id, requestedBy: 'kid', text: ASK });
    expect(result.status).toBe('awaiting_approval');
    if (result.status !== 'awaiting_approval') return;
    expect(result.approval.approverMemberIds.sort()).toEqual([DEMO_JOHN_ID, DEMO_SARAH_ID].sort());
    expect(result.message).toContain('to pick one');
    const childTries = await chief.decide({ familyId: base.id, approvalId: result.approval.id, decidedBy: 'kid', decision: 'approve' });
    expect(childTries.status).toBe('error');
    expect(await store.listEvents(base.id, { from: '2026-12-25T00:00:00Z', to: '2026-12-27T00:00:00Z' }))
      .not.toContainEqual(expect.objectContaining({ title: 'Family dinner' }));
  });

  it('does nothing while Bubaly is paused', async () => {
    const store = new InMemoryFamilyOsStore();
    const base = demoFamily();
    store.addFamily({ ...base, chiefOfStaff: { ...base.chiefOfStaff, paused: true } });
    const result = await createChiefOfStaff({ store, now: () => NOW }).handleRequest({ familyId: base.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    expect(result.status).toBe('refused');
  });

  it('only an adult of the same family can approve', async () => {
    const { family, chief } = await setUpDemo(NOW);
    const request = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected approval');
    const result = await chief.decide({ familyId: family.id, approvalId: request.approval.id, decidedBy: 'stranger', decision: 'approve' });
    expect(result.status).toBe('error');
  });

  it('keeps families apart: another family cannot see or decide this approval', async () => {
    const { store, family, chief } = await setUpDemo(NOW);
    const request = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected approval');
    const other = { ...demoFamily(), id: '00000000-0000-4000-8000-00000000f002' };
    store.addFamily(other);
    await expect(store.getApproval(other.id, request.approval.id)).rejects.toBeInstanceOf(TenantMismatchError);
    const result = await chief.decide({ familyId: other.id, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'approve' });
    expect(result.status).toBe('error');
  });
});

describe('engine boundary', () => {
  it('reads "next Friday" as the Friday of the coming week', () => {
    expect(nextWeekday('2026-12-18', 5)).toBe('2026-12-25'); // Friday
    expect(nextWeekday('2026-12-14', 5)).toBe('2026-12-25'); // Monday
    expect(nextWeekday('2026-12-20', 5)).toBe('2026-12-25'); // Sunday
    expect(nextWeekday('2026-12-21', 5)).toBe('2027-01-01'); // Monday after
    expect(upcomingWeekday('2026-12-18', 5)).toBe('2026-12-18');
  });

  it('asks for details instead of guessing', async () => {
    const { family, chief } = await setUpDemo(NOW);
    const result = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: 'Bubaly, schedule a family dinner sometime' });
    expect(result.status).toBe('needs_details');
  });

  it('treats a malformed engine answer as unsupported, never as an action', async () => {
    expect(parseFamilyIntent({ kind: 'schedule_family_event', title: 'x', dayKey: '2026-13-45', window: { startHour: 17, endHour: 21 }, durationMin: 90, participants: 'adults' }).kind).toBe('unsupported');
    expect(parseFamilyIntent({ kind: 'transfer_money', amount: 100 }).kind).toBe('unsupported');
    expect(parseFamilyIntent(null).kind).toBe('unsupported');

    const hostile: BotEngine = { kind: 'mock', interpret: async () => ({ kind: 'schedule_family_event', title: 'Dinner', dayKey: '2026-12-25', window: { startHour: 20, endHour: 4 }, durationMin: 90, participants: 'adults' }) };
    const { store, family } = await setUpDemo(NOW);
    const result = await createChiefOfStaff({ store, engine: hostile, now: () => NOW }).handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: ASK });
    expect(result.status).toBe('needs_details');
  });

  it('the default engine is the labelled mock', async () => {
    expect(new MockBotEngine().kind).toBe('mock');
  });
});

describe('demo identities', () => {
  it('builds bubaly.com addresses and never marks them active', () => {
    const family = demoFamily();
    expect(familyEmail('smith')).toBe('family@smith.bubaly.com');
    expect(memberEmail('smith', 'Sarah')).toBe('sarah@smith.bubaly.com');
    const identities = [family.chiefOfStaff.email, family.chiefOfStaff.phone, ...family.memberBots.flatMap((b) => [b.email, b.phone])];
    expect(identities.every((i) => i.status === 'demo')).toBe(true);
    expect(family.memberBots.map((b) => b.email.value)).toEqual(['john@smith.bubaly.com', 'sarah@smith.bubaly.com']);
  });
});
