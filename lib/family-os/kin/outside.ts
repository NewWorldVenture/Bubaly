// Linked families — guests who are not on Bubaly.
//
// A relative without a Bubaly family can still be invited to a shared event:
// the host family adds them by name and email or phone, a host manager approves
// the invite text, and the guest gets a one-person RSVP link. The link is the
// only key they hold, so:
//
//   - the token is 32 random bytes, shown once in the link and stored only as
//     its SHA-256 hash;
//   - it expires a day after the event ends (or 30 days after it was made,
//     whichever is sooner) and stops working if the event is cancelled;
//   - reading it shows only the event title, the host's label, the locked time,
//     the guest's own name and whether they answered. Never other guests,
//     addresses, sign-up lists or family ids;
//   - an unknown, expired or cancelled link all get the same answer, so a
//     guess learns nothing;
//   - answering touches that guest's RSVP and nothing else.
//
// Nothing here sends an email or a text. Approving in live mode marks the
// invite as queued for the contact-center work to send; in demo mode it is only
// recorded, and the message says so.

import { createHash, randomBytes } from 'node:crypto';
import { TenantMismatchError } from '../store';
import type { KinStore } from './store';
import type { OutsideGuest, RsvpResponse, SharedEvent } from './types';

export const RSVP_BASE_URL = 'https://bubaly.com/rsvp';
export const MAX_OUTSIDE_GUESTS_PER_EVENT = 30;
export const MAX_GUEST_NAME_LENGTH = 80;
export const MAX_RSVP_NOTE_LENGTH = 500;
export const MAX_RSVP_COUNT = 20;

const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN_TTL_CAP_MS = 30 * DAY_MS;
/** 32 bytes as unpadded base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** Deliberately narrow: ASCII local part and a dotted domain with a letter TLD. */
const EMAIL_PATTERN = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;
const E164_PATTERN = /^\+[1-9][0-9]{7,14}$/;
// C0, DEL and C1 controls, plus bidi overrides that can disguise text.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
// eslint-disable-next-line no-control-regex
const HAS_CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

/** The one answer every unusable link gets, whatever the reason. */
export const LINK_NOT_USABLE = 'This invite link is not valid or has expired.';

// ── tokens ───────────────────────────────────────────────────────────────────

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function mintRsvpToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

// ── helpers ──────────────────────────────────────────────────────────────────

type Refusal = { ok: false; reason: string };
const refuse = (reason: string): Refusal => ({ ok: false, reason });

function normalizeAddress(channel: OutsideGuest['channel'], raw: string): string | null {
  if (typeof raw !== 'string') return null;
  if (channel === 'email') {
    const email = raw.trim().toLowerCase();
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) return null;
    return email;
  }
  const phone = raw.trim().replace(/[\s().-]/g, '');
  return E164_PATTERN.test(phone) ? phone : null;
}

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function formatSlotTime(startsAt: string, endsAt: string, tz: string): string {
  const startMs = Date.parse(startsAt);
  const endMs = Date.parse(endsAt);
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz }).format(startMs);
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
  return `${day}, ${time.format(startMs)} to ${time.format(endMs)}`;
}

async function loadHostEvent(store: KinStore, hostFamilyId: string, eventId: string): Promise<SharedEvent | null> {
  try {
    return await store.getSharedEvent(hostFamilyId, eventId);
  } catch (error) {
    if (error instanceof TenantMismatchError) return null;
    throw error;
  }
}

function cleanNote(raw: unknown): string | null {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/\r\n|[\r\n\t]/g, ' ').replace(CONTROL_CHARS, '').trim();
  return cleaned.length > MAX_RSVP_NOTE_LENGTH ? null : cleaned;
}

function validCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_RSVP_COUNT;
}

/** Finds the event and guest a token opens, or null for any link that should not work right now. */
async function resolveToken(store: KinStore, token: unknown, now: Date): Promise<{ event: SharedEvent; guest: OutsideGuest } | null> {
  const text = typeof token === 'string' ? token : '';
  // Hash even a malformed token, so every path does the same work up front.
  const tokenHash = hashToken(text);
  if (!TOKEN_PATTERN.test(text)) return null;
  const event = await store.findEventByOutsideTokenHash(tokenHash);
  if (!event) return null;
  const guest = event.outsideGuests.find((g) => g.tokenHash === tokenHash);
  if (!guest) return null;
  if (guest.delivery === 'draft') return null; // not approved yet: the link has not gone anywhere
  if (event.state === 'cancelled' || event.state === 'done' || !event.chosenSlot) return null;
  if (now.getTime() >= Date.parse(guest.tokenExpiresAt)) return null;
  return { event, guest };
}

// ── adding a guest ───────────────────────────────────────────────────────────

export type AddOutsideGuestInput = {
  hostFamilyId: string;
  eventId: string;
  /** The guest's name as the host family writes it. Used in the invite text. */
  name: string;
  channel: OutsideGuest['channel'];
  address: string;
  /** How the host family signs the invite: "the Rivera family". */
  hostName: string;
  /** Time zone the time in the invite text is written in. */
  tz: string;
  now: Date;
  id: string;
};

