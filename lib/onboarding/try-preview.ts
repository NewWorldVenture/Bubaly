// lib/onboarding/try-preview.ts — the homepage "Try Bubaly now" preview, carried
// across signup.
//
// A visitor pastes a school email or a note on the homepage, sees the events,
// to-dos and groceries Bubaly would make, and presses "Save these to my family".
// That stores the plan in the browser under TRY_PREVIEW_STORAGE_KEY and sends
// them to /signup?from=try. Once the new family finishes setup, the onboarding
// Done step reads it back and offers to add it, so the first useful thing in
// their account is something they already asked for instead of something they
// have to type again.
//
// Everything in localStorage is UNTRUSTED: any page script, extension or person
// at the keyboard can write that key. So this module is the one strict reader.
// It never throws, caps every length, drops kinds it does not know and anything
// older than a week, and the server action re-validates the items with the same
// schema before a single row is written (app/onboarding/try-preview-actions.ts).
//
// Pure and dependency-light on purpose: the Done step (a client component) and
// the server action both import it, so it must not reach `server-only` code or
// the message catalogues.
import { z } from 'zod';
import { dayKeyIn, isValidTimezone } from '@/lib/time/zoned';

/** The key the homepage preview writes. Versioned so a new shape gets a new key. */
export const TRY_PREVIEW_STORAGE_KEY = 'bubaly.tryPreview.v1';
/** The preview never proposes more than this many items. */
export const TRY_PREVIEW_MAX_ITEMS = 25;
/** A preview saved more than a week ago is stale: the dates in it have likely passed. */
export const TRY_PREVIEW_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const TRY_PREVIEW_MAX_TITLE = 200;
const MAX_QUANTITY = 40;
const MAX_REASON = 300;
/** Far above 25 honest items; a bigger blob is not read at all. */
const MAX_RAW_LENGTH = 64 * 1024;
/** A clock that runs a little fast must not hide a preview saved a moment ago. */
const FUTURE_SKEW_MS = 5 * 60 * 1000;

export type TryPreviewKind = 'event' | 'task' | 'grocery';

/**
 * A date (`2026-12-20`) or an instant with its zone (`2026-12-20T15:00:00Z`,
 * `…+01:00`). A zone-less wall time is refused: the preview ran in the
 * visitor's browser and its clock is not necessarily the family's.
 */
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function plausibleInstant(value: string): boolean {
  const match = INSTANT.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  if (year < 2000 || year > 2100) return false;
  return Number.isFinite(Date.parse(value));
}

const instantSchema = z.string().max(40).refine(plausibleInstant);

/** Control characters are never part of a title; a title is one trimmed line. */
function cleanLine(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const titleSchema = z.string().max(TRY_PREVIEW_MAX_TITLE * 2).transform(cleanLine)
  .pipe(z.string().min(1).max(TRY_PREVIEW_MAX_TITLE));

const itemSchema = z.object({
  kind: z.enum(['event', 'task', 'grocery']),
  title: titleSchema,
  startsAt: instantSchema.nullish(),
  allDay: z.boolean().nullish(),
  dueAt: instantSchema.nullish(),
  quantity: z.string().max(MAX_QUANTITY).transform(cleanLine).nullish(),
  needsParent: z.boolean().nullish(),
  reason: z.string().max(MAX_REASON).transform(cleanLine).nullish(),
});

export type TryPreviewItem = {
  kind: TryPreviewKind;
  title: string;
  startsAt?: string;
  allDay?: boolean;
  dueAt?: string;
  quantity?: string | null;
  needsParent?: boolean;
  reason?: string;
};

export type TryPreview = {
  savedAt: string;
  /** The visitor's browser zone when they ran the preview; UTC when it was missing or unusable. */
  timeZone: string;
  items: TryPreviewItem[];
};

const envelopeSchema = z.object({
  version: z.literal(1),
  savedAt: instantSchema,
  timeZone: z.string().max(64).nullish(),
  items: z.array(z.unknown()).max(TRY_PREVIEW_MAX_ITEMS),
});

/** One item, validated; null when it is malformed or of a kind this build does not know. */
function readItem(raw: unknown): TryPreviewItem | null {
  const parsed = itemSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { kind, title, startsAt, allDay, dueAt, quantity, needsParent, reason } = parsed.data;
  const item: TryPreviewItem = { kind, title };
  if (startsAt) item.startsAt = startsAt;
  if (allDay != null) item.allDay = allDay;
  if (dueAt) item.dueAt = dueAt;
  if (kind === 'grocery') item.quantity = quantity || null;
  if (needsParent != null) item.needsParent = needsParent;
  if (reason) item.reason = reason;
  return item;
}

/**
 * Read the stored preview. Returns null for anything that is not a fresh,
 * well-formed preview with at least one usable item — and never throws, because
 * a broken value in someone's browser must not take the Done step down.
 *
 * Individual items that fail validation (an unknown kind, a missing title) are
 * dropped and the rest kept; a payload that breaks the envelope (wrong version,
 * more than TRY_PREVIEW_MAX_ITEMS items, not JSON, too large) is ignored whole.
 */
export function readTryPreview(raw: string | null, now: Date): TryPreview | null {
  try {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_RAW_LENGTH) return null;
    let json: unknown;
    try { json = JSON.parse(raw); } catch { return null; }
    const envelope = envelopeSchema.safeParse(json);
    if (!envelope.success) return null;

    const savedMs = Date.parse(envelope.data.savedAt);
    const nowMs = now.getTime();
    if (!Number.isFinite(savedMs) || !Number.isFinite(nowMs)) return null;
    if (nowMs - savedMs > TRY_PREVIEW_MAX_AGE_MS || savedMs - nowMs > FUTURE_SKEW_MS) return null;

    const zone = envelope.data.timeZone?.trim();
    const timeZone = zone && isValidTimezone(zone) ? zone : 'UTC';
    const items = envelope.data.items.map(readItem).filter((item): item is TryPreviewItem => item !== null);
    if (items.length === 0) return null;
    return { savedAt: new Date(savedMs).toISOString(), timeZone, items };
  } catch {
    return null;
  }
}

