// The wire between two Chiefs of Staff.
//
// Every payload is parsed as untrusted input on both ends, the way
// parseFamilyIntent treats a model's answer: anything malformed is dropped, not
// repaired, and free text is length-capped and stripped of control characters.
// Text from another family is always shown as theirs ("The Okafor family
// says…") and is never read as an instruction to this family's bots.
//
// A message is stored once, by the sending side, and both families can read
// it. Before it is stored the server checks: the two families share an ACTIVE
// link, the receiving family's own grant allows this kind of message, and the
// sender is inside its daily limits.

import type { ProposedSlot } from '../types';
import { otherSide, type KinDeps, type Result } from './links';
import {
  CARE_TOPICS, type CareAnswer, type CareTopic, type InviteAudience, type KinMessage, type KinPayload, type KinScope, type RsvpResponse,
  type SharedExtras, type SignupItem, type SignupKind, type SlotAnswer,
} from './types';

export const MAX_MESSAGES_PER_LINK_PER_DAY = 200;
export const MAX_INVITES_PER_LINK_PER_DAY = 20;
export const MAX_SLOTS = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Which of the RECEIVING family's scopes a message kind needs. */
export const SCOPE_FOR_KIND: Partial<Record<KinPayload['kind'], KinScope>> = {
  'event.poll': 'availability',
  'event.invite': 'invites',
};

type Raw = Record<string, unknown>;

export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/[ \t]+/g, ' ').trim();
  return text.length <= max ? text : null;
}

function str(value: unknown, max: number, allowEmpty = false): string | null {
  const text = cleanText(value, max);
  if (text === null || (!allowEmpty && !text)) return null;
  return text;
}

function isIso(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
}

function int(value: unknown, min: number, max: number): number | null {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : null;
}

function slot(raw: unknown): ProposedSlot | null {
  if (!raw || typeof raw !== 'object') return null;
  const { startsAt, endsAt, label } = raw as Raw;
  const text = str(label, 80);
  if (!isIso(startsAt) || !isIso(endsAt) || !text || Date.parse(endsAt) <= Date.parse(startsAt)) return null;
  return { startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), label: text };
}

function slots(raw: unknown): ProposedSlot[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_SLOTS) return null;
  const out = raw.map(slot);
  return out.every(Boolean) ? (out as ProposedSlot[]) : null;
}

const AUDIENCES: InviteAudience[] = ['everyone', 'adults', 'kids'];
const SLOT_ANSWERS: SlotAnswer[] = ['works', 'does_not_work', 'unknown'];
const SIGNUP_KINDS: SignupKind[] = ['potluck', 'gift', 'carpool_seat'];
const CARE_ANSWERS: CareAnswer[] = ['taken', 'not_yet', 'unknown', 'not_shared'];

function items(raw: unknown): SignupItem[] | null {
  if (!Array.isArray(raw) || raw.length > 30) return null;
  const out: SignupItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return null;
    const { id, label, taken, claimedByFamilyId } = entry as Raw;
    const cleanId = str(id, 64);
    const cleanLabel = str(label, 60);
    if (!cleanId || !cleanLabel || typeof taken !== 'boolean') return null;
    if (claimedByFamilyId !== null && (typeof claimedByFamilyId !== 'string' || claimedByFamilyId.length > 64)) return null;
    out.push({ id: cleanId, label: cleanLabel, taken, claimedByFamilyId: claimedByFamilyId as string | null });
  }
  return out;
}

function rides(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > 30) return null;
  const out: { familyId: string; seats: number; area: string }[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return null;
    const { familyId, seats, area } = entry as Raw;
    const cleanArea = str(area, 40, true);
    const n = int(seats, 1, 8);
    if (typeof familyId !== 'string' || familyId.length > 64 || n === null || cleanArea === null) return null;
    out.push({ familyId, seats: n, area: cleanArea });
  }
  return out;
}

