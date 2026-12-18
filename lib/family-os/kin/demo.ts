// Three made-up families plan a 7th birthday party together, and a daughter
// checks that her dad took his medicine. Everything is in memory; no names
// here belong to anyone real.
//
//   The Rivera family (host)    Maya and Leo, parents; Nina (turning 7) and Theo
//   The Okafor family           Ben and Ada, parents; Zoe
//   The Lindqvist family        Erik and Ingrid, Maya's parents
//
// Rivera is linked with each of the others. Okafor and Lindqvist are not
// linked with each other and never learn anything about each other beyond
// what the host's invitation shows (a dish that's taken, a seat that's free).

import { addDaysToDayKey, dayKeyInTz, zonedTimeMs } from '@/lib/services/scope';
import { nextWeekday } from '../engine';
import { InMemoryFamilyOsStore } from '../store';
import type { TrustRole } from '@/lib/trust/engine';
import type { CalendarEvent, Family, FamilyMember } from '../types';
import { askCareCheckin, grantCareCheckin, requestCareAccess } from './care';
import { answerPoll, claimItem, lockTime, planSharedEvent, proposeCarpools, rsvp, sendDueReminders, sendPoll } from './events';
import { createLinkCode, redeemLinkCode, updateGrant } from './links';
import { createKinNetwork } from './network';
import { InMemoryKinStore } from './store';
import type { CareSource, KinMessage } from './types';

export const RIVERA = 'f0000000-0000-4000-8000-00000000a001';
export const OKAFOR = 'f0000000-0000-4000-8000-00000000b001';
export const LINDQVIST = 'f0000000-0000-4000-8000-00000000c001';

export const P = {
  maya: 'm0000000-0000-4000-8000-0000000000a1', leo: 'm0000000-0000-4000-8000-0000000000a2',
  nina: 'm0000000-0000-4000-8000-0000000000a3', theo: 'm0000000-0000-4000-8000-0000000000a4',
  ben: 'm0000000-0000-4000-8000-0000000000b1', ada: 'm0000000-0000-4000-8000-0000000000b2', zoe: 'm0000000-0000-4000-8000-0000000000b3',
  erik: 'm0000000-0000-4000-8000-0000000000c1', ingrid: 'm0000000-0000-4000-8000-0000000000c2',
} as const;

function family(id: string, name: string, slug: string, people: { id: string; name: string; role: TrustRole }[]): Family {
  const members: FamilyMember[] = people.map((p) => ({ id: p.id, familyId: id, name: p.name, role: p.role, shareFreeBusyWithChiefOfStaff: true }));
  return {
    id, name, slug, timezone: 'America/New_York',
    chiefOfStaff: {
      id: `bubaly-${slug}`, familyId: id, displayName: 'Bubaly', paused: false,
      email: { kind: 'email', value: null, status: 'demo' }, phone: { kind: 'phone', value: null, status: 'demo' },
    },
    members,
    memberBots: members.map((m) => ({
      id: `bot-${m.id}`, familyId: id, memberId: m.id, displayName: `${m.name}'s Bubaly`, permissionLevel: 'draft' as const, paused: false,
      email: { kind: 'email' as const, value: null, status: 'demo' as const }, phone: { kind: 'phone' as const, value: null, status: 'demo' as const },
    })),
  };
}

export function demoFamilies(): Family[] {
  return [
    family(RIVERA, 'The Rivera family', 'rivera', [
      { id: P.maya, name: 'Maya', role: 'parent' }, { id: P.leo, name: 'Leo', role: 'parent' },
      { id: P.nina, name: 'Nina', role: 'child' }, { id: P.theo, name: 'Theo', role: 'child' },
    ]),
    family(OKAFOR, 'The Okafor family', 'okafor', [
      { id: P.ben, name: 'Ben', role: 'parent' }, { id: P.ada, name: 'Ada', role: 'parent' }, { id: P.zoe, name: 'Zoe', role: 'child' },
    ]),
    family(LINDQVIST, 'The Lindqvist family', 'lindqvist', [
      { id: P.erik, name: 'Erik', role: 'adult' }, { id: P.ingrid, name: 'Ingrid', role: 'adult' },
    ]),
  ];
}

