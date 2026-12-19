// lib/marketing/try-bubaly.ts — the "Try Bubaly now" preview on the homepage.
//
// A visitor pastes a quick family ask or a school email and sees what Bubaly
// would do with it before they sign up. Every rival in the category makes a
// family create an account before anything works, and the most common
// complaint about family AI is that it silently drops things — an email with no
// date is ignored and nobody is told. So this planner is built around two
// promises the homepage already makes:
//
//   1. Nothing is dropped silently. A sentence that sounds like an event but
//      has no date becomes a QUESTION back to the visitor; a line with nothing
//      to do is listed as read; a cap that cuts the input says so.
//   2. Money, health, documents and safety wait for a parent. The item is
//      still shown, flagged with the reason, never quietly acted on.
//
// Pure and deterministic: no network, no model, `now` and the zone are
// injected. Date reading reuses lib/capture/parse.ts (the same parser Quick
// Capture uses), so the preview answers the way the product does. The parser
// reads English; the UI says so to readers in other languages.
//
// It never invents a date. A clock time with no day is a question, not
// "today". A date that has just passed is a question, not next year.
import { parseDueDateInZone, parseEventInZone, parseGroceryItem } from '@/lib/capture/parse';
import { instantForLocalTime, isValidTimezone, localPartsAt } from '@/lib/time/zoned';

/** The longest paste the preview reads. Anything after is reported, not lost. */
export const TRY_INPUT_LIMIT = 4000;
/** The most items one preview proposes (and one saved preview carries). */
export const TRY_ITEM_LIMIT = 25;
/** Where the plan waits in the browser between the homepage and onboarding. */
export const TRY_PREVIEW_STORAGE_KEY = 'bubaly.tryPreview.v1';

export type PlanItemKind = 'event' | 'task' | 'grocery';
/** Why an item waits for a parent. Stored as-is in the saved preview's `reason`. */
export type NeedsParentReason = 'money' | 'health' | 'documents' | 'safety';
export type PlanChange = 'moved' | 'cancelled';
/** A reading the planner made that the visitor should be able to check. */
export type PlanAssumption =
  /** "4:30" with no am/pm, read as the more likely half of the day. */
  | { kind: 'timeOfDay'; raw: string }
  /** "3/4" read month-first. */
  | { kind: 'monthFirst'; raw: string }
  /** "every Tuesday": only the next one is shown. */
  | { kind: 'nextOnly' };

export type PlanItem = {
  id: string;
  kind: PlanItemKind;
  title: string;
  /** Events: the start, as an ISO instant. All-day events start at local midnight. */
  startsAt?: string;
  /** Tasks: when it is due, as an ISO instant (local midnight when only a day was given). */
  dueAt?: string;
  allDay?: boolean;
  /** Groceries: "2", "12 oz", or null. */
  quantity?: string | null;
  needsParent: boolean;
  reason?: NeedsParentReason;
  change?: PlanChange;
  assumptions: PlanAssumption[];
  /** The sentence the item came from, so the visitor can see why. */
  source: string;
};

export type PlanQuestion =
  /** Sounds like an event or a time, but no day was given. */
  | { kind: 'noDate'; title: string; source: string }
  /** A date that has already passed this year. */
  | { kind: 'pastDate'; title: string; date: string; source: string }
  /** The paste was longer than TRY_INPUT_LIMIT. */
  | { kind: 'tooLong'; limit: number }
  /** More than TRY_ITEM_LIMIT things were found. */
  | { kind: 'tooMany'; limit: number }
  /** Text was given, and nothing in it could be turned into anything. */
  | { kind: 'nothingFound' };

export type TryPlan = {
  items: PlanItem[];
  questions: PlanQuestion[];
  /** Lines that were read and had nothing to act on (greetings, sign-offs, chatter). */
  notes: string[];
};

