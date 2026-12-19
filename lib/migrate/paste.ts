// lib/migrate/paste.ts — "Paste anything": the switch-from-any-app sorter.
//
// Some family apps have no export at all (TimeTree says so in its own help;
// Skylight, Ohai, Nori and Maple document none we could find; Picniic has shut
// down). What a parent CAN always do is copy text out of the old app — a list,
// a week's schedule, a school email — and paste it here. This turns that text
// into a PROPOSAL: calendar events, to-dos and grocery items, which the parent
// reviews and ticks before anything is saved (app/(app)/dashboard/migrate/
// paste-actions.ts re-validates every item and writes through the family's
// own services).
//
// Rules this file keeps, because a wrong guess here becomes a wrong row on a
// family's calendar:
//
//   * It never invents a date. An item becomes an event only when the text
//     names its day — a relative day ("tomorrow", "Friday", "in 3 days", read by
//     lib/capture/parse.ts against the FAMILY's clock), a month-name date
//     ("Dec 21", "21 December 2026") or an ISO date ("2026-12-21"). A
//     numeric date like "12/1" reads as 12 January in most of the world and
//     1 December in the US, so it is never guessed: the line becomes a to-do
//     flagged `needsDate`, and the preview asks the parent for the day.
//   * A month-name date with no year is the next one on the family's calendar
//     (a recent day — up to 30 days back — stays this year, so last week's
//     schedule pasted late is not pushed a year out). `yearGuessed` marks it,
//     so the preview can show the full date to be checked.
//   * A line about money ("Pay the trip fee by Friday") is a to-do, never an
//     event, so nothing on the calendar reads as if it had been paid.
//   * Pure and deterministic: `now` and the zone are passed in, nothing reads
//     the runtime's clock or zone, and the browser preview and the tests run
//     the same code.
import {
  parseDueDateInZone, parseEventInZone, parseGroceryItem, splitItems, suggestKind,
} from '@/lib/capture/parse';
import { detectIntent } from '@/lib/intent/detect';
import { normalizeName } from '@/lib/groceries/normalize-name';
import { dayKeyIn, daysInMonth, instantForLocalTime, isValidTimezone, localPartsAt } from '@/lib/time/zoned';

export type PastedKind = 'event' | 'task' | 'grocery';

export type PastedItem = {
  /** Stable within one sort: `p<n>` in the order the items were found. */
  id: string;
  kind: PastedKind;
  title: string;
  /** Event only. A timed event's exact instant (ISO, UTC). */
  startsAt?: string;
  /** Event only. True for a day with no clock time; `day` then names it. */
  allDay?: boolean;
  /** Event (all-day) or to-do: the family's calendar day, `YYYY-MM-DD`. */
  day?: string | null;
  /** Grocery only. As written ("2", "12 oz"), or null. */
  quantity?: string | null;
  /** The text holds a date this sorter will not guess (e.g. "12/1"): ask the parent. */
  needsDate?: boolean;
  /** A month-name date with no year: the year was inferred, show it to be checked. */
  yearGuessed?: boolean;
  /**
   * Whether the preview starts with this ticked. False for lines that are
   * probably not something to save: long prose, a ticked-off checklist line,
   * anything after an email's sign-off ("Thanks,") — that is a signature.
   */
  confident: boolean;
  /** A goal Bubaly has a planner for ("plan meals"), from lib/intent/detect. */
  intentHref?: string;
  /** The line it came from, trimmed — shown under an item the parent may want to check. */
  line: string;
};

/** Longest paste read. Far above a month of family schedule. */
export const PASTE_MAX_CHARS = 20_000;
/** Most items one paste proposes. */
export const PASTE_MAX_ITEMS = 150;
export const PASTE_MAX_TITLE = 200;

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH_WORD = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAY_PREFIX = '(?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|urday)?,?\\s+)?';