export type AddOutsideGuestResult =
  | { ok: true; guest: OutsideGuest; token: string; link: string; draft: string }
  | Refusal;

export async function addOutsideGuest(store: KinStore, input: AddOutsideGuestInput): Promise<AddOutsideGuestResult> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > MAX_GUEST_NAME_LENGTH || HAS_CONTROL_CHARS.test(name)) {
    return refuse(`Give the guest a name of 1 to ${MAX_GUEST_NAME_LENGTH} characters.`);
  }
  const hostName = typeof input.hostName === 'string' ? input.hostName.trim() : '';
  if (!hostName || hostName.length > MAX_GUEST_NAME_LENGTH || HAS_CONTROL_CHARS.test(hostName)) {
    return refuse('The host family needs a name for the invite.');
  }
  if (input.channel !== 'email' && input.channel !== 'sms') return refuse('Invites go by email or text.');
  const address = normalizeAddress(input.channel, input.address);
  if (!address) {
    return refuse(input.channel === 'email'
      ? 'That email address does not look right.'
      : 'Give the phone number in international form, like +15551234567.');
  }
  if (!validTimeZone(input.tz)) return refuse('Unknown time zone.');

  const event = await loadHostEvent(store, input.hostFamilyId, input.eventId);
  if (!event) return refuse('That event was not found.');
  if (event.state === 'cancelled' || event.state === 'done') return refuse('That event is no longer open for invites.');
  if (!event.chosenSlot) return refuse('Pick the time first: the invite link carries the locked time.');

  const nowMs = input.now.getTime();
  const endMs = Date.parse(event.chosenSlot.endsAt);
  if (!Number.isFinite(endMs) || endMs <= nowMs) return refuse('That event has already ended.');
  if (event.outsideGuests.length >= MAX_OUTSIDE_GUESTS_PER_EVENT) {
    return refuse(`An event can have at most ${MAX_OUTSIDE_GUESTS_PER_EVENT} guests invited by link.`);
  }
  if (event.outsideGuests.some((g) => g.channel === input.channel && g.address === address)) {
    return refuse('That guest is already invited to this event.');
  }
  if (event.outsideGuests.some((g) => g.id === input.id)) return refuse('Duplicate guest id.');

  const { token, tokenHash } = mintRsvpToken();
  const expiresMs = Math.min(endMs + DAY_MS, nowMs + TOKEN_TTL_CAP_MS);
  const guest: OutsideGuest = {
    id: input.id,
    name,
    channel: input.channel,
    address,
    tokenHash,
    tokenExpiresAt: new Date(expiresMs).toISOString(),
    rsvp: null,
    delivery: 'draft',
  };
  event.outsideGuests.push(guest);
  await store.saveSharedEvent(event);

  const link = `${RSVP_BASE_URL}/${token}`;
  const when = formatSlotTime(event.chosenSlot.startsAt, event.chosenSlot.endsAt, input.tz);
  const draft = [
    `Hi ${name},`,
    '',
    `${hostName.charAt(0).toUpperCase()}${hostName.slice(1)} would love for you to come to ${event.title} on ${when}.`,
    '',
    `Let us know if you can make it here: ${link}`,
    '',
    'You can answer without making an account.',
  ].join('\n');

  return { ok: true, guest, token, link, draft };
}

// ── approving the invite ─────────────────────────────────────────────────────

export type ApproveOutsideInviteInput = {
  hostFamilyId: string;
  eventId: string;
  guestId: string;
  approvedByMemberId: string;
  /** The host family's managers (parents/guardians who may approve). */
  managerIds: string[];
  mode: 'demo' | 'live';
  /** Defaults to the current time; used to refuse an invite whose link has already expired. */
  now?: Date;
};

export type ApproveOutsideInviteResult = { ok: true; guest: OutsideGuest; message: string } | Refusal;

export async function approveOutsideInvite(store: KinStore, input: ApproveOutsideInviteInput): Promise<ApproveOutsideInviteResult> {
  if (!input.managerIds.includes(input.approvedByMemberId)) {
    return refuse('Only a parent or guardian who manages the family can approve an invite.');
  }
  const event = await loadHostEvent(store, input.hostFamilyId, input.eventId);
  if (!event) return refuse('That event was not found.');
  const guest = event.outsideGuests.find((g) => g.id === input.guestId);
  if (!guest) return refuse('That guest was not found on this event.');
  if (event.state === 'cancelled' || event.state === 'done') return refuse('That event is no longer open for invites.');
  const now = input.now ?? new Date();
  if (now.getTime() >= Date.parse(guest.tokenExpiresAt)) return refuse('This invite link has expired. Add the guest again for a new one.');

  const via = guest.channel === 'email' ? 'email' : 'text';
  if (guest.delivery !== 'draft') {
    const already = guest.delivery === 'demo_recorded'
      ? `The invite to ${guest.name} was already recorded in demo mode. No email or text went out.`
      : guest.delivery === 'sent'
        ? `The invite to ${guest.name} was already sent by ${via}.`
        : `The invite to ${guest.name} is already approved and waiting to be sent by ${via}. It has not gone out yet.`;
    return { ok: true, guest, message: already };
  }

  guest.delivery = input.mode === 'demo' ? 'demo_recorded' : 'approved';
  await store.saveSharedEvent(event);
  const message = input.mode === 'demo'
    ? `Demo mode: the invite to ${guest.name} is recorded, but no email or text went out.`
    : `Approved. The invite to ${guest.name} is queued to be sent by ${via}. It has not gone out yet.`;
  return { ok: true, guest, message };
}