export function parseExtras(raw: unknown): SharedExtras | null {
  if (!raw || typeof raw !== 'object') return null;
  const { potluck, gifts, carpool } = raw as Raw;
  const p = items(potluck);
  const g = items(gifts);
  if (!p || !g || !carpool || typeof carpool !== 'object') return null;
  const offers = rides((carpool as Raw).offers);
  const requests = rides((carpool as Raw).requests);
  if (!offers || !requests) return null;
  return { potluck: p, gifts: g, carpool: { offers, requests } };
}

export function parseRsvp(raw: unknown): RsvpResponse | null {
  if (!raw || typeof raw !== 'object') return null;
  const { answer, adults, kids, names, note, carpool } = raw as Raw;
  if (answer !== 'yes' && answer !== 'no' && answer !== 'maybe') return null;
  const a = int(adults, 0, 20);
  const k = int(kids, 0, 20);
  const n = str(note, 500, true);
  if (a === null || k === null || n === null || !Array.isArray(names) || names.length > 20) return null;
  if (answer === 'yes' && a + k === 0) return null;
  const cleanNames = names.map((x) => str(x, 40));
  if (!cleanNames.every(Boolean)) return null;
  const out: RsvpResponse = { answer, adults: a, kids: k, names: cleanNames as string[], note: n };
  if (carpool !== undefined) {
    if (!carpool || typeof carpool !== 'object') return null;
    const offer = int((carpool as Raw).offerSeats, 0, 8);
    const need = int((carpool as Raw).needSeats, 0, 8);
    const area = str((carpool as Raw).area, 40, true);
    if (offer === null || need === null || area === null) return null;
    out.carpool = { offerSeats: offer, needSeats: need, area };
  }
  return out;
}

/** Parse an incoming payload. Null means drop it. */
export function parseKinPayload(raw: unknown): KinPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Raw;
  const eventId = str(v.eventId, 64);
  switch (v.kind) {
    case 'event.poll': {
      const title = str(v.title, 120);
      const hostLabel = str(v.hostLabel, 80);
      const s = slots(v.slots);
      if (!eventId || !title || !hostLabel || !s || !AUDIENCES.includes(v.audience as InviteAudience) || !isIso(v.answerBy)) return null;
      return { kind: v.kind, eventId, title, hostLabel, slots: s, audience: v.audience as InviteAudience, answerBy: new Date(v.answerBy).toISOString() };
    }
    case 'event.poll_answer': {
      if (!eventId || !Array.isArray(v.answers) || v.answers.length < 1 || v.answers.length > MAX_SLOTS) return null;
      if (!v.answers.every((a) => SLOT_ANSWERS.includes(a as SlotAnswer))) return null;
      return { kind: v.kind, eventId, answers: v.answers as SlotAnswer[] };
    }
    case 'event.invite': {
      const title = str(v.title, 120);
      const hostLabel = str(v.hostLabel, 80);
      const s = slot(v.slot);
      const note = str(v.note, 500, true);
      const extras = parseExtras(v.extras);
      if (!eventId || !title || !hostLabel || !s || note === null || !extras || !AUDIENCES.includes(v.audience as InviteAudience) || !isIso(v.rsvpBy)) return null;
      return { kind: v.kind, eventId, title, hostLabel, slot: s, audience: v.audience as InviteAudience, rsvpBy: new Date(v.rsvpBy).toISOString(), note, extras };
    }
    case 'event.rsvp': {
      const response = parseRsvp(v.response);
      return eventId && response ? { kind: v.kind, eventId, response } : null;
    }
    case 'event.update': {
      const note = str(v.note, 500, true);
      if (!eventId || note === null || !['cancelled', 'lists', 'carpool'].includes(v.change as string)) return null;
      const out: KinPayload = { kind: v.kind, eventId, change: v.change as 'cancelled' | 'lists' | 'carpool', note };
      if (v.extras !== undefined) {
        const extras = parseExtras(v.extras);
        if (!extras) return null;
        out.extras = extras;
      }
      return out;
    }
    case 'event.claim': {
      const itemId = str(v.itemId, 64);
      if (!eventId || !itemId || !SIGNUP_KINDS.includes(v.listKind as SignupKind) || (v.action !== 'claim' && v.action !== 'release')) return null;
      return { kind: v.kind, eventId, listKind: v.listKind as SignupKind, itemId, action: v.action };
    }
    case 'event.reminder': {
      const title = str(v.title, 120);
      const s = slot(v.slot);
      const days = int(v.daysBefore, 0, 30);
      return eventId && title && s && days !== null ? { kind: v.kind, eventId, title, slot: s, daysBefore: days } : null;
    }
    case 'care.access_request':
    case 'care.ask':
    case 'care.answer': {
      if (!(CARE_TOPICS as readonly string[]).includes(v.topic as string)) return null;
      const subjectRef = str(v.subjectRef, 40);
      if (!subjectRef) return null;
      const topic = v.topic as CareTopic;
      if (v.kind === 'care.answer') {
        if (!CARE_ANSWERS.includes(v.answer as CareAnswer) || !isIso(v.asOf)) return null;
        return { kind: v.kind, topic, subjectRef, answer: v.answer as CareAnswer, asOf: new Date(v.asOf).toISOString() };
      }
      const askerRef = str(v.askerRef, 64);
      if (!askerRef) return null;
      if (v.kind === 'care.ask') return { kind: v.kind, topic, subjectRef, askerRef };
      const askerName = str(v.askerName, 40);
      return askerName ? { kind: v.kind, topic, subjectRef, askerRef, askerName } : null;
    }
    default:
      return null;
  }
}

