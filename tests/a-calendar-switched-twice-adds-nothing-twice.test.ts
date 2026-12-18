// Switching apps is rarely one clean pass. A parent uploads the Outlook export,
// is not sure it worked and uploads it again; pastes a school email on Monday
// and the same email on Tuesday; subscribes to the old app's live link and
// then also uploads its file. None of that may leave two of anything.
//
// These pin the three guards the switch page leans on:
//   * a file import compares every event against what the family already has
//     (feed and pasted rows included) and against the rest of the same file;
//   * "Paste anything" sorts the same text into the same items every time,
//     drops a repeat inside one paste, and saves under a key that is the same
//     for the same family on every visit, so the second save finds the first
//     row instead of writing another;
//   * an all-day event pasted by hand and the same day in a calendar file are
//     one event, written the same way.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseICS } from '@/lib/migrate/parse';
import { resolveImportedItems } from '@/lib/migrate/resolve';
import { pastedRowToSaveItem, sortPastedText } from '@/lib/migrate/paste';
import { makeKey, scopeKey } from '@/lib/services/idempotency';
import type { ServiceScope } from '@/lib/services/types';

// An Outlook-style export: a quoted TZID with a colon in it, folded lines and
// CRLF, one timed event, one all-day event, and the timed one listed twice
// (two shared calendars that both carried it).
const OUTLOOK_EXPORT = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Example//Calendar//EN',
  'BEGIN:VEVENT',
  'UID:one@example.test',
  'SUMMARY:Swim lesson',
  'DTSTART;TZID=America/New_York:20270112T163000',
  'DTEND;TZID=America/New_York:20270112T171500',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:two@example.test',
  'SUMMARY:School closed – teacher',
  '  training day',
  'DTSTART;VALUE=DATE:20270115',
  'DTEND;VALUE=DATE:20270116',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:three@example.test',
  'SUMMARY:Swim lesson',
  'DTSTART;TZID=America/New_York:20270112T163000',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

const NOW = new Date('2027-01-04T15:00:00Z'); // Monday morning in New York
const ZONE = 'America/New_York';

const SCHOOL_EMAIL = `Hi families,

Reminders for this week:
- Field trip permission slip due Friday
- Picture day Jan 14
- Bake sale on Thursday at 3pm

Groceries:
- 2 dozen eggs
- milk

Thanks,
The office`;

describe('a calendar switched twice adds nothing twice', () => {
  it('reads the export once with the repeat inside the file already flagged', () => {
    const events = parseICS(OUTLOOK_EXPORT);
    expect(events).toHaveLength(3);
    const plan = resolveImportedItems({ members: [], events });
    expect(plan.events.map((e) => e.duplicate)).toEqual([false, false, true]);
  });

  it('flags every event when the same export is uploaded a second time', () => {
    const first = parseICS(OUTLOOK_EXPORT);
    const saved = resolveImportedItems({ members: [], events: first }).events
      .filter((e) => !e.duplicate)
      .map((e) => ({ title: e.title, startsAt: e.startsAt }));

    const again = resolveImportedItems({ members: [], events: parseICS(OUTLOOK_EXPORT), existingEvents: saved });
    expect(again.duplicateEvents).toBe(3);
    expect(again.events.every((e) => e.duplicate)).toBe(true);
  });

  it('treats an event the live link already brought in as already there', () => {
    // The subscription writes the same title and instant the file holds.
    const fromFeed = [{ title: 'swim lesson', startsAt: '2027-01-12T21:30:00+00:00' }];
    const plan = resolveImportedItems({ members: [], events: parseICS(OUTLOOK_EXPORT), existingEvents: fromFeed });
    expect(plan.events[0].duplicate).toBe(true);
    expect(plan.events[1].duplicate).toBe(false);
  });

  it('matches an all-day event pasted by hand with the same day in a calendar file', () => {
    const [pasted] = sortPastedText('Jan 15 School closed – teacher training day', NOW, ZONE);
    const save = pastedRowToSaveItem(pasted);
    expect(save).toEqual({ kind: 'event', title: 'School closed – teacher training day', allDay: true, day: '2027-01-15' });
    // The save action writes an all-day event at midnight UTC of its day, the importer's own convention.
    const asStored = { title: save!.title, startsAt: `${(save as { day: string }).day}T00:00:00Z` };
    const plan = resolveImportedItems({ members: [], events: parseICS(OUTLOOK_EXPORT), existingEvents: [asStored] });
    expect(plan.events[1].duplicate).toBe(true);
  });
});

describe('pasting the same text twice', () => {
  it('sorts it into exactly the same items both times', () => {
    const a = sortPastedText(SCHOOL_EMAIL, NOW, ZONE).map((r) => pastedRowToSaveItem(r));
    const b = sortPastedText(SCHOOL_EMAIL, NOW, ZONE).map((r) => pastedRowToSaveItem(r));
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('keeps one of a line that appears twice in the same paste', () => {
    const rows = sortPastedText(`${SCHOOL_EMAIL}\n\n${SCHOOL_EMAIL}`, NOW, ZONE);
    const once = sortPastedText(SCHOOL_EMAIL, NOW, ZONE);
    expect(rows.map((r) => [r.kind, r.title])).toEqual(once.map((r) => [r.kind, r.title]));
  });

  it('keeps one grocery item written twice in one list', () => {
    const rows = sortPastedText('Groceries: milk, eggs, Milk', NOW, ZONE).filter((r) => r.kind === 'grocery');
    expect(rows.map((r) => r.title.toLowerCase())).toEqual(['milk', 'eggs']);
  });

  it('saves under the same key for the same family on every visit, and a different one for another family', () => {
    const scope = (familyId: string): ServiceScope => ({
      db: {} as ServiceScope['db'], familyId, userId: 'u1', actor: 'user',
      requestId: makeKey(['migrate.paste', familyId]),
    } as unknown as ServiceScope);
    const input = { title: 'Picture day', startsAt: '2027-01-14T00:00:00Z', allDay: true };
    const monday = scopeKey(scope('fam-a'), 'calendar.createEvent', input);
    const tuesday = scopeKey(scope('fam-a'), 'calendar.createEvent', input);
    const otherFamily = scopeKey(scope('fam-b'), 'calendar.createEvent', input);
    expect(tuesday).toBe(monday);
    expect(otherFamily).not.toBe(monday);
    expect(scopeKey(scope('fam-a'), 'calendar.createEvent', { ...input, title: 'Picture retakes' })).not.toBe(monday);
  });

  it('saves through the keyed services with that per-family key, and tells the parent what was already there', () => {
    const action = readFileSync('app/(app)/dashboard/migrate/paste-actions.ts', 'utf8');
    expect(action).toContain("requestId: makeKey(['migrate.paste', ctx.active.familyId])");
    expect(action).toContain('await createEvent(scope');
    expect(action).toContain('await createTodo(scope');
    expect(action).toContain('await addItems(scope');
    expect(action).toContain("'already'");
  });
});
