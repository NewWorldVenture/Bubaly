// lib/family-os/briefings/render.ts — a briefing, said in spec §14's voice.
//
//   "Good morning, Smith family. You have three scheduled activities today.
//    Emma has an appointment at 3:30 PM. John has an important reminder. You
//    also have two family tasks awaiting approval. Would you like me to help
//    coordinate anything?"
//
// Deterministic: the words come only from the structured briefing compose.ts
// built (whose every item names its stored row), times are read in the
// family's zone with Intl, and nothing here calls a model. The closing offer
// is made only when the briefing says something needs attention; a quiet day
// is said to be quiet, never padded.
//
// THE OPTIONAL MODEL REWRITE. `renderWithRewrite` lets a caller hand the
// STRUCTURED briefing (a copy — not the rows, not the roster) to a rewriter
// for a warmer phrasing. Its answer is used only if `acceptRewrite` finds no
// clock time and no number in it that the deterministic text does not also
// say; anything else — an error, an empty or oversized answer, one new number
// — is discarded for the deterministic text. A rewrite can change the words;
// it cannot add an event, a time or a count. Item titles are row text a
// member typed: a rewriter that builds a prompt from them fences them as
// untrusted (lib/ai/safety/untrusted `fenceUntrustedBlock`), as the briefing
// route does, and is given no tools.
//
// English words for now. The i18n gate (scripts/i18n-scan.mjs) does not scan
// lib/family-os, and no surface renders this yet; when one does, the phrases
// below are the catalogue's source, the way lib/briefing/build.ts's English
// headline is the source for app/api/ai/briefing's `tr()` keys. The time and
// date formats already follow `locale`.
//
// "Your", not "the family's": a briefing is what THIS reader may see (audience.ts),
// so an empty one says the reader has nothing, never that the family has nothing —
// a parent's quiet day can still hold another adult's private appointment.
import { isDayKey } from './time';
import type { BriefingItem, BriefingSection, BriefingSectionKey, FamilyBriefing } from './types';

export type RenderOptions = {
  /** BCP 47 locale for times and dates. */
  locale?: string;
};

const DEFAULT_LOCALE = 'en-US';
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const OFFER = 'Would you like me to help coordinate anything?';
/** At most this many conflicts are spelled out; the rest are counted. */
const CONFLICTS_SPELLED = 3;

// ── words ───────────────────────────────────────────────────────────────────