/** The party weekend: the Saturday and Sunday after next. */
export function partyWeekend(now: Date) {
  const saturday = addDaysToDayKey(nextWeekday(dayKeyInTz(now, 'America/New_York'), 6), 7);
  return { saturday, sunday: addDaysToDayKey(saturday, 1) };
}

/**
 * Private plans that make the poll interesting. Window 10 AM to 5 PM, 2 hours.
 *   Rivera: Theo's soccer Saturday 10 to 12, so Rivera offers Sat 12, Sat 2, Sun 10, Sun 12.
 *   Okafor: Zoe's swim lesson Saturday 12 to 2, and a Sunday morning plan.
 *   Lindqvist: Erik's golf Sunday 12 to 3.
 * Only Saturday at 2 works for everyone.
 */
export function demoCalendars(now: Date): CalendarEvent[] {
  const tz = 'America/New_York';
  const { saturday, sunday } = partyWeekend(now);
  const at = (day: string, h: number) => new Date(zonedTimeMs(day, h, 0, tz)).toISOString();
  const priv = (id: string, familyId: string, owner: string, title: string, day: string, from: number, to: number): CalendarEvent => ({
    id, familyId, title, startsAt: at(day, from), endsAt: at(day, to), ownerMemberId: owner, attendeeMemberIds: [owner], visibility: 'private', provider: 'demo',
  });
  return [
    priv('evt-theo-soccer', RIVERA, P.theo, 'Soccer', saturday, 10, 12),
    priv('evt-zoe-swim', OKAFOR, P.zoe, 'Swim lesson', saturday, 12, 14),
    priv('evt-ada-sunday', OKAFOR, P.ada, 'Volunteer shift', sunday, 9, 12),
    priv('evt-erik-golf', LINDQVIST, P.erik, 'Golf with the club', sunday, 12, 15),
  ];
}

/** A stand-in for Erik's own medicine log. Only "taken today" or "not yet" ever leaves it. */
export function demoMedicineLog(taken: Set<string>): CareSource {
  return { medicationTakenToday: async ({ memberId, dayKey }) => (taken.has(`${memberId}:${dayKey}`) ? 'taken' : 'not_yet') };
}

export async function setUpKinDemo(now: Date, opts: { medicineTaken?: Set<string> } = {}) {
  const os = new InMemoryFamilyOsStore();
  for (const f of demoFamilies()) os.addFamily(f);
  for (const e of demoCalendars(now)) await os.insertEvent(e);
  const kin = new InMemoryKinStore();
  const wire: KinMessage[] = [];
  let n = 0;
  const ctx = createKinNetwork({
    kin, os, now: () => now, id: () => `id-${(n += 1).toString().padStart(4, '0')}`,
    care: demoMedicineLog(opts.medicineTaken ?? new Set()), onDeliver: (m) => wire.push(m),
  });

  // Maya links with the Okafors (Ben enters the code) and with her parents (Erik enters it).
  const toOkafor = await createLinkCode(ctx, { familyId: RIVERA, byMemberId: P.maya, label: 'The Okafors' });
  if (!toOkafor.ok) throw new Error(toOkafor.reason);
  const okafor = await redeemLinkCode(ctx, { familyId: OKAFOR, byMemberId: P.ben, code: toOkafor.code, label: 'The Riveras' });
  if (!okafor.ok) throw new Error(okafor.reason);
  const toParents = await createLinkCode(ctx, { familyId: RIVERA, byMemberId: P.maya, label: 'Grandma and Grandpa' });
  if (!toParents.ok) throw new Error(toParents.reason);
  const parents = await redeemLinkCode(ctx, { familyId: LINDQVIST, byMemberId: P.erik, code: toParents.code, label: "Maya's family" });
  if (!parents.ok) throw new Error(parents.reason);
  // Erik and Ingrid would rather see each request before Bubaly answers it.
  await updateGrant(ctx, { familyId: LINDQVIST, byMemberId: P.erik, linkId: parents.link.id, autoAnswerAvailability: false });

  return { os, kin, ctx, wire, links: { okafor: okafor.link, parents: parents.link } };
}

