// "Paste anything" (lib/migrate/paste.ts): a parent leaving an app with no
// export pastes what they can copy, and Bubaly proposes events, to-dos and
// grocery items for them to check. These pin the promises the switch page
// makes about that proposal:
//
//   * a day or time is the FAMILY's, read on their clock wherever the browser is;
//   * nothing becomes an event on a day the text did not name — a numeric date
//     ("12/14") or a clock time with no day is asked about, never guessed;
//   * a line about money is a to-do, not something on the calendar;
//   * the same item pasted twice comes back once, and an email's signature or
//     a ticked-off line starts unticked.
import { describe, expect, it } from 'vitest';
import { pastedRowToSaveItem, sortPastedText, type PastedItem } from '@/lib/migrate/paste';

// Friday 18 December 2026, 15:00 UTC: Friday morning in New York and Los
// Angeles, Friday afternoon in London, already SATURDAY the 19th in Tokyo
// and Sydney.
const NOW = new Date('2026-12-18T15:00:00Z');

const one = (text: string, zone: string, now = NOW): PastedItem => {
  const items = sortPastedText(text, now, zone);
  expect(items, `expected one item from ${JSON.stringify(text)}`).toHaveLength(1);
  return items[0];
};

describe('a schedule line lands on the family’s clock', () => {
  it.each([
    ['America/New_York', '2026-12-22T22:00:00.000Z'],
    ['Europe/London', '2026-12-22T17:00:00.000Z'],
    ['America/Los_Angeles', '2026-12-23T01:00:00.000Z'],
    ['Asia/Tokyo', '2026-12-22T08:00:00.000Z'],
    ['Australia/Sydney', '2026-12-22T06:00:00.000Z'],
  ])('%s: "Soccer practice Tuesday 5pm" is 5 pm on their Tuesday', (zone, instant) => {
    expect(one('Soccer practice Tuesday 5pm', zone)).toMatchObject({
      kind: 'event', title: 'Soccer practice', allDay: false, startsAt: instant, day: '2026-12-22', confident: true,
    });
  });

  it.each([
    ['America/New_York', '2026-12-21T23:00:00.000Z'],
    ['Europe/London', '2026-12-21T18:00:00.000Z'],
    ['Asia/Tokyo', '2026-12-21T09:00:00.000Z'],
  ])('%s: a month-name date with a time keeps both, and says the year was inferred', (zone, instant) => {
    expect(one('Winter concert Dec 21 at 6pm in the gym', zone)).toMatchObject({
      kind: 'event', title: 'Winter concert in the gym', startsAt: instant, day: '2026-12-21', yearGuessed: true,
    });
  });

  it('reads "tomorrow" as the family’s tomorrow, not the server’s', () => {
    // 15:00Z is already Saturday 02:00 in Sydney, so tomorrow is Sunday the 20th.
    expect(one('Dentist tomorrow at 9am', 'Australia/Sydney')).toMatchObject({
      kind: 'event', startsAt: '2026-12-19T22:00:00.000Z', day: '2026-12-20',
    });
    expect(one('Dentist tomorrow at 9am', 'America/New_York')).toMatchObject({
      kind: 'event', startsAt: '2026-12-19T14:00:00.000Z', day: '2026-12-19',
    });
  });

  it('moves a time the clocks skip to the first minute that exists', () => {
    // Los Angeles jumps from 02:00 to 03:00 on 8 March 2026.
    const item = one('Early swim March 8 at 2:30am', 'America/Los_Angeles', new Date('2026-03-01T20:00:00Z'));
    expect(item).toMatchObject({ kind: 'event', startsAt: '2026-03-08T10:00:00.000Z', day: '2026-03-08' });
  });

  it('reads an ISO date exactly, with no year to check', () => {
    const item = one('2027-01-09 Science fair', 'Europe/London');
    expect(item).toMatchObject({ kind: 'event', title: 'Science fair', allDay: true, day: '2027-01-09' });
    expect(item.yearGuessed).toBeFalsy();
  });

  it('gives a date with no year the next one, but keeps a date from the last month this year', () => {
    expect(one('School closed January 5', 'America/New_York')).toMatchObject({ kind: 'event', allDay: true, day: '2027-01-05' });
    expect(one('Nov 3 parent evening', 'America/New_York')).toMatchObject({ day: '2027-11-03' });
    expect(one('Dec 10 recital', 'America/New_York')).toMatchObject({ day: '2026-12-10' });
    expect(one('21st December 2026 nativity play', 'Europe/London')).toMatchObject({ day: '2026-12-21', allDay: true });
  });
});

