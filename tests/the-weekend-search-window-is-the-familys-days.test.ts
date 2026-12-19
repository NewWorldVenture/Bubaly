import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { discoveryWindow } from '@/lib/weekend/normalize';

// The weekend planner's event search (POST /api/weekend/discover) asks
// Ticketmaster for events between `startISO` and `endISO`, from
// `discoveryWindow(days)`. The window ended at 23:59:59 UTC on the day `days`
// after now, so it was Greenwich's day, not the family's:
//   - a Los Angeles family searching "this weekend" on Friday evening (already
//     Saturday in UTC) got a window running into Monday afternoon;
//   - a Tokyo family searching on Saturday morning got one ending on Monday
//     morning, and a family east of Greenwich lost the evening of its last day
//     whenever the UTC date lagged.
// The route already knew the family's zone (it reads all-day events there), and
// now hands it to the window: the window ends one second before the family's
// local midnight after its last day.

describe('the weekend search window is the family\'s days', () => {
  it('a Los Angeles family on Friday evening searches through Sunday night, not into Monday', () => {
    // 20:00 PDT on Friday 26 June is 03:00 UTC on Saturday.
    const { startISO, endISO } = discoveryWindow(2, new Date('2026-06-27T03:00:00Z'), 'America/Los_Angeles');
    expect(startISO).toBe('2026-06-27T03:00:00.000Z');
    // Sunday 28 June 23:59:59 PDT.
    expect(endISO).toBe('2026-06-29T06:59:59.000Z');
  });

  it('a Tokyo family on Saturday morning searches through Sunday night, Tokyo time', () => {
    // 09:00 JST on Saturday 27 June is 00:00 UTC.
    const { endISO } = discoveryWindow(1, new Date('2026-06-27T00:00:00Z'), 'Asia/Tokyo');
    // Sunday 28 June 23:59:59 JST.
    expect(endISO).toBe('2026-06-28T14:59:59.000Z');
  });

  it('keeps the UTC window when no zone is known (control)', () => {
    const { endISO } = discoveryWindow(6, new Date('2026-06-23T12:00:00Z'));
    expect(endISO).toBe('2026-06-29T23:59:59.000Z');
    expect(discoveryWindow(6, new Date('2026-06-23T12:00:00Z'), 'Not/AZone').endISO).toBe('2026-06-29T23:59:59.000Z');
  });

  it('the discover route hands the family\'s zone to the window', () => {
    const route = readFileSync('app/api/weekend/discover/route.ts', 'utf8');
    expect(route).toMatch(/discoveryWindow\(windowDays,\s*new Date\(\),\s*familyZone\)/);
  });
});