// ── Sample inputs ────────────────────────────────────────────────────────────
//
// Sample INPUT for an English parser, not interface copy: translating them
// would hand the parser text it cannot read. Their chip labels are translated.
// Relative days only, so every example works on whatever day it is clicked.
export const TRY_EXAMPLES = {
  quick: "Soccer moved to 4:30 Thursday. We're out of milk and eggs. Remind Nate to return library books Friday.",
  school:
    'Hi families,\n' +
    'Our field trip to the science museum is next Friday at 8:45 am.\n' +
    'Please send the signed permission slip and the $12 fee by Wednesday.\n' +
    'Picture day is coming up, more details soon!\n' +
    'Thanks,\nMs. Rivera',
  week:
    "Monday: dentist appointment for Maya at 3:15pm.\n" +
    'Tuesday: piano lesson at 4.\n' +
    'Wednesday: early dismissal at 12:30.\n' +
    'Thursday: soccer practice 5:30-7.\n' +
    'Friday: pizza night. Need to buy pizza dough, mozzarella and basil.\n' +
    "Saturday: Leo's birthday party at 2pm.\n" +
    "Don't forget to wrap Leo's gift by Saturday.",
} as const;
export type TryExampleId = keyof typeof TRY_EXAMPLES;

// ── Splitting ────────────────────────────────────────────────────────────────

const ABBREVIATIONS = /\b(Mr|Mrs|Ms|Dr|St|Mt|Jr|Sr|vs|etc|approx|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|a\.m|p\.m|e\.g|i\.e)\./gi;
const DOT = '\u2024'; // one-dot leader, a stand-in that no sentence ends on

/** Lines, then sentences, with list bullets removed. */
export function splitSegments(text: string): string[] {
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/^\s*(?:[-*•·▪◦‣]|\d{1,2}[.)])\s+/, '').trim();
    if (!line) continue;
    const protectedLine = line.replace(ABBREVIATIONS, (m) => m.replace(/\./g, DOT));
    for (const part of protectedLine.split(/(?<=[.!?])\s+(?=["'“(]?[A-Za-z0-9$])/)) {
      const sentence = part.replaceAll(DOT, '.').trim();
      if (sentence) out.push(sentence);
    }
  }
  return out;
}

// ── Reading times and dates ──────────────────────────────────────────────────

/**
 * Which half of the day a bare hour most likely means for a family: school
 * mornings (7–11) and afternoon/evening activities (12–6). Always reported as
 * an assumption so the visitor can see it.
 */
function meridiemFor(hour: number): 'am' | 'pm' {
  return hour >= 7 && hour <= 11 ? 'am' : 'pm';
}

/**
 * Rewrite clock times the shared parser would misread, before it sees them:
 * "4:30" (which it reads as 04:30), "at 4", "4 o'clock", and the start of a
 * range ("5:30-7", "3-5pm"). Returns the rewritten text and what was assumed.
 */
function normalizeTimes(text: string): { text: string; assumptions: PlanAssumption[] } {
  const assumptions: PlanAssumption[] = [];
  let out = text;

  // Ranges: keep the start. "3-5pm" → "3pm", "5:30-7" → "5:30" (resolved below).
  out = out.replace(
    /(?<![\d/])\b(\d{1,2})(?::([0-5]\d))?\s*(?:-|–|—|to|until|till)\s*(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?\s*m\b\.?/gi,
    (_m, h1: string, m1: string | undefined, _h2: string, _m2: string | undefined, mer: string) =>
      `${h1}${m1 ? `:${m1}` : ''}${mer.toLowerCase()}m`,
  );
  out = out.replace(
    /(?<![\d/])\b(\d{1,2}):([0-5]\d)\s*(?:-|–|—|to|until|till)\s*\d{1,2}(?::[0-5]\d)?\b/gi,
    (_m, h1: string, m1: string) => `${h1}:${m1}`,
  );

  // "4:30" with no am/pm and an hour a family clock uses twice a day.
  out = out.replace(/(?<![\d/:])\b(\d{1,2}):([0-5]\d)\b(?!\s*[ap]\.?\s*m\b)/gi, (m, hs: string, ms: string) => {
    const h = Number(hs);
    if (h < 1 || h > 12) return m; // 0:15, 15:30 — already a 24-hour clock
    assumptions.push({ kind: 'timeOfDay', raw: m });
    return `${h}:${ms}${meridiemFor(h)}`;
  });

  // "at 4", "4 o'clock".
  out = out.replace(/\b(\d{1,2})\s*o'?clock\b/gi, (m, hs: string) => {
    const h = Number(hs);
    if (h < 1 || h > 12) return m;
    assumptions.push({ kind: 'timeOfDay', raw: m });
    return `${h}${meridiemFor(h)}`;
  });
  out = out.replace(
    /\bat\s+(\d{1,2})\b(?![:.]\d|\s*[ap]\.?\s*m\b|\s*(?:%|\/|years?|yrs?|months?|weeks?|days?|kids?|people|pm|am))/gi,
    (m, hs: string) => {
      const h = Number(hs);
      if (h < 1 || h > 12) return m;
      assumptions.push({ kind: 'timeOfDay', raw: m.replace(/^at\s+/i, '') });
      return `at ${h}${meridiemFor(h)}`;
    },
  );
  return { text: out, assumptions };
}

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5,
  june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9,
  october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};