describe('it never invents a date', () => {
  it.each(['America/New_York', 'Europe/Berlin', 'Asia/Kolkata'])('%s: a numeric date is asked about, not read', (zone) => {
    // 12/14 is 14 December in the US and nonsense in most of Europe; 3/4 is
    // either March or April. Neither is guessed.
    expect(one('Picture day 12/14', zone)).toMatchObject({ kind: 'task', day: null, needsDate: true });
    expect(one('Book fair 3/4', zone)).toMatchObject({ kind: 'task', day: null, needsDate: true });
  });

  it('asks about a clock time with no day instead of placing it today or tomorrow', () => {
    expect(one('Swim 5:30pm', 'America/New_York')).toMatchObject({ kind: 'task', title: 'Swim', day: null, needsDate: true });
  });

  it('asks about a day that does not exist', () => {
    expect(one('Feb 30 bake sale', 'Europe/London')).toMatchObject({ kind: 'task', day: null, needsDate: true });
  });

  it('does not put "tonight" at a time the text never gave', () => {
    expect(one('Bins out tonight', 'Australia/Sydney')).toMatchObject({ kind: 'event', allDay: true, day: '2026-12-19' });
    expect(one('Bins out tonight', 'Australia/Sydney').startsAt).toBeUndefined();
  });

  it('makes a line with no day a to-do with no due date', () => {
    expect(one('Sign permission slip', 'America/New_York')).toMatchObject({ kind: 'task', title: 'Sign permission slip', day: null });
  });

  it('never proposes an event without its day or its instant, whatever is pasted', () => {
    const text = [
      'Soccer practice Tuesday 5pm', 'Swim 5:30pm', 'Picture day 12/14', 'Concert Dec 21', 'Pay fees Friday',
      'Bins out tonight', 'Lunch at noon', 'Party in 3 days', 'Feb 30 thing', 'the 21st recital', 'milk', '2026-13-40 nonsense',
    ].join('\n');
    for (const zone of ['America/New_York', 'Pacific/Auckland', 'Asia/Kathmandu', 'UTC']) {
      for (const item of sortPastedText(text, NOW, zone)) {
        if (item.kind !== 'event') continue;
        expect(item.allDay ? Boolean(item.day) : Boolean(item.startsAt), `${zone}: ${item.line}`).toBe(true);
      }
    }
  });
});

describe('to-dos, money and groceries', () => {
  it('makes a line about money a to-do due that day, never a calendar event', () => {
    expect(one('Pay the $15 trip fee by Monday', 'America/New_York')).toMatchObject({ kind: 'task', title: 'Pay the $15 trip fee', day: '2026-12-21' });
    expect(one('Trip deposit due Dec 23 at 9am', 'America/New_York')).toMatchObject({ kind: 'task', day: '2026-12-23' });
  });

  it('makes "return the books Friday" a to-do with a due date', () => {
    expect(one('Return library books Friday', 'Asia/Tokyo')).toMatchObject({ kind: 'task', title: 'Return library books', day: '2026-12-25' });
  });

  it('reads a grocery section, its quantities, and stops at the blank line', () => {
    const items = sortPastedText('Groceries:\n- milk, eggs and bread\n- 2x apples\n\nCall the plumber', NOW, 'Europe/London');
    expect(items.map((i) => [i.kind, i.title, i.quantity ?? null])).toEqual([
      ['grocery', 'milk', null], ['grocery', 'eggs', null], ['grocery', 'bread', null], ['grocery', 'apples', '2'],
      ['task', 'Call the plumber', null],
    ]);
  });

  it('reads an inline list header the same way', () => {
    expect(sortPastedText('Shopping list: oat milk, bananas', NOW, 'UTC').map((i) => [i.kind, i.title]))
      .toEqual([['grocery', 'oat milk'], ['grocery', 'bananas']]);
  });

  it('puts the lines under "To do:" on the to-do list, even with a day in them', () => {
    const items = sortPastedText('To do:\n- Dentist checkup Tuesday 4pm\n- Renew passport', NOW, 'America/New_York');
    expect(items.map((i) => [i.kind, i.day])).toEqual([['task', '2026-12-22'], ['task', null]]);
  });

  it('does not take a line that only starts with a header word for a header', () => {
    expect(one('Schedule the dentist', 'UTC')).toMatchObject({ kind: 'task', title: 'Schedule the dentist' });
  });

  it('points a goal Bubaly has a planner for at that planner', () => {
    expect(one('Plan meals for next week', 'UTC')).toMatchObject({ kind: 'task', intentHref: '/dashboard/meals' });
  });
});