// ── the guest's side ─────────────────────────────────────────────────────────

export type OutsideInviteView = {
  title: string;
  hostLabel: string;
  slot: { startsAt: string; endsAt: string; label: string };
  guestName: string;
  answered: boolean;
};

export type ReadInviteResult = ({ ok: true } & OutsideInviteView) | Refusal;

/**
 * What an outside guest sees when they open their link. The host is named by
 * the event's `hostName`, or by `resolveHostLabel` when the caller passes one.
 */
export async function readInviteByToken(
  store: KinStore,
  token: string,
  now: Date,
  resolveHostLabel?: (hostFamilyId: string) => Promise<string | null> | string | null,
): Promise<ReadInviteResult> {
  const found = await resolveToken(store, token, now);
  if (!found) return refuse(LINK_NOT_USABLE);
  const { event, guest } = found;
  const slot = event.chosenSlot!;
  const label = resolveHostLabel ? await resolveHostLabel(event.hostFamilyId) : event.hostName;
  return {
    ok: true,
    title: event.title,
    hostLabel: label && label.trim() ? label.trim() : 'Your host',
    slot: { startsAt: slot.startsAt, endsAt: slot.endsAt, label: slot.label },
    guestName: guest.name,
    answered: guest.rsvp !== null,
  };
}

export type RsvpByTokenInput = {
  token: string;
  answer: RsvpResponse['answer'];
  adults: number;
  kids: number;
  note?: string;
  now: Date;
};

export type RsvpByTokenResult = { ok: true; message: string } | Refusal;

export async function rsvpByToken(store: KinStore, input: RsvpByTokenInput): Promise<RsvpByTokenResult> {
  if (input.answer !== 'yes' && input.answer !== 'no' && input.answer !== 'maybe') return refuse('Answer yes, no or maybe.');
  if (!validCount(input.adults) || !validCount(input.kids)) {
    return refuse(`Adults and kids must each be a whole number from 0 to ${MAX_RSVP_COUNT}.`);
  }
  const note = cleanNote(input.note);
  if (note === null) return refuse(`Keep the note to ${MAX_RSVP_NOTE_LENGTH} characters.`);
  const coming = input.answer === 'no' ? { adults: 0, kids: 0 } : { adults: input.adults, kids: input.kids };
  if (input.answer === 'yes' && coming.adults + coming.kids < 1) return refuse('Say how many people are coming.');

  const found = await resolveToken(store, input.token, input.now);
  if (!found) return refuse(LINK_NOT_USABLE);
  const { event, guest } = found;

  const updating = guest.rsvp !== null;
  guest.rsvp = { answer: input.answer, adults: coming.adults, kids: coming.kids, names: [], note };
  await store.saveSharedEvent(event);

  const said = input.answer === 'yes' ? "you're coming" : input.answer === 'no' ? "you can't make it" : 'you might come';
  return {
    ok: true,
    message: updating
      ? `Your answer is updated: ${said}. Thanks for letting us know.`
      : `Thanks! Your answer is saved: ${said}.`,
  };
}

// ── calendar file ────────────────────────────────────────────────────────────

export type IcsInput = {
  uid: string;
  title: string;
  startsAt: string;
  endsAt: string;
  description?: string;
  /** DTSTAMP. Defaults to the current time. */
  now?: Date;
};

function icsUtc(iso: string | Date): string {
  const ms = iso instanceof Date ? iso.getTime() : Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error('Invalid date for calendar file.');
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
}

function icsText(value: string): string {
  return value
    .replace(/\r\n|\r/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '') // eslint-disable-line no-control-regex
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

/** Folds one content line to 75 octets per physical line, never splitting a UTF-8 character. */
export function foldIcsLine(line: string): string {
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;
  for (const char of line) {
    const bytes = Buffer.byteLength(char, 'utf8');
    if (currentBytes + bytes > limit) {
      parts.push(current);
      current = '';
      currentBytes = 0;
      limit = 74; // continuation lines start with a space, which counts toward the 75
    }
    current += char;
    currentBytes += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** An RFC 5545 calendar with one event, so an outside guest can add it to their own calendar. */
export function icsForEvent(input: IcsInput): string {
  const start = icsUtc(input.startsAt);
  const end = icsUtc(input.endsAt);
  if (Date.parse(input.endsAt) <= Date.parse(input.startsAt)) throw new Error('An event must end after it starts.');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Bubaly//Linked families//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${icsText(input.uid)}`,
    `DTSTAMP:${icsUtc(input.now ?? new Date())}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${icsText(input.title)}`,
  ];
  if (input.description && input.description.trim()) lines.push(`DESCRIPTION:${icsText(input.description)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