export function numberWord(n: number): string {
  return Number.isInteger(n) && n >= 0 && n < NUMBER_WORDS.length ? NUMBER_WORDS[n] : String(n);
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** "one task" / "two tasks". */
function count(n: number, one: string, many: string): string {
  return `${numberWord(n)} ${plural(n, one, many)}`;
}

function list(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** Spaces ICU puts in times ("3:30\u202fPM") read as plain spaces. */
function plainSpaces(s: string): string {
  return s.replace(/[\u202f\u00a0\u2009]/g, ' ');
}

function sectionOf(b: FamilyBriefing, key: BriefingSectionKey): BriefingItem[] {
  return b.sections.find((s) => s.key === key)?.items ?? [];
}

// ── clocks and calendars, in the family's zone ─────────────────────────────

type Fmt = { time: (iso: string) => string; day: (dayKey: string) => string };

function formatters(b: FamilyBriefing, locale: string): Fmt {
  const time = new Intl.DateTimeFormat(locale, { timeZone: b.timeZone, hour: 'numeric', minute: '2-digit' });
  // A civil day is a date, not an instant: format it at noon UTC, in UTC, so no zone can move it.
  const day = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
  return {
    time: (iso) => plainSpaces(time.format(new Date(Date.parse(iso)))),
    day: (dayKey) => plainSpaces(day.format(new Date(`${dayKey}T12:00:00Z`))),
  };
}

function hasClock(i: BriefingItem): boolean {
  return !i.allDay && !!i.at && !isDayKey(i.at);
}

// ── people ──────────────────────────────────────────────────────────────────

/**
 * Who an item is about, as a sentence subject: "You" when it is the reader's
 * own and the briefing addresses them; otherwise the roster names; null when
 * no one it concerns has a name the roster gives — then the sentence is
 * written without a person rather than with an invented one.
 */
function subjectFor(b: FamilyBriefing, ids: readonly string[]): { text: string; plural: boolean } | null {
  const me = b.recipient.memberId;
  if (b.addressee === 'person' && ids.includes(me)) {
    const others = ids.filter((id) => id !== me).map((id) => b.names[id]).filter(Boolean);
    return others.length ? { text: `You and ${list(others)}`, plural: true } : { text: 'You', plural: true };
  }
  const named = ids.map((id) => b.names[id]).filter((n): n is string => !!n);
  if (named.length === 0) return null;
  return { text: list(named), plural: named.length > 1 };
}

function whoSuffix(b: FamilyBriefing, ids: readonly string[]): string {
  const s = subjectFor(b, ids);
  if (!s) return '';
  return s.text === 'You' ? ' (you)' : ` (${s.text})`;
}

function familyLabel(name: string): string {
  return /\bfamily$/i.test(name) ? name : `${name} family`;
}

function greeting(b: FamilyBriefing): string {
  const hello = b.kind === 'evening' ? 'Good evening' : b.kind === 'morning' ? 'Good morning' : 'Hello';
  const who = b.addressee === 'family' && b.familyName ? familyLabel(b.familyName)
    : b.recipientName ?? (b.familyName ? familyLabel(b.familyName) : null);
  return who ? `${hello}, ${who}.` : `${hello}.`;
}

// ── shared sentences ────────────────────────────────────────────────────────

function groupByPeople(items: BriefingItem[]): BriefingItem[][] {
  const groups = new Map<string, BriefingItem[]>();
  for (const i of items) {
    const key = [...i.memberIds].sort().join(',');
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return [...groups.values()];
}

function appointmentSentences(b: FamilyBriefing, items: BriefingItem[], f: Fmt, when: 'today' | 'tomorrow'): string[] {
  return groupByPeople(items).map((group) => {
    const s = subjectFor(b, group[0].memberIds);
    const times = group.filter(hasClock).map((i) => f.time(i.at as string));
    const timePart = times.length === 0 ? ` ${when}` : group.length === 1 ? ` at ${times[0]}` : `, at ${list(times)}`;
    const what = group.length === 1 ? 'an appointment' : count(group.length, 'appointment', 'appointments');
    if (!s) return `There ${plural(group.length, 'is', 'are')} ${what}${timePart}.`;
    return `${s.text} ${s.plural ? 'have' : 'has'} ${what}${timePart}.`;
  });
}

function conflictSentences(b: FamilyBriefing, items: BriefingItem[], f: Fmt, withDay: boolean): string[] {
  const out = items.slice(0, CONFLICTS_SPELLED).map((c) => {
    const other = c.relatedTitles?.[0] ?? 'another event';
    const when = withDay && c.dayKey ? ` on ${f.day(c.dayKey)}` : '';
    const range = `${f.time(c.overlapStart as string)} to ${f.time(c.overlapEnd as string)}`;
    const shared = subjectFor(b, c.sharedMemberIds ?? []);
    const both = shared ? ` ${shared.text} ${shared.plural ? 'are' : 'is'} in both.` : '';
    return `${c.title} and ${other} overlap${when} from ${range}.${both}`;
  });
  const rest = items.length - CONFLICTS_SPELLED;
  if (rest > 0) out.push(`${capitalize(count(rest, 'more overlap', 'more overlaps'))} ${plural(rest, 'needs', 'need')} a look.`);
  return out;
}

function reminderSentences(b: FamilyBriefing, items: BriefingItem[], when: string): string[] {
  const important = items.filter((i) => i.important);
  const out = groupByPeople(important).map((group) => {
    const s = subjectFor(b, group[0].memberIds);
    const what = group.length === 1 ? 'an important reminder' : `${numberWord(group.length)} important reminders`;
    if (!s) return group[0].memberIds.length === 0
      ? `There ${plural(group.length, 'is', 'are')} ${group.length === 1 ? 'an important family reminder' : `${numberWord(group.length)} important family reminders`}.`
      : `There ${plural(group.length, 'is', 'are')} ${what}.`;
    return `${s.text} ${s.plural ? 'have' : 'has'} ${what}.`;
  });
  const others = items.length - important.length;
  if (others > 0) {
    const noun = important.length ? count(others, 'other reminder', 'other reminders') : count(others, 'reminder', 'reminders');
    out.push(`There ${plural(others, 'is', 'are')} ${noun} ${when}.`);
  }
  return out;
}

function approvalSentence(items: BriefingItem[], also: boolean): string | null {
  if (items.length === 0) return null;
  const tasks = items.filter((a) => a.subject === 'task').length;
  const money = items.filter((a) => a.subject === 'money').length;
  const other = items.length - tasks - money;
  const parts: string[] = [];
  if (tasks) parts.push(count(tasks, 'family task', 'family tasks'));
  if (money) parts.push(count(money, 'spending request', 'spending requests'));
  if (other) parts.push(count(other, 'request', 'requests'));
  return `You${also ? ' also' : ''} have ${list(parts)} awaiting approval.`;
}

function taskDueSentences(items: BriefingItem[], today: string): string[] {
  const overdue = items.filter((i) => i.overdue).length;
  const dueToday = items.filter((i) => !i.overdue && i.dayKey === today).length;
  const out: string[] = [];
  if (overdue) out.push(`${capitalize(count(overdue, 'task', 'tasks'))} ${plural(overdue, 'is', 'are')} overdue.`);
  if (dueToday) out.push(`${capitalize(count(dueToday, 'task', 'tasks'))} ${plural(dueToday, 'is', 'are')} due today.`);
  return out;
}

function dueWords(i: BriefingItem, b: FamilyBriefing, f: Fmt): string {
  const d = i.daysUntil ?? null;
  const day = i.dayKey ?? null;
  if (i.overdue) return day && day < b.asOfDate ? `was due on ${f.day(day)}` : hasClock(i) ? `was due at ${f.time(i.at as string)}` : 'is overdue';
  if (d === 0) return hasClock(i) ? `is due today at ${f.time(i.at as string)}` : 'is due today';
  if (d === 1) return 'is due tomorrow';
  return day ? `is due on ${f.day(day)}` : 'has no due date';
}

function closing(b: FamilyBriefing): string[] {
  return b.needsAttention ? [OFFER] : [];
}

// ── per kind ────────────────────────────────────────────────────────────────

function renderMorning(b: FamilyBriefing, f: Fmt): string[] {
  if (b.isQuiet) return ['There is nothing on your calendar today, and nothing is waiting on you.'];
  const today = sectionOf(b, 'today');
  const out: string[] = [today.length
    ? `You have ${count(today.length, 'scheduled activity', 'scheduled activities')} today.`
    : 'Nothing is scheduled today.'];
  out.push(...appointmentSentences(b, sectionOf(b, 'appointments'), f, 'today'));
  out.push(...conflictSentences(b, sectionOf(b, 'conflicts'), f, false));
  out.push(...reminderSentences(b, sectionOf(b, 'reminders'), 'for today'));
  out.push(...taskDueSentences(sectionOf(b, 'tasks_open'), b.asOfDate));
  const deadlines = sectionOf(b, 'deadlines');
  const passed = deadlines.filter((d) => d.overdue).length;
  const dueToday = deadlines.length - passed;
  if (passed) out.push(`${capitalize(count(passed, 'deadline', 'deadlines'))} ${plural(passed, 'has', 'have')} passed.`);
  if (dueToday) out.push(`${capitalize(count(dueToday, 'deadline', 'deadlines'))} ${plural(dueToday, 'is', 'are')} due today.`);
  const approval = approvalSentence(sectionOf(b, 'approvals'), out.length > 1 || today.length > 0);
  if (approval) out.push(approval);
  return out;
}

function renderEvening(b: FamilyBriefing, f: Fmt): string[] {
  if (b.isQuiet) return ['Nothing is left open today, and nothing is on your calendar for tomorrow.'];
  const out: string[] = [];
  const done = sectionOf(b, 'tasks_done').length;
  const open = sectionOf(b, 'tasks_open').length;
  if (done) out.push(`${capitalize(count(done, 'task', 'tasks'))} ${plural(done, 'was', 'were')} finished today.`);
  if (open) out.push(`${capitalize(count(open, 'task', 'tasks'))} due by today ${plural(open, 'is', 'are')} still open.`);
  const tomorrow = sectionOf(b, 'tomorrow');
  if (tomorrow.length) {
    const first = tomorrow.find(hasClock);
    const start = first ? `, starting with ${first.title} at ${f.time(first.at as string)}` : '';
    out.push(`Tomorrow you have ${count(tomorrow.length, 'scheduled activity', 'scheduled activities')}${start}.`);
    out.push(...appointmentSentences(b, tomorrow.filter((i) => i.sensitivity === 'health' || i.category === 'appointment'), f, 'tomorrow'));
  } else {
    out.push('Nothing is scheduled for tomorrow.');
  }
  out.push(...conflictSentences(b, sectionOf(b, 'conflicts'), f, false));
  out.push(...reminderSentences(b, sectionOf(b, 'reminders'), 'for tomorrow'));
  const approval = approvalSentence(sectionOf(b, 'approvals'), done + open + tomorrow.length > 0);
  if (approval) out.push(approval);
  return out;
}

function weeklyLine(b: FamilyBriefing, i: BriefingItem, f: Fmt): string {
  const who = whoSuffix(b, i.memberIds);
  switch (i.kind) {
    case 'event':
      return i.allDay || !hasClock(i) ? `${i.title}${who} all day` : `${i.title}${who} at ${f.time(i.at as string)}`;
    case 'reminder':
      return `reminder: ${i.title}${who}`;
    default:
      return `${i.title}${who} due`;
  }
}

function renderWeekly(b: FamilyBriefing, f: Fmt): string[] {
  const days = b.sections.filter((s): s is BriefingSection & { dayKey: string } => s.key.startsWith('day:') && !!s.dayKey);
  const planned = days.reduce((n, s) => n + s.items.length, 0);
  const out: string[] = [planned ? 'Here is the week ahead.' : 'Nothing is on your calendar for the next seven days.'];
  for (const d of days) {
    if (d.items.length === 0) continue;
    out.push(`${f.day(d.dayKey)}: ${d.items.map((i) => weeklyLine(b, i, f)).join('; ')}.`);
  }
  const overdue = sectionOf(b, 'tasks_open').length;
  if (overdue) out.push(`${capitalize(count(overdue, 'task', 'tasks'))} ${plural(overdue, 'is', 'are')} overdue.`);
  const passed = sectionOf(b, 'deadlines').length;
  if (passed) out.push(`${capitalize(count(passed, 'deadline', 'deadlines'))} ${plural(passed, 'has', 'have')} passed.`);
  out.push(...conflictSentences(b, sectionOf(b, 'conflicts'), f, true));
  const approval = approvalSentence(sectionOf(b, 'approvals'), planned > 0 || out.length > 1);
  if (approval) out.push(approval);
  return out;
}

function renderDeadlines(b: FamilyBriefing, f: Fmt): string[] {
  const items = sectionOf(b, 'deadlines');
  if (items.length === 0) return ['You have no deadlines coming up.'];
  return [
    `${capitalize(count(items.length, 'deadline needs', 'deadlines need'))} attention.`,
    ...items.map((i) => `${i.title}${whoSuffix(b, i.memberIds)} ${dueWords(i, b, f)}.`),
  ];
}

function renderFollowups(b: FamilyBriefing, f: Fmt): string[] {
  const open = sectionOf(b, 'tasks_open');
  const review = sectionOf(b, 'tasks_review');
  const redo = sectionOf(b, 'tasks_redo');
  if (open.length + review.length + redo.length === 0) return ['None of your tasks needs a follow-up.'];
  return [
    ...open.map((i) => `${i.title}${whoSuffix(b, i.memberIds)} ${dueWords(i, b, f)}.`),
    ...review.map((i) => `${i.title}${whoSuffix(b, i.memberIds)} is waiting for review.`),
    ...redo.map((i) => `${i.title}${whoSuffix(b, i.memberIds)} was sent back and needs another try.`),
  ];
}

function renderConflicts(b: FamilyBriefing, f: Fmt): string[] {
  const items = sectionOf(b, 'conflicts');
  if (items.length === 0) return ['You have no schedule conflicts coming up.'];
  return [
    `${capitalize(count(items.length, 'schedule conflict', 'schedule conflicts'))} ${plural(items.length, 'is', 'are')} coming up.`,
    ...conflictSentences(b, items, f, true),
  ];
}

/** The briefing as plain text, in the family's zone. */
export function renderBriefing(b: FamilyBriefing, opts: RenderOptions = {}): string {
  const f = formatters(b, opts.locale ?? DEFAULT_LOCALE);
  let body: string[];
  switch (b.kind) {
    case 'morning': body = renderMorning(b, f); break;
    case 'evening': body = renderEvening(b, f); break;
    case 'weekly_plan': body = renderWeekly(b, f); break;
    case 'deadline_alerts': body = renderDeadlines(b, f); break;
    case 'task_followups': body = renderFollowups(b, f); break;
    case 'conflict_warnings': body = renderConflicts(b, f); break;
    default: throw new Error('Unknown briefing kind');
  }
  return [greeting(b), ...body, ...closing(b)].join(' ');
}

// ── the optional rewrite, and its check ─────────────────────────────────────

const CLOCK = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\.?(?![a-z])|\b(\d{1,2}):(\d{2})\b/gi;
const NUMERAL = /\b\d+\b/g;
const WORD_NUMBER = new RegExp(`\\b(${NUMBER_WORDS.join('|')})\\b`, 'gi');

/** Clock times a text states, normalised to 24-hour `HH:MM`. */
export function clockTimesIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of plainSpaces(text).matchAll(CLOCK)) {
    let h: number, min: number;
    if (m[1] !== undefined) {
      h = Number(m[1]) % 12 + (m[3].toLowerCase() === 'p' ? 12 : 0);
      min = Number(m[2] ?? '0');
    } else {
      h = Number(m[4]);
      min = Number(m[5]);
    }
    out.add(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
  }
  return out;
}

/** Numbers a text states, digits and words alike, once clock times are taken out. */
export function numbersIn(text: string): Set<number> {
  const bare = plainSpaces(text).replace(CLOCK, ' ');
  const out = new Set<number>();
  for (const m of bare.matchAll(NUMERAL)) out.add(Number(m[0]));
  for (const m of bare.matchAll(WORD_NUMBER)) out.add(NUMBER_WORDS.indexOf(m[0].toLowerCase()));
  return out;
}

export type RewriteVerdict = { text: string; used: 'rewrite' | 'deterministic'; reason?: string };

/**
 * Whether a rewritten briefing may replace the deterministic one: a non-empty
 * string of sensible length that states no clock time and no number the
 * deterministic text does not. Otherwise the deterministic text, with why.
 */
export function acceptRewrite(candidate: unknown, deterministic: string): RewriteVerdict {
  const fallback = (reason: string): RewriteVerdict => ({ text: deterministic, used: 'deterministic', reason });
  if (typeof candidate !== 'string' || candidate.trim().length === 0) return fallback('empty');
  const text = candidate.trim();
  if (text.length > deterministic.length * 3 + 200) return fallback('too_long');
  const times = clockTimesIn(deterministic);
  for (const t of clockTimesIn(text)) if (!times.has(t)) return fallback('unverified_time');
  const numbers = numbersIn(deterministic);
  for (const n of numbersIn(text)) if (!numbers.has(n)) return fallback('unverified_number');
  return { text, used: 'rewrite' };
}

/** A rewriter sees the structured briefing only, and its answer is checked. */
export type BriefingRewriter = (briefing: FamilyBriefing) => Promise<string>;

export async function renderWithRewrite(b: FamilyBriefing, rewrite?: BriefingRewriter, opts: RenderOptions = {}): Promise<RewriteVerdict> {
  const deterministic = renderBriefing(b, opts);
  if (!rewrite) return { text: deterministic, used: 'deterministic' };
  try {
    // A copy: a rewriter that mutates its argument cannot change what is checked against.
    const candidate = await rewrite(JSON.parse(JSON.stringify(b)) as FamilyBriefing);
    return acceptRewrite(candidate, deterministic);
  } catch {
    return { text: deterministic, used: 'deterministic', reason: 'error' };
  }
}
