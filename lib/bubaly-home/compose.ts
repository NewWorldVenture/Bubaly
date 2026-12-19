// lib/bubaly-home/compose.ts — the words at the top of the Bubaly Bot home.
//
// PURE: no I/O, no clock, no locale of its own. The server loader
// (lib/bubaly-home/load.ts) reads the family's day and hands the counts in;
// this file turns them into the hero's one status line and the 3–5 suggestion
// chips under the composer. Kept apart from the loader so both can be
// unit-tested without a database (tests/bubaly-home-compose.test.ts).
//
// Two rules hold everywhere here:
//  - Real data only. A chip names a real event, task or gap; when there is
//    nothing real to say, it offers a question, never a made-up fact.
//  - A failed read is not good news. "Nothing needs you right now" is said only
//    when every source of that list answered (see `needsUnavailable`).

import type { DayPhase } from '@/lib/home/time-of-day';
import type { TodayItem } from '@/lib/home/today';

/** A catalogue lookup; the words live in lib/i18n/messages under `bubalyHome.*`. */
export type Translate = (key: string, params?: Record<string, string | number>) => string;
/** An ISO instant to a clock time in the FAMILY's zone (createFormat(..., tz).fmtTime). */
export type FormatTime = (iso: string) => string;

/** The next thing on today's schedule, as the hero and the chips name it. */
export type HomeNext = { title: string; at: string | null; allDay: boolean; href: string };

export type HomeSuggestion = { label: string; prompt: string };

/** A label short enough for a chip; the prompt keeps the whole title. */
export function shortLabel(text: string, max = 26): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

/**
 * The next timed item still ahead today; failing that, today's first all-day
 * item. `schedule` is buildToday's, already in time order.
 */
export function pickNext(schedule: readonly TodayItem[], nowMs: number): HomeNext | null {
  const timed = schedule.find((item) => {
    if (item.allDay || !item.at || !item.title.trim()) return false;
    const ms = Date.parse(item.at);
    return Number.isFinite(ms) && ms >= nowMs;
  });
  if (timed) return { title: timed.title.trim(), at: timed.at, allDay: false, href: timed.href };
  const allDay = schedule.find((item) => item.allDay && item.title.trim());
  return allDay ? { title: allDay.title.trim(), at: null, allDay: true, href: allDay.href } : null;
}

export type StatusInput = {
  /** Every item waiting on a person (summarizeNeeds(...).total). */
  needsTotal: number;
  /** A source of that list did not answer: the count is then a floor, not a fact. */
  needsUnavailable: boolean;
  next: HomeNext | null;
  /** Today's tasks that are past due (buildToday(...).overdue). */
  overdue: number;
  /** Parents and adults give the OK; everyone else is told the family has things waiting. */
  manager?: boolean;
};

/**
 * One calm line under the greeting, e.g.
 * "2 things need your OK · Next: Soccer at 5:30 PM".
 */
export function buildStatusLine(input: StatusInput, t: Translate, fmtTime: FormatTime): string {
  const parts: string[] = [];
  const needs = Math.max(0, Math.trunc(input.needsTotal));
  if (needs > 0 && input.manager === false) parts.push(needs === 1 ? t('bubalyHome.status.waitingOne') : t('bubalyHome.status.waitingMany', { n: needs }));
  else if (needs > 0) parts.push(needs === 1 ? t('bubalyHome.status.needsOne') : t('bubalyHome.status.needsMany', { n: needs }));
  else if (input.needsUnavailable) parts.push(t('bubalyHome.status.needsUnknown'));
  else parts.push(t('bubalyHome.status.nothingNeedsYou'));

  if (input.next) {
    parts.push(input.next.allDay || !input.next.at
      ? t('bubalyHome.status.nextAllDay', { title: input.next.title })
      : t('bubalyHome.status.next', { title: input.next.title, time: fmtTime(input.next.at) }));
  }

  const overdue = Math.max(0, Math.trunc(input.overdue));
  if (overdue > 0) parts.push(overdue === 1 ? t('bubalyHome.status.overdueOne') : t('bubalyHome.status.overdueMany', { n: overdue }));

  return parts.join(' · ');
}

export type SuggestionInput = {
  /** A child's surface (roleSurface(role).tone === 'kid'): kid-appropriate asks only. */
  kid: boolean;
  /** Parents and adults (isManager): they are the ones who give an OK. */
  manager: boolean;
  phase: DayPhase;
  needsTotal: number;
  next: HomeNext | null;
  /** The most pressing overdue task, when there is one. */
  overdueTask: { title: string } | null;
  /** Tonight's dinner: true planned, false not planned, null when the read failed. */
  dinnerPlanned: boolean | null;
};

