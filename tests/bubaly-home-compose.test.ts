// The Bubaly Bot home's words: the hero's one status line and the suggestion
// chips under the composer (lib/bubaly-home/compose.ts). Pure, so driven here
// with fixed rows, the real English catalogue and a fixed clock formatter.
import { describe, expect, it } from 'vitest';
import { getMessages, translate } from '@/lib/i18n/messages';
import {
  buildStatusLine, buildSuggestions, pickNext, shortLabel, toHomeTodayItem,
  type HomeNext, type SuggestionInput,
} from '@/lib/bubaly-home/compose';
import type { TodayItem } from '@/lib/home/today';

const t = (key: string, params?: Record<string, string | number>) => translate(getMessages('en-US'), key, params);
const fmtTime = (iso: string) => `T(${iso.slice(11, 16)})`;
const NOW = Date.parse('2026-12-19T15:00:00Z');

function item(over: Partial<TodayItem>): TodayItem {
  return {
    key: 'event:x', kind: 'event', id: 'x', title: 'Soccer', href: '/dashboard/calendar',
    at: '2026-12-19T17:30:00Z', allDay: false, memberId: null, reason: 'Today', bucket: 'today', ...over,
  };
}

describe('pickNext', () => {
  it('takes the next timed item still ahead, skipping what already started', () => {
    const next = pickNext([
      item({ key: 'a', title: 'Breakfast', at: '2026-12-19T08:00:00Z' }),
      item({ key: 'b', title: 'Soccer', at: '2026-12-19T17:30:00Z' }),
      item({ key: 'c', title: 'Bath', at: '2026-12-19T19:00:00Z' }),
    ], NOW);
    expect(next).toEqual({ title: 'Soccer', at: '2026-12-19T17:30:00Z', allDay: false, href: '/dashboard/calendar' });
  });

  it('falls back to an all-day item, and to nothing on an empty day', () => {
    expect(pickNext([item({ title: 'Grandma visits', allDay: true, at: '2026-12-19' })], NOW))
      .toEqual({ title: 'Grandma visits', at: null, allDay: true, href: '/dashboard/calendar' });
    expect(pickNext([], NOW)).toBeNull();
    expect(pickNext([item({ title: '   ' })], NOW)).toBeNull();
  });
});

describe('buildStatusLine', () => {
  const next: HomeNext = { title: 'Soccer', at: '2026-12-19T17:30:00Z', allDay: false, href: '/dashboard/calendar' };

  it('names what needs an OK and what is next, in the family clock', () => {
    expect(buildStatusLine({ needsTotal: 2, needsUnavailable: false, next, overdue: 0 }, t, fmtTime))
      .toBe('2 things need your OK · Next: Soccer at T(17:30)');
    expect(buildStatusLine({ needsTotal: 1, needsUnavailable: false, next: null, overdue: 3 }, t, fmtTime))
      .toBe('1 thing needs your OK · 3 things are overdue');
  });

  it('says nothing needs you only when every source answered', () => {
    expect(buildStatusLine({ needsTotal: 0, needsUnavailable: false, next: null, overdue: 0 }, t, fmtTime))
      .toBe('Nothing needs you right now');
    const unknown = buildStatusLine({ needsTotal: 0, needsUnavailable: true, next: null, overdue: 0 }, t, fmtTime);
    expect(unknown).not.toContain('Nothing needs you');
    expect(unknown).toBe("I couldn't check everything that needs you");
  });

  it('keeps a real count when part of the list could not be read', () => {
    expect(buildStatusLine({ needsTotal: 2, needsUnavailable: true, next: null, overdue: 0 }, t, fmtTime))
      .toBe('2 things need your OK');
  });

  it('tells someone who does not give the OK that things are waiting, not that they need their OK', () => {
    expect(buildStatusLine({ needsTotal: 2, needsUnavailable: false, next: null, overdue: 0, manager: false }, t, fmtTime))
      .toBe('2 things are waiting on the family');
  });

  it('words an all-day item without a time', () => {
    expect(buildStatusLine({ needsTotal: 0, needsUnavailable: false, next: { ...next, allDay: true, at: null }, overdue: 1 }, t, fmtTime))
      .toBe('Nothing needs you right now · Today: Soccer · 1 thing is overdue');
  });
});

