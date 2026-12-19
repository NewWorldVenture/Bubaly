'use server';

// Linked families, as the app's screens call them (app/(app)/family/linked).
//
// One thin action per step a person takes, and one read per screen. Every
// action:
//
//   - takes who is asking from the session, never from what the browser sends;
//   - refuses with { ok: false, reason: 'switch_off' } while the family OS
//     switch is off for the caller's family, before anything is read or written;
//   - checks and bounds every input (lengths, enums, day keys, counts) and
//     answers { ok: false, reason: 'invalid' } without calling the engine;
//   - leaves the deciding to the engine (links.ts, events.ts, care.ts), and
//     hands its refusal back as { ok: false, reason: 'refused', message }.
//
// The browser never holds another family's id. A linked family is named by the
// link between the two families, a received invitation by its own id, and the
// server resolves either against the caller's own family. What the reads return
// is built from the engine's own views (hostExtrasView, guestExtrasView) and the
// caller's own grants, never another family's raw rows.

import { requireUserContext } from '@/lib/supabase/auth';
import { createServiceClient } from '@/lib/supabase/server';
import type { Family, FamilyMember } from '../types';
import { kinSession, type KinCaller } from './server';
import type { CareContext } from './care';
import { askCareCheckin, CARE_REQUEST_TTL_MS, grantCareCheckin, listCareCheckins, requestCareAccess, revokeCareCheckin } from './care';
import {
  answerPoll, cancelSharedEvent, carpoolMatches, claimItem, closePoll, guestExtrasView, hostExtrasView, lockTime,
  planSharedEvent, proposeCarpools, recommendSlot, rsvp, sendPoll,
} from './events';
import { createLinkCode, endLink, isManager, otherSide, redeemLinkCode, updateGrant, type Result } from './links';
import { cleanText } from './protocol';
import {
  KIN_SCOPES, type CareAnswer, type InviteAudience, type KinLink, type KinScope, type ReceivedInvite, type RsvpResponse,
  type SharedEvent, type SharedEventState, type SlotAnswer,
} from './types';

// ── results ──────────────────────────────────────────────────────────────────

export type KinFailure =
  | { ok: false; reason: 'switch_off' | 'unavailable' | 'invalid' }
  /** The engine said no; `message` is its own words, for the person. */
  | { ok: false; reason: 'refused'; message: string };
export type KinActionResult<T extends object = object> = ({ ok: true } & T) | KinFailure;

const invalid: KinFailure = { ok: false, reason: 'invalid' };
const unavailable: KinFailure = { ok: false, reason: 'unavailable' };
const refused = (message: string): KinFailure => ({ ok: false, reason: 'refused', message });

type Session = { ok: true; ctx: CareContext; caller: KinCaller };

/** The signed-in member's Chief of Staff, or why there isn't one. The caller is the session's, always. */
async function open(): Promise<Session | KinFailure> {
  const user = await requireUserContext();
  const caller: KinCaller = { familyId: user.active.familyId, memberId: user.active.member.id };
  try {
    const session = await kinSession(createServiceClient(), caller);
    if (!session.ok) return { ok: false, reason: session.reason };
    return { ok: true, ctx: session.ctx, caller };
  } catch (error) {
    console.error('[linked-families] session failed', error);
    return unavailable;
  }
}

/** Open the session, run one step, and turn a throw into "unavailable" rather than a broken page. */
// An overload keeps the caller's result type; the implementation is not generic so
// tests/every-server-action-reaches-auth.test.ts can see that it reaches open().
function step<T extends object>(work: (s: Session) => Promise<KinActionResult<T>>): Promise<KinActionResult<T>>;
async function step(work: (s: Session) => Promise<KinActionResult<object>>): Promise<KinActionResult<object>> {
  const session = await open();
  if (!session.ok) return session;
  try {
    return await work(session);
  } catch (error) {
    console.error('[linked-families] step failed', error);
    return unavailable;
  }
}

function engine<T extends object, U extends object>(result: Result<T>, pick: (r: { ok: true } & T) => U): KinActionResult<U> {
  return result.ok ? { ok: true, ...pick(result) } : refused(result.reason);
}

// ── input checks ─────────────────────────────────────────────────────────────

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const AUDIENCES: readonly InviteAudience[] = ['everyone', 'adults', 'kids'];
const SLOT_ANSWERS: readonly SlotAnswer[] = ['works', 'does_not_work', 'unknown'];

function asId(value: unknown): string | null {
  return typeof value === 'string' && ID.test(value) ? value : null;
}

/** Trimmed text of min..max characters, control and direction characters removed. */
function asText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string' || value.length > max * 2) return null;
  const text = cleanText(value, max);
  return text !== null && text.length >= min ? text : null;
}