/** 3–5 chips under the composer, built from the family's own day. */
export function buildSuggestions(input: SuggestionInput, t: Translate, fmtTime: FormatTime, max = 5): HomeSuggestion[] {
  const out: HomeSuggestion[] = [];
  const add = (label: string, prompt: string) => {
    if (out.length >= max || !label.trim() || !prompt.trim()) return;
    if (out.some((s) => s.label === label || s.prompt === prompt)) return;
    out.push({ label, prompt });
  };
  const next = input.next;
  const nextTime = next && !next.allDay && next.at ? fmtTime(next.at) : null;

  if (input.kid) {
    add(t('bubalyHome.suggest.kidTodayLabel'), t('bubalyHome.suggest.kidTodayPrompt'));
    if (next) add(t('bubalyHome.suggest.kidNextLabel', { title: shortLabel(next.title, 18) }), t('bubalyHome.suggest.kidNextPrompt', { title: next.title }));
    add(t('bubalyHome.suggest.kidChoresLabel'), t('bubalyHome.suggest.kidChoresPrompt'));
    add(t('bubalyHome.suggest.kidHomeworkLabel'), t('bubalyHome.suggest.kidHomeworkPrompt'));
    add(t('bubalyHome.suggest.kidFunLabel'), t('bubalyHome.suggest.kidFunPrompt'));
    return out;
  }

  if (input.manager && input.needsTotal > 0) add(t('bubalyHome.suggest.needsLabel'), t('bubalyHome.suggest.needsPrompt'));
  if (next) {
    add(
      t('bubalyHome.suggest.nextLabel', { title: shortLabel(next.title, 18) }),
      nextTime
        ? t('bubalyHome.suggest.nextPrompt', { title: next.title, time: nextTime })
        : t('bubalyHome.suggest.nextAllDayPrompt', { title: next.title }),
    );
  }
  if (input.overdueTask?.title.trim()) {
    const title = input.overdueTask.title.trim();
    add(t('bubalyHome.suggest.overdueLabel', { title: shortLabel(title, 18) }), t('bubalyHome.suggest.overduePrompt', { title }));
  }
  // Only before dinner: at night, tonight's dinner is history.
  if (input.dinnerPlanned === false && input.phase !== 'night') add(t('bubalyHome.suggest.dinnerLabel'), t('bubalyHome.suggest.dinnerPrompt'));

  const today: [string, string] = ['bubalyHome.suggest.todayLabel', 'bubalyHome.suggest.todayPrompt'];
  const tomorrow: [string, string] = ['bubalyHome.suggest.tomorrowLabel', 'bubalyHome.suggest.tomorrowPrompt'];
  const dinners: [string, string] = ['bubalyHome.suggest.weekDinnersLabel', 'bubalyHome.suggest.weekDinnersPrompt'];
  const forgetting: [string, string] = ['bubalyHome.suggest.forgettingLabel', 'bubalyHome.suggest.forgettingPrompt'];
  const fallbacks = input.phase === 'evening' || input.phase === 'night'
    ? [tomorrow, today, dinners, forgetting]
    : [today, dinners, forgetting, tomorrow];
  // The day's own question whenever there is room, then up to four chips in all.
  fallbacks.forEach(([labelKey, promptKey], i) => {
    if (i === 0 || out.length < Math.min(max, 4)) add(t(labelKey), t(promptKey));
  });
  return out;
}

/** One line on the Today rail, with its time already in the family's zone. */
export type HomeTodayItem = {
  key: string;
  kind: TodayItem['kind'];
  title: string;
  href: string;
  /** "5:30 PM", "All day", or null for a date-only task. */
  timeLabel: string | null;
  memberId: string | null;
  /** "Due today" / "Overdue by 2 days", or a schedule insight's reason. */
  reason: string;
  overdue: boolean;
  /** A schedule insight's severity, when the event has one. */
  severity: 'urgent' | 'warn' | 'info' | null;
  /** Already over today (a timed event whose start has passed). */
  past: boolean;
};

/** buildToday's item → the rail's line, with the clock in the family's zone. */
export function toHomeTodayItem(
  item: TodayItem,
  fmt: { time: (iso: string) => string; t: (key: string, params?: Record<string, string | number>) => string; allDay: string },
  nowMs: number,
): HomeTodayItem {
  const atMs = item.at ? Date.parse(item.at) : NaN;
  const timed = item.kind !== 'todo' && !item.allDay && Number.isFinite(atMs);
  return {
    key: item.key,
    kind: item.kind,
    title: item.title,
    href: item.href,
    timeLabel: item.allDay ? fmt.allDay : timed ? fmt.time(item.at!) : null,
    memberId: item.memberId,
    // An insight's words come from the catalogue ("Leave by 5:25 PM…"), in the reader's language.
    reason: item.insight ? fmt.t(item.insight.reasonKey, item.insight.params) : item.reason,
    overdue: item.bucket === 'overdue',
    severity: item.insight?.severity ?? null,
    past: item.bucket === 'today' && timed && item.kind === 'event' && atMs < nowMs,
  };
}

/** A family member as the home's family list shows them. */
export type HomeMember = {
  id: string;
  name: string;
  color: string | null;
  role: string;
  isMe: boolean;
};

/** Counts for the phone's status chips; null when the section could not be read. */
export type HomeCounts = { needs: number | null; today: number | null; working: number; done: number | null };
