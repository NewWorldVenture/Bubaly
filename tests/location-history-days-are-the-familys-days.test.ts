import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { groupHistoryByDay } from '@/lib/location/overview';

// The Family Locator's history (components/modules/locator-module.tsx) groups
// arrivals and departures under Today, Yesterday and a dated heading. The day
// of each event was read with the device's getFullYear/getMonth/getDate, so a
// parent travelling, or any phone set to another zone, saw the family's
// evening under the wrong day: an Auckland family's 11 pm Friday arrival read
// as "Today" on Saturday morning wherever the phone was behind Auckland. The
// app's days are the family's (TIME-003): the history is now keyed on the
// family's calendar, from the family clock's zone.
//
// Auckland (NZST, UTC+12 in June) is none of the zones CI runs the suite in,
// so the device's day differs from the family's in every run.

const NOW = new Date('2026-06-26T13:00:00Z'); // Saturday 27 June, 01:00 in Auckland
const event = (id: string, occurred_at: string) =>
  ({ id, member_id: 'member-1', place_name: id, event_type: 'arrived', occurred_at });
const EVENTS = [
  event('school', '2026-06-26T12:30:00Z'), // Saturday 00:30 in Auckland: today
  event('pool', '2026-06-26T11:00:00Z'),   // Friday 23:00: yesterday
  event('park', '2026-06-25T11:30:00Z'),   // Thursday 23:30
];

describe('the location history is grouped on the family\'s days', () => {
  it('puts each event under the family\'s Today, Yesterday or date', () => {
    const days = groupHistoryByDay(EVENTS, NOW, 'en-US', undefined, 'Pacific/Auckland');
    expect(days.map((d) => [d.key, d.label, d.events.map((e) => e.id)])).toEqual([
      ['2026-06-27', 'Today', ['school']],
      ['2026-06-26', 'Yesterday', ['pool']],
      ['2026-06-25', 'Thursday, Jun 25', ['park']],
    ]);
    expect(days[0].isToday).toBe(true);
  });

  it('the locator hands the family clock\'s zone to the grouping', () => {
    const source = readFileSync('components/modules/locator-module.tsx', 'utf8');
    expect(source).toMatch(/groupHistoryByDay\([\s\S]{0,400}clock\.timeZone/);
  });
});
