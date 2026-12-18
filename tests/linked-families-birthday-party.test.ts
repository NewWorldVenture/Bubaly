import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LINDQVIST, OKAFOR, P, RIVERA, partyWeekend, runBirthdayPartyDemo, setUpKinDemo,
} from '@/lib/family-os/kin/demo';
import {
  cancelSharedEvent, carpoolMatches, claimItem, closePoll, guestExtrasView, hostExtrasView, lockTime, planSharedEvent,
  recommendSlot, rsvp, sendDueReminders, sendPoll,
} from '@/lib/family-os/kin/events';
import { endLink, updateGrant } from '@/lib/family-os/kin/links';
import type { SharedExtras } from '@/lib/family-os/kin/types';

// Friday 18 Dec 2026, 9:00 AM in New York. The party weekend is Jan 2 and 3, 2027.
const NOW = new Date('2026-12-18T14:00:00Z');
const PRIVATE_TITLES = ['Soccer', 'Swim lesson', 'Volunteer shift', 'Golf with the club'];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function wireText(messages: unknown[]) {
  return JSON.stringify(messages);
}

describe('birthday party across three families', () => {
  it('finds a time that works for all three families and gets everyone answered', async () => {
    const r = await runBirthdayPartyDemo(NOW);
    expect(partyWeekend(NOW)).toEqual({ saturday: '2027-01-02', sunday: '2027-01-03' });
    expect(r.plan.ok).toBe(true);
    if (!r.plan.ok) throw new Error('plan failed');

    // The host offers only times the host family is free (Theo's soccer is Saturday 10 to 12).
    expect(r.plan.event.candidateSlots.map((s) => s.label)).toEqual([
      'Saturday, January 2, 12:00 PM to 2:00 PM',
      'Saturday, January 2, 2:00 PM to 4:00 PM',
      'Sunday, January 3, 10:00 AM to 12:00 PM',
      'Sunday, January 3, 12:00 PM to 2:00 PM',
    ]);
    expect(r.plan.event.state).toBe('draft');

    // The Okafors answered automatically; the Lindqvists answered when Erik said to.
    expect(r.poll.ok).toBe(true);
    expect(r.grandparents.ok).toBe(true);
    const event = await r.world.kin.getSharedEvent(RIVERA, r.plan.event.id);
    expect(event?.guests.find((g) => g.familyId === OKAFOR)?.pollAnswers).toEqual(['does_not_work', 'works', 'does_not_work', 'works']);
    expect(event?.guests.find((g) => g.familyId === LINDQVIST)?.pollAnswers).toEqual(['works', 'works', 'works', 'does_not_work']);

    // Saturday at 2 is the only time that works for everyone, and it's recommended.
    expect(recommendSlot(event!).index).toBe(1);
    expect(r.lock.ok).toBe(true);
    if (!r.lock.ok) return;
    expect(r.lock.calendarEvent.familyId).toBe(RIVERA);
    expect(r.lock.event.chosenSlot?.label).toBe('Saturday, January 2, 2:00 PM to 4:00 PM');

    // Both guest families said yes, each on its own calendar, written by its own Chief of Staff.
    expect(r.okaforRsvp.ok && r.lindqvistRsvp.ok && r.okaforUpdate.ok).toBe(true);
    const range = { from: '2027-01-01T00:00:00Z', to: '2027-01-05T00:00:00Z' };
    const okaforCal = (await r.world.os.listEvents(OKAFOR, range)).filter((e) => e.title.startsWith("Nina's"));
    const lindqvistCal = (await r.world.os.listEvents(LINDQVIST, range)).filter((e) => e.title.startsWith("Nina's"));
    expect(okaforCal).toHaveLength(1);
    expect(okaforCal[0].attendeeMemberIds.sort()).toEqual([P.ada, P.zoe].sort());
    expect(lindqvistCal).toHaveLength(1);
    expect(lindqvistCal[0].startsAt).toBe(r.lock.calendarEvent.startsAt);

    const final = await r.world.kin.getSharedEvent(RIVERA, r.plan.event.id);
    const okafor = final!.guests.find((g) => g.familyId === OKAFOR)!;
    expect(okafor.rsvp).toMatchObject({ answer: 'yes', adults: 1, kids: 1, names: ['Ada', 'Zoe'], note: 'Zoe is allergic to peanuts.' });

    // Potluck is first come, first served; the gift claim is hidden from the host.
    expect(r.fruit.ok).toBe(true);
    expect(r.fruitAgain.ok).toBe(false);
    expect(r.puzzle.ok).toBe(true);
    expect(final!.extras.potluck[0]).toMatchObject({ taken: true, claimedByFamilyId: OKAFOR });
    expect(hostExtrasView(final!.extras).gifts[0]).toMatchObject({ taken: false, claimedByFamilyId: null });

    // Carpool: the Okafors drive the grandparents, and nobody's address moved.
    expect(r.carpools.ok && r.carpools.matches).toBe(1);

    // The host's parents heard about every answer.
    const mayaNotices = (await r.world.kin.listNotices(RIVERA, P.maya)).map((n) => n.body).join('\n');
    expect(mayaNotices).toContain('The Okafors is coming to');
    expect(mayaNotices).toContain('is bringing Fruit platter');
    expect(mayaNotices).not.toContain('Dinosaur puzzle');
  });

  it('never puts a private event, a member bot or an address on the wire', async () => {
    const r = await runBirthdayPartyDemo(NOW);
    const text = wireText(r.world.wire);
    for (const title of PRIVATE_TITLES) expect(text).not.toContain(title);
    expect(text).not.toContain('bot-');
    expect(text).not.toMatch(/@/);
    // Only Chiefs of Staff speak: every message is family to family.
    for (const m of r.world.wire) expect([RIVERA, OKAFOR, LINDQVIST]).toContain(m.fromFamilyId);
    // The two guest families never exchange a message.
    expect(r.world.wire.some((m) => (m.fromFamilyId === OKAFOR && m.toFamilyId === LINDQVIST) || (m.fromFamilyId === LINDQVIST && m.toFamilyId === OKAFOR))).toBe(false);
  });

  it("guests see what's taken but not who took it, except their own", async () => {
    const r = await runBirthdayPartyDemo(NOW);
    if (!r.plan.ok) throw new Error('plan failed');
    const lindqvist = await r.world.kin.getReceivedInvite(LINDQVIST, RIVERA, r.plan.event.id);
    expect(lindqvist?.extras?.potluck[0]).toMatchObject({ taken: true, claimedByFamilyId: null });
    expect(lindqvist?.extras?.gifts[0]).toMatchObject({ taken: true, claimedByFamilyId: LINDQVIST });
    const okafor = await r.world.kin.getReceivedInvite(OKAFOR, RIVERA, r.plan.event.id);
    expect(okafor?.extras?.gifts[0]).toMatchObject({ taken: true, claimedByFamilyId: null });
    expect(JSON.stringify(okafor?.extras)).not.toContain(LINDQVIST);
  });

  it('only parents plan, approve, lock or answer for their family', async () => {
    const { ctx } = await setUpKinDemo(NOW);
    const { saturday } = partyWeekend(NOW);
    const base = {
      hostFamilyId: RIVERA, title: 'Pizza night', dayKeys: [saturday], window: { startHour: 17, endHour: 21 }, durationMin: 90,
      audience: 'everyone' as const, guestFamilyIds: [OKAFOR],
    };
    expect((await planSharedEvent(ctx, { ...base, requestedBy: P.nina })).ok).toBe(false);
    expect((await planSharedEvent(ctx, { ...base, requestedBy: P.ben })).ok).toBe(false); // not a Rivera
    const plan = await planSharedEvent(ctx, { ...base, requestedBy: P.maya });
    if (!plan.ok) throw new Error(plan.reason);
    expect((await sendPoll(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, approvedBy: P.theo })).ok).toBe(false);
    expect((await sendPoll(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, approvedBy: P.ben })).ok).toBe(false);
    await sendPoll(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, approvedBy: P.maya });
    expect((await lockTime(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.nina, option: 0 })).ok).toBe(false);
    expect((await lockTime(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.maya, option: 0 })).ok).toBe(true);
    const kid = await rsvp(ctx, { familyId: OKAFOR, hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.zoe, answer: 'yes', attendeeMemberIds: [P.zoe] });
    expect(kid.ok).toBe(false);
    // A parent can't RSVP people from another family.
    const wrong = await rsvp(ctx, { familyId: OKAFOR, hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.ben, answer: 'yes', attendeeMemberIds: [P.nina] });
    expect(wrong.ok).toBe(false);
  });

  it('cannot invite a family that is not linked, or after the link ends', async () => {
    const { ctx, links } = await setUpKinDemo(NOW);
    const { saturday } = partyWeekend(NOW);
    const input = {
      hostFamilyId: OKAFOR, requestedBy: P.ben, title: 'Playdate', dayKeys: [saturday], window: { startHour: 15, endHour: 18 }, durationMin: 60,
      audience: 'kids' as const, guestFamilyIds: [LINDQVIST],
    };
    expect(await planSharedEvent(ctx, input)).toMatchObject({ ok: false });
    await endLink(ctx, { familyId: OKAFOR, byMemberId: P.ada, linkId: links.okafor.id });
    expect(await planSharedEvent(ctx, { ...input, guestFamilyIds: [RIVERA] })).toMatchObject({ ok: false });
  });

  it('respects a family that turned invitations or availability off', async () => {
    const { ctx, links, kin } = await setUpKinDemo(NOW);
    const { saturday } = partyWeekend(NOW);
    await updateGrant(ctx, { familyId: OKAFOR, byMemberId: P.ben, linkId: links.okafor.id, scopes: ['invites'] });
    const plan = await planSharedEvent(ctx, {
      hostFamilyId: RIVERA, requestedBy: P.maya, title: 'Brunch', dayKeys: [saturday], window: { startHour: 12, endHour: 16 }, durationMin: 60,
      audience: 'adults', guestFamilyIds: [OKAFOR],
    });
    if (!plan.ok) throw new Error(plan.reason);
    const poll = await sendPoll(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, approvedBy: P.maya });
    expect(poll.ok && poll.message).toContain("doesn't share availability");
    // No availability answer, so the host locks a time and the invitation still goes.
    expect((await kin.getSharedEvent(RIVERA, plan.event.id))?.state).toBe('awaiting_lock');
    expect((await lockTime(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.maya, option: 0 })).ok).toBe(true);
    expect(await kin.getReceivedInvite(OKAFOR, RIVERA, plan.event.id)).toMatchObject({ state: 'invited' });

    await updateGrant(ctx, { familyId: OKAFOR, byMemberId: P.ben, linkId: links.okafor.id, scopes: [] });
    const second = await planSharedEvent(ctx, {
      hostFamilyId: RIVERA, requestedBy: P.maya, title: 'Second brunch', dayKeys: [saturday], window: { startHour: 16, endHour: 20 }, durationMin: 60,
      audience: 'adults', guestFamilyIds: [OKAFOR],
    });
    if (!second.ok) throw new Error(second.reason);
    await sendPoll(ctx, { hostFamilyId: RIVERA, eventId: second.event.id, approvedBy: P.maya });
    const locked = await lockTime(ctx, { hostFamilyId: RIVERA, eventId: second.event.id, byMemberId: P.maya, option: 0 });
    expect(locked.ok && locked.message).toContain('turned off invitations');
    expect(await kin.getReceivedInvite(OKAFOR, RIVERA, second.event.id)).toBeNull();
  });

  it('shares only head counts when a family keeps names to itself', async () => {
    const { ctx, links, kin } = await setUpKinDemo(NOW);
    const { saturday } = partyWeekend(NOW);
    await updateGrant(ctx, { familyId: OKAFOR, byMemberId: P.ben, linkId: links.okafor.id, scopes: ['availability', 'invites'] });
    const plan = await planSharedEvent(ctx, {
      hostFamilyId: RIVERA, requestedBy: P.maya, title: 'Movie night', dayKeys: [saturday], window: { startHour: 18, endHour: 22 }, durationMin: 120,
      audience: 'everyone', guestFamilyIds: [OKAFOR],
    });
    if (!plan.ok) throw new Error(plan.reason);
    await sendPoll(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, approvedBy: P.maya });
    await lockTime(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.maya, option: 0 });
    await rsvp(ctx, { familyId: OKAFOR, hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.ben, answer: 'yes', attendeeMemberIds: [P.ben, P.zoe] });
    const guest = (await kin.getSharedEvent(RIVERA, plan.event.id))?.guests[0];
    expect(guest?.rsvp).toMatchObject({ adults: 1, kids: 1, names: [] });
  });

  it('a poll closed early counts missing answers as unknown', async () => {
    const { ctx, kin } = await setUpKinDemo(NOW);
    const { sunday } = partyWeekend(NOW);
    const plan = await planSharedEvent(ctx, {
      hostFamilyId: RIVERA, requestedBy: P.maya, title: 'Sunday lunch', dayKeys: [sunday], window: { startHour: 11, endHour: 15 }, durationMin: 90,
      audience: 'adults', guestFamilyIds: [LINDQVIST],
    });
    if (!plan.ok) throw new Error(plan.reason);
    await sendPoll(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, approvedBy: P.maya });
    expect((await kin.getSharedEvent(RIVERA, plan.event.id))?.state).toBe('polling'); // grandparents review first
    const closed = await closePoll(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.leo });
    expect(closed.ok).toBe(true);
    const event = await kin.getSharedEvent(RIVERA, plan.event.id);
    expect(event?.state).toBe('awaiting_lock');
    expect(event?.guests[0].pollAnswers?.every((a) => a === 'unknown')).toBe(true);
  });

  it('sends reminders 3 days and 1 day before, once each', async () => {
    const r = await runBirthdayPartyDemo(NOW);
    if (!r.lock.ok) throw new Error('lock failed');
    const start = Date.parse(r.lock.calendarEvent.startsAt);
    const at = (ms: number) => ({ ...r.world.ctx, now: () => new Date(ms) });
    expect(await sendDueReminders(at(start - 4 * 86_400_000), RIVERA)).toBe(0);
    expect(await sendDueReminders(at(start - 3 * 86_400_000 + 1000), RIVERA)).toBe(2);
    expect(await sendDueReminders(at(start - 3 * 86_400_000 + 2000), RIVERA)).toBe(0);
    expect(await sendDueReminders(at(start - 86_400_000 + 1000), RIVERA)).toBe(2);
    const erik = (await r.world.kin.listNotices(LINDQVIST, P.erik)).map((n) => n.body);
    expect(erik.some((b) => b.includes('tomorrow') && b.includes("You're bringing Dinosaur puzzle"))).toBe(true);
  });

  it('cancelling tells every family, and guests keep control of their own calendars', async () => {
    const r = await runBirthdayPartyDemo(NOW);
    if (!r.plan.ok) throw new Error('plan failed');
    const nope = await cancelSharedEvent(r.world.ctx, { hostFamilyId: RIVERA, eventId: r.plan.event.id, byMemberId: P.nina });
    expect(nope.ok).toBe(false);
    const done = await cancelSharedEvent(r.world.ctx, { hostFamilyId: RIVERA, eventId: r.plan.event.id, byMemberId: P.maya, note: 'Nina has a cold.' });
    expect(done.ok).toBe(true);
    expect(await r.world.kin.getReceivedInvite(OKAFOR, RIVERA, r.plan.event.id)).toMatchObject({ state: 'cancelled' });
    const zoe = (await r.world.kin.listNotices(OKAFOR, P.zoe)).map((n) => n.body);
    expect(zoe.some((b) => b.includes('cancelled') && b.includes('Nina has a cold.'))).toBe(true);
    // Claims after cancelling are refused.
    const late = await claimItem(r.world.ctx, { familyId: OKAFOR, hostFamilyId: RIVERA, eventId: r.plan.event.id, byMemberId: P.ben, listKind: 'potluck', itemId: 'potluck-2', action: 'claim' });
    expect(late.ok).toBe(false);
  });
});

