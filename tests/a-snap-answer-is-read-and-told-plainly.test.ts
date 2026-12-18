// The pure pieces around a snap: what the vision model's answer means, how a
// photo is shrunk before it leaves the phone, which rows a step created (so
// Undo can take them back), and the one line the family reads afterwards.
// All samples are made up.
import { describe, expect, it } from 'vitest';
import { parseSnapReading } from '@/lib/snap/reading';
import { fitWithin, SNAP_MAX_EDGE } from '@/lib/snap/shrink';
import { createdRows, snapId, snapMessage, type SnapStepResult } from '@/lib/snap/result';
import { MAX_TEXTED_PHOTOS, textedCaptureId, textedMedia } from '@/lib/snap/texted';

describe("reading the vision model's answer", () => {
  it('takes the kind from the first line and keeps the words after it', () => {
    expect(parseSnapReading('KIND: receipt\nCorner Grocer\nTOTAL $23.40')).toEqual({ hint: 'receipt', text: 'Corner Grocer\nTOTAL $23.40' });
  });

  it('copes with code fences and a bold label', () => {
    expect(parseSnapReading('```\n**KIND:** bill\nCity Water\nDue Mar 3\n```')).toEqual({ hint: 'bill', text: 'City Water\nDue Mar 3' });
  });

  it('ignores a kind that is not on the list, and keeps the words', () => {
    expect(parseSnapReading('KIND: spaceship\nLaunch on Friday')).toEqual({ hint: null, text: 'Launch on Friday' });
  });

  it('with no kind line at all, the whole answer is the words', () => {
    expect(parseSnapReading('Milk\nEggs')).toEqual({ hint: null, text: 'Milk\nEggs' });
  });
});

describe('shrinking a phone photo', () => {
  it('leaves a small photo alone', () => {
    expect(fitWithin(1200, 900)).toEqual({ width: 1200, height: 900 });
  });

  it('brings the longest side down to the limit and keeps the shape', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: SNAP_MAX_EDGE, height: 1500 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1500, height: SNAP_MAX_EDGE });
  });
});

describe('what a step created, for Undo', () => {
  it('reads the id of a single new row', () => {
    expect(createdRows('calendar.createEvent', { id: 'e1' })).toEqual([{ table: 'calendar_events', id: 'e1' }]);
    expect(createdRows('reminders.create', { id: 'r1' })).toEqual([{ table: 'family_reminders', id: 'r1' }]);
  });

  it('reads every grocery item that was added, and none that were skipped', () => {
    expect(createdRows('groceries.addItems', { list_id: 'l', added: [{ id: 'g1' }, { id: 'g2' }], skipped: [{ name: 'milk' }] }))
      .toEqual([{ table: 'grocery_items', id: 'g1' }, { table: 'grocery_items', id: 'g2' }]);
  });

  it('never claims a contractor the family already had', () => {
    expect(createdRows('home.saveContractor', { id: 'c1', created: false })).toEqual([]);
    expect(createdRows('home.saveContractor', { id: 'c1', created: true })).toEqual([{ table: 'home_contractors', id: 'c1' }]);
  });

  it('claims nothing for a tool it does not know or an answer with no id', () => {
    expect(createdRows('mystery.tool', { id: 'x' })).toEqual([]);
    expect(createdRows('notes.create', {})).toEqual([]);
  });
});

describe('the snap id', () => {
  it('is the same for the same capture, so a retry replays instead of doing it twice', () => {
    expect(snapId('fam', 'user', 'cap-1')).toBe(snapId('fam', 'user', 'cap-1'));
    expect(snapId('fam', 'user', 'cap-1')).not.toBe(snapId('fam', 'user', 'cap-2'));
    expect(snapId('fam', 'user', 'cap-1')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('the line the family reads', () => {
  const plan = { kind: 'school_event' as const, title: 'Science fair', note: undefined };
  const step = (status: SnapStepResult['status'], label: string, summary?: string): SnapStepResult =>
    ({ label, tool: 'x', gate: status === 'asked' ? 'parent' : 'auto', status, summary });

  it('says what was done', () => {
    expect(snapMessage(plan, [step('done', 'Add to calendar', 'Added Science fair to the calendar')]))
      .toBe('Added Science fair to the calendar.');
  });

  it('joins two things and counts the rest', () => {
    expect(snapMessage(plan, [step('done', 'a', 'Added it'), step('done', 'b', 'Set a reminder')])).toBe('Added it, and set a reminder.');
    expect(snapMessage(plan, [step('done', 'a', 'Added it'), step('done', 'b'), step('done', 'c')])).toBe('Added it, plus 2 more.');
  });

  it('says when a parent needs to OK something', () => {
    expect(snapMessage(plan, [step('done', 'a', 'Added it'), step('asked', 'Pay the $12 fee')]))
      .toBe('Added it. A parent needs to OK this: Pay the $12 fee.');
  });

  it('says plainly when nothing could be done', () => {
    expect(snapMessage(plan, [step('denied', 'a')])).toMatch(/waiting in Paperwork/);
    expect(snapMessage({ ...plan, kind: 'other' }, [])).toBe('I kept Science fair in Paperwork.');
  });
});

describe('photos in a text message', () => {
  const ACC = 'AC' + 'a'.repeat(32);
  const MSG = 'MM' + 'b'.repeat(32);
  const ME = 'ME' + 'c'.repeat(32);
  const url = `https://api.twilio.com/2010-04-01/Accounts/${ACC}/Messages/${MSG}/Media/${ME}`;

  it("takes a photo on Twilio's own address for this account and message", () => {
    expect(textedMedia({ NumMedia: '1', MediaUrl0: url, MediaContentType0: 'image/jpeg' }, ACC, MSG))
      .toEqual([{ url, contentType: 'image/jpeg' }]);
  });

  it('never sends the account key anywhere else', () => {
    for (const bad of [
      url.replace('api.twilio.com', 'api.twilio.com.evil.example'),
      url.replace('https:', 'http:'),
      url.replace(ACC, 'AC' + 'd'.repeat(32)),
      url.replace(MSG, 'MM' + 'e'.repeat(32)),
      url.replace('https://', 'https://user:pw@'),
      `${url}/../../../Calls`,
    ]) {
      expect(textedMedia({ NumMedia: '1', MediaUrl0: bad, MediaContentType0: 'image/jpeg' }, ACC, MSG)).toEqual([]);
    }
  });

  it('skips what is not a photo or PDF, and keeps to six', () => {
    expect(textedMedia({ NumMedia: '1', MediaUrl0: url, MediaContentType0: 'video/mp4' }, ACC, MSG)).toEqual([]);
    const many: Record<string, string> = { NumMedia: '9' };
    for (let i = 0; i < 9; i += 1) { many[`MediaUrl${i}`] = url; many[`MediaContentType${i}`] = 'image/png'; }
    expect(textedMedia(many, ACC, MSG)).toHaveLength(MAX_TEXTED_PHOTOS);
  });

  it('gives one capture id per family and message, so a redelivery replays', () => {
    expect(textedCaptureId('fam', MSG)).toBe(textedCaptureId('fam', MSG));
    expect(textedCaptureId('fam', MSG)).not.toBe(textedCaptureId('other', MSG));
  });
});