/** "Dec 21", "December 21st, 2026", "Fri, Dec 19". */
const MONTH_DAY = new RegExp(`\\b${WEEKDAY_PREFIX}${MONTH_WORD}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`, 'i');
/** "21 Dec", "21st December 2026". */
const DAY_MONTH = new RegExp(`\\b${WEEKDAY_PREFIX}(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_WORD}\\b\\.?(?:,?\\s+(\\d{4})\\b)?`, 'i');
/** "2026-12-21". */
const ISO_DAY = /\b(\d{4})-(\d{2})-(\d{2})\b/;
/** A date this sorter refuses to guess: "12/1", "1.12.", "12-01" without a year first, "the 21st". */
const AMBIGUOUS_DATE = /\b\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?\b|\b\d{1,2}-\d{1,2}(?:-\d{2,4})?\b|\bthe\s+\d{1,2}(?:st|nd|rd|th)\b/i;

const MONEY = /[$€£¥]\s?\d|\d\s?(?:usd|eur|gbp|dollars?|euros?|pounds?)\b|\b(?:pay|pays|paying|payment|payments|fee|fees|invoice|deposit|tuition|owe|owed|refund)\b/i;

/** A line that starts like a to-do: something to DO by a day, not somewhere to BE at it. */
const TODO_VERB = /^(?:pay|sign|return|send|bring|submit|fill(?:\s+(?:in|out))?|renew|book|call|email|e-mail|text|order|buy|pick\s+up|drop\s+off|remember|remind|register|rsvp|finish|clean|pack|wash|feed|walk|take\s+out|tidy|vacuum|empty|fix|check|ask|tell|print|schedule|cancel|reply|write|read|practi[cs]e|study|make|prepare|prep)\b/i;
const DEADLINE_WORD = /\b(?:due|deadline|by|before|no later than)\b/i;

const HEADER_GROCERY = /^(?:groceries|grocery(?:\s+list)?|shopping(?:\s+list)?|to\s+buy|supermarket|store)\s*:?\s*/i;
const HEADER_TASK = /^(?:to[\s-]?dos?|tasks?|chores?|reminders?|jobs)\s*:?\s*/i;
const HEADER_EVENT = /^(?:calendar|schedule|events?|dates?|upcoming|this\s+week|next\s+week)\s*:?\s*/i;

/** The end of a message: what follows is a signature, so nothing after it starts ticked. */
const SIGN_OFF = /^(?:thanks?|thank\s+you|many\s+thanks|best|regards|kind\s+regards|best\s+wishes|cheers|sincerely|warmly|love|xx+|sent\s+from\s+my)\b.{0,40}$/i;

/** Greetings, sign-offs and email chrome: never an item. */
const CHROME = /^(?:hi|hello|hey|dear|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|many\s+thanks|best|regards|kind\s+regards|best\s+wishes|cheers|sincerely|warmly|love|xx+|sent\s+from\s+my|from:|to:|cc:|subject:|date:|sent:|on\s+.+\s+wrote:)\b.{0,40}$/i;

/** Leading list chrome: bullets, numbers, checkboxes. */
const BULLET = /^\s*(?:[-*•·▪◦‣–—>]+|\d{1,3}[.)]|\(?[a-z]\)|\[\s?[xX✓✔]?\s?\]|[☐☑☒✓✔✗✘□■])\s*/;
const DONE_MARK = /^\s*(?:[-*•]\s*)?(?:\[\s?[xX✓✔]\s?\]|[☑☒✓✔])\s*/;

type Context = 'grocery' | 'task' | 'event' | null;