describe('list and carpool helpers', () => {
  const extras: SharedExtras = {
    potluck: [{ id: 'p1', label: 'Salad', taken: true, claimedByFamilyId: 'fam-a' }],
    gifts: [{ id: 'g1', label: 'Book', taken: true, claimedByFamilyId: 'fam-b' }],
    carpool: {
      offers: [{ familyId: 'fam-a', seats: 3, area: 'North' }, { familyId: 'fam-c', seats: 2, area: 'South' }],
      requests: [{ familyId: 'fam-b', seats: 2, area: 'south' }, { familyId: 'fam-d', seats: 2, area: 'North' }],
    },
  };

  it('pairs riders with drivers in the same area first, without overbooking', () => {
    expect(carpoolMatches(extras)).toEqual([
      { driverFamilyId: 'fam-c', riderFamilyId: 'fam-b', seats: 2 },
      { driverFamilyId: 'fam-a', riderFamilyId: 'fam-d', seats: 2 },
    ]);
  });

  it('hides who is bringing which gift from the host and other guests', () => {
    expect(hostExtrasView(extras).gifts[0]).toEqual({ id: 'g1', label: 'Book', taken: false, claimedByFamilyId: null });
    expect(guestExtrasView(extras, 'fam-a').gifts[0]).toEqual({ id: 'g1', label: 'Book', taken: true, claimedByFamilyId: null });
    expect(guestExtrasView(extras, 'fam-b').gifts[0].claimedByFamilyId).toBe('fam-b');
    expect(guestExtrasView(extras, 'fam-b').carpool.offers.map((o) => o.familyId)).toEqual(['another-family', 'another-family']);
  });
});