const MONTH_NAMES = 'january|february|march|april|may|june|july|august|september|october|november|december|sept|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec';
const WEEKDAY_PREFIX = String.raw`(?:(?:sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday)?\.?,?\s+)?`;
const MONTH_DAY = new RegExp(String.raw`\b${WEEKDAY_PREFIX}(${MONTH_NAMES})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4})\b)?`, 'i');
const DAY_MONTH = new RegExp(String.raw`\b${WEEKDAY_PREFIX}(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(${MONTH_NAMES})\b\.?(?:,?\s+(\d{4})\b)?`, 'i');
const NUMERIC_DATE = new RegExp(String.raw`\b${WEEKDAY_PREFIX}(\d{1,2})/(\d{1,2})(?:/(\d{2}|\d{4}))?\b`, 'i');

type ExplicitDate = { year: number; month: number; day: number; match: string; yearGiven: boolean; assumption?: PlanAssumption };

function validDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** A written calendar date: "October 24", "Fri, Oct. 24th", "24 October 2027", "10/24". */
function findExplicitDate(text: string, todayYear: number): ExplicitDate | null {
  let m = text.match(MONTH_DAY);
  if (m) {
    const year = m[3] ? Number(m[3]) : todayYear;
    const month = MONTHS[m[1].toLowerCase()];
    const day = Number(m[2]);
    if (validDay(year, month, day)) return { year, month, day, match: m[0], yearGiven: Boolean(m[3]) };
  }
  m = text.match(DAY_MONTH);
  if (m) {
    const year = m[3] ? Number(m[3]) : todayYear;
    const month = MONTHS[m[2].toLowerCase()];
    const day = Number(m[1]);
    if (validDay(year, month, day)) return { year, month, day, match: m[0], yearGiven: Boolean(m[3]) };
  }
  m = text.match(NUMERIC_DATE);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    let year = todayYear;
    if (m[3]) year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    // Month first unless that is impossible; say so when both readings work.
    const [month, day] = a > 12 && b <= 12 ? [b, a] : [a, b];
    if (!validDay(year, month, day)) return null;
    const ambiguous = a <= 12 && b <= 12 && a !== b;
    return {
      year, month, day, match: m[0], yearGiven: Boolean(m[3]),
      assumption: ambiguous ? { kind: 'monthFirst', raw: `${m[1]}/${m[2]}` } : undefined,
    };
  }
  return null;
}

const dayNumber = (y: number, mo: number, d: number) => Date.UTC(y, mo - 1, d) / 86_400_000;

// ── Classifying a sentence ───────────────────────────────────────────────────

const GREETING = /^(?:hi|hello|hey|dear|greetings|good (?:morning|afternoon|evening))\b[^.!?]{0,60}[,:!]?$/i;
const SIGN_OFF = /^(?:thanks|thank you|many thanks|best|cheers|regards|kind regards|warmly|sincerely|love|xo+|see you|have a (?:great|good|nice)[^.]*)\b[^.!?]{0,40}[,.!]?$/i;
const PAST = /\b(?:yesterday|last (?:night|week|month|sunday|monday|tuesday|wednesday|thursday|friday|saturday))\b/i;