describe('buildSuggestions', () => {
  const base: SuggestionInput = {
    kid: false, manager: true, phase: 'midday', needsTotal: 0, next: null, overdueTask: null, dinnerPlanned: true,
  };

  it('builds 3 to 5 chips, each with a label and a prompt', () => {
    for (const input of [base, { ...base, needsTotal: 2, next: { title: 'Soccer', at: '2026-12-19T17:30:00Z', allDay: false, href: '/x' }, overdueTask: { title: 'Pay the water bill' }, dinnerPlanned: false }]) {
      const chips = buildSuggestions(input, t, fmtTime);
      expect(chips.length).toBeGreaterThanOrEqual(3);
      expect(chips.length).toBeLessThanOrEqual(5);
      for (const chip of chips) {
        expect(chip.label.trim()).not.toBe('');
        expect(chip.prompt.trim()).not.toBe('');
        expect(chip.label).not.toContain('bubalyHome.');
      }
      expect(new Set(chips.map((c) => c.label)).size).toBe(chips.length);
    }
  });

  it('leads with the real day: approvals, the next event, an overdue task, tonight\'s dinner', () => {
    const chips = buildSuggestions({
      ...base, needsTotal: 2, dinnerPlanned: false,
      next: { title: 'Soccer practice', at: '2026-12-19T17:30:00Z', allDay: false, href: '/x' },
      overdueTask: { title: 'Pay the water bill' },
    }, t, fmtTime);
    expect(chips.map((c) => c.label)).toEqual([
      'What needs my OK?', 'Get ready for Soccer practice', 'Sort out Pay the water bill', 'Plan dinner tonight', "What's on today?",
    ]);
    expect(chips[1].prompt).toContain('T(17:30)');
    expect(chips[2].prompt).toContain('Pay the water bill');
  });

  it('offers no approvals chip to someone who does not give an OK, and no dinner chip at night or when planned or unknown', () => {
    const teen = buildSuggestions({ ...base, manager: false, needsTotal: 3 }, t, fmtTime);
    expect(teen.map((c) => c.label)).not.toContain('What needs my OK?');
    for (const input of [{ ...base, dinnerPlanned: true }, { ...base, dinnerPlanned: null }, { ...base, dinnerPlanned: false, phase: 'night' as const }]) {
      expect(buildSuggestions(input, t, fmtTime).map((c) => c.label)).not.toContain('Plan dinner tonight');
    }
  });

  it('looks to tomorrow in the evening', () => {
    expect(buildSuggestions({ ...base, phase: 'evening' }, t, fmtTime)[0].label).toBe("What's tomorrow like?");
  });

  it('gives a child kid-appropriate chips only', () => {
    const chips = buildSuggestions({
      ...base, kid: true, manager: false, needsTotal: 4, dinnerPlanned: false,
      next: { title: 'Swim lesson', at: '2026-12-19T17:30:00Z', allDay: false, href: '/x' },
      overdueTask: { title: 'Pay the water bill' },
    }, t, fmtTime);
    expect(chips.map((c) => c.label)).toEqual(["What's my day?", 'When is Swim lesson?', 'My chores', 'Homework help', 'Tell me something fun']);
  });

  it('shortens a long title in the label but keeps it whole in the prompt', () => {
    const title = 'Parent-teacher conference about the spring term';
    const [chip] = buildSuggestions({ ...base, next: { title, at: '2026-12-19T17:30:00Z', allDay: false, href: '/x' } }, t, fmtTime);
    expect(chip.label.length).toBeLessThan(40);
    expect(chip.label.endsWith('…')).toBe(true);
    expect(chip.prompt).toContain(title);
  });
});

describe('shortLabel', () => {
  it('leaves short text alone and trims long text with an ellipsis', () => {
    expect(shortLabel('  Soccer   practice ')).toBe('Soccer practice');
    expect(shortLabel('abcdefghij', 6)).toBe('abcde…');
  });
});

describe('toHomeTodayItem', () => {
  const fmt = { time: fmtTime, t, allDay: 'All day' };

  it('prints a timed event in the family clock and marks one already started as past', () => {
    expect(toHomeTodayItem(item({ at: '2026-12-19T17:30:00Z' }), fmt, NOW)).toMatchObject({ timeLabel: 'T(17:30)', past: false, overdue: false, severity: null });
    expect(toHomeTodayItem(item({ at: '2026-12-19T08:00:00Z' }), fmt, NOW)).toMatchObject({ past: true });
  });

  it('gives an all-day item its label and a date-only task no time', () => {
    expect(toHomeTodayItem(item({ allDay: true, at: '2026-12-19' }), fmt, NOW).timeLabel).toBe('All day');
    expect(toHomeTodayItem(item({ kind: 'todo', at: null, bucket: 'overdue', reason: 'Overdue by 2 days' }), fmt, NOW))
      .toMatchObject({ timeLabel: null, overdue: true, reason: 'Overdue by 2 days', past: false });
  });

  it("words a schedule insight from the catalogue, in the reader's language", () => {
    const insight = { reasonKey: 'bubalyHome.status.next', params: { title: 'X', time: 'Y' }, severity: 'warn', reason: 'english' } as unknown as TodayItem['insight'];
    expect(toHomeTodayItem(item({ insight }), fmt, NOW)).toMatchObject({ reason: 'Next: X at Y', severity: 'warn' });
  });
});
