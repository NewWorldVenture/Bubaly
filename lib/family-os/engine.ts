// The model behind every Family OS bot is Bubaly_Bot's runtime: one engine,
// shared by the Chief of Staff and every member bot, with the model connection
// configured once on the runtime and its keys kept server-side there.
//
// This file is the boundary the family code talks to. It asks the engine one
// question — "what does this family request mean?" — and validates the answer
// as untrusted input before anything acts on it, because a model's output is
// no more trustworthy than the email or message that prompted it.
//
// Two engines exist:
//   - MockBotEngine: deterministic, offline, used by tests and the demo and
//     whenever the runtime is not configured. It understands a small set of
//     scheduling phrasings and says so in its `kind`.
//   - The runtime engine (roadmap phase 2) sends the same request over the
//     signed bubaly.com → Bubaly_Bot bridge (lib/bubaly-runtime) and returns
//     the runtime's structured answer. It is not built yet, so
//     `defaultFamilyBotEngine` always returns the mock today.

import { addDaysToDayKey, dayKeyInTz } from '@/lib/services/scope';

export type FamilyIntent =
  | {
      kind: 'schedule_family_event';
      title: string;
      /** Family-local YYYY-MM-DD. */
      dayKey: string;
      /** Family-local hours to search, end exclusive. */
      window: { startHour: number; endHour: number };
      durationMin: number;
      /** Who should attend. `adults` = every adult and parent in the family. */
      participants: 'adults' | 'everyone';
    }
  /** A request that names something to do, just not a family event: the specialists' work. */
  | { kind: 'other' }
  | { kind: 'unsupported'; reason: string };

export type InterpretInput = { text: string; now: Date; timezone: string };

export interface BotEngine {
  readonly kind: 'mock' | 'bubaly_bot_runtime';
  interpret(input: InterpretInput): Promise<unknown>;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

/** Day of week (0 = Sunday) of a YYYY-MM-DD key. Noon UTC keeps the date stable. */
export function weekdayOf(dayKey: string): number {
  return new Date(`${dayKey}T12:00:00Z`).getUTCDay();
}

/**
 * "next Friday", read the way most people mean it: the Friday in the coming
 * week (weeks start Monday). Said on Monday 14 Dec through Sunday 20 Dec, it is
 * Friday 25 Dec. The Chief of Staff always states the resolved date back, so a
 * person who meant "this Friday" sees it before anything is booked.
 */
export function nextWeekday(todayKey: string, weekday: number): string {
  const today = weekdayOf(todayKey);
  const daysSinceMonday = (today + 6) % 7;
  const nextMonday = addDaysToDayKey(todayKey, 7 - daysSinceMonday);
  return addDaysToDayKey(nextMonday, (weekday + 6) % 7);
}

/** "this Friday" / "Friday": the next one on or after today. */
export function upcomingWeekday(todayKey: string, weekday: number): string {
  const ahead = (weekday - weekdayOf(todayKey) + 7) % 7;
  return addDaysToDayKey(todayKey, ahead);
}

const MEALS: Record<string, { title: string; window: { startHour: number; endHour: number }; durationMin: number }> = {
  breakfast: { title: 'Family breakfast', window: { startHour: 7, endHour: 10 }, durationMin: 60 },
  brunch: { title: 'Family brunch', window: { startHour: 10, endHour: 13 }, durationMin: 90 },
  lunch: { title: 'Family lunch', window: { startHour: 11, endHour: 14 }, durationMin: 60 },
  dinner: { title: 'Family dinner', window: { startHour: 17, endHour: 21 }, durationMin: 90 },
};

/**
 * Offline stand-in for the runtime. Narrow on purpose: a meal request it can
 * read is an event, a meal request missing its day is `unsupported`, and
 * anything else is `other`, for the specialists. It never guesses an event.
 */
export class MockBotEngine implements BotEngine {
  readonly kind = 'mock' as const;

  async interpret({ text, now, timezone }: InterpretInput): Promise<FamilyIntent> {
    const lower = text.toLowerCase();
    const meal = Object.keys(MEALS).find((m) => new RegExp(`\\b${m}\\b`).test(lower));
    if (!meal || !/\b(schedule|plan|set up|organi[sz]e|book|arrange)\b/.test(lower)) {
      return { kind: 'other' };
    }
    const todayKey = dayKeyInTz(now, timezone);
    let dayKey: string | null = null;
    if (/\btomorrow\b/.test(lower)) dayKey = addDaysToDayKey(todayKey, 1);
    else if (/\btoday\b|\btonight\b/.test(lower)) dayKey = todayKey;
    else {
      const match = lower.match(/\b(next|this)?\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
      if (match) {
        const weekday = WEEKDAYS.indexOf(match[2] as (typeof WEEKDAYS)[number]);
        dayKey = match[1] === 'next' ? nextWeekday(todayKey, weekday) : upcomingWeekday(todayKey, weekday);
      }
    }
    if (!dayKey) return { kind: 'unsupported', reason: 'Which day should it be? The request names no day.' };
    const preset = MEALS[meal];
    return {
      kind: 'schedule_family_event',
      title: preset.title,
      dayKey,
      window: preset.window,
      durationMin: preset.durationMin,
      participants: /\b(kids|children|everyone|whole family)\b/.test(lower) ? 'everyone' : 'adults',
    };
  }
}

/** Today there is only the mock. The runtime engine replaces it once the bridge carries interpret requests (roadmap phase 2). */
export function defaultFamilyBotEngine(): BotEngine {
  return new MockBotEngine();
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validate an engine answer. Anything malformed becomes `unsupported` rather
 * than being repaired, so a confused or manipulated model cannot produce an
 * action the family did not ask for.
 */
export function parseFamilyIntent(raw: unknown): FamilyIntent {
  const bad = (reason: string): FamilyIntent => ({ kind: 'unsupported', reason });
  if (!raw || typeof raw !== 'object') return bad('The engine returned nothing usable.');
  const value = raw as Record<string, unknown>;
  if (value.kind === 'other') return { kind: 'other' };
  if (value.kind === 'unsupported') {
    return bad(typeof value.reason === 'string' && value.reason.trim() ? value.reason.slice(0, 300) : 'Not something I can do yet.');
  }
  if (value.kind !== 'schedule_family_event') return bad('The engine returned an unknown request type.');
  const { title, dayKey, window, durationMin, participants } = value;
  if (typeof title !== 'string' || !title.trim() || title.length > 120) return bad('The event needs a short title.');
  if (typeof dayKey !== 'string' || !DAY_KEY.test(dayKey) || Number.isNaN(Date.parse(`${dayKey}T00:00:00Z`))) return bad('The engine named an invalid day.');
  if (!window || typeof window !== 'object') return bad('The engine named no time window.');
  const { startHour, endHour } = window as Record<string, unknown>;
  if (!Number.isInteger(startHour) || !Number.isInteger(endHour) || (startHour as number) < 0 || (endHour as number) > 24
    || (endHour as number) <= (startHour as number)) return bad('The engine named an invalid time window.');
  if (!Number.isInteger(durationMin) || (durationMin as number) < 15 || (durationMin as number) > 12 * 60) return bad('The engine named an invalid length.');
  if (participants !== 'adults' && participants !== 'everyone') return bad('The engine named no attendees.');
  return {
    kind: 'schedule_family_event',
    title: title.trim(),
    dayKey,
    window: { startHour: startHour as number, endHour: endHour as number },
    durationMin: durationMin as number,
    participants,
  };
}