const MONEY = /(?:[$€£]\s?\d|\b\d+(?:[.,]\d{2})?\s?(?:dollars|usd|eur|euros?|gbp|pounds)\b|\b(?:fee|fees|pay|paying|payment|paid|cost|costs|deposit|tuition|invoice|donation|donate|venmo|zelle|paypal|refund|refunds|bills|money)\b)/i;
const DOCTOR_TITLE = /\bdr\.?\s+[a-z]/i;
const HEALTH = /\b(?:doctor|dentist|dental|orthodontist|pediatrician|paediatrician|medicine|medication|meds|prescription|refill|allerg(?:y|ies|ic)|vaccin\w*|immuni[sz]ation|flu shot|nurse|therap(?:y|ist)|inhaler|epi-?pen|clinic|hospital|fever|lice|checkup|check-up|sports physical|physical exam)\b/i;
const DOCUMENTS = /\b(?:passport|insurance|permission slip|consent form|waiver|forms?|signature|signed|sign(?!\s*-?\s*up)|birth certificate|visa|licen[cs]e|contract|lease|tax(?:es)?|report card)\b/i;
const SAFETY = /\b(?:emergency|lockdown|evacuat\w*|custody|authori[sz]ed (?:pick-?up|adult)|someone else (?:is )?picking|home alone|unsupervised|door code|gate code|alarm code)\b/i;

function needsParentReason(text: string): NeedsParentReason | undefined {
  if (MONEY.test(text)) return 'money';
  if (HEALTH.test(text) || DOCTOR_TITLE.test(text)) return 'health';
  if (DOCUMENTS.test(text)) return 'documents';
  if (SAFETY.test(text)) return 'safety';
  return undefined;
}

/** Imperative or reminder openings: this sentence asks for something to be done. */
const TASK_OPENING = /^(?:please\s+|pls\s+|also,?\s+|and\s+)?(?:remind|remember|don'?t forget|do not forget|make sure|need to|needs to|we need to|i need to|have to|has to|must|return|bring|send|pay|turn in|hand in|submit|pack|call|email|e-mail|text|book (?:a|an|the)\b|schedule (?:a|an|the)\b|order|renew|sign|fill (?:out|in)|complete|finish|rsvp|register|sign up|drop off|wrap|clean|wash|feed|walk|take out|mow|charge|label|print|buy (?:tickets|a gift|a present)|get (?:a gift|a present)|reply|respond|confirm)\b/i;
const TASK_ANYWHERE = /\b(?:is due|are due|due (?:on|by)?|deadline|no later than)\b/i;

/** Event nouns: a sentence about one of these is an event, or a question if it has no day. */
const EVENT_NOUN = /\b(?:practice|game|match|tournament|meet|recital|concert|rehearsal|lesson|class|appointment|appt|party|celebration|sleepover|play ?date|field trip|trip|picture day|photo day|spirit day|pajama day|bake sale|book fair|assembly|conference|open house|meeting|dismissal|early release|half day|no school|school closed|graduation|ceremony|show|performance|camp|tryouts?|dentist|doctor|checkup|check-up|visit|dinner|lunch|brunch|night|reunion|wedding|funeral|vacation|holiday|flight)\b/i;
const CHANGE_MOVED = /\b(?:moved|rescheduled|changed|pushed|switched|bumped)\b/i;
const CHANGE_CANCELLED = /\b(?:cancell?ed|called off|is off|are off)\b/i;
const RECURRING = /\b(?:every|each)\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|week|weekday|morning|evening|night)\b|\b(?:weekly|on (?:sundays|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays))\b/i;