function asInt(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function asDayKey(value: unknown): string | null {
  if (typeof value !== 'string' || !DAY_KEY.test(value)) return null;
  const at = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value ? value : null;
}

function asOneOf<T extends string>(value: unknown, options: readonly T[]): T | null {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : null;
}

/** A list of 0..maxItems short lines, blanks dropped. Null if anything in it is not text or too long. */
function asLines(value: unknown, maxItems: number, maxLength: number): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > maxItems * 2) return null;
  const out: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string') return null;
    if (!raw.trim()) continue;
    const text = asText(raw, 1, maxLength);
    if (!text) return null;
    out.push(text);
  }
  return out.length <= maxItems ? out : null;
}

function asIdList(value: unknown, min: number, max: number): string[] | null {
  if (!Array.isArray(value) || value.length < min || value.length > max) return null;
  const ids = value.map(asId);
  return ids.every((id): id is string => id !== null) ? [...new Set(ids)] : null;
}

// ── who, and what this family calls the others ──────────────────────────────

export type KinViewer = { memberId: string; name: string; isManager: boolean; isMinor: boolean };
export type KinMemberOption = { id: string; name: string; isMinor: boolean };

const isMinor = (m: FamilyMember) => m.role === 'child' || m.role === 'teen';

async function whoAmI(s: Session): Promise<{ family: Family; viewer: KinViewer } | null> {
  const family = await s.ctx.os.getFamily(s.caller.familyId);
  const me = family?.members.find((m) => m.id === s.caller.memberId);
  if (!family || !me) return null;
  return { family, viewer: { memberId: me.id, name: me.name, isManager: isManager(me), isMinor: isMinor(me) } };
}

/** A link of the caller's own family, or null. A link of two other families reads as not found. */
async function ownLink(s: Session, linkId: string): Promise<KinLink | null> {
  try {
    return await s.ctx.kin.getLink(s.caller.familyId, linkId);
  } catch {
    return null;
  }
}

/** The family on the other side of one of the caller's own live links. */
async function linkedFamily(s: Session, linkId: string): Promise<string | null> {
  const link = await ownLink(s, linkId);
  return link?.status === 'active' ? otherSide(link, s.caller.familyId) : null;
}

/** What this family calls each family it is linked with (its own grant's label), by link id. */
async function labelsByLink(s: Session): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  for (const link of await s.ctx.kin.listLinks(s.caller.familyId)) {
    const grant = await s.ctx.kin.getGrant(s.caller.familyId, link.id);
    if (grant) labels.set(link.id, grant.label);
  }
  return labels;
}

export type LinkedFamilyOption = { linkId: string; label: string };

