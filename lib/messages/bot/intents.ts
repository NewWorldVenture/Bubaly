// lib/messages/bot/intents.ts — what in a family chat message needs doing, and
// for whom.
//
// A member's bot listens in the family chat and acts for its own member. This
// module is the reading half: it turns one message into a short list of
// intents, each owned by EXACTLY ONE member (the person the thing is for), so
// two bots never act on the same item and no bot ever works for another bot.
//
// It is deliberately conservative. A message that does not clearly ask for or
// announce something with enough detail to act on yields nothing: a bot that
// stays quiet costs a family nothing, one that invents events costs trust.
// Questions ("is practice at 5?") are never turned into events.
//
// Pure and framework-free: no database, no network, no clock but `now`.

import { addWallDays, wallAt, wallDate, wallParts, wallToInstant } from '@/lib/time/wall-clock';

export type ChatMemberRole = 'adult' | 'parent' | 'teen' | 'child' | 'caregiver' | 'guest';

export type ChatMember = {
  id: string;
  userId: string | null;
  name: string;
  role: ChatMemberRole;
};

export type BotIntentKind = 'calendar_event' | 'reminder' | 'grocery_item' | 'chore' | 'purchase' | 'share';

export type BotIntent = {
  kind: BotIntentKind;
  /** The member this item is for — the only bot that may act on it. */
  forMemberId: string;
  /** Who it is for, as the chat names them; null for the whole household. */
  forWholeFamily: boolean;
  title: string;
  /** ISO instants in UTC. */
  startsAt?: string;
  endsAt?: string;
  allDay?: boolean;
  dueAt?: string;
  amountCents?: number;
  /** Stable within one message: the same reading twice never acts twice. */
  dedupeKey: string;
  /** The sentence the intent was read from. */
  evidence: string;
};

export type ReadInput = {
  text: string;
  sender: ChatMember;
  members: ChatMember[];
  now: Date;
  timeZone: string;
};

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const EVENT_NOUNS = [
  'practice', 'game', 'appointment', 'appt', 'dentist', 'doctor', 'orthodontist', 'pediatrician', 'checkup', 'check-up',
  'recital', 'party', 'meeting', 'class', 'lesson', 'rehearsal', 'tournament', 'match', 'playdate', 'play date',
  'sleepover', 'birthday', 'dinner', 'lunch', 'brunch', 'concert', 'conference', 'field trip', 'camp', 'tryouts',
  'tryout', 'haircut', 'vet', 'flight', 'trip', 'show', 'performance', 'graduation', 'ceremony', 'interview',
  'therapy', 'tutoring', 'swim', 'soccer', 'baseball', 'basketball', 'football', 'hockey', 'dance', 'karate',
  'piano', 'violin', 'gymnastics', 'cheer', 'scouts', 'church', 'service', 'movie night', 'date night',
];

const CHORE_VERBS = [
  'take out', 'clean', 'empty', 'feed', 'walk', 'mow', 'wash', 'load', 'unload', 'fold', 'vacuum', 'make your bed',
  'tidy', 'put away', 'sweep', 'mop', 'water', 'dust', 'set the table', 'clear the table', 'finish your homework',
  'do your homework', 'do the dishes', 'do the laundry', 'practice', 'pack', 'brush',
];

