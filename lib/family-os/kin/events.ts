// Shared events across linked families: the birthday party flow.
//
//   HOST family                                   each GUEST family
//   ───────────                                   ─────────────────
//   1. A parent asks: "plan Nina's party".
//      Bubaly finds times the host family is
//      free (member bots share busy time only).
//   2. A host parent approves sending the poll ─► Guest Chief of Staff asks ITS OWN
//      (title + candidate times, nothing else).    members' bots, answers per time:
//                                                  works / doesn't / unknown.
//                                               ◄─ (Automatic if the guest family
//                                                  allows it, else a guest parent first.)
//   3. Bubaly recommends the time that works for
//      the most families; a host parent locks it.
//      It goes on the host calendar, and the     ─► Guest Chief of Staff tells its
//      invitation (with potluck, wish list and     parents. A guest PARENT answers the
//      carpool) goes to every guest family.        RSVP: who's coming, any note.
//                                               ◄─ On yes it lands on the guest's OWN
//                                                  calendar, written by its own Chief.
//   4. Potluck and wish-list claims, carpool
//      matches, reminders 3 days and 1 day
//      before, and cancellation all travel the
//      same wire.
//
// No family ever writes another family's calendar or reads another family's
// records. Each side stores its own view: the host a SharedEvent, each guest a
// ReceivedInvite.