function clean(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function tidyTitle(value: string): string {
  const out = clean(value)
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\b(?:on|at|by|due|for)\s*$/i, '')
    .replace(/[\s,;:–—-]+$/g, '')
    .trim();
  return out.length > PASTE_MAX_TITLE ? `${out.slice(0, PASTE_MAX_TITLE - 1).trimEnd()}…` : out;
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;

type ExplicitDate = { year: number; month: number; day: number; match: string; yearGuessed: boolean };

/**
 * A month-name or ISO date in the text, read against the family's today.
 * Null when there is none, or when it names a day that does not exist
 * ("Feb 30"), which is a typo to ask about rather than a day to move.
 */
function explicitDate(text: string, today: { year: number; month: number; day: number }): ExplicitDate | null {
  const iso = ISO_DAY.exec(text);
  if (iso) {
    const [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
    return { year, month, day, match: iso[0], yearGuessed: false };
  }
  let month = 0; let day = 0; let year: number | null = null; let match = '';
  const md = MONTH_DAY.exec(text);
  const dm = md ? null : DAY_MONTH.exec(text);
  if (md) {
    month = MONTHS[md[1].toLowerCase().replace(/\.$/, '')] ?? 0;
    day = Number(md[2]);
    year = md[3] ? Number(md[3]) : null;
    match = md[0];
  } else if (dm) {
    day = Number(dm[1]);
    month = MONTHS[dm[2].toLowerCase().replace(/\.$/, '')] ?? 0;
    year = dm[3] ? Number(dm[3]) : null;
    match = dm[0];
  } else {
    return null;
  }
  if (!month || day < 1) return null;
  if (year !== null) {
    if (day > daysInMonth(year, month)) return null;
    return { year, month, day, match, yearGuessed: false };
  }
  // No year: this year's, unless that day is more than 30 days gone — then next year's.
  let guess = today.year;
  const thisYears = Date.UTC(guess, month - 1, Math.min(day, daysInMonth(guess, month)));
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  if (todayUtc - thisYears > 30 * 24 * 60 * 60 * 1000) guess += 1;
  if (day > daysInMonth(guess, month)) return null;
  return { year: guess, month, day, match, yearGuessed: true };
}

function removePhrase(text: string, phrase: string): string {
  return text.replace(phrase, ' ').replace(/\s{2,}/g, ' ').trim();
}

/**
 * The clock time a line names (as minutes after midnight), using the capture
 * parser's reading so "3pm", "15:30" and "noon" mean what they mean in Quick
 * Capture. The title with the time removed comes back with it.
 */
function clockIn(text: string, now: Date, timeZone: string): { minutes: number; title: string } | null {
  const parsed = parseEventInZone(text, now, timeZone);
  if (!parsed.matched || parsed.allDay) return null;
  // A day word the capture parser also read ("tomorrow at 3pm") would move the
  // day; callers only ask after the day is settled, so take the clock alone.
  const wall = localPartsAt(parsed.startsAt, timeZone);
  return { minutes: wall.hour * 60 + wall.minute, title: parsed.title };
}

/** The instant for a family wall-clock time; a time the zone skips moves to the first minute that exists. */
function instantAt(year: number, month: number, day: number, minutes: number, timeZone: string): string | null {
  return instantForLocalTime(year, month, day, minutes, timeZone)?.toISOString() ?? null;
}

type Sorted = Omit<PastedItem, 'id'>;

function sortLine(raw: string, context: Context, now: Date, timeZone: string, signedOff: boolean): Sorted[] {
  const done = DONE_MARK.test(raw) || signedOff;
  let line = raw;
  // Strip nested bullets ("- [ ] milk").
  for (let i = 0; i < 3 && BULLET.test(line); i += 1) line = line.replace(BULLET, '');
  line = clean(line);
  if (!line || !/\p{L}/u.test(line) || CHROME.test(line)) return [];

  const confidentBase = !done;
  const original = clean(raw);

  // ── Groceries ──
  const shopping = context === 'grocery' || (suggestKind(line, now) === 'shopping' && !parseEventInZone(line, now, timeZone).matched && !explicitDate(line, localPartsAt(now, timeZone)));
  if (shopping) {
    const listText = context === 'grocery' ? line : line.replace(/^(?:buy|purchase|grab|get|pick\s*up)\b[:\s]*/i, '').replace(/\b(?:from|at)\s+the\s+(?:store|shop|supermarket)\b/i, '');
    return splitItems(listText).map((part) => {
      const { name, quantity } = parseGroceryItem(part);
      return { kind: 'grocery' as const, title: tidyTitle(name), quantity, confident: confidentBase, line: original };
    }).filter((item) => item.title.length > 0);
  }

  const todayParts = localPartsAt(now, timeZone);
  const intent = detectIntent(line);
  const money = MONEY.test(line);
  const prose = line.length > 120;

  // ── An explicit (month-name / ISO) date ──
  const explicit = explicitDate(line, todayParts);
  if (explicit) {
    const rest = removePhrase(line, explicit.match);
    const clock = clockIn(rest, now, timeZone);
    const day = ymd(explicit.year, explicit.month, explicit.day);
    const asTask = context === 'task' || money || (!clock && (TODO_VERB.test(rest) || DEADLINE_WORD.test(line)));
    if (asTask) {
      const title = tidyTitle(clock ? clock.title : rest) || tidyTitle(line);
      return [{ kind: 'task', title, day, yearGuessed: explicit.yearGuessed || undefined, confident: confidentBase && !prose, line: original }];
    }
    const startsAt = clock ? instantAt(explicit.year, explicit.month, explicit.day, clock.minutes, timeZone) : null;
    if (clock && startsAt) {
      return [{
        kind: 'event', title: tidyTitle(clock.title) || tidyTitle(rest), startsAt,
        allDay: false, day, yearGuessed: explicit.yearGuessed || undefined, confident: confidentBase && !prose, line: original,
      }];
    }
    return [{
      kind: 'event', title: tidyTitle(rest) || tidyTitle(line), allDay: true, day,
      yearGuessed: explicit.yearGuessed || undefined, confident: confidentBase && !prose, line: original,
    }];
  }

  // ── A relative day / clock time the capture parser reads ──
  const event = parseEventInZone(line, now, timeZone);
  const due = parseDueDateInZone(line, now, timeZone);
  if (event.matched) {
    const hasClock = !event.allDay;
    const asTask = context === 'task' || money || (!hasClock && (TODO_VERB.test(line) || DEADLINE_WORD.test(line)));
    if (asTask) {
      return [{
        kind: 'task', title: tidyTitle(due.title) || tidyTitle(line), day: due.dueDate,
        confident: confidentBase && !prose, line: original, ...(intent ? { intentHref: intent.href } : {}),
      }];
    }
    // A clock time with no day word ("Swim 5pm") is a time without a day: the
    // capture parser would place it today or tomorrow, which is a guess about
    // a schedule copied from another app. Ask instead.
    if (hasClock && !due.dueDate) {
      return [{ kind: 'task', title: tidyTitle(event.title) || tidyTitle(line), day: null, needsDate: true, confident: confidentBase && !prose, line: original }];
    }
    const day = dayKeyIn(event.startsAt, timeZone);
    // "Bins out tonight": the capture parser places "tonight" at 7 pm, which
    // is a time the text never gave. Without a clock time it is the day alone.
    if (hasClock && /\btonight\b/i.test(line) && !parseEventInZone(line.replace(/\btonight\b/i, ' '), now, timeZone).matched) {
      return [{ kind: 'event', title: tidyTitle(event.title) || tidyTitle(line), allDay: true, day, confident: confidentBase && !prose, line: original }];
    }
    return [{
      kind: 'event', title: tidyTitle(event.title) || tidyTitle(line),
      ...(event.allDay ? { allDay: true, day } : { allDay: false, startsAt: event.startsAt.toISOString(), day }),
      confident: confidentBase && !prose, line: original,
    }];
  }

  // ── No readable day ──
  // A numeric date, or a named one that does not exist ("Feb 30"): ask, never move it.
  const needsDate = (AMBIGUOUS_DATE.test(line) || MONTH_DAY.test(line) || DAY_MONTH.test(line) || ISO_DAY.test(line)) || undefined;
  return [{
    kind: 'task', title: tidyTitle(line), day: null, needsDate,
    confident: confidentBase && !prose, line: original, ...(intent ? { intentHref: intent.href } : {}),
  }];
}

function dedupeKey(item: Sorted): string {
  const name = item.kind === 'grocery' ? normalizeName(item.title) : item.title.toLowerCase();
  return [item.kind, name, item.startsAt ?? '', item.day ?? ''].join('\u001f');
}

/**
 * Sort pasted text into proposed events, to-dos and grocery items.
 *
 * `now` and `timeZone` are the family's: "Friday" is the family's Friday, and
 * "3pm" is 3 pm on the family's clock wherever the parent's phone is. An
 * unusable zone falls back to UTC rather than to the runtime's.
 *
 * Section headers steer the lines under them until the next header:
 * "Groceries:" / "Shopping list:" make each line (and each comma-separated
 * part) a grocery item, "To do:" / "Chores:" make each a to-do, and an inline
 * "Groceries: milk, eggs" is read the same way. The same item twice in one
 * paste comes back once.
 */
export function sortPastedText(text: string, now: Date, timeZone: string | null | undefined): PastedItem[] {
  const zone = timeZone && isValidTimezone(timeZone) ? timeZone : 'UTC';
  const input = (text ?? '').slice(0, PASTE_MAX_CHARS);
  const out: PastedItem[] = [];
  const seen = new Set<string>();
  let context: Context = null;
  let signedOff = false;

  for (const rawLine of input.split(/\r\n|\r|\n/)) {
    if (out.length >= PASTE_MAX_ITEMS) break;
    let line = rawLine;
    // A blank line ends a section: "Groceries:" steers the list under it, not the rest of the email.
    if (!clean(line)) { context = null; continue; }
    if (SIGN_OFF.test(clean(line.replace(BULLET, '')))) { signedOff = true; continue; }

    const bare = clean(line.replace(BULLET, '')).replace(/^#+\s*/, '');
    const header = HEADER_GROCERY.exec(bare) ? 'grocery' : HEADER_TASK.exec(bare) ? 'task' : HEADER_EVENT.exec(bare) ? 'event' : null;
    if (header) {
      const pattern = header === 'grocery' ? HEADER_GROCERY : header === 'task' ? HEADER_TASK : HEADER_EVENT;
      const rest = bare.replace(pattern, '');
      // "Groceries" alone, or "Groceries:" — a header. "Groceries: milk, eggs" — a header and its items.
      // A line that only STARTS with the word ("Schedule the dentist") is not a header.
      const isHeader = /:/.test(bare.slice(0, bare.length - rest.length)) || rest.length === 0;
      if (isHeader) {
        context = header;
        if (!rest) continue;
        line = rest;
      }
    }

    for (const item of sortLine(line, context, now, zone, signedOff)) {
      if (out.length >= PASTE_MAX_ITEMS) break;
      if (!item.title) continue;
      const key = dedupeKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id: `p${out.length}`, ...item });
    }
  }
  return out;
}

/** One kept item as the save action takes it. An event always names its day or its instant. */
export type PasteSaveItem =
  | { kind: 'event'; title: string; allDay: true; day: string }
  | { kind: 'event'; title: string; allDay: false; startsAt: string }
  | { kind: 'task'; title: string; day: string | null }
  | { kind: 'grocery'; title: string; quantity: string | null };

const SAVE_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * What a reviewed row is saved as, after the parent's changes: a kind they
 * switched, a title they edited, a day they picked for a line whose date was
 * not read. Null when it cannot be saved as it stands — an event with no day —
 * because the save never supplies a day the parent did not see.
 *
 * A picked day wins over the sorted one and makes an event all-day (the clock
 * time belonged to the day the text named, not to the one picked).
 */
export function pastedRowToSaveItem(
  row: Pick<PastedItem, 'kind' | 'title' | 'startsAt' | 'allDay' | 'day' | 'quantity'> & { pickedDay?: string },
): PasteSaveItem | null {
  const title = clean(row.title);
  if (!title) return null;
  const picked = row.pickedDay && SAVE_DAY.test(row.pickedDay) ? row.pickedDay : null;
  const day = picked ?? row.day ?? null;
  if (row.kind === 'grocery') return { kind: 'grocery', title, quantity: row.quantity ?? null };
  if (row.kind === 'task') return { kind: 'task', title, day };
  if (!picked && row.startsAt && row.allDay === false) return { kind: 'event', title, allDay: false, startsAt: row.startsAt };
  return day ? { kind: 'event', title, allDay: true, day } : null;
}