// Groceries: an explicit list cue, or a shopping verb in front of known food.
const OUT_OF = /\b(?:we'?re|we are|we'?re all|i'?m|running|ran|are|is)\s+(?:all\s+)?out of\s+(.+)$/i;
const ADD_TO_LIST = /^(?:please\s+)?(?:add|put)\s+(.+?)\s+(?:to|on)\s+(?:the\s+|our\s+)?(?:grocery|shopping)(?:\s+list)?\b/i;
const BUY = /^(?:please\s+|also,?\s+)?(?:(?:we|i)\s+)?(?:need to\s+|have to\s+)?(?:buy|purchase)\s+(.+)$/i;
const SOFT_BUY = /^(?:please\s+|also,?\s+)?(?:(?:we|i)\s+)?(?:need to\s+)?(?:grab|get|pick up|need|needs)\s+(?:some\s+|more\s+)?(.+)$/i;
const GROCERY_WORDS = /\b(?:milk|eggs?|bread|butter|cheese|mozzarella|cheddar|yog(?:h)?urt|cream|apples?|bananas?|oranges?|berries|strawberries|grapes|lemons?|limes?|avocados?|tomato(?:es)?|potato(?:es)?|onions?|garlic|carrots?|lettuce|spinach|broccoli|basil|cilantro|parsley|chicken|beef|pork|turkey|fish|salmon|tuna|ham|bacon|sausages?|rice|pasta|noodles|flour|sugar|salt|pepper|oil|cereal|oats|oatmeal|granola|coffee|tea|juice|water|soda|snacks?|chips|crackers|cookies|dough|tortillas?|beans|soup|ketchup|mayo|mustard|jam|jelly|peanut butter|honey|diapers|wipes|toilet paper|paper towels|dish soap|detergent|shampoo|toothpaste|groceries)\b/i;
const COMPOUNDS: ReadonlyArray<[RegExp, string]> = [
  [/\bmac(?:aroni)? (?:and|&|n) cheese\b/gi, 'mac and cheese'],
  [/\bpeanut butter (?:and|&) jelly\b/gi, 'peanut butter and jelly'],
  [/\bfish (?:and|&) chips\b/gi, 'fish and chips'],
  [/\bsalt (?:and|&) vinegar chips\b/gi, 'salt and vinegar chips'],
];

function groceryList(segment: string): string | null {
  const s = segment.replace(/[.!]+$/, '').trim();
  const out = s.match(OUT_OF);
  if (out) return out[1];
  const add = s.match(ADD_TO_LIST);
  if (add) return add[1];
  const buy = s.match(BUY);
  if (buy && !EVENT_NOUN.test(buy[1])) return buy[1];
  const soft = s.match(SOFT_BUY);
  if (soft && GROCERY_WORDS.test(soft[1])) return soft[1];
  return null;
}

function splitGroceries(list: string): string[] {
  let text = list
    .replace(/\s+(?:from|at)\s+(?:the\s+)?(?:store|shop|supermarket|grocery store|market)\b.*$/i, '')
    .replace(/\s+(?:for|before|on the way|today|tonight|tomorrow|this|next|by)\b.*$/i, '')
    .replace(/[.!?]+$/, '');
  const placeholders: string[] = [];
  for (const [re, name] of COMPOUNDS) {
    text = text.replace(re, () => { placeholders.push(name); return `\u0000${placeholders.length - 1}\u0000`; });
  }
  const seen = new Set<string>();
  const items: string[] = [];
  for (const part of text.split(/\s*(?:,|;|&|\+|\band\b|\bplus\b)\s*/i)) {
    let name = part
      .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => placeholders[Number(i)])
      .replace(/^(?:some|more|a few|a couple of|a|an|the|also|another)\s+/i, '')
      .replace(/\s+(?:too|as well)$/i, '')
      .trim();
    if (!name || name.length > 60) continue;
    name = name.charAt(0).toUpperCase() + name.slice(1);
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(name);
  }
  return items;
}

// ── Titles ───────────────────────────────────────────────────────────────────