describe('a pasted email reads like one', () => {
  const email = [
    'Hi parents,',
    'Winter concert Dec 21 at 6pm in the gym',
    '[x] Bring a costume',
    'Winter concert Dec 21 at 6pm in the gym',
    'Thanks,',
    'Ms Rivera',
    'Room 4',
  ].join('\n');

  it('skips the greeting, keeps one copy of a repeated line, and leaves the signature unticked', () => {
    const items = sortPastedText(email, NOW, 'America/New_York');
    expect(items.map((i) => [i.title, i.confident])).toEqual([
      ['Winter concert in the gym', true],
      ['Bring a costume', false],
      ['Ms Rivera', false],
      ['Room 4', false],
    ]);
    expect(items.map((i) => i.id)).toEqual(['p0', 'p1', 'p2', 'p3']);
  });

  it('falls back to UTC, not the runtime’s zone, for a zone it cannot use', () => {
    expect(one('Soccer practice Tuesday 5pm', 'Not/AZone')).toMatchObject({ startsAt: '2026-12-22T17:00:00.000Z' });
    expect(one('Soccer practice Tuesday 5pm', '')).toMatchObject({ startsAt: '2026-12-22T17:00:00.000Z' });
  });

  it('returns nothing for text with nothing in it', () => {
    expect(sortPastedText('\n\n  \n---\n', NOW, 'UTC')).toEqual([]);
  });
});

describe('what a reviewed row is saved as', () => {
  it('keeps a timed event’s instant and an all-day event’s day', () => {
    expect(pastedRowToSaveItem({ kind: 'event', title: ' Concert ', startsAt: '2026-12-21T23:00:00.000Z', allDay: false, day: '2026-12-21' }))
      .toEqual({ kind: 'event', title: 'Concert', allDay: false, startsAt: '2026-12-21T23:00:00.000Z' });
    expect(pastedRowToSaveItem({ kind: 'event', title: 'School closed', allDay: true, day: '2027-01-05' }))
      .toEqual({ kind: 'event', title: 'School closed', allDay: true, day: '2027-01-05' });
  });

  it('refuses an event with no day rather than inventing one', () => {
    expect(pastedRowToSaveItem({ kind: 'event', title: 'Picture day', day: null })).toBeNull();
    expect(pastedRowToSaveItem({ kind: 'event', title: 'Picture day', day: null, pickedDay: 'soon' })).toBeNull();
  });

  it('uses the day the parent picked, as an all-day event', () => {
    expect(pastedRowToSaveItem({ kind: 'event', title: 'Picture day', day: null, pickedDay: '2027-01-14' }))
      .toEqual({ kind: 'event', title: 'Picture day', allDay: true, day: '2027-01-14' });
  });

  it('saves a to-do with or without a due date, and a grocery item with its quantity', () => {
    expect(pastedRowToSaveItem({ kind: 'task', title: 'Swim', day: null })).toEqual({ kind: 'task', title: 'Swim', day: null });
    expect(pastedRowToSaveItem({ kind: 'grocery', title: 'apples', quantity: '2' })).toEqual({ kind: 'grocery', title: 'apples', quantity: '2' });
    expect(pastedRowToSaveItem({ kind: 'task', title: '   ' })).toBeNull();
  });
});