const GROCERY_HINT = /\b(grocer(y|ies)|shopping list|the list|store|costco|target|walmart|trader joe'?s|whole foods|kroger|publix|aldi)\b/i;
const HEALTH = /\b(allerg(y|ies)|medication|medicine|meds|prescription|diagnos(is|ed)|asthma|epipen|insulin|vaccin(e|ation)s?|immuniz|insurance card|medical|health (form|record)s?|shot records?)\b/i;
const OUTSIDE = /\b(coach|school|teacher|nurse|camp|doctor|dentist|daycare|babysitter|sitter|grandma|grandpa|neighbou?r|team|club|office)\b/i;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

function capitalize(s: string): string {
  const t = clean(s).replace(/^[,;:\-–—\s]+|[,;:\-–—.!?\s]+$/g, '');
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

function shorten(s: string, max = 80): string {
  const t = capitalize(s);
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'item';
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** First names (and full names) a member answers to in a family chat. */
function namesOf(m: ChatMember): string[] {
  const full = clean(m.name);
  const first = full.split(' ')[0];
  return [...new Set([full, first].filter((n) => n.length >= 2))];
}

function mentions(sentence: string, member: ChatMember): number {
  let at = -1;
  for (const name of namesOf(member)) {
    const re = new RegExp(`(^|[^\\p{L}])@?${escapeRe(name)}(?![\\p{L}])`, 'iu');
    const m = re.exec(sentence);
    if (m && (at === -1 || m.index < at)) at = m.index;
  }
  return at;
}

/** The member a sentence is addressed to or about, other than the sender; earliest mention wins. */
function namedMember(sentence: string, input: ReadInput): ChatMember | null {
  let best: { m: ChatMember; at: number } | null = null;
  for (const m of input.members) {
    if (m.id === input.sender.id) continue;
    const at = mentions(sentence, m);
    if (at >= 0 && (!best || at < best.at)) best = { m, at };
  }
  return best?.m ?? null;
}

// ── time ─────────────────────────────────────────────────────────────────────

type When = { day: Date | null; minutes: number | null; dayWords: string[]; timeWords: string[]; evening: boolean };

function readTime(s: string): { minutes: number; text: string } | null {
  const lower = s.toLowerCase();
  const noon = /\b(noon|midday)\b/.exec(lower);
  if (noon) return { minutes: 12 * 60, text: noon[0] };
  const midnight = /\bmidnight\b/.exec(lower);
  if (midnight) return { minutes: 0, text: midnight[0] };
  const re = /\b(?:at|by|@|around|from)?\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|am|pm|a|p)?\b/g;
  for (let m = re.exec(lower); m; m = re.exec(lower)) {
    const hasMarker = /^(at|by|@|around|from)\b/.test(m[0].trim()) || m[2] !== undefined || m[3] !== undefined;
    if (!hasMarker) continue;
    let hour = Number(m[1]);
    const minute = m[2] ? Number(m[2]) : 0;
    if (hour > 23 || minute > 59) continue;
    // "at 3rd" / "at 10 minutes" / "by 2 weeks" are not clock times.
    const after = lower.slice(m.index + m[0].length, m.index + m[0].length + 9);
    if (/^\s*(st|nd|rd|th|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|kids?|people|of|x\b|%|\/)/.test(after)) continue;
    const ap = m[3]?.replace(/\./g, '');
    if (ap?.startsWith('p') && hour < 12) hour += 12;
    else if (ap?.startsWith('a') && hour === 12) hour = 0;
    else if (!ap && hour >= 1 && hour <= 6) hour += 12; // "practice at 5" is an afternoon in a family chat
    return { minutes: hour * 60 + minute, text: m[0].trim() };
  }
  return null;
}

function readWhen(sentence: string, input: ReadInput): When {
  const lower = sentence.toLowerCase();
  const today = wallAt(input.now, input.timeZone);
  const tp = wallParts(today);
  const base = wallDate(tp.year, tp.month, tp.day);
  const out: When = { day: null, minutes: null, dayWords: [], timeWords: [], evening: false };

  const rel = /\b(today|tonight|this evening|this afternoon|this morning|tomorrow|tmrw|tmr|day after tomorrow)\b/.exec(lower);
  if (rel) {
    out.dayWords.push(rel[0]);
    const w = rel[0];
    out.day = w === 'day after tomorrow' ? addWallDays(base, 2) : w.startsWith('tom') || w.startsWith('tm') ? addWallDays(base, 1) : base;
    if (w === 'tonight' || w === 'this evening') out.evening = true;
  }
  if (!out.day) {
    const wd = /\b(this |next |on )?(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?s?\b/.exec(lower);
    if (wd) {
      const idx = WEEKDAYS.indexOf(wd[2].slice(0, 3));
      let delta = (idx - tp.weekday + 7) % 7;
      if (wd[1]?.trim() === 'next' && delta === 0) delta = 7;
      out.day = addWallDays(base, delta);
      out.dayWords.push(wd[0]);
    }
  }
  if (!out.day) {
    const md = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/.exec(lower);
    const num = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(lower);
    let month = 0; let day = 0; let text = '';
    if (md) { month = MONTHS.indexOf(md[1].slice(0, 3)) + 1; day = Number(md[2]); text = md[0]; }
    else if (num) { month = Number(num[1]); day = Number(num[2]); text = num[0]; }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      let candidate = wallDate(tp.year, month, day);
      if (candidate.getTime() < base.getTime()) candidate = wallDate(tp.year + 1, month, day);
      out.day = candidate; out.dayWords.push(text);
    }
  }
  const t = readTime(sentence);
  if (t) {
    let minutes = t.minutes;
    if (out.evening && minutes < 12 * 60) minutes += 12 * 60;
    out.minutes = minutes; out.timeWords.push(t.text);
  }
  return out;
}

function instant(when: When, input: ReadInput, fallbackMinutes: number | null): { at: Date; allDay: boolean } | null {
  const today = wallAt(input.now, input.timeZone);
  const tp = wallParts(today);
  let day = when.day;
  const minutes = when.minutes ?? (when.evening ? 19 * 60 : fallbackMinutes);
  if (!day && when.minutes !== null) {
    // A time alone means the next time the clock reads it.
    day = wallDate(tp.year, tp.month, tp.day);
    if (when.minutes <= tp.hour * 60 + tp.minute) day = addWallDays(day, 1);
  }
  if (!day) return null;
  const p = wallParts(day);
  if (minutes === null) return { at: wallToInstant(wallDate(p.year, p.month, p.day), input.timeZone), allDay: true };
  const at = wallToInstant(wallDate(p.year, p.month, p.day, Math.floor(minutes / 60), minutes % 60), input.timeZone);
  return Number.isNaN(at.getTime()) ? null : { at, allDay: false };
}

function nextMorning(input: ReadInput): Date {
  const p = wallParts(addWallDays(wallAt(input.now, input.timeZone), 1));
  return wallToInstant(wallDate(p.year, p.month, p.day, 9, 0), input.timeZone);
}

function stripWhen(s: string, when: When): string {
  let out = s;
  for (const w of [...when.dayWords, ...when.timeWords]) out = out.replace(new RegExp(escapeRe(w), 'i'), ' ');
  return clean(out.replace(/\b(on|at|by|this|next|from|around)\s*$/i, '').replace(/\s+(on|at|by|from)(\s+(on|at|by|from))*\s*([,.!?]|$)/gi, '$4'));
}

// ── sentences ────────────────────────────────────────────────────────────────

function sentences(text: string): string[] {
  return text
    .replace(/https?:\/\/\S+/g, ' ')
    .split(/(?<=[.!?])\s+|\n+|;\s*|\s+(?:and also|also,)\s+/i)
    .map(clean)
    .filter((s) => s.length >= 3);
}

const isQuestion = (s: string) => /\?\s*$/.test(s) && !/^(can|could|would|will|pls|please)\b/i.test(s.replace(/^@?\p{L}+[,:]\s*/u, ''));
const firstPerson = (s: string) => /\b(i|i'm|i've|i'll|me|my)\b/i.test(s);
const wholeFamily = (s: string) => /\b(we|we're|we've|us|our|everyone|everybody|family)\b/i.test(s);

function amountCents(s: string): number | undefined {
  const m = /\$\s?(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)|\b(\d{1,6}(?:\.\d{1,2})?)\s?(?:dollars|bucks|usd)\b/i.exec(s);
  if (!m) return undefined;
  const n = Number((m[1] ?? m[2]).replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : undefined;
}

function groceryItems(sentence: string): string[] {
  const s = sentence.replace(/[.!]+$/, '');
  const patterns: RegExp[] = [
    /\badd\s+(.+?)\s+to\s+(?:the\s+)?(?:grocery|shopping)?\s*list\b/i,
    /\b(?:we(?:'re| are)?|i'm|i am)\s+(?:all\s+)?out of\s+(.+)$/i,
    /\bwe\s+(?:need|need more|are low on|'re low on|ran out of|have no)\s+(.+)$/i,
    /\b(?:pick up|grab|get|buy)\s+(?:some\s+)?(.+?)\s+(?:from|at)\s+(?:the\s+)?(?:store|grocery|costco|target|walmart|trader joe'?s|whole foods|kroger|publix|aldi)\b/i,
    /\b(?:on the way home|on your way home),?\s+(?:pick up|grab|get)\s+(.+)$/i,
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (!m) continue;
    const list = m[1]
      .replace(/\b(please|pls|thanks|thank you|again|today|tonight|tomorrow)\b/gi, '')
      .split(/,|\band\b|&|\+/i)
      .map((x) => clean(x.replace(/^(some|more|a|an|the|of)\s+/i, '')))
      .filter((x) => x.length >= 2 && x.length <= 40 && x.split(' ').length <= 4);
    if (list.length) return list.slice(0, 10);
  }
  return [];
}

function choreOf(sentence: string, member: ChatMember): string | null {
  // "Leo, can you take out the trash before dinner" / "Maya please feed the dog"
  const after = sentence.slice(Math.max(0, mentions(sentence, member)))
    .replace(new RegExp(`^@?(${namesOf(member).map(escapeRe).join('|')})`, 'i'), '')
    .replace(/^[\s,:\-–—]+/, '')
    .replace(/^(can you|could you|would you|will you|pls|please|don't forget to|dont forget to|remember to|you need to|you have to|go)\s+/i, '')
    .replace(/^(please|pls)\s+/i, '');
  const lower = after.toLowerCase();
  const verb = CHORE_VERBS.find((v) => lower.startsWith(v));
  if (!verb) return null;
  return after.replace(/[?.!]+$/, '');
}

function eventNoun(sentence: string): string | null {
  const lower = sentence.toLowerCase();
  for (const n of EVENT_NOUNS) if (new RegExp(`\\b${escapeRe(n)}s?\\b`).test(lower)) return n;
  return null;
}

function eventTitle(sentence: string, when: When, owner: ChatMember | null): string {
  let t = stripWhen(sentence, when)
    .replace(/[?.!]+$/, '')
    .replace(/^(heads up|fyi|reminder|don'?t forget|just so you know|so|ok|okay|also|btw)[,:!\s-]+/i, '')
    .replace(/^(i|we)\s+(have|has|got|'ve got|are going to|'re going to|am going to|'m going to)\s+(a|an|the|our|my)?\s*/i, '')
    .replace(/^there(?:'s| is)\s+(a|an)?\s*/i, '');
  if (owner) {
    const names = namesOf(owner).map(escapeRe).join('|');
    t = t.replace(new RegExp(`^@?(${names})(?:'s)?\\s+(has|have|got|is going to|'s got)?\\s*(a|an|the|his|her|their)?\\s*`, 'i'), '');
    if (!new RegExp(`\\b(${names})\\b`, 'i').test(t)) t = `${t} (${namesOf(owner)[namesOf(owner).length - 1]})`;
  }
  return shorten(t || 'Event');
}

/** Read one message into intents. Never throws; an unreadable message reads as nothing. */
export function readIntents(input: ReadInput): BotIntent[] {
  const out: BotIntent[] = [];
  const seen = new Set<string>();
  const push = (intent: BotIntent) => {
    if (seen.has(intent.dedupeKey) || out.length >= 8) return;
    seen.add(intent.dedupeKey); out.push(intent);
  };
  let parts: string[];
  try { parts = sentences(input.text ?? ''); } catch { return []; }

  for (const sentence of parts) {
    const named = namedMember(sentence, input);
    const when = readWhen(sentence, input);
    const question = isQuestion(sentence);

    // 1. Sharing health details with someone outside the household: a parent decides.
    if (/\b(send|share|forward|email|text|give)\b/i.test(sentence) && HEALTH.test(sentence) && OUTSIDE.test(sentence)) {
      const owner = named ?? input.sender;
      push({ kind: 'share', forMemberId: owner.id, forWholeFamily: false, title: shorten(sentence),
        dedupeKey: `share:${slug(sentence)}`, evidence: sentence });
      continue;
    }

    // 2. Groceries: a shared list, so one bot — the writer's — adds them.
    const items = groceryItems(sentence);
    if (items.length && !amountCents(sentence)) {
      for (const item of items) {
        push({ kind: 'grocery_item', forMemberId: input.sender.id, forWholeFamily: true, title: shorten(item, 40),
          dedupeKey: `grocery:${slug(item)}`, evidence: sentence });
      }
      continue;
    }

    // 3. Spending: never done by a bot without a parent's yes.
    const cents = amountCents(sentence);
    if (!question && (/\b(order|purchase|pay|venmo|zelle|paypal|subscribe|book (?:a|the|tickets?)|tickets?|sign (?:him|her|them|me|us) up)\b/i.test(sentence)
      || (cents !== undefined && /\b(buy|get|spend|cost|costs|for)\b/i.test(sentence)))) {
      const owner = named ?? input.sender;
      push({ kind: 'purchase', forMemberId: owner.id, forWholeFamily: false, title: shorten(sentence),
        amountCents: cents, dedupeKey: `purchase:${slug(sentence)}`, evidence: sentence });
      continue;
    }

    // 4. "Remind me / remind Leo to …"
    const remind = /\bremind\s+(me|us|him|her|them|@?[\p{L}][\p{L}'-]*)\s+(?:to|about|that)\s+(.+)$/iu.exec(sentence);
    if (remind) {
      const who = remind[1].toLowerCase();
      const owner = who === 'me' || who === 'us' ? input.sender : named ?? input.sender;
      const at = instant(when, input, 9 * 60) ?? { at: nextMorning(input), allDay: false };
      if (at) {
        const title = shorten(stripWhen(remind[2], when).replace(/[?.!]+$/, ''));
        push({ kind: 'reminder', forMemberId: owner.id, forWholeFamily: who === 'us', title,
          dueAt: at.at.toISOString(), dedupeKey: `reminder:${slug(title)}`, evidence: sentence });
      }
      continue;
    }

    // 5. A task asked of a named member.
    if (named && (!question || /^(@?\p{L}+[,:]\s*)?(can|could|would|will)\s+you\b/iu.test(sentence))) {
      const chore = choreOf(sentence, named);
      const pickUp = /\b(pick up|pickup|drop off|drive|take)\s+(?:@?[\p{L}]+\s+)?(?:from|to|at)?\b/iu.test(sentence) && when.minutes !== null;
      if (chore || pickUp) {
        const task = chore ?? sentence.replace(/[?.!]+$/, '');
        const title = shorten(stripWhen(task, when));
        const due = instant(when, input, null);
        const kid = named.role === 'child' || named.role === 'teen';
        push({
          kind: kid && chore ? 'chore' : 'reminder', forMemberId: named.id, forWholeFamily: false, title,
          // A chore may have no deadline; a reminder needs a moment, so the next morning at 9.
          dueAt: due?.at.toISOString() ?? (kid && chore ? undefined : nextMorning(input).toISOString()),
          dedupeKey: `${kid && chore ? 'chore' : 'reminder'}:${slug(title)}`, evidence: sentence,
        });
        continue;
      }
    }

    // 6. Something happening at a time: an event on the calendar of the person it is for.
    const noun = eventNoun(sentence);
    if (noun && !question && (when.day || when.minutes !== null)) {
      const owner = named ?? input.sender;
      const family = !named && !firstPerson(sentence) && wholeFamily(sentence);
      const at = instant(when, input, null);
      if (!at) continue;
      const title = eventTitle(sentence, when, named);
      const ends = at.allDay ? undefined : new Date(at.at.getTime() + 60 * 60 * 1000).toISOString();
      push({ kind: 'calendar_event', forMemberId: owner.id, forWholeFamily: family, title,
        startsAt: at.at.toISOString(), endsAt: ends, allDay: at.allDay,
        dedupeKey: `event:${slug(title)}:${at.at.toISOString().slice(0, 16)}`, evidence: sentence });
      continue;
    }

  }
  return out;
}