/** The whole birthday party, start to finish. Returns every step's result for a test or a screen. */
export async function runBirthdayPartyDemo(now: Date) {
  const world = await setUpKinDemo(now);
  const { ctx } = world;
  const { saturday, sunday } = partyWeekend(now);

  const plan = await planSharedEvent(ctx, {
    hostFamilyId: RIVERA, requestedBy: P.maya, title: "Nina's 7th birthday party", dayKeys: [saturday, sunday],
    window: { startHour: 10, endHour: 17 }, durationMin: 120, audience: 'everyone', guestFamilyIds: [OKAFOR, LINDQVIST],
    note: 'Backyard party, rain or shine. Nina loves anything with dinosaurs.',
    potluck: ['Fruit platter', 'Juice boxes', 'Veggie tray'], gifts: ['Dinosaur puzzle', 'Art kit', 'Picture books'],
  });
  if (!plan.ok) throw new Error(`The demo could not plan the party: ${plan.reason}`);
  const poll = await sendPoll(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, approvedBy: P.leo });
  // The Lindqvists answer by hand: Erik asks Bubaly to check and answer.
  const grandparents = await answerPoll(ctx, { familyId: LINDQVIST, hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.erik });
  const ready = await world.kin.getSharedEvent(RIVERA, plan.event.id);
  const pick = ready?.candidateSlots.findIndex((_, i) => ready.guests.every((g) => g.pollAnswers?.[i] === 'works')) ?? -1;
  const lock = await lockTime(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.maya, option: Math.max(pick, 0) });

  const okaforRsvp = await rsvp(ctx, {
    familyId: OKAFOR, hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.ada, answer: 'yes',
    attendeeMemberIds: [P.ada, P.zoe], note: 'Zoe is allergic to peanuts.', carpool: { offerSeats: 0, needSeats: 0, area: '' },
  });
  const lindqvistRsvp = await rsvp(ctx, {
    familyId: LINDQVIST, hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.ingrid, answer: 'yes',
    attendeeMemberIds: [P.erik, P.ingrid], carpool: { offerSeats: 0, needSeats: 2, area: 'Lakeside' },
  });
  // Ben offers seats after the fact by answering again.
  const okaforUpdate = await rsvp(ctx, {
    familyId: OKAFOR, hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.ben, answer: 'yes',
    attendeeMemberIds: [P.ada, P.zoe], note: 'Zoe is allergic to peanuts.', carpool: { offerSeats: 2, needSeats: 0, area: 'Lakeside' },
  });
  const fruit = await claimItem(ctx, { familyId: OKAFOR, hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.ada, listKind: 'potluck', itemId: 'potluck-1', action: 'claim' });
  const fruitAgain = await claimItem(ctx, { familyId: LINDQVIST, hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.ingrid, listKind: 'potluck', itemId: 'potluck-1', action: 'claim' });
  const puzzle = await claimItem(ctx, { familyId: LINDQVIST, hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.ingrid, listKind: 'gift', itemId: 'gift-1', action: 'claim' });
  const carpools = await proposeCarpools(ctx, { hostFamilyId: RIVERA, eventId: plan.event.id, byMemberId: P.maya });
  return { world, plan, poll, grandparents, lock, okaforRsvp, lindqvistRsvp, okaforUpdate, fruit, fruitAgain, puzzle, carpools } as const;
}

/** Maya asks to check on her dad; Erik says yes; Maya checks. */
export async function runMedicineCheckinDemo(now: Date, takenToday: boolean) {
  const today = dayKeyInTz(now, 'America/New_York');
  const world = await setUpKinDemo(now, { medicineTaken: new Set(takenToday ? [`${P.erik}:${today}`] : []) });
  const { ctx } = world;
  const before = await askCareCheckin(ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' });
  const request = await requestCareAccess(ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' });
  const requestMessage = (await world.kin.listMessages(LINDQVIST)).find((m) => m.payload.kind === 'care.access_request');
  const grant = await grantCareCheckin(ctx, { familyId: LINDQVIST, byMemberId: P.erik, subjectMemberId: P.erik, requestMessageId: requestMessage?.id ?? '' });
  const after = await askCareCheckin(ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' });
  return { world, before, request, requestMessage, grant, after };
}

export { sendDueReminders };