/**
 * The server's reading of the items a client sent back: ALL of them must be
 * valid, between one and TRY_PREVIEW_MAX_ITEMS. Unlike `readTryPreview`, which
 * forgives a bad item in the browser, a request carrying one is refused whole —
 * the client already dropped those, so one arriving here was not sent by it.
 */
export function parseTryPreviewItems(raw: unknown): TryPreviewItem[] | null {
  try {
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > TRY_PREVIEW_MAX_ITEMS) return null;
    const items = raw.map(readItem);
    return items.every((item): item is TryPreviewItem => item !== null) ? items : null;
  } catch {
    return null;
  }
}

/**
 * Words that say money changes hands. The preview has no payment kind and this
 * carry-over never makes a payment, a bill or a wallet entry: an event that
 * talks about money ("Pay the $40 trip fee by Friday") becomes a to-do for the
 * parent to act on, so nothing reads as if it had already been paid.
 */
const MONEY = /[$€£¥]\s?\d|\d\s?(?:usd|eur|gbp|dollars?|euros?|pounds?)\b|\b(?:pay|pays|paying|payment|payments|fee|fees|invoice|deposit|tuition|owe|owed|refund)\b/i;

export function looksLikeMoney(text: string): boolean {
  return MONEY.test(text);
}

/** What one preview item becomes, in the terms the family's create paths take. */
export type TryPreviewCreate =
  | { kind: 'event'; title: string; startsAt: string; allDay: boolean }
  | { kind: 'task'; title: string; dueDate: string | null }
  | { kind: 'grocery'; name: string; quantity: string | null };

/**
 * The calendar day a preview date names. A bare date is that date. An instant
 * at exactly UTC midnight is read as a date label too — the convention the
 * calendar uses for all-day rows (lib/services/calendar) — and anything else is
 * the day it falls on in `timeZone`.
 */
export function previewDay(value: string, timeZone: string): string {
  if (DATE_ONLY.test(value)) return value;
  const instant = new Date(value);
  if (instant.getUTCHours() === 0 && instant.getUTCMinutes() === 0 && instant.getUTCSeconds() === 0
    && instant.getUTCMilliseconds() === 0) {
    return `${String(instant.getUTCFullYear()).padStart(4, '0')}-${String(instant.getUTCMonth() + 1).padStart(2, '0')}-${String(instant.getUTCDate()).padStart(2, '0')}`;
  }
  return dayKeyIn(instant, timeZone);
}

/**
 * Map one validated item to its create input. `timeZone` is the zone its dates
 * are read in for a DAY (an all-day event, a to-do's due date); a timed event
 * keeps its exact instant.
 *
 *  - grocery → a shopping-list item, its quantity kept as written;
 *  - task → a to-do, due on the day its `dueAt` (or `startsAt`) names;
 *  - event → a calendar event, unless it has no time or talks about money, in
 *    which case it is a to-do (see `looksLikeMoney`).
 *
 * `needsParent` changes nothing here: the family's own parent is the one adding
 * these, so they are plain entries of theirs.
 */
export function mapTryPreviewItem(item: TryPreviewItem, timeZone: string): TryPreviewCreate {
  if (item.kind === 'grocery') return { kind: 'grocery', name: item.title, quantity: item.quantity?.trim() || null };
  const when = item.kind === 'task' ? item.dueAt ?? item.startsAt : item.startsAt ?? item.dueAt;
  const dueDate = when ? previewDay(when, timeZone) : null;
  if (item.kind === 'task' || !item.startsAt || looksLikeMoney(item.title)) {
    return { kind: 'task', title: item.title, dueDate };
  }
  if (item.allDay) return { kind: 'event', title: item.title, startsAt: `${previewDay(item.startsAt, timeZone)}T00:00:00Z`, allDay: true };
  if (DATE_ONLY.test(item.startsAt)) return { kind: 'event', title: item.title, startsAt: `${item.startsAt}T00:00:00Z`, allDay: true };
  return { kind: 'event', title: item.title, startsAt: new Date(item.startsAt).toISOString(), allDay: false };
}

export function mapTryPreviewItems(items: TryPreviewItem[], timeZone: string): TryPreviewCreate[] {
  return items.map((item) => mapTryPreviewItem(item, timeZone));
}