import { findFreeSlots, type BusyEvent } from '@/lib/calendar/scheduling';
import { zonedTimeMs } from '@/lib/services/scope';
import { memberBotFreeBusy } from '../chief-of-staff';
import type { CalendarEvent, Family, FamilyMember, ProposedSlot } from '../types';
import { activeLinkBetween, isManager, managerIds, type KinDeps, type Result } from './links';
import { cleanText, MAX_SLOTS } from './protocol';
import { createFormat } from '@/lib/utils/format';
import type {
  GuestFamily, InviteAudience, KinMessage, KinPayload, ReceivedInvite, RsvpResponse, SharedEvent, SharedExtras,
  SignupItem, SignupKind, SlotAnswer,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
export const MAX_CANDIDATES = 4;
export const MAX_GUEST_FAMILIES = 20;
export const REMINDER_DAYS = [3, 1] as const;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export type Send = (input: { fromFamilyId: string; toFamilyId: string; payload: KinPayload; idempotencyKey: string }) => Promise<Result<{ message: KinMessage }>>;
export type KinContext = KinDeps & { send: Send };

// ── shared helpers ───────────────────────────────────────────────────────────

// The notices these build are English prose stored as a record that both families read,
// so they use the shared formatter in English, bound to the family's own zone.
function fmtSlot(startMs: number, endMs: number, tz: string): string {
  const f = createFormat('en-US', undefined, tz);
  return `${f.fmtDate(new Date(startMs), 'EEEE, MMMM d')}, ${f.fmtTime(new Date(startMs))} to ${f.fmtTime(new Date(endMs))}`;
}

/** Who an audience means inside one family. Each family applies it to its own members. */
export function membersFor(family: Family, audience: InviteAudience): FamilyMember[] {
  const kid = (m: FamilyMember) => m.role === 'child' || m.role === 'teen';
  if (audience === 'adults') return family.members.filter((m) => !kid(m));
  if (audience === 'kids') return family.members.filter(kid);
  return family.members;
}

async function notice(ctx: KinDeps, familyId: string, toMemberIds: string[], body: string, about: string) {
  for (const toMemberId of [...new Set(toMemberIds)]) {
    await ctx.kin.insertNotice({ id: ctx.id(), familyId, toMemberId, body, at: ctx.now().toISOString(), about });
  }
}

async function audit(ctx: KinDeps, familyId: string, actor: string, action: string, target: string, detail = '') {
  await ctx.os.audit({ familyId, at: ctx.now().toISOString(), actor, action, target, detail });
}

/**
 * One family's answer to "do these times work?", from its own members' bots.
 * A time is `works` only when every member it is for shared their busy time
 * and none is busy; `does_not_work` when any is busy; otherwise `unknown`.
 * Only the answer leaves the family: not who is busy, not why.
 */
export async function familyAvailability(ctx: KinDeps, family: Family, slots: ProposedSlot[], audience: InviteAudience): Promise<SlotAnswer[]> {
  const people = membersFor(family, audience);
  const answers: SlotAnswer[] = [];
  for (const s of slots) {
    let busy = false;
    let unshared = false;
    for (const member of people) {
      const blocks = await memberBotFreeBusy(ctx.os, family, member, { from: s.startsAt, to: s.endsAt });
      if (blocks === null) unshared = true;
      else if (blocks.length > 0) busy = true;
    }
    const sharedFamilyEvents = (await ctx.os.listEvents(family.id, { from: s.startsAt, to: s.endsAt }))
      .filter((e) => e.visibility === 'shared' && e.ownerMemberId === null);
    if (sharedFamilyEvents.length) busy = true;
    answers.push(busy ? 'does_not_work' : unshared || people.length === 0 ? 'unknown' : 'works');
  }
  return answers;
}

/** The host's view of the lists: who brought which gift is a surprise, so gifts show as a plain list. */
export function hostExtrasView(extras: SharedExtras): SharedExtras {
  return {
    potluck: extras.potluck.map((i) => ({ ...i })),
    gifts: extras.gifts.map((i) => ({ ...i, taken: false, claimedByFamilyId: null })),
    carpool: { offers: extras.carpool.offers.map((o) => ({ ...o })), requests: extras.carpool.requests.map((r) => ({ ...r })) },
  };
}

/** A guest's view: every item says whether it's taken, and only the guest's own claims say who. Carpool shows seats, not families. */
export function guestExtrasView(extras: SharedExtras, guestFamilyId: string): SharedExtras {
  const scrub = (i: SignupItem): SignupItem => ({ ...i, claimedByFamilyId: i.claimedByFamilyId === guestFamilyId ? guestFamilyId : null });
  const mine = <T extends { familyId: string }>(r: T): T => ({ ...r, familyId: r.familyId === guestFamilyId ? guestFamilyId : 'another-family' });
  return {
    potluck: extras.potluck.map(scrub),
    gifts: extras.gifts.map(scrub),
    carpool: { offers: extras.carpool.offers.map(mine), requests: extras.carpool.requests.map(mine) },
  };
}

function listItems(labels: string[] | undefined, prefix: string): SignupItem[] {
  return (labels ?? []).map((l) => cleanText(l, 60)).filter((l): l is string => Boolean(l)).slice(0, 30)
    .map((label, i) => ({ id: `${prefix}-${i + 1}`, label, taken: false, claimedByFamilyId: null }));
}

/** Rank the candidate times by how many families they work for. */
export function recommendSlot(event: SharedEvent): { index: number; summary: string[] } {
  const scores = event.candidateSlots.map((s, i) => {
    const works = event.guests.filter((g) => g.pollAnswers?.[i] === 'works').length;
    const no = event.guests.filter((g) => g.pollAnswers?.[i] === 'does_not_work').length;
    return { i, works, no, start: Date.parse(s.startsAt) };
  });
  scores.sort((a, b) => b.works - a.works || a.no - b.no || a.start - b.start);
  const total = event.guests.length;
  const summary = event.candidateSlots.map((s, i) => {
    const works = event.guests.filter((g) => g.pollAnswers?.[i] === 'works').map((g) => g.label);
    const no = event.guests.filter((g) => g.pollAnswers?.[i] === 'does_not_work').map((g) => g.label);
    const parts = [`${s.label}: works for ${works.length} of ${total} families`];
    if (no.length) parts.push(`not for ${no.join(', ')}`);
    return parts.join(', ');
  });
  return { index: scores[0]?.i ?? 0, summary };
}

/** Pair families who need seats with families offering them, same area first. Nobody's address is involved. */
export function carpoolMatches(extras: SharedExtras): { driverFamilyId: string; riderFamilyId: string; seats: number }[] {
  const offers = extras.carpool.offers.map((o) => ({ ...o, left: o.seats }));
  const out: { driverFamilyId: string; riderFamilyId: string; seats: number }[] = [];
  const area = (s: string) => s.trim().toLowerCase();
  for (const request of extras.carpool.requests) {
    const candidates = offers.filter((o) => o.familyId !== request.familyId && o.left >= request.seats)
      .sort((a, b) => Number(area(b.area) === area(request.area)) - Number(area(a.area) === area(request.area)));
    const pick = candidates[0];
    if (!pick) continue;
    pick.left -= request.seats;
    out.push({ driverFamilyId: pick.familyId, riderFamilyId: request.familyId, seats: request.seats });
  }
  return out;
}

// ── host side ────────────────────────────────────────────────────────────────

export type PlanInput = {
  hostFamilyId: string;
  requestedBy: string;
  title: string;
  /** Family-local days to look at, YYYY-MM-DD, up to 4. */
  dayKeys: string[];
  window: { startHour: number; endHour: number };
  durationMin: number;
  audience: InviteAudience;
  guestFamilyIds: string[];
  note?: string;
  potluck?: string[];
  gifts?: string[];
  /** How long guest families get to answer the date poll. Default 48 hours. */
  answerWithinHours?: number;
};

/** Step 1: find times the host family is free and draft the poll. Nothing leaves the family yet. */
export async function planSharedEvent(ctx: KinContext, input: PlanInput): Promise<Result<{ event: SharedEvent; message: string }>> {
  const host = await ctx.os.getFamily(input.hostFamilyId);
  if (!host) return { ok: false, reason: 'Unknown family.' };
  const requester = host.members.find((m) => m.id === input.requestedBy);
  if (!requester) return { ok: false, reason: 'Only members of this family can plan for it.' };
  if (!isManager(requester)) return { ok: false, reason: 'A parent or adult needs to plan an event with other families. I can pass the idea along to them.' };
  if (host.chiefOfStaff.paused) return { ok: false, reason: 'Bubaly is paused for this family.' };
  const title = cleanText(input.title, 120);
  if (!title) return { ok: false, reason: 'The event needs a short title.' };
  const note = cleanText(input.note ?? '', 500);
  if (note === null) return { ok: false, reason: 'The note is too long (500 characters at most).' };
  if (!Array.isArray(input.dayKeys) || input.dayKeys.length < 1 || input.dayKeys.length > 4 || !input.dayKeys.every((d) => DAY_KEY.test(d))) {
    return { ok: false, reason: 'Name between one and four days to look at.' };
  }
  const { startHour, endHour } = input.window;
  if (!Number.isInteger(startHour) || !Number.isInteger(endHour) || startHour < 0 || endHour > 24 || endHour <= startHour) {
    return { ok: false, reason: 'That time window does not work.' };
  }
  if (!Number.isInteger(input.durationMin) || input.durationMin < 30 || input.durationMin > 12 * 60) return { ok: false, reason: 'That length does not work.' };
  const guestIds = [...new Set(input.guestFamilyIds)];
  if (guestIds.length < 1 || guestIds.length > MAX_GUEST_FAMILIES) return { ok: false, reason: `Invite between 1 and ${MAX_GUEST_FAMILIES} linked families.` };

  const guests: GuestFamily[] = [];
  for (const id of guestIds) {
    const link = await activeLinkBetween(ctx, host.id, id);
    if (!link) return { ok: false, reason: 'One of those families is not linked with yours.' };
    const grant = await ctx.kin.getGrant(host.id, link.id);
    guests.push({ familyId: id, linkId: link.id, label: grant?.label ?? 'A linked family', pollAnswers: null, rsvp: null });
  }

  // The host family's own free time, from its own members' bots (busy time only).
  const people = membersFor(host, input.audience === 'kids' ? 'everyone' : input.audience);
  const candidates: ProposedSlot[] = [];
  const unshared = new Set<string>();
  const perDay = Math.max(1, Math.ceil(MAX_CANDIDATES / input.dayKeys.length));
  for (const dayKey of input.dayKeys) {
    const windowStart = zonedTimeMs(dayKey, startHour, 0, host.timezone);
    const windowEnd = zonedTimeMs(dayKey, endHour, 0, host.timezone);
    if (windowEnd <= ctx.now().getTime()) continue;
    const range = { from: new Date(windowStart).toISOString(), to: new Date(windowEnd).toISOString() };
    const busy: BusyEvent[] = [];
    for (const member of people) {
      const blocks = await memberBotFreeBusy(ctx.os, host, member, range);
      if (blocks === null) unshared.add(member.name);
      else busy.push(...blocks.map((b) => ({ starts_at: b.startsAt, ends_at: b.endsAt })));
    }
    busy.push(...(await ctx.os.listEvents(host.id, range)).filter((e) => e.visibility === 'shared' && e.ownerMemberId === null)
      .map((e) => ({ starts_at: e.startsAt, ends_at: e.endsAt })));
    const free = findFreeSlots(busy, { windowStart, windowEnd, durationMin: input.durationMin, tz: host.timezone, granularityMin: 30, maxSuggestions: 20 });
    let taken = 0;
    for (const f of free) {
      if (taken >= perDay || candidates.length >= MAX_CANDIDATES) break;
      if (f.start < ctx.now().getTime()) continue;
      if (candidates.some((c) => Math.abs(Date.parse(c.startsAt) - f.start) < 2 * HOUR_MS)) continue;
      candidates.push({ startsAt: new Date(f.start).toISOString(), endsAt: new Date(f.end).toISOString(), label: fmtSlot(f.start, f.end, host.timezone) });
      taken += 1;
    }
  }
  if (candidates.length === 0) return { ok: false, reason: `Your family has no free ${input.durationMin}-minute stretch on those days. Want me to look at other days?` };
  candidates.sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  const at = ctx.now();
  const event: SharedEvent = {
    id: ctx.id(), hostFamilyId: host.id, hostName: host.name, title, audience: input.audience, durationMin: input.durationMin,
    candidateSlots: candidates.slice(0, MAX_SLOTS), chosenSlot: null, state: 'draft', guests, outsideGuests: [],
    extras: { potluck: listItems(input.potluck, 'potluck'), gifts: listItems(input.gifts, 'gift'), carpool: { offers: [], requests: [] } },
    note, answerBy: new Date(at.getTime() + (input.answerWithinHours ?? 48) * HOUR_MS).toISOString(), rsvpBy: null,
    createdByMemberId: requester.id, createdAt: at.toISOString(), remindersSent: [],
  };
  await ctx.kin.insertSharedEvent(event);
  await audit(ctx, host.id, requester.id, 'kin.event_planned', event.id, title);
  const lines = event.candidateSlots.map((s, i) => `${i + 1}. ${s.label}`).join('\n');
  const caveat = unshared.size ? `\n\n${[...unshared].join(', ')} hasn't shared busy times, so I couldn't check them.` : '';
  return {
    ok: true, event,
    message: `${title}: your family is free at these times.\n\n${lines}${caveat}\n\nShould I ask ${guests.map((g) => g.label).join(', ')} which of these work? They'll see the title and these times, and nothing from your calendar.`,
  };
}

async function hostEvent(ctx: KinDeps, hostFamilyId: string, eventId: string) {
  try {
    return await ctx.kin.getSharedEvent(hostFamilyId, eventId);
  } catch {
    return null;
  }
}

async function requireHostManager(ctx: KinDeps, hostFamilyId: string, memberId: string) {
  const host = await ctx.os.getFamily(hostFamilyId);
  if (!host) return null;
  return isManager(host.members.find((m) => m.id === memberId)) ? host : null;
}

/** Step 2: a host parent says yes, and the poll goes to every guest family. */
export async function sendPoll(ctx: KinContext, input: { hostFamilyId: string; eventId: string; approvedBy: string }): Promise<Result<{ event: SharedEvent; message: string }>> {
  const host = await requireHostManager(ctx, input.hostFamilyId, input.approvedBy);
  if (!host) return { ok: false, reason: 'Only a parent or adult in the family can send this.' };
  const event = await hostEvent(ctx, host.id, input.eventId);
  if (!event) return { ok: false, reason: 'That event was not found.' };
  if (event.state !== 'draft') return { ok: true, event, message: 'The poll already went out.' };
  event.state = 'polling';
  await ctx.kin.saveSharedEvent(event);
  await audit(ctx, host.id, input.approvedBy, 'kin.poll_sent', event.id, event.guests.map((g) => g.label).join(', '));
  const skipped: string[] = [];
  for (const guest of event.guests) {
    const sent = await ctx.send({
      fromFamilyId: host.id, toFamilyId: guest.familyId, idempotencyKey: `poll:${event.id}:${guest.familyId}`,
      payload: { kind: 'event.poll', eventId: event.id, title: event.title, hostLabel: host.name, slots: event.candidateSlots, audience: event.audience, answerBy: event.answerBy },
    });
    if (!sent.ok) skipped.push(guest.label);
  }
  const current = (await hostEvent(ctx, host.id, event.id))!;
  for (const guest of current.guests) {
    if (skipped.includes(guest.label)) guest.pollAnswers = current.candidateSlots.map(() => 'unknown');
  }
  await maybeReadyToLock(ctx, current);
  const after = (await hostEvent(ctx, host.id, event.id))!;
  const answered = after.guests.filter((g) => g.pollAnswers && !skipped.includes(g.label)).length;
  const parts = [`I asked ${after.guests.length} ${after.guests.length === 1 ? 'family' : 'families'} which times work.`];
  if (answered) parts.push(`${answered} answered already.`);
  if (skipped.length) parts.push(`${skipped.join(', ')} doesn't share availability with your family, so I'll invite them once you pick a time.`);
  if (after.state === 'awaiting_lock') parts.push(lockQuestion(after));
  return { ok: true, event: after, message: parts.join(' ') };
}

function lockQuestion(event: SharedEvent): string {
  const { index, summary } = recommendSlot(event);
  return `\n\n${summary.map((l, i) => `${i + 1}. ${l}`).join('\n')}\n\nI suggest ${event.candidateSlots[index].label}. Should I lock it in and send the invitations?`;
}

async function maybeReadyToLock(ctx: KinDeps, event: SharedEvent) {
  if (event.state !== 'polling' || event.guests.some((g) => !g.pollAnswers)) return;
  event.state = 'awaiting_lock';
  await ctx.kin.saveSharedEvent(event);
  const host = await ctx.os.getFamily(event.hostFamilyId);
  if (host) await notice(ctx, host.id, managerIds(host), `Every family answered about ${event.title}.${lockQuestion(event)}`, event.id);
}

/** Close the poll early (or after its deadline): missing answers count as unknown. */
export async function closePoll(ctx: KinContext, input: { hostFamilyId: string; eventId: string; byMemberId: string }): Promise<Result<{ event: SharedEvent; message: string }>> {
  const host = await requireHostManager(ctx, input.hostFamilyId, input.byMemberId);
  if (!host) return { ok: false, reason: 'Only a parent or adult in the family can do this.' };
  const event = await hostEvent(ctx, host.id, input.eventId);
  if (!event || event.state !== 'polling') return { ok: false, reason: 'That event is not waiting on answers.' };
  for (const g of event.guests) if (!g.pollAnswers) g.pollAnswers = event.candidateSlots.map(() => 'unknown');
  await ctx.kin.saveSharedEvent(event);
  await maybeReadyToLock(ctx, event);
  const after = (await hostEvent(ctx, host.id, event.id))!;
  return { ok: true, event: after, message: lockQuestion(after).trim() };
}

/** Step 3: a host parent picks the time. It goes on the host calendar and the invitations go out. */
export async function lockTime(ctx: KinContext, input: {
  hostFamilyId: string; eventId: string; byMemberId: string; option: number; rsvpWithinHours?: number;
}): Promise<Result<{ event: SharedEvent; calendarEvent: CalendarEvent; message: string }>> {
  const host = await requireHostManager(ctx, input.hostFamilyId, input.byMemberId);
  if (!host) return { ok: false, reason: 'Only a parent or adult in the family can lock in the time.' };
  const event = await hostEvent(ctx, host.id, input.eventId);
  if (!event) return { ok: false, reason: 'That event was not found.' };
  if (event.state !== 'polling' && event.state !== 'awaiting_lock') return { ok: false, reason: 'That event is not waiting for a time.' };
  const slot = event.candidateSlots[input.option];
  if (!Number.isInteger(input.option) || !slot) return { ok: false, reason: 'That time is not one of the options.' };
  // The host's own calendar may have moved since the poll.
  for (const member of membersFor(host, event.audience === 'kids' ? 'everyone' : event.audience)) {
    const blocks = await memberBotFreeBusy(ctx.os, host, member, { from: slot.startsAt, to: slot.endsAt });
    if (blocks && blocks.length) return { ok: false, reason: `${member.name} has something at ${slot.label} now. Pick another time.` };
  }
  const attendees = membersFor(host, 'everyone').map((m) => m.id);
  const calendarEvent: CalendarEvent = {
    id: ctx.id(), familyId: host.id, title: event.title, startsAt: slot.startsAt, endsAt: slot.endsAt,
    ownerMemberId: null, attendeeMemberIds: attendees, visibility: 'shared', provider: ctx.os.provider,
  };
  await ctx.os.insertEvent(calendarEvent);
  const stored = await ctx.os.getEvent(host.id, calendarEvent.id);
  if (!stored) return { ok: false, reason: 'The calendar did not save the event, so no invitations went out.' };

  const rsvpDefault = Math.max(Date.parse(slot.startsAt) - 2 * DAY_MS, ctx.now().getTime() + DAY_MS);
  event.chosenSlot = slot;
  event.state = 'invited';
  event.rsvpBy = new Date(input.rsvpWithinHours ? ctx.now().getTime() + input.rsvpWithinHours * HOUR_MS : rsvpDefault).toISOString();
  await ctx.kin.saveSharedEvent(event);
  await audit(ctx, host.id, input.byMemberId, 'kin.time_locked', event.id, slot.label);

  const failed: string[] = [];
  for (const guest of event.guests) {
    const sent = await ctx.send({
      fromFamilyId: host.id, toFamilyId: guest.familyId, idempotencyKey: `invite:${event.id}:${guest.familyId}`,
      payload: {
        kind: 'event.invite', eventId: event.id, title: event.title, hostLabel: host.name, slot, audience: event.audience,
        rsvpBy: event.rsvpBy, note: event.note, extras: guestExtrasView(event.extras, guest.familyId),
      },
    });
    if (!sent.ok) failed.push(`${guest.label} (${sent.reason})`);
  }
  await notice(ctx, host.id, attendees, `${event.title} is on the family calendar: ${slot.label}.`, event.id);
  const after = (await hostEvent(ctx, host.id, event.id))!;
  return {
    ok: true, event: after, calendarEvent: stored,
    message: `${event.title} is on your family calendar for ${slot.label}, and I sent the invitations.`
      + (failed.length ? ` These didn't go through: ${failed.join('; ')}.` : '')
      + ' Each family\'s parents answer for their own family, and I\'ll tell you as answers come in.',
  };
}

/** Cancel: guests are told, and each guest's own Chief of Staff tells its people. */
export async function cancelSharedEvent(ctx: KinContext, input: { hostFamilyId: string; eventId: string; byMemberId: string; note?: string }): Promise<Result<{ message: string }>> {
  const host = await requireHostManager(ctx, input.hostFamilyId, input.byMemberId);
  if (!host) return { ok: false, reason: 'Only a parent or adult in the family can cancel it.' };
  const event = await hostEvent(ctx, host.id, input.eventId);
  if (!event || event.state === 'cancelled' || event.state === 'done') return { ok: false, reason: 'That event is not active.' };
  const wasSent = event.state !== 'draft';
  event.state = 'cancelled';
  await ctx.kin.saveSharedEvent(event);
  await audit(ctx, host.id, input.byMemberId, 'kin.event_cancelled', event.id);
  if (wasSent) {
    for (const guest of event.guests) {
      await ctx.send({
        fromFamilyId: host.id, toFamilyId: guest.familyId, idempotencyKey: `cancel:${event.id}:${guest.familyId}`,
        payload: { kind: 'event.update', eventId: event.id, change: 'cancelled', note: cleanText(input.note ?? '', 500) ?? '' },
      });
    }
  }
  return { ok: true, message: wasSent ? `I let every family know ${event.title} is cancelled.` : `${event.title} is cancelled. Nothing had gone out yet.` };
}

/** Run by the scheduler: reminders 3 days and 1 day before, to every family coming. */
export async function sendDueReminders(ctx: KinContext, hostFamilyId: string): Promise<number> {
  let sent = 0;
  const at = ctx.now().getTime();
  for (const event of await ctx.kin.listSharedEvents(hostFamilyId)) {
    if (event.state !== 'invited' || !event.chosenSlot) continue;
    const start = Date.parse(event.chosenSlot.startsAt);
    for (const days of REMINDER_DAYS) {
      if (event.remindersSent.includes(days) || at < start - days * DAY_MS || at >= start) continue;
      event.remindersSent.push(days);
      await ctx.kin.saveSharedEvent(event);
      for (const guest of event.guests.filter((g) => g.rsvp?.answer === 'yes' || g.rsvp?.answer === 'maybe')) {
        const r = await ctx.send({
          fromFamilyId: hostFamilyId, toFamilyId: guest.familyId, idempotencyKey: `reminder:${event.id}:${guest.familyId}:${days}`,
          payload: { kind: 'event.reminder', eventId: event.id, title: event.title, slot: event.chosenSlot, daysBefore: days },
        });
        if (r.ok) sent += 1;
      }
      const host = await ctx.os.getFamily(hostFamilyId);
      if (host) {
        const coming = event.guests.filter((g) => g.rsvp?.answer === 'yes');
        const heads = coming.reduce((n, g) => n + (g.rsvp?.adults ?? 0) + (g.rsvp?.kids ?? 0), 0);
        const open = event.extras.potluck.filter((i) => !i.taken).map((i) => i.label);
        await notice(ctx, host.id, managerIds(host),
          `${event.title} is in ${days === 1 ? '1 day' : `${days} days`}. ${coming.length} ${coming.length === 1 ? 'family is' : 'families are'} coming, ${heads} guests.`
          + (open.length ? ` Nobody has signed up for: ${open.join(', ')}.` : ''), event.id);
      }
    }
  }
  return sent;
}

/** Suggest carpools from the RSVPs and tell each matched pair through the host. */
export async function proposeCarpools(ctx: KinContext, input: { hostFamilyId: string; eventId: string; byMemberId: string }): Promise<Result<{ matches: number; message: string }>> {
  const host = await requireHostManager(ctx, input.hostFamilyId, input.byMemberId);
  if (!host) return { ok: false, reason: 'Only a parent or adult in the family can do this.' };
  const event = await hostEvent(ctx, host.id, input.eventId);
  if (!event || event.state !== 'invited') return { ok: false, reason: 'That event has no invitations out.' };
  const matches = carpoolMatches(event.extras);
  const label = (id: string) => event.guests.find((g) => g.familyId === id)?.label ?? 'another family';
  for (const m of matches) {
    const driver = event.guests.find((g) => g.familyId === m.driverFamilyId);
    const rider = event.guests.find((g) => g.familyId === m.riderFamilyId);
    if (!driver || !rider) continue;
    await ctx.send({ fromFamilyId: host.id, toFamilyId: driver.familyId, idempotencyKey: `carpool:${event.id}:${m.driverFamilyId}:${m.riderFamilyId}:d`,
      payload: { kind: 'event.update', eventId: event.id, change: 'carpool', note: `${host.name} suggests you drive ${m.seats} ${m.seats === 1 ? 'person' : 'people'} from another invited family. ${host.name}'s parents will put you in touch if you both say yes.` } });
    await ctx.send({ fromFamilyId: host.id, toFamilyId: rider.familyId, idempotencyKey: `carpool:${event.id}:${m.driverFamilyId}:${m.riderFamilyId}:r`,
      payload: { kind: 'event.update', eventId: event.id, change: 'carpool', note: `${host.name} found a ride for ${m.seats} with another invited family. ${host.name}'s parents will put you in touch if you both say yes.` } });
  }
  return {
    ok: true, matches: matches.length,
    message: matches.length
      ? `I suggested ${matches.length} ${matches.length === 1 ? 'ride' : 'rides'}: ${matches.map((m) => `${label(m.driverFamilyId)} drives ${label(m.riderFamilyId)}`).join('; ')}. Nobody's address was shared.`
      : 'Nobody needs a ride that someone can give yet.',
  };
}

// ── guest side ───────────────────────────────────────────────────────────────

async function guestFamily(ctx: KinDeps, familyId: string) {
  return ctx.os.getFamily(familyId);
}

/** Answer a poll by hand, when the family has automatic answers off. */
export async function answerPoll(ctx: KinContext, input: { familyId: string; hostFamilyId: string; eventId: string; byMemberId: string; answers?: SlotAnswer[] }): Promise<Result<{ message: string }>> {
  const family = await guestFamily(ctx, input.familyId);
  if (!family || !isManager(family.members.find((m) => m.id === input.byMemberId))) return { ok: false, reason: 'Only a parent or adult in the family can answer.' };
  const invite = await ctx.kin.getReceivedInvite(family.id, input.hostFamilyId, input.eventId);
  if (!invite || invite.state === 'cancelled') return { ok: false, reason: 'That invitation was not found.' };
  const answers = input.answers ?? await familyAvailability(ctx, family, invite.slots, invite.audience);
  if (answers.length !== invite.slots.length) return { ok: false, reason: 'Give one answer for each time.' };
  const sent = await ctx.send({ fromFamilyId: family.id, toFamilyId: invite.hostFamilyId, idempotencyKey: `poll-answer:${invite.eventId}:${ctx.id()}`,
    payload: { kind: 'event.poll_answer', eventId: invite.eventId, answers } });
  if (!sent.ok) return sent;
  invite.pollAnswers = answers;
  if (invite.state === 'poll_pending_review') invite.state = 'poll_answered';
  await ctx.kin.upsertReceivedInvite(invite);
  return { ok: true, message: `I told ${invite.hostLabel} which times work for your family, and nothing else.` };
}

/** A guest parent answers the invitation for their own family. */
export async function rsvp(ctx: KinContext, input: {
  familyId: string; hostFamilyId: string; eventId: string; byMemberId: string; answer: 'yes' | 'no' | 'maybe';
  attendeeMemberIds: string[]; note?: string; carpool?: { offerSeats: number; needSeats: number; area: string };
}): Promise<Result<{ invite: ReceivedInvite; message: string }>> {
  const family = await guestFamily(ctx, input.familyId);
  if (!family) return { ok: false, reason: 'Unknown family.' };
  if (!isManager(family.members.find((m) => m.id === input.byMemberId))) {
    return { ok: false, reason: 'A parent or adult answers invitations for the family. I can ask them for you.' };
  }
  const invite = await ctx.kin.getReceivedInvite(family.id, input.hostFamilyId, input.eventId);
  if (!invite || !invite.slot || invite.state === 'cancelled') return { ok: false, reason: 'That invitation is not open.' };
  const attendees = input.answer === 'no' ? [] : [...new Set(input.attendeeMemberIds)].map((id) => family.members.find((m) => m.id === id));
  if (attendees.some((m) => !m)) return { ok: false, reason: 'Pick people from your own family.' };
  const people = attendees as FamilyMember[];
  if (input.answer === 'yes' && people.length === 0) return { ok: false, reason: 'Who is coming?' };
  const note = cleanText(input.note ?? '', 500);
  if (note === null) return { ok: false, reason: 'The note is too long (500 characters at most).' };
  const link = await activeLinkBetween(ctx, family.id, invite.hostFamilyId);
  const grant = link ? await ctx.kin.getGrant(family.id, link.id) : null;
  const kid = (m: FamilyMember) => m.role === 'child' || m.role === 'teen';
  const response: RsvpResponse = {
    answer: input.answer, adults: people.filter((m) => !kid(m)).length, kids: people.filter(kid).length,
    names: grant?.scopes.includes('attendee_names') ? people.map((m) => m.name) : [], note,
  };
  if (input.carpool) {
    const area = cleanText(input.carpool.area, 40);
    if (area === null || ![input.carpool.offerSeats, input.carpool.needSeats].every((n) => Number.isInteger(n) && n >= 0 && n <= 8)) {
      return { ok: false, reason: 'Carpool seats are 0 to 8, with a short area like "north side".' };
    }
    response.carpool = { offerSeats: input.carpool.offerSeats, needSeats: input.carpool.needSeats, area };
  }
  const sent = await ctx.send({ fromFamilyId: family.id, toFamilyId: invite.hostFamilyId, idempotencyKey: `rsvp:${invite.eventId}:${ctx.id()}`,
    payload: { kind: 'event.rsvp', eventId: invite.eventId, response } });
  if (!sent.ok) return sent;

  // This family's own Chief of Staff writes this family's own calendar. Nobody else can.
  let calendarNote = '';
  if (input.answer === 'yes' && !invite.calendarEventId) {
    const event: CalendarEvent = {
      id: ctx.id(), familyId: family.id, title: `${invite.title} (${invite.hostLabel})`, startsAt: invite.slot.startsAt, endsAt: invite.slot.endsAt,
      ownerMemberId: null, attendeeMemberIds: people.map((m) => m.id), visibility: 'shared', provider: ctx.os.provider,
    };
    await ctx.os.insertEvent(event);
    if (await ctx.os.getEvent(family.id, event.id)) {
      invite.calendarEventId = event.id;
      calendarNote = ' It\'s on your family calendar.';
      await notice(ctx, family.id, people.map((m) => m.id), `${invite.title} at ${invite.hostLabel}'s is on the family calendar: ${invite.slot.label}.`, invite.eventId);
    }
  } else if (input.answer !== 'yes' && invite.calendarEventId) {
    calendarNote = ' It\'s still on your family calendar from your earlier yes, so remove it there if you like.';
  }
  invite.rsvp = response;
  invite.state = 'rsvp_sent';
  await ctx.kin.upsertReceivedInvite(invite);
  await audit(ctx, family.id, input.byMemberId, 'kin.rsvp_sent', invite.eventId, input.answer);
  const shared = response.names.length ? `${response.names.join(', ')}` : `${response.adults} adults and ${response.kids} kids`;
  return {
    ok: true, invite,
    message: input.answer === 'no'
      ? `I told ${invite.hostLabel} your family can't make it.${calendarNote}`
      : `I told ${invite.hostLabel}: ${input.answer === 'maybe' ? 'maybe, ' : ''}${shared}${note ? ', with your note' : ''}.${calendarNote}`,
  };
}

/** Claim or release a potluck dish or a gift from the wish list. */
export async function claimItem(ctx: KinContext, input: {
  familyId: string; hostFamilyId: string; eventId: string; byMemberId: string; listKind: SignupKind; itemId: string; action: 'claim' | 'release';
}): Promise<Result<{ message: string }>> {
  const family = await guestFamily(ctx, input.familyId);
  if (!family || !isManager(family.members.find((m) => m.id === input.byMemberId))) return { ok: false, reason: 'A parent or adult signs the family up.' };
  const invite = await ctx.kin.getReceivedInvite(family.id, input.hostFamilyId, input.eventId);
  if (!invite || !invite.extras || invite.state === 'cancelled') return { ok: false, reason: 'That invitation is not open.' };
  const list = input.listKind === 'gift' ? invite.extras.gifts : invite.extras.potluck;
  const item = list.find((i) => i.id === input.itemId);
  if (!item) return { ok: false, reason: 'That item is not on the list.' };
  if (input.action === 'claim' && item.taken && item.claimedByFamilyId !== family.id) return { ok: false, reason: `Someone already has ${item.label}.` };
  const sent = await ctx.send({ fromFamilyId: family.id, toFamilyId: invite.hostFamilyId, idempotencyKey: `claim:${invite.eventId}:${item.id}:${input.action}:${ctx.id()}`,
    payload: { kind: 'event.claim', eventId: invite.eventId, listKind: input.listKind, itemId: item.id, action: input.action } });
  if (!sent.ok) return sent;
  const after = await ctx.kin.getReceivedInvite(family.id, input.hostFamilyId, input.eventId);
  const now = (input.listKind === 'gift' ? after?.extras?.gifts : after?.extras?.potluck)?.find((i) => i.id === item.id);
  const mine = now?.claimedByFamilyId === family.id;
  if (input.action === 'claim' && !mine) return { ok: false, reason: `Someone else claimed ${item.label} first.` };
  return {
    ok: true,
    message: input.action === 'release' ? `You're off ${item.label}.`
      : input.listKind === 'gift' ? `${item.label} is yours to bring. ${invite.hostLabel} won't see who's bringing what.` : `You're bringing ${item.label}.`,
  };
}

// ── receiving ────────────────────────────────────────────────────────────────

/** The host's Chief of Staff handles a message from a guest family. */
export async function hostReceives(ctx: KinContext, message: KinMessage) {
  const p = message.payload;
  if (!('eventId' in p)) return;
  const event = await hostEvent(ctx, message.toFamilyId, p.eventId);
  if (!event) return;
  const guest = event.guests.find((g) => g.familyId === message.fromFamilyId);
  if (!guest) return; // Only invited families can answer.
  const host = await ctx.os.getFamily(event.hostFamilyId);
  if (!host) return;

  if (p.kind === 'event.poll_answer') {
    if (event.state !== 'polling' && event.state !== 'awaiting_lock') return;
    if (p.answers.length !== event.candidateSlots.length) return;
    guest.pollAnswers = p.answers;
    await ctx.kin.saveSharedEvent(event);
    await maybeReadyToLock(ctx, event);
    return;
  }
  if (p.kind === 'event.rsvp') {
    if (event.state !== 'invited') return;
    guest.rsvp = p.response;
    const others = (r: { familyId: string }) => r.familyId !== guest.familyId;
    event.extras.carpool.offers = event.extras.carpool.offers.filter(others);
    event.extras.carpool.requests = event.extras.carpool.requests.filter(others);
    if (p.response.answer !== 'no' && p.response.carpool) {
      const { offerSeats, needSeats, area } = p.response.carpool;
      if (offerSeats > 0) event.extras.carpool.offers.push({ familyId: guest.familyId, seats: offerSeats, area });
      if (needSeats > 0) event.extras.carpool.requests.push({ familyId: guest.familyId, seats: needSeats, area });
    }
    await ctx.kin.saveSharedEvent(event);
    const who = p.response.names.length ? p.response.names.join(', ') : `${p.response.adults} adults and ${p.response.kids} kids`;
    const body = p.response.answer === 'no' ? `${guest.label} can't make ${event.title}.`
      : `${guest.label} ${p.response.answer === 'yes' ? 'is coming' : 'might come'} to ${event.title}: ${who}.`
        + (p.response.note ? ` Their note: "${p.response.note}"` : '');
    await notice(ctx, host.id, managerIds(host), body, event.id);
    return;
  }
  if (p.kind === 'event.claim') {
    if (event.state !== 'invited') return;
    const list = p.listKind === 'gift' ? event.extras.gifts : p.listKind === 'potluck' ? event.extras.potluck : null;
    const item = list?.find((i) => i.id === p.itemId);
    if (!item) return;
    if (p.action === 'claim' && !item.taken) {
      item.taken = true;
      item.claimedByFamilyId = guest.familyId;
    } else if (p.action === 'release' && item.claimedByFamilyId === guest.familyId) {
      item.taken = false;
      item.claimedByFamilyId = null;
    } else return;
    await ctx.kin.saveSharedEvent(event);
    if (p.listKind === 'potluck') {
      await notice(ctx, host.id, managerIds(host), `${guest.label} ${p.action === 'claim' ? 'is bringing' : 'is no longer bringing'} ${item.label}.`, event.id);
    }
    // Everyone's lists stay current, each in its own view.
    for (const g of event.guests) {
      await ctx.send({ fromFamilyId: host.id, toFamilyId: g.familyId, idempotencyKey: `lists:${event.id}:${g.familyId}:${message.id}`,
        payload: { kind: 'event.update', eventId: event.id, change: 'lists', note: '', extras: guestExtrasView(event.extras, g.familyId) } });
    }
  }
}

/** A guest family's Chief of Staff handles a message from the host family. */
export async function guestReceives(ctx: KinContext, message: KinMessage) {
  const p = message.payload;
  const family = await guestFamily(ctx, message.toFamilyId);
  if (!family) return;
  const managers = managerIds(family);

  if (p.kind === 'event.poll') {
    const existing = await ctx.kin.getReceivedInvite(family.id, message.fromFamilyId, p.eventId);
    const invite: ReceivedInvite = existing ?? {
      id: ctx.id(), familyId: family.id, linkId: message.linkId, hostFamilyId: message.fromFamilyId, eventId: p.eventId,
      title: p.title, hostLabel: p.hostLabel, audience: p.audience, slots: p.slots, slot: null, pollAnswers: null,
      state: 'poll_pending_review', rsvp: null, calendarEventId: null, note: '', extras: null,
    };
    if (existing) return;
    const grant = await ctx.kin.getGrant(family.id, message.linkId);
    if (grant?.autoAnswerAvailability) {
      const answers = await familyAvailability(ctx, family, p.slots, p.audience);
      invite.pollAnswers = answers;
      invite.state = 'poll_answered';
      await ctx.kin.upsertReceivedInvite(invite);
      const works = answers.filter((a) => a === 'works').length;
      await notice(ctx, family.id, managers,
        `${p.hostLabel} is planning ${p.title} and asked which of ${p.slots.length} times work. I checked with everyone's bots and told them ${works} work for your family, and nothing else.`, p.eventId);
      await ctx.send({ fromFamilyId: family.id, toFamilyId: message.fromFamilyId, idempotencyKey: `poll-answer:${p.eventId}:auto`,
        payload: { kind: 'event.poll_answer', eventId: p.eventId, answers } });
    } else {
      await ctx.kin.upsertReceivedInvite(invite);
      await notice(ctx, family.id, managers, `${p.hostLabel} is planning ${p.title} and asked which of these times work. Should I check everyone's calendars and answer?`, p.eventId);
    }
    return;
  }
  if (p.kind === 'event.invite') {
    const existing = await ctx.kin.getReceivedInvite(family.id, message.fromFamilyId, p.eventId);
    const invite: ReceivedInvite = {
      ...(existing ?? {
        id: ctx.id(), familyId: family.id, linkId: message.linkId, hostFamilyId: message.fromFamilyId, eventId: p.eventId,
        slots: [p.slot], pollAnswers: null, rsvp: null, calendarEventId: null,
      }),
      title: p.title, hostLabel: p.hostLabel, audience: p.audience, slot: p.slot, state: existing?.rsvp ? 'rsvp_sent' : 'invited',
      note: p.note, extras: p.extras,
    } as ReceivedInvite;
    await ctx.kin.upsertReceivedInvite(invite);
    const due = createFormat('en-US', undefined, family.timezone).fmtDate(new Date(Date.parse(p.rsvpBy)), 'EEEE, MMMM d');
    const lists = [p.extras.potluck.length ? 'a potluck list' : '', p.extras.gifts.length ? 'a wish list' : ''].filter(Boolean);
    await notice(ctx, family.id, managers,
      `${p.hostLabel} invited your family to ${p.title}, ${p.slot.label}. Who's coming? They'd like to know by ${due}.`
      + (lists.length ? ` There's ${lists.join(' and ')} too.` : '') + (p.note ? ` Their note: "${p.note}"` : ''), p.eventId);
    return;
  }
  if (p.kind === 'event.update') {
    const invite = await ctx.kin.getReceivedInvite(family.id, message.fromFamilyId, p.eventId);
    if (!invite) return;
    if (p.change === 'lists' && p.extras) {
      invite.extras = p.extras;
      await ctx.kin.upsertReceivedInvite(invite);
    } else if (p.change === 'cancelled') {
      invite.state = 'cancelled';
      await ctx.kin.upsertReceivedInvite(invite);
      const attendees = invite.calendarEventId ? (await ctx.os.getEvent(family.id, invite.calendarEventId))?.attendeeMemberIds ?? [] : [];
      await notice(ctx, family.id, [...managers, ...attendees], `${invite.hostLabel} cancelled ${invite.title}.`
        + (p.note ? ` Their note: "${p.note}"` : '') + (invite.calendarEventId ? ' You can remove it from the family calendar.' : ''), p.eventId);
    } else if (p.change === 'carpool') {
      await notice(ctx, family.id, managers, `About ${invite.title}: ${p.note}`, p.eventId);
    }
    return;
  }
  if (p.kind === 'event.reminder') {
    const invite = await ctx.kin.getReceivedInvite(family.id, message.fromFamilyId, p.eventId);
    if (!invite || invite.state === 'cancelled') return;
    const attendees = invite.calendarEventId ? (await ctx.os.getEvent(family.id, invite.calendarEventId))?.attendeeMemberIds ?? [] : [];
    const mine = [...(invite.extras?.potluck ?? []), ...(invite.extras?.gifts ?? [])].filter((i) => i.claimedByFamilyId === family.id).map((i) => i.label);
    await notice(ctx, family.id, [...managers, ...attendees],
      `${invite.title} at ${invite.hostLabel}'s is ${p.daysBefore === 1 ? 'tomorrow' : `in ${p.daysBefore} days`}: ${p.slot.label}.`
      + (mine.length ? ` You're bringing ${mine.join(' and ')}.` : ''), p.eventId);
  }
}
