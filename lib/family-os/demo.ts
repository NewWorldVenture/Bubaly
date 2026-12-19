// The spec §18 demo family: one Chief of Staff, two adult member bots, a shared
// family inbox, two personal inboxes and a shared calendar, all in memory.
//
// Addresses follow the proposed bubaly.com scheme (family@<family>.bubaly.com,
// <first name>@<family>.bubaly.com). Every identity is `demo`: nothing is
// provisioned, so nothing here can be shown as a working address or number.

import { addDaysToDayKey, dayKeyInTz, zonedTimeMs } from '@/lib/services/scope';
import { createChiefOfStaff } from './chief-of-staff';
import { nextWeekday } from './engine';
import { InMemoryFamilyOsStore } from './store';
import type { CalendarEvent, Family } from './types';

export const DEMO_DOMAIN = 'bubaly.com';

export function familyEmail(slug: string) {
  return `family@${slug}.${DEMO_DOMAIN}`;
}

export function memberEmail(slug: string, firstName: string) {
  return `${firstName.toLowerCase().replace(/[^a-z0-9]/g, '')}@${slug}.${DEMO_DOMAIN}`;
}

export const DEMO_FAMILY_ID = '00000000-0000-4000-8000-00000000f001';
export const DEMO_JOHN_ID = '00000000-0000-4000-8000-00000000a001';
export const DEMO_SARAH_ID = '00000000-0000-4000-8000-00000000a002';

export function demoFamily(): Family {
  const slug = 'smith';
  const people = [
    { id: DEMO_JOHN_ID, name: 'John' },
    { id: DEMO_SARAH_ID, name: 'Sarah' },
  ];
  return {
    id: DEMO_FAMILY_ID,
    name: 'The Smith Family',
    slug,
    timezone: 'America/New_York',
    chiefOfStaff: {
      id: 'bubaly-smith', familyId: DEMO_FAMILY_ID, displayName: 'Bubaly', paused: false,
      email: { kind: 'email', value: familyEmail(slug), status: 'demo' },
      phone: { kind: 'phone', value: null, status: 'demo' },
    },
    members: people.map((p) => ({ id: p.id, familyId: DEMO_FAMILY_ID, name: p.name, role: 'adult' as const, shareFreeBusyWithChiefOfStaff: true })),
    memberBots: people.map((p) => ({
      id: `bot-${p.id}`, familyId: DEMO_FAMILY_ID, memberId: p.id, displayName: `${p.name}'s Bubaly`,
      permissionLevel: 'draft' as const, paused: false,
      email: { kind: 'email' as const, value: memberEmail(slug, p.name), status: 'demo' as const },
      phone: { kind: 'phone' as const, value: null, status: 'demo' as const },
    })),
  };
}

/**
 * Seed the two adults' private calendars for "next Friday": John is busy until
 * 5:30 PM and Sarah has a call from 7:00 to 7:30 PM. Inside the 5 to 9 PM
 * dinner window that leaves exactly two 90-minute stretches when both are
 * free, 5:30 to 7:00 and 7:30 to 9:00, so the Chief of Staff has real
 * constraints to solve.
 */
export function demoEvents(now: Date, family: Family): CalendarEvent[] {
  const tz = family.timezone;
  const friday = nextWeekday(dayKeyInTz(now, tz), 5);
  const at = (h: number, m = 0) => new Date(zonedTimeMs(friday, h, m, tz)).toISOString();
  return [
    { id: 'evt-john-work', familyId: family.id, title: 'Quarterly review prep', startsAt: at(15), endsAt: at(17, 30),
      ownerMemberId: DEMO_JOHN_ID, attendeeMemberIds: [DEMO_JOHN_ID], visibility: 'private', provider: 'demo' },
    { id: 'evt-sarah-call', familyId: family.id, title: 'Call with Mom', startsAt: at(19), endsAt: at(19, 30),
      ownerMemberId: DEMO_SARAH_ID, attendeeMemberIds: [DEMO_SARAH_ID], visibility: 'private', provider: 'demo' },
    // An unrelated day, to show the search stays on the asked-for day.
    { id: 'evt-shared-thursday', familyId: family.id, title: 'Recycling pickup', startsAt: new Date(zonedTimeMs(addDaysToDayKey(friday, -1), 7, 0, tz)).toISOString(),
      endsAt: new Date(zonedTimeMs(addDaysToDayKey(friday, -1), 7, 30, tz)).toISOString(), ownerMemberId: null, attendeeMemberIds: [], visibility: 'shared', provider: 'demo' },
  ];
}

/** Build the demo world and its Chief of Staff. */
export async function setUpDemo(now: Date = new Date()) {
  const store = new InMemoryFamilyOsStore();
  const family = demoFamily();
  store.addFamily(family);
  for (const event of demoEvents(now, family)) await store.insertEvent(event);
  const chief = createChiefOfStaff({ store, now: () => now });
  return { store, family, chief };
}

/**
 * Run the whole spec §18 demo: Sarah asks, Bubaly proposes, John approves the
 * first option, the event lands and both are told. Returns everything a
 * dashboard or a test would want to show.
 */
export async function runFamilyDinnerDemo(now: Date = new Date()) {
  const { store, family, chief } = await setUpDemo(now);
  const request = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: 'Bubaly, schedule a family dinner next Friday.' });
  if (request.status !== 'awaiting_approval') return { family, request, decision: null, store };
  const decision = await chief.decide({ familyId: family.id, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'approve', option: 0 });
  return { family, request, decision, store };
}