const LEADING_FILLER = /^(?:[\s:,;\-–—]+|(?:please|pls|also|and|so|just|fyi|reminder|note|heads up)\b[\s:,\-–—]*|(?:don'?t forget|do not forget|remember|make sure)(?:\s+(?:to|that|you))?\s+|(?:we|i|you)\s+(?:need|have|must)\s+to\s+|(?:need|have)\s+to\s+|(?:our|my|your)\s+)/i;
const TRAILING_FILLER = /(?:[\s:,;\-–—]+|\s+(?:is|are|was|were|will be|has been|have been|it'?s|is now|are now|now|on|at|by|from|for|due|due by|due on|starts?|begins?|happening|scheduled|set)|\s+(?:is|are)\s+(?:coming up|soon|approaching|around the corner|this (?:week|month))|,?\s+more (?:details|info|information) (?:soon|to come|later)|\s+(?:moved|rescheduled|changed|pushed|switched|bumped)(?:\s+(?:back|up))?(?:\s+(?:to|for|until|till))?|\s+(?:cancell?ed|called off|off)|\s+(?:every|each))$/i;

function cleanTitle(raw: string): string {
  let t = raw.replace(/[.!?]+$/, '').replace(/\s{2,}/g, ' ').trim();
  // A remind-someone sentence reads as "Nate: return library books".
  const remind = t.match(/^(?:please\s+)?remind\s+(.+?)\s+(?:to|about)\s+(.+)$/i);
  if (remind) {
    const who = remind[1].trim();
    t = /^(?:me|us)$/i.test(who) ? remind[2] : `${who.charAt(0).toUpperCase()}${who.slice(1)}: ${remind[2]}`;
  }
  for (let i = 0; i < 6; i += 1) {
    const before = t;
    t = t.replace(LEADING_FILLER, '').replace(TRAILING_FILLER, '').replace(/[.!?,;:]+$/, '').trim();
    if (t === before) break;
  }
  // The first clause, when the rest is chatter ("Picture day is coming up, more details soon").
  t = t.replace(/^(.{3,}?)\s+(?:is|are)\s+(?:coming up|soon|approaching)\b.*$/i, '$1');
  if (!t) return '';
  return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 200);
}

// ── The planner ──────────────────────────────────────────────────────────────

function usableZone(timeZone: string | undefined): string {
  return timeZone && isValidTimezone(timeZone) ? timeZone : 'UTC';
}

/**
 * What Bubaly would do with `input`, read on `now` in `timeZone`.
 *
 * Deterministic: the same text, instant and zone always give the same plan.
 */
export function planTryBubaly(input: string, now: Date, timeZone: string): TryPlan {
  const zone = usableZone(timeZone);
  const items: PlanItem[] = [];
  const questions: PlanQuestion[] = [];
  const notes: string[] = [];
  const text = (input ?? '').replace(/\u0000/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  const truncated = text.length > TRY_INPUT_LIMIT;
  const read = truncated ? text.slice(0, TRY_INPUT_LIMIT) : text;
  let capped = false;
  const seen = new Set<string>();

  const today = localPartsAt(now, zone);
  const todayNumber = dayNumber(today.year, today.month, today.day);

  const push = (item: Omit<PlanItem, 'id'>) => {
    const key = `${item.kind}|${item.title.toLowerCase()}|${item.startsAt ?? item.dueAt ?? ''}`;
    if (seen.has(key)) return;
    if (items.length >= TRY_ITEM_LIMIT) { capped = true; return; }
    seen.add(key);
    items.push({ ...item, id: `item-${items.length + 1}` });
  };

  for (const source of splitSegments(read)) {
    if (items.length >= TRY_ITEM_LIMIT) { capped = true; break; }
    if (!/[a-z]/i.test(source) || GREETING.test(source) || SIGN_OFF.test(source)) { notes.push(source); continue; }
    if (PAST.test(source)) { notes.push(source); continue; }

    const reason = needsParentReason(source);
    const parent = reason ? { needsParent: true as const, reason } : { needsParent: false as const };

    // 1. Groceries.
    const list = groceryList(source);
    if (list) {
      const names = splitGroceries(list);
      if (names.length > 0) {
        for (const name of names) {
          const { name: parsed, quantity } = parseGroceryItem(name);
          const title = (parsed.charAt(0).toUpperCase() + parsed.slice(1)).slice(0, 200);
          push({ kind: 'grocery', title, quantity, assumptions: [], source, ...parent });
        }
        continue;
      }
    }

    // 2. Dates and times. A written date becomes "in N days" so the shared
    //    parser resolves it — and its clock time — in the family's zone.
    const { text: timed, assumptions } = normalizeTimes(source);
    let working = timed.replace(/[.!?]+\s*$/, '');
    const explicit = findExplicitDate(working, today.year);
    let pastDate: string | null = null;
    if (explicit) {
      if (explicit.assumption) assumptions.push(explicit.assumption);
      let target = dayNumber(explicit.year, explicit.month, explicit.day);
      if (target < todayNumber && !explicit.yearGiven) {
        // Just passed: ask. Long passed (a January date read in December): next year.
        if (todayNumber - target <= 92) pastDate = `${explicit.year}-${String(explicit.month).padStart(2, '0')}-${String(explicit.day).padStart(2, '0')}`;
        else target = dayNumber(explicit.year + 1, explicit.month, explicit.day);
      } else if (target < todayNumber) {
        pastDate = `${explicit.year}-${String(explicit.month).padStart(2, '0')}-${String(explicit.day).padStart(2, '0')}`;
      }
      const delta = target - todayNumber;
      // The shared parser reads up to "in 999 days". A past date is taken out
      // of the text (it is asked about below), and so is one further out than
      // that, which then reads as an event with no day: asked, not guessed.
      if (delta >= 0 && delta <= 999) working = working.replace(explicit.match, delta === 0 ? ' today ' : ` in ${delta} days `);
      else working = working.replace(explicit.match, ' ');
    }

    const opening = working.replace(/^\s*(?:sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)[a-z]*\s*[:\-–—]\s*/i, '');
    const isTask = TASK_OPENING.test(opening) || TASK_ANYWHERE.test(opening);
    const change: PlanChange | undefined = CHANGE_CANCELLED.test(source) ? 'cancelled' : CHANGE_MOVED.test(source) ? 'moved' : undefined;
    if (RECURRING.test(source)) assumptions.push({ kind: 'nextOnly' });

    const due = parseDueDateInZone(working, now, zone);
    const event = parseEventInZone(working, now, zone);
    const hasDay = due.dueDate !== null;
    // The parser matched something but no day: it was a clock time alone.
    const timeWithoutDay = event.matched && !hasDay;

    if (pastDate) {
      questions.push({ kind: 'pastDate', title: cleanTitle(event.title) || cleanTitle(source), date: pastDate, source });
      continue;
    }

    if (isTask) {
      const title = cleanTitle(due.title) || cleanTitle(source);
      if (!title) { notes.push(source); continue; }
      let dueAt: string | undefined;
      let allDay: boolean | undefined;
      if (hasDay) {
        if (event.matched && !event.allDay) { dueAt = event.startsAt.toISOString(); allDay = false; }
        else {
          const [y, mo, d] = due.dueDate!.split('-').map(Number);
          dueAt = (instantForLocalTime(y, mo, d, 0, zone) ?? event.startsAt).toISOString();
          allDay = true;
        }
      }
      push({ kind: 'task', title, dueAt, allDay, assumptions: hasDay ? assumptions : assumptions.filter((a) => a.kind !== 'timeOfDay'), source, ...parent });
      continue;
    }

    if (hasDay) {
      const title = cleanTitle(event.title) || cleanTitle(source);
      if (!title) { notes.push(source); continue; }
      push({
        kind: 'event', title, startsAt: event.startsAt.toISOString(), allDay: event.allDay,
        assumptions, source, change, ...parent,
      });
      continue;
    }

    // 3. No day. An event, a change or a clock time without a day is a question:
    //    Bubaly asks rather than guessing "today".
    if (timeWithoutDay || EVENT_NOUN.test(source) || change) {
      const title = cleanTitle(timeWithoutDay ? event.title : working) || cleanTitle(source);
      questions.push({ kind: 'noDate', title: title || source.slice(0, 80), source });
      continue;
    }

    // 4. A request that needs a parent but is not a to-do sentence still gets shown.
    if (reason) {
      const title = cleanTitle(source);
      if (title) { push({ kind: 'task', title, assumptions: [], source, ...parent }); continue; }
    }

    notes.push(source);
  }

  if (truncated) questions.push({ kind: 'tooLong', limit: TRY_INPUT_LIMIT });
  if (capped) questions.push({ kind: 'tooMany', limit: TRY_ITEM_LIMIT });
  if (read.trim() && items.length === 0 && !questions.some((q) => q.kind === 'noDate' || q.kind === 'pastDate')) {
    questions.push({ kind: 'nothingFound' });
  }
  return { items, questions, notes };
}

// ── The saved preview (read by onboarding) ───────────────────────────────────
//
// Contract, version 1. Onboarding imports these rather than re-declaring them,
// so the two sides cannot drift:
//
//   { "version": 1, "savedAt": ISO, "timeZone": string,
//     "items": [ { "kind": "event"|"task"|"grocery", "title": string (<=200),
//                  "startsAt"?: ISO, "allDay"?: boolean, "dueAt"?: ISO,
//                  "quantity"?: string|null, "needsParent"?: boolean,
//                  "reason"?: "money"|"health"|"documents"|"safety" } ] }
//
// At most TRY_ITEM_LIMIT items. A cancelled event is not saved: there is
// nothing to create for it.

export type TryPreviewItem = {
  kind: PlanItemKind;
  title: string;
  startsAt?: string;
  allDay?: boolean;
  dueAt?: string;
  quantity?: string | null;
  needsParent?: boolean;
  reason?: string;
};

export type TryPreviewPayload = {
  version: 1;
  savedAt: string;
  timeZone: string;
  items: TryPreviewItem[];
};

/** The plan as the saved-preview contract, ready for localStorage. */
export function serializeTryPreview(plan: Pick<TryPlan, 'items'>, timeZone: string, now: Date = new Date()): string {
  const items: TryPreviewItem[] = [];
  for (const item of plan.items) {
    if (item.change === 'cancelled') continue;
    if (items.length >= TRY_ITEM_LIMIT) break;
    const out: TryPreviewItem = { kind: item.kind, title: item.title.slice(0, 200) };
    if (item.kind === 'event' && item.startsAt) { out.startsAt = item.startsAt; out.allDay = Boolean(item.allDay); }
    if (item.kind === 'task' && item.dueAt) { out.dueAt = item.dueAt; out.allDay = Boolean(item.allDay); }
    if (item.kind === 'grocery') out.quantity = item.quantity ?? null;
    if (item.needsParent) { out.needsParent = true; if (item.reason) out.reason = item.reason; }
    items.push(out);
  }
  const payload: TryPreviewPayload = { version: 1, savedAt: now.toISOString(), timeZone: usableZone(timeZone), items };
  return JSON.stringify(payload);
}

const isIso = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));

function parseItem(raw: unknown): TryPreviewItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'event' && r.kind !== 'task' && r.kind !== 'grocery') return null;
  if (typeof r.title !== 'string') return null;
  const title = r.title.trim();
  if (!title || title.length > 200) return null;
  const item: TryPreviewItem = { kind: r.kind, title };
  if (r.startsAt !== undefined) { if (!isIso(r.startsAt)) return null; item.startsAt = r.startsAt; }
  if (r.dueAt !== undefined) { if (!isIso(r.dueAt)) return null; item.dueAt = r.dueAt; }
  if (r.allDay !== undefined) { if (typeof r.allDay !== 'boolean') return null; item.allDay = r.allDay; }
  if (r.quantity !== undefined) {
    if (r.quantity !== null && (typeof r.quantity !== 'string' || r.quantity.length > 40)) return null;
    item.quantity = r.quantity;
  }
  if (r.needsParent !== undefined) { if (typeof r.needsParent !== 'boolean') return null; item.needsParent = r.needsParent; }
  if (r.reason !== undefined) { if (typeof r.reason !== 'string' || r.reason.length > 40) return null; item.reason = r.reason; }
  if (item.kind === 'event' && !item.startsAt) return null;
  return item;
}

/**
 * Read a saved preview back. Never throws: anything that is not a version-1
 * preview with at least one valid item is null. Items that fail validation are
 * dropped one by one; more than TRY_ITEM_LIMIT are cut to the limit.
 */
export function parseTryPreview(raw: unknown): TryPreviewPayload | null {
  try {
    let value: unknown = raw;
    if (typeof raw === 'string') {
      if (raw.length > 100_000) return null;
      value = JSON.parse(raw);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const v = value as Record<string, unknown>;
    if (v.version !== 1 || !isIso(v.savedAt)) return null;
    if (typeof v.timeZone !== 'string' || !v.timeZone || v.timeZone.length > 64) return null;
    if (!Array.isArray(v.items)) return null;
    const items: TryPreviewItem[] = [];
    for (const raw of v.items.slice(0, TRY_ITEM_LIMIT)) {
      const item = parseItem(raw);
      if (item) items.push(item);
    }
    if (items.length === 0) return null;
    return { version: 1, savedAt: v.savedAt, timeZone: v.timeZone, items };
  } catch {
    return null;
  }
}