async function activeLinks(s: Session): Promise<LinkedFamilyOption[]> {
  const out: LinkedFamilyOption[] = [];
  for (const link of await s.ctx.kin.listLinks(s.caller.familyId)) {
    if (link.status !== 'active') continue;
    const grant = await s.ctx.kin.getGrant(s.caller.familyId, link.id);
    out.push({ linkId: link.id, label: grant?.label ?? '' });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

const newestFirst = <T extends { at: string }>(a: T, b: T) => b.at.localeCompare(a.at);

// ── links ────────────────────────────────────────────────────────────────────

export type LinkView = {
  id: string;
  status: 'pending' | 'active';
  /** What this family calls the other family. Private to this side. */
  label: string;
  /** This family made the code. */
  madeHere: boolean;
  /** Set while the code is waiting to be entered. */
  codeExpiresAt: string | null;
  since: string;
  scopes: KinScope[];
  autoAnswerAvailability: boolean;
};
export type NoticeView = { id: string; body: string; at: string };

/** The linked-families page: this family's links, as its own side sees them, and the caller's notices. */
export async function getLinkedFamiliesAction(): Promise<KinActionResult<{ viewer: KinViewer; links: LinkView[]; notices: NoticeView[] }>> {
  return step(async (s) => {
    const me = await whoAmI(s);
    if (!me) return unavailable;
    const at = s.ctx.now().getTime();
    const links: LinkView[] = [];
    if (me.viewer.isManager) {
      for (const link of await s.ctx.kin.listLinks(s.caller.familyId)) {
        const pending = link.status === 'pending' && link.inviterFamilyId === s.caller.familyId && Date.parse(link.codeExpiresAt) > at;
        if (link.status !== 'active' && !pending) continue;
        const grant = await s.ctx.kin.getGrant(s.caller.familyId, link.id);
        links.push({
          id: link.id, status: pending ? 'pending' : 'active', label: grant?.label ?? '', madeHere: link.inviterFamilyId === s.caller.familyId,
          codeExpiresAt: pending ? link.codeExpiresAt : null, since: link.acceptedAt ?? link.createdAt,
          scopes: grant?.scopes ?? [], autoAnswerAvailability: grant?.autoAnswerAvailability ?? false,
        });
      }
    }
    links.sort((a, b) => (a.status === b.status ? a.label.localeCompare(b.label) : a.status === 'active' ? -1 : 1));
    const notices = (await s.ctx.kin.listNotices(s.caller.familyId, s.caller.memberId))
      .map((n) => ({ id: n.id, body: n.body, at: n.at })).sort(newestFirst).slice(0, 50);
    return { ok: true, viewer: me.viewer, links, notices };
  });
}

/** A parent or adult makes a one-time code. The code is returned once, here, and never again. */
export async function createLinkCodeAction(label: string): Promise<KinActionResult<{ code: string; expiresAt: string }>> {
  const name = asText(label, 1, 60);
  if (!name) return invalid;
  return step(async (s) => engine(
    await createLinkCode(s.ctx, { familyId: s.caller.familyId, byMemberId: s.caller.memberId, label: name }),
    (r) => ({ code: r.code, expiresAt: r.link.codeExpiresAt }),
  ));
}

/** A parent or adult of the other family enters the code: that is their family's yes. */
export async function redeemLinkCodeAction(code: string, label: string): Promise<KinActionResult<{ linkId: string }>> {
  const entered = typeof code === 'string' && code.length <= 40 && /^[A-Za-z0-9 -]+$/.test(code) ? code : null;
  const name = asText(label, 1, 60);
  if (!entered || !name) return invalid;
  return step(async (s) => engine(
    await redeemLinkCode(s.ctx, { familyId: s.caller.familyId, byMemberId: s.caller.memberId, code: entered, label: name }),
    (r) => ({ linkId: r.link.id }),
  ));
}

/** Change what this family shares with one linked family, or what it calls them. Only this family's own side. */
export async function updateLinkSharingAction(
  linkId: string, change: { scopes?: string[]; autoAnswerAvailability?: boolean; label?: string },
): Promise<KinActionResult<{ scopes: KinScope[]; autoAnswerAvailability: boolean; label: string }>> {
  const id = asId(linkId);
  if (!id || !change || typeof change !== 'object') return invalid;
  let scopes: KinScope[] | undefined;
  if (change.scopes !== undefined) {
    if (!Array.isArray(change.scopes) || change.scopes.length > KIN_SCOPES.length * 2) return invalid;
    const picked = change.scopes.map((v) => asOneOf(v, KIN_SCOPES));
    if (!picked.every((v): v is KinScope => v !== null)) return invalid;
    scopes = [...new Set(picked)];
  }
  if (change.autoAnswerAvailability !== undefined && typeof change.autoAnswerAvailability !== 'boolean') return invalid;
  const label = change.label === undefined ? undefined : asText(change.label, 1, 60);
  if (label === null) return invalid;
  return step(async (s) => engine(
    await updateGrant(s.ctx, {
      familyId: s.caller.familyId, byMemberId: s.caller.memberId, linkId: id, scopes,
      autoAnswerAvailability: change.autoAnswerAvailability, label,
    }),
    (r) => ({ scopes: r.grant.scopes, autoAnswerAvailability: r.grant.autoAnswerAvailability, label: r.grant.label }),
  ));
}

/** End a link (or cancel a code not yet used). `block` also refuses that family's codes later. */
export async function endLinkAction(linkId: string, block = false): Promise<KinActionResult> {
  const id = asId(linkId);
  if (!id || typeof block !== 'boolean') return invalid;
  return step(async (s) => engine(
    await endLink(s.ctx, { familyId: s.caller.familyId, byMemberId: s.caller.memberId, linkId: id, block }),
    () => ({}),
  ));
}

// ── shared events: reads ─────────────────────────────────────────────────────

export type SlotView = { startsAt: string; endsAt: string };
export type RsvpView = {
  answer: RsvpResponse['answer'];
  adults: number;
  kids: number;
  /** First names, only when the guest family shares them. Otherwise empty and only the counts are known. */
  names: string[];
  note: string;
  carpool: { offerSeats: number; needSeats: number; area: string } | null;
};
export type HostedEventView = {
  id: string;
  title: string;
  state: SharedEventState;
  audience: InviteAudience;
  durationMin: number;
  note: string;
  answerBy: string;
  rsvpBy: string | null;
  candidates: Array<SlotView & { works: number; doesNotWork: number; noAnswer: number }>;
  /** The time that works for the most families, once any family has answered. */
  recommended: number | null;
  chosen: SlotView | null;
  guests: Array<{ key: string; label: string; pollAnswers: SlotAnswer[] | null; rsvp: RsvpView | null }>;
  /** The host sees who brings each dish. */
  potluck: Array<{ id: string; label: string; taken: boolean; by: string | null }>;
  /** Gift claims are a surprise: the host sees the wish list only. */
  gifts: Array<{ id: string; label: string }>;
  carpool: {
    offers: Array<{ by: string; seats: number; area: string }>;
    requests: Array<{ by: string; seats: number; area: string }>;
    matches: Array<{ driver: string; rider: string; seats: number }>;
  };
};
export type InviteView = {
  id: string;
  title: string;
  /** The host family's name, as the host sent it. */
  hostName: string;
  /** What this family calls the host family. */
  label: string;
  state: ReceivedInvite['state'];
  audience: InviteAudience;
  slots: SlotView[];
  slot: SlotView | null;
  pollAnswers: SlotAnswer[] | null;
  rsvp: RsvpView | null;
  note: string;
  potluck: Array<{ id: string; label: string; taken: boolean; mine: boolean }>;
  gifts: Array<{ id: string; label: string; taken: boolean; mine: boolean }>;
  carpool: { offers: Array<{ seats: number; area: string; mine: boolean }>; requests: Array<{ seats: number; area: string; mine: boolean }> };
  onCalendar: boolean;
};

const slotView = (s: { startsAt: string; endsAt: string }): SlotView => ({ startsAt: s.startsAt, endsAt: s.endsAt });

function rsvpView(r: RsvpResponse | null): RsvpView | null {
  if (!r) return null;
  return { answer: r.answer, adults: r.adults, kids: r.kids, names: [...r.names], note: r.note, carpool: r.carpool ? { ...r.carpool } : null };
}

function hostedView(event: SharedEvent): HostedEventView {
  // Guests are named by what the host calls them, keyed by the link: the host's browser never holds their family ids.
  const label = (familyId: string) => event.guests.find((g) => g.familyId === familyId)?.label ?? '';
  const extras = hostExtrasView(event.extras);
  const anyAnswer = event.guests.some((g) => g.pollAnswers);
  return {
    id: event.id, title: event.title, state: event.state, audience: event.audience, durationMin: event.durationMin, note: event.note,
    answerBy: event.answerBy, rsvpBy: event.rsvpBy,
    candidates: event.candidateSlots.map((s, i) => ({
      ...slotView(s),
      works: event.guests.filter((g) => g.pollAnswers?.[i] === 'works').length,
      doesNotWork: event.guests.filter((g) => g.pollAnswers?.[i] === 'does_not_work').length,
      noAnswer: event.guests.filter((g) => !g.pollAnswers || g.pollAnswers[i] === 'unknown').length,
    })),
    recommended: anyAnswer && event.candidateSlots.length ? recommendSlot(event).index : null,
    chosen: event.chosenSlot ? slotView(event.chosenSlot) : null,
    guests: event.guests.map((g) => ({ key: g.linkId, label: g.label, pollAnswers: g.pollAnswers ? [...g.pollAnswers] : null, rsvp: rsvpView(g.rsvp) })),
    potluck: extras.potluck.map((i) => ({ id: i.id, label: i.label, taken: i.taken, by: i.claimedByFamilyId ? label(i.claimedByFamilyId) : null })),
    gifts: extras.gifts.map((i) => ({ id: i.id, label: i.label })),
    carpool: {
      offers: extras.carpool.offers.map((o) => ({ by: label(o.familyId), seats: o.seats, area: o.area })),
      requests: extras.carpool.requests.map((r) => ({ by: label(r.familyId), seats: r.seats, area: r.area })),
      matches: carpoolMatches(event.extras).map((m) => ({ driver: label(m.driverFamilyId), rider: label(m.riderFamilyId), seats: m.seats })),
    },
  };
}

function inviteView(invite: ReceivedInvite, familyId: string, labels: Map<string, string>): InviteView {
  const extras = invite.extras ? guestExtrasView(invite.extras, familyId) : null;
  const item = (i: { id: string; label: string; taken: boolean; claimedByFamilyId: string | null }) => ({
    id: i.id, label: i.label, taken: i.taken, mine: i.claimedByFamilyId === familyId,
  });
  const seat = (r: { familyId: string; seats: number; area: string }) => ({ seats: r.seats, area: r.area, mine: r.familyId === familyId });
  return {
    id: invite.id, title: invite.title, hostName: invite.hostLabel, label: labels.get(invite.linkId) ?? invite.hostLabel,
    state: invite.state, audience: invite.audience, slots: invite.slots.map(slotView), slot: invite.slot ? slotView(invite.slot) : null,
    pollAnswers: invite.pollAnswers ? [...invite.pollAnswers] : null, rsvp: rsvpView(invite.rsvp), note: invite.note,
    potluck: extras?.potluck.map(item) ?? [], gifts: extras?.gifts.map(item) ?? [],
    carpool: { offers: extras?.carpool.offers.map(seat) ?? [], requests: extras?.carpool.requests.map(seat) ?? [] },
    onCalendar: Boolean(invite.calendarEventId),
  };
}

function memberOptions(family: Family): KinMemberOption[] {
  return family.members.map((m) => ({ id: m.id, name: m.name, isMinor: isMinor(m) }));
}

/** The events screen: what this family hosts, the invitations it received, and who it can invite. */
export async function getLinkedEventsAction(): Promise<KinActionResult<{
  viewer: KinViewer; linked: LinkedFamilyOption[]; hosted: HostedEventView[]; invites: InviteView[]; members: KinMemberOption[];
}>> {
  return step(async (s) => {
    const me = await whoAmI(s);
    if (!me) return unavailable;
    const labels = await labelsByLink(s);
    const hosted = (await s.ctx.kin.listSharedEvents(s.caller.familyId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(hostedView);
    const startOf = (i: InviteView) => (i.slot ?? i.slots[0])?.startsAt ?? '';
    const invites = (await s.ctx.kin.listReceivedInvites(s.caller.familyId))
      .map((i) => inviteView(i, s.caller.familyId, labels))
      .sort((a, b) => startOf(a).localeCompare(startOf(b)));
    return { ok: true, viewer: me.viewer, linked: await activeLinks(s), hosted, invites, members: memberOptions(me.family) };
  });
}

/** One event: as its host, or as a family it invited. Anything else reads as not found. */
export async function getLinkedEventAction(id: string): Promise<KinActionResult<
  | { viewer: KinViewer; kind: 'host'; event: HostedEventView }
  | { viewer: KinViewer; kind: 'guest'; invite: InviteView; members: KinMemberOption[] }
  | { viewer: KinViewer; kind: 'not_found' }
>> {
  const key = asId(id);
  if (!key) return invalid;
  return step(async (s) => {
    const me = await whoAmI(s);
    if (!me) return unavailable;
    let event: SharedEvent | null = null;
    try {
      event = await s.ctx.kin.getSharedEvent(s.caller.familyId, key);
    } catch {
      event = null;
    }
    if (event && event.hostFamilyId === s.caller.familyId) return { ok: true, viewer: me.viewer, kind: 'host', event: hostedView(event) };
    const invite = (await s.ctx.kin.listReceivedInvites(s.caller.familyId)).find((i) => i.id === key);
    if (invite) {
      return { ok: true, viewer: me.viewer, kind: 'guest', invite: inviteView(invite, s.caller.familyId, await labelsByLink(s)), members: memberOptions(me.family) };
    }
    return { ok: true, viewer: me.viewer, kind: 'not_found' };
  });
}

// ── shared events: host steps ────────────────────────────────────────────────

export type PlanEventInput = {
  title: string;
  /** Family-local days to look at, YYYY-MM-DD, one to four. */
  dayKeys: string[];
  startHour: number;
  endHour: number;
  durationMin: number;
  audience: InviteAudience;
  /** The linked families to invite, by their links with this family. */
  linkIds: string[];
  note?: string;
  potluck?: string[];
  gifts?: string[];
  answerWithinHours?: number;
};

/** Find times this family is free and draft the poll. Nothing leaves the family yet. */
export async function planSharedEventAction(input: PlanEventInput): Promise<KinActionResult<{ eventId: string }>> {
  if (!input || typeof input !== 'object') return invalid;
  const title = asText(input.title, 1, 120);
  const days = Array.isArray(input.dayKeys) && input.dayKeys.length >= 1 && input.dayKeys.length <= 4 ? input.dayKeys.map(asDayKey) : null;
  const startHour = asInt(input.startHour, 0, 23);
  const endHour = asInt(input.endHour, 1, 24);
  const durationMin = asInt(input.durationMin, 30, 12 * 60);
  const audience = asOneOf(input.audience, AUDIENCES);
  const linkIds = asIdList(input.linkIds, 1, 20);
  const note = input.note === undefined || input.note === '' ? '' : asText(input.note, 0, 500);
  const potluck = asLines(input.potluck, 30, 60);
  const gifts = asLines(input.gifts, 30, 60);
  const answerWithinHours = input.answerWithinHours === undefined ? 48 : asInt(input.answerWithinHours, 12, 7 * 24);
  if (!title || !days || !days.every((d): d is string => d !== null) || startHour === null || endHour === null || endHour <= startHour
    || durationMin === null || durationMin > (endHour - startHour) * 60 || !audience || !linkIds || note === null || !potluck || !gifts
    || answerWithinHours === null) {
    return invalid;
  }
  const dayKeys = [...new Set(days)].sort();
  return step(async (s) => {
    const guestFamilyIds: string[] = [];
    for (const linkId of linkIds) {
      const other = await linkedFamily(s, linkId);
      if (!other) return refused('One of those families is not linked with yours.');
      guestFamilyIds.push(other);
    }
    return engine(
      await planSharedEvent(s.ctx, {
        hostFamilyId: s.caller.familyId, requestedBy: s.caller.memberId, title, dayKeys, window: { startHour, endHour },
        durationMin, audience, guestFamilyIds, note, potluck, gifts, answerWithinHours,
      }),
      (r) => ({ eventId: r.event.id }),
    );
  });
}

type HostStep = 'send_poll' | 'close_poll' | 'propose_carpools';

/** Send the date poll, close it early, or match carpools: one host parent's yes each. */
export async function hostEventStepAction(eventId: string, what: HostStep): Promise<KinActionResult> {
  const id = asId(eventId);
  const kind = asOneOf(what, ['send_poll', 'close_poll', 'propose_carpools'] as const);
  if (!id || !kind) return invalid;
  return step(async (s) => {
    const base = { hostFamilyId: s.caller.familyId, eventId: id };
    if (kind === 'send_poll') return engine(await sendPoll(s.ctx, { ...base, approvedBy: s.caller.memberId }), () => ({}));
    if (kind === 'close_poll') return engine(await closePoll(s.ctx, { ...base, byMemberId: s.caller.memberId }), () => ({}));
    return engine(await proposeCarpools(s.ctx, { ...base, byMemberId: s.caller.memberId }), () => ({}));
  });
}

/** Lock one of the offered times: it goes on this family's calendar and the invitations go out. */
export async function lockTimeAction(eventId: string, option: number): Promise<KinActionResult> {
  const id = asId(eventId);
  const pick = asInt(option, 0, 9);
  if (!id || pick === null) return invalid;
  return step(async (s) => engine(
    await lockTime(s.ctx, { hostFamilyId: s.caller.familyId, eventId: id, byMemberId: s.caller.memberId, option: pick }),
    () => ({}),
  ));
}

/** Cancel the event; every invited family is told, with the note if there is one. */
export async function cancelSharedEventAction(eventId: string, note = ''): Promise<KinActionResult> {
  const id = asId(eventId);
  const text = note === '' ? '' : asText(note, 0, 500);
  if (!id || text === null) return invalid;
  return step(async (s) => engine(
    await cancelSharedEvent(s.ctx, { hostFamilyId: s.caller.familyId, eventId: id, byMemberId: s.caller.memberId, note: text }),
    () => ({}),
  ));
}

// ── shared events: guest steps ───────────────────────────────────────────────

/** One of the caller's family's own received invitations, by its id. */
async function ownInvite(s: Session, inviteId: string): Promise<ReceivedInvite | null> {
  return (await s.ctx.kin.listReceivedInvites(s.caller.familyId)).find((i) => i.id === inviteId) ?? null;
}

/**
 * Answer a date poll for the family. `answers` gives one answer per offered
 * time; null asks Bubaly to check every member's bot (busy time only) and answer.
 */
export async function answerPollAction(inviteId: string, answers: SlotAnswer[] | null): Promise<KinActionResult> {
  const id = asId(inviteId);
  let picked: SlotAnswer[] | undefined;
  if (answers !== null) {
    if (!Array.isArray(answers) || answers.length < 1 || answers.length > 10) return invalid;
    const each = answers.map((a) => asOneOf(a, SLOT_ANSWERS));
    if (!each.every((a): a is SlotAnswer => a !== null)) return invalid;
    picked = each;
  }
  if (!id) return invalid;
  return step(async (s) => {
    const invite = await ownInvite(s, id);
    if (!invite) return refused('That invitation was not found.');
    return engine(await answerPoll(s.ctx, {
      familyId: s.caller.familyId, hostFamilyId: invite.hostFamilyId, eventId: invite.eventId, byMemberId: s.caller.memberId, answers: picked,
    }), () => ({}));
  });
}

export type RsvpInput = {
  answer: 'yes' | 'no' | 'maybe';
  attendeeMemberIds: string[];
  note?: string;
  carpool?: { offerSeats: number; needSeats: number; area: string };
};

/** A parent or adult answers the invitation for their own family. */
export async function rsvpAction(inviteId: string, input: RsvpInput): Promise<KinActionResult> {
  const id = asId(inviteId);
  if (!id || !input || typeof input !== 'object') return invalid;
  const answer = asOneOf(input.answer, ['yes', 'no', 'maybe'] as const);
  const attendees = asIdList(input.attendeeMemberIds ?? [], 0, 30);
  const note = input.note === undefined || input.note === '' ? '' : asText(input.note, 0, 500);
  let carpool: RsvpInput['carpool'];
  if (input.carpool !== undefined) {
    const c = input.carpool;
    const offerSeats = asInt(c?.offerSeats, 0, 8);
    const needSeats = asInt(c?.needSeats, 0, 8);
    const area = c?.area === '' ? '' : asText(c?.area, 0, 40);
    if (offerSeats === null || needSeats === null || area === null) return invalid;
    carpool = { offerSeats, needSeats, area };
  }
  if (!answer || !attendees || note === null) return invalid;
  return step(async (s) => {
    const invite = await ownInvite(s, id);
    if (!invite) return refused('That invitation was not found.');
    return engine(await rsvp(s.ctx, {
      familyId: s.caller.familyId, hostFamilyId: invite.hostFamilyId, eventId: invite.eventId, byMemberId: s.caller.memberId,
      answer, attendeeMemberIds: attendees, note, carpool,
    }), () => ({}));
  });
}

/** Claim or release a potluck dish or a gift on the wish list. */
export async function claimItemAction(inviteId: string, listKind: 'potluck' | 'gift', itemId: string, action: 'claim' | 'release'): Promise<KinActionResult> {
  const id = asId(inviteId);
  const list = asOneOf(listKind, ['potluck', 'gift'] as const);
  const item = asId(itemId);
  const what = asOneOf(action, ['claim', 'release'] as const);
  if (!id || !list || !item || !what) return invalid;
  return step(async (s) => {
    const invite = await ownInvite(s, id);
    if (!invite) return refused('That invitation was not found.');
    return engine(await claimItem(s.ctx, {
      familyId: s.caller.familyId, hostFamilyId: invite.hostFamilyId, eventId: invite.eventId, byMemberId: s.caller.memberId,
      listKind: list, itemId: item, action: what,
    }), () => ({}));
  });
}

// ── medicine check-in ────────────────────────────────────────────────────────

export type CareRequestView = { id: string; askerName: string; subjectRef: string; from: string; at: string };
export type CareGrantView = {
  id: string; subjectName: string; subjectRef: string; from: string; askerNames: string[]; since: string; revokedAt: string | null; canRevoke: boolean;
};
export type CareLogView = { id: string; subjectName: string; askerName: string; from: string; answer: CareAnswer; at: string };
export type CareAskingView = { linkId: string; from: string; subjectRef: string; requestedAt: string; last: { answer: CareAnswer; at: string } | null };

/** How far back the asker's side looks for its own requests and the answers to them. */
const ASKING_LOOKBACK_MS = 120 * 24 * 60 * 60 * 1000;

/**
 * The medicine check-in screen, both sides of it:
 *   - for the person checked on (or a parent, for a child or teen): requests
 *     waiting, permissions given, and every check that was answered;
 *   - for the asker: what they asked for, and the latest answer.
 */
export async function getCareAction(): Promise<KinActionResult<{
  viewer: KinViewer; linked: LinkedFamilyOption[]; decideFor: KinMemberOption[]; requests: CareRequestView[];
  given: CareGrantView[]; log: CareLogView[]; asking: CareAskingView[];
}>> {
  return step(async (s) => {
    const me = await whoAmI(s);
    if (!me) return unavailable;
    const { family, viewer } = me;
    const familyId = s.caller.familyId;
    const labels = await labelsByLink(s);
    const now = s.ctx.now().getTime();
    const messages = (await s.ctx.kin.listMessages(familyId, { since: new Date(now - ASKING_LOOKBACK_MS).toISOString() }))
      .sort((a, b) => a.sentAt.localeCompare(b.sentAt));
    const memberName = (id: string) => family.members.find((m) => m.id === id)?.name ?? '';

    // Names the asking family gave for its own askers, from requests this family received.
    const askerNames = new Map<string, string>();
    for (const m of messages) {
      if (m.toFamilyId === familyId && m.payload.kind === 'care.access_request') askerNames.set(`${m.fromFamilyId}:${m.payload.askerRef}`, m.payload.askerName);
    }

    // The people this viewer may decide for: themselves (an adult), and a child or teen if they are a parent or adult.
    const decideFor = family.members
      .filter((m) => (m.id === viewer.memberId && !isMinor(m)) || (viewer.isManager && isMinor(m)))
      .map((m) => ({ id: m.id, name: m.name, isMinor: isMinor(m) }));

    const grants = await s.ctx.kin.listCareGrants(familyId);
    const liveFor = (fromFamilyId: string, askerRef: string) =>
      grants.some((g) => !g.revokedAt && g.askerFamilyId === fromFamilyId && g.askerMemberIds.includes(askerRef));

    const requests: CareRequestView[] = [];
    if (!viewer.isMinor) {
      const seen = new Set<string>();
      for (const m of [...messages].reverse()) {
        if (m.toFamilyId !== familyId || m.payload.kind !== 'care.access_request') continue;
        if (Date.parse(m.sentAt) <= now - CARE_REQUEST_TTL_MS) continue;
        const key = `${m.fromFamilyId}:${m.payload.askerRef}:${m.payload.subjectRef}`;
        if (seen.has(key) || liveFor(m.fromFamilyId, m.payload.askerRef)) continue;
        seen.add(key);
        requests.push({ id: m.id, askerName: m.payload.askerName, subjectRef: m.payload.subjectRef, from: labels.get(m.linkId) ?? '', at: m.sentAt });
      }
    }

    const given: CareGrantView[] = grants
      .filter((g) => g.subjectMemberId === viewer.memberId || viewer.isManager)
      .map((g) => {
        const subject = family.members.find((m) => m.id === g.subjectMemberId);
        const canRevoke = !g.revokedAt && !!subject && (subject.id === viewer.memberId || (isMinor(subject) && viewer.isManager));
        return {
          id: g.id, subjectName: subject?.name ?? '', subjectRef: g.subjectRef, from: labels.get(g.linkId) ?? '',
          askerNames: g.askerMemberIds.map((ref) => askerNames.get(`${g.askerFamilyId}:${ref}`) ?? '').filter(Boolean),
          since: g.createdAt, revokedAt: g.revokedAt ?? null, canRevoke,
        };
      })
      .sort((a, b) => Number(Boolean(a.revokedAt)) - Number(Boolean(b.revokedAt)) || b.since.localeCompare(a.since));

    const grantLink = new Map(grants.map((g) => [g.askerFamilyId, g.linkId]));
    const checks = await listCareCheckins(s.ctx, { familyId, byMemberId: viewer.memberId });
    const log: CareLogView[] = checks.ok
      ? checks.records.map((r) => ({
        id: r.id, subjectName: memberName(r.subjectMemberId), askerName: askerNames.get(`${r.askerFamilyId}:${r.askerMemberId}`) ?? '',
        from: labels.get(grantLink.get(r.askerFamilyId) ?? '') ?? '', answer: r.answer, at: r.at,
      })).sort(newestFirst).slice(0, 100)
      : [];

    // The asker's side: what this viewer asked for, and the newest answer since they asked.
    const asking = new Map<string, CareAskingView>();
    for (const m of messages) {
      const p = m.payload;
      if (m.fromFamilyId === familyId && (p.kind === 'care.access_request' || p.kind === 'care.ask') && p.askerRef === viewer.memberId) {
        const key = `${m.linkId}:${p.subjectRef}`;
        const current = asking.get(key);
        asking.set(key, {
          linkId: m.linkId, from: labels.get(m.linkId) ?? '', subjectRef: p.subjectRef,
          requestedAt: current?.requestedAt ?? m.sentAt, last: current?.last ?? null,
        });
      } else if (m.toFamilyId === familyId && p.kind === 'care.answer') {
        const current = asking.get(`${m.linkId}:${p.subjectRef}`);
        if (current) current.last = { answer: p.answer, at: p.asOf };
      }
    }
    const live = new Set((await activeLinks(s)).map((l) => l.linkId));
    return {
      ok: true, viewer, linked: await activeLinks(s), decideFor, requests, given, log,
      asking: [...asking.values()].filter((a) => live.has(a.linkId)).sort((a, b) => a.subjectRef.localeCompare(b.subjectRef)),
    };
  });
}

/** Ask a linked family for permission to check one person's "medicine taken today". Shares who asks and what they call the person. */
export async function requestCareAccessAction(linkId: string, subjectRef: string): Promise<KinActionResult> {
  const id = asId(linkId);
  const ref = asText(subjectRef, 1, 40);
  if (!id || !ref) return invalid;
  return step(async (s) => {
    const other = await linkedFamily(s, id);
    if (!other) return refused('Your families are not linked right now.');
    return engine(await requestCareAccess(s.ctx, { familyId: s.caller.familyId, byMemberId: s.caller.memberId, subjectFamilyId: other, subjectRef: ref }), () => ({}));
  });
}

/** Ask: did they take today's medicine? The answer is taken, not yet, unknown, or not shared. */
export async function askCareCheckinAction(linkId: string, subjectRef: string): Promise<KinActionResult<{ answer: CareAnswer | null }>> {
  const id = asId(linkId);
  const ref = asText(subjectRef, 1, 40);
  if (!id || !ref) return invalid;
  return step(async (s) => {
    const other = await linkedFamily(s, id);
    if (!other) return refused('Your families are not linked right now.');
    return engine(
      await askCareCheckin(s.ctx, { familyId: s.caller.familyId, byMemberId: s.caller.memberId, subjectFamilyId: other, subjectRef: ref }),
      (r) => ({ answer: r.answer }),
    );
  });
}

/** The person themselves (or a parent, for a child or teen) turns check-ins on for the one person who asked. */
export async function grantCareCheckinAction(requestId: string, subjectMemberId: string): Promise<KinActionResult> {
  const request = asId(requestId);
  const subject = asId(subjectMemberId);
  if (!request || !subject) return invalid;
  return step(async (s) => engine(
    await grantCareCheckin(s.ctx, { familyId: s.caller.familyId, byMemberId: s.caller.memberId, subjectMemberId: subject, requestMessageId: request }),
    () => ({}),
  ));
}

/** Turn a medicine check-in permission off. */
export async function revokeCareCheckinAction(grantId: string): Promise<KinActionResult> {
  const id = asId(grantId);
  if (!id) return invalid;
  return step(async (s) => engine(
    await revokeCareCheckin(s.ctx, { familyId: s.caller.familyId, byMemberId: s.caller.memberId, grantId: id }),
    () => ({}),
  ));
}