/**
 * Check and store one message. Returns the stored message, or why it was not
 * sent. The caller (network.ts) delivers it to the other side's handler.
 */
export async function storeKinMessage(deps: KinDeps, input: {
  fromFamilyId: string; toFamilyId: string; payload: KinPayload; idempotencyKey: string;
}): Promise<Result<{ message: KinMessage; duplicate: boolean }>> {
  const payload = parseKinPayload(input.payload);
  if (!payload) return { ok: false, reason: 'That message is not in a shape a Chief of Staff accepts.' };
  const link = (await deps.kin.listLinks(input.fromFamilyId))
    .find((l) => l.status === 'active' && otherSide(l, input.fromFamilyId) === input.toFamilyId);
  if (!link) return { ok: false, reason: 'Your families are not linked right now.' };
  const needed = SCOPE_FOR_KIND[payload.kind];
  if (needed) {
    const theirs = await deps.kin.getGrant(input.toFamilyId, link.id);
    if (!theirs?.scopes.includes(needed)) {
      return { ok: false, reason: needed === 'invites' ? 'That family has turned off invitations from yours.' : 'That family does not share availability with yours.' };
    }
  }
  const at = deps.now();
  const since = new Date(at.getTime() - DAY_MS).toISOString();
  const recent = (await deps.kin.listMessages(input.fromFamilyId, { since, linkId: link.id })).filter((m) => m.fromFamilyId === input.fromFamilyId);
  if (recent.length >= MAX_MESSAGES_PER_LINK_PER_DAY) return { ok: false, reason: 'Too many messages to that family today. Try again tomorrow.' };
  if ((payload.kind === 'event.poll' || payload.kind === 'event.invite')
    && recent.filter((m) => m.payload.kind === 'event.poll' || m.payload.kind === 'event.invite').length >= MAX_INVITES_PER_LINK_PER_DAY) {
    return { ok: false, reason: 'Too many invitations to that family today. Try again tomorrow.' };
  }
  const message: KinMessage = {
    id: deps.id(), linkId: link.id, fromFamilyId: input.fromFamilyId, toFamilyId: input.toFamilyId,
    idempotencyKey: input.idempotencyKey.slice(0, 200), sentAt: at.toISOString(), payload,
  };
  const stored = await deps.kin.insertMessage(message);
  return { ok: true, message, duplicate: !stored };
}
