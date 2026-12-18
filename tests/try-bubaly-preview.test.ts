import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  TRY_EXAMPLES,
  TRY_INPUT_LIMIT,
  TRY_ITEM_LIMIT,
  TRY_PREVIEW_STORAGE_KEY,
  parseTryPreview,
  planTryBubaly,
  serializeTryPreview,
  type PlanItem,
} from '@/lib/marketing/try-bubaly';

// "Try Bubaly now": the homepage preview that shows a real result before
// signup. These pin its two promises — nothing is dropped silently, and money,
// health, documents and safety wait for a parent — plus the time zone it reads
// dates in and the localStorage contract onboarding reads back.

// Wednesday 16 December 2026, 10:00 in Los Angeles, 18:00 UTC.
const NOW = new Date('2026-12-16T18:00:00.000Z');
const LA = 'America/Los_Angeles';

const titled = (items: PlanItem[], title: string) => items.find((i) => i.title === title);

describe('a quick family ask with three things in it', () => {
  const plan = planTryBubaly(TRY_EXAMPLES.quick, NOW, LA);

  it('moves the event to the new time, in the family’s zone', () => {
    const soccer = titled(plan.items, 'Soccer');
    expect(soccer?.kind).toBe('event');
    expect(soccer?.change).toBe('moved');
    // Thursday 17 December, 4:30 PM in Los Angeles (PST, UTC-8).
    expect(soccer?.startsAt).toBe('2026-12-18T00:30:00.000Z');
    expect(soccer?.allDay).toBe(false);
    // "4:30" had no am/pm: the reading is shown, not hidden.
    expect(soccer?.assumptions).toContainEqual({ kind: 'timeOfDay', raw: '4:30' });
  });

  it('splits "milk and eggs" into two grocery items', () => {
    const groceries = plan.items.filter((i) => i.kind === 'grocery').map((i) => i.title);
    expect(groceries).toEqual(['Milk', 'Eggs']);
  });

  it('turns the reminder into a to-do due on Friday', () => {
    const books = titled(plan.items, 'Nate: return library books');
    expect(books?.kind).toBe('task');
    expect(books?.allDay).toBe(true);
    // Friday 18 December, midnight in Los Angeles.
    expect(books?.dueAt).toBe('2026-12-18T08:00:00.000Z');
  });

  it('finds exactly those four things and asks nothing', () => {
    expect(plan.items).toHaveLength(4);
    expect(plan.questions).toEqual([]);
    expect(plan.items.every((i) => !i.needsParent)).toBe(true);
  });
});

describe('a pasted school email', () => {
  const plan = planTryBubaly(TRY_EXAMPLES.school, NOW, LA);

  it('puts the field trip on the calendar', () => {
    const trip = titled(plan.items, 'Field trip to the science museum');
    expect(trip?.kind).toBe('event');
    expect(trip?.allDay).toBe(false);
    expect(trip?.needsParent).toBe(false);
  });

  it('marks the $12 fee as waiting for a parent, because it is money', () => {
    const fee = plan.items.find((i) => i.title.includes('$12 fee'));
    expect(fee).toBeDefined();
    expect(fee?.kind).toBe('task');
    expect(fee?.needsParent).toBe(true);
    expect(fee?.reason).toBe('money');
    // Due "by Wednesday": the coming Wednesday, 23 December, in Los Angeles.
    expect(fee?.dueAt).toBe('2026-12-23T08:00:00.000Z');
  });

  it('asks about picture day instead of dropping it or inventing a date', () => {
    expect(plan.items.some((i) => /picture day/i.test(i.title))).toBe(false);
    expect(plan.questions).toContainEqual(expect.objectContaining({ kind: 'noDate', title: 'Picture day' }));
  });

  it('lists the greeting and the sign-off as read, not as things to do', () => {
    expect(plan.notes).toEqual(expect.arrayContaining(['Hi families,', 'Thanks,']));
  });
});

describe('never dropped silently, never invented', () => {
  it('a sentence with no date becomes a question', () => {
    const plan = planTryBubaly('Picture day is coming up.', NOW, LA);
    expect(plan.items).toEqual([]);
    expect(plan.questions).toEqual([{ kind: 'noDate', title: 'Picture day', source: 'Picture day is coming up.' }]);
  });

  it('a clock time with no day is a question, not "today"', () => {
    const plan = planTryBubaly('Pick up Nate at 3.', NOW, LA);
    expect(plan.items).toEqual([]);
    expect(plan.questions).toContainEqual(expect.objectContaining({ kind: 'noDate', title: 'Pick up Nate' }));
  });

  it('a date that has just passed is asked about, not moved to next year', () => {
    const plan = planTryBubaly('Book fair October 3.', NOW, LA);
    expect(plan.items).toEqual([]);
    expect(plan.questions).toContainEqual(expect.objectContaining({ kind: 'pastDate', title: 'Book fair', date: '2026-10-03' }));
  });

  it('text with nothing in it says so', () => {
    const plan = planTryBubaly('The kids had a great week.', NOW, LA);
    expect(plan.items).toEqual([]);
    expect(plan.notes).toEqual(['The kids had a great week.']);
    expect(plan.questions).toEqual([{ kind: 'nothingFound' }]);
  });

  it('health and documents wait for a parent too', () => {
    const plan = planTryBubaly('Dentist appointment Monday at 3:15pm. Sign the report card by Friday.', NOW, LA);
    expect(titled(plan.items, 'Dentist appointment')).toMatchObject({ kind: 'event', needsParent: true, reason: 'health' });
    expect(titled(plan.items, 'Sign the report card')).toMatchObject({ kind: 'task', needsParent: true, reason: 'documents' });
  });

  it('reads a written date in full', () => {
    const plan = planTryBubaly('Field trip on Friday, January 8 at 9am.', NOW, LA);
    // 8 January 2027, 9:00 AM PST.
    expect(titled(plan.items, 'Field trip')?.startsAt).toBe('2027-01-08T17:00:00.000Z');
  });
});

describe('dates are read in the visitor’s time zone', () => {
  // 03:00 UTC on Thursday 17 December is still 19:00 on Wednesday the 16th in
  // Los Angeles, so "tomorrow" is a different day in each zone.
  const lateEvening = new Date('2026-12-17T03:00:00.000Z');
  const text = 'Swim lesson tomorrow at 9am.';

  it('America/Los_Angeles', () => {
    const plan = planTryBubaly(text, lateEvening, LA);
    expect(titled(plan.items, 'Swim lesson')?.startsAt).toBe('2026-12-17T17:00:00.000Z');
  });

  it('UTC', () => {
    const plan = planTryBubaly(text, lateEvening, 'UTC');
    expect(titled(plan.items, 'Swim lesson')?.startsAt).toBe('2026-12-18T09:00:00.000Z');
  });

  it('an unusable zone falls back to UTC rather than throwing', () => {
    const plan = planTryBubaly(text, lateEvening, 'Not/AZone');
    expect(titled(plan.items, 'Swim lesson')?.startsAt).toBe('2026-12-18T09:00:00.000Z');
  });
});

describe('limits are reported, not silent', () => {
  it(`reads at most ${TRY_INPUT_LIMIT} characters and says so`, () => {
    const filler = 'The kids had a great week. '.repeat(200);
    expect(filler.length).toBeGreaterThan(TRY_INPUT_LIMIT);
    const plan = planTryBubaly(`${filler}Swim lesson Saturday at 10am.`, NOW, LA);
    // The swim lesson sits past the cap, so it is not read…
    expect(plan.items).toEqual([]);
    // …and the visitor is told.
    expect(plan.questions).toContainEqual({ kind: 'tooLong', limit: TRY_INPUT_LIMIT });
    expect(plan.notes.join(' ').length).toBeLessThanOrEqual(TRY_INPUT_LIMIT);
  });

  it(`proposes at most ${TRY_ITEM_LIMIT} items and says so`, () => {
    const list = Array.from({ length: 40 }, (_, i) => `item${i + 1}`).join(', ');
    const plan = planTryBubaly(`Buy ${list}.`, NOW, LA);
    expect(plan.items).toHaveLength(TRY_ITEM_LIMIT);
    expect(plan.questions).toContainEqual({ kind: 'tooMany', limit: TRY_ITEM_LIMIT });
  });
});

describe('the saved preview contract', () => {
  it('uses the agreed storage key', () => {
    expect(TRY_PREVIEW_STORAGE_KEY).toBe('bubaly.tryPreview.v1');
  });

  it('round-trips through serialize and parse', () => {
    const plan = planTryBubaly(`${TRY_EXAMPLES.quick}\n${TRY_EXAMPLES.school}`, NOW, LA);
    const raw = serializeTryPreview(plan, LA, NOW);
    const parsed = parseTryPreview(raw);
    expect(parsed).not.toBeNull();
    expect(parsed).toEqual(JSON.parse(raw));
    expect(parsed?.version).toBe(1);
    expect(parsed?.savedAt).toBe(NOW.toISOString());
    expect(parsed?.timeZone).toBe(LA);
    expect(parsed?.items.find((i) => i.title === 'Soccer')).toEqual({
      kind: 'event', title: 'Soccer', startsAt: '2026-12-18T00:30:00.000Z', allDay: false,
    });
    expect(parsed?.items.find((i) => i.title === 'Milk')).toEqual({ kind: 'grocery', title: 'Milk', quantity: null });
    expect(parsed?.items.find((i) => i.title.includes('$12 fee'))).toMatchObject({
      kind: 'task', needsParent: true, reason: 'money', dueAt: '2026-12-23T08:00:00.000Z', allDay: true,
    });
  });

  it('does not save a cancelled event', () => {
    const plan = planTryBubaly('Piano is cancelled Tuesday. Swim lesson Saturday at 10am.', NOW, LA);
    expect(plan.items.find((i) => i.title === 'Piano')?.change).toBe('cancelled');
    const parsed = parseTryPreview(serializeTryPreview(plan, LA, NOW));
    expect(parsed?.items.map((i) => i.title)).toEqual(['Swim lesson']);
  });

  it('caps a saved preview at the item limit', () => {
    const raw = JSON.stringify({
      version: 1, savedAt: NOW.toISOString(), timeZone: 'UTC',
      items: Array.from({ length: 40 }, (_, i) => ({ kind: 'grocery', title: `Item ${i}` })),
    });
    expect(parseTryPreview(raw)?.items).toHaveLength(TRY_ITEM_LIMIT);
  });

  it.each([
    ['not JSON', 'not json {'],
    ['null', null],
    ['undefined', undefined],
    ['a number', 42],
    ['an array', '[]'],
    ['JSON null', 'null'],
    ['the wrong version', JSON.stringify({ version: 2, savedAt: NOW.toISOString(), timeZone: 'UTC', items: [{ kind: 'task', title: 'x' }] })],
    ['a bad savedAt', JSON.stringify({ version: 1, savedAt: 'yesterday', timeZone: 'UTC', items: [{ kind: 'task', title: 'x' }] })],
    ['no items', JSON.stringify({ version: 1, savedAt: NOW.toISOString(), timeZone: 'UTC', items: [] })],
    ['items that are all invalid', JSON.stringify({
      version: 1, savedAt: NOW.toISOString(), timeZone: 'UTC',
      items: [{ kind: 'event', title: 'No start' }, { kind: 'pet', title: 'x' }, { kind: 'task', title: '' }, 'junk', null],
    })],
    ['a huge string', 'x'.repeat(200_000)],
  ])('returns null for %s, without throwing', (_label, raw) => {
    expect(parseTryPreview(raw)).toBeNull();
  });

  it('drops a bad item and keeps the good ones', () => {
    const raw = JSON.stringify({
      version: 1, savedAt: NOW.toISOString(), timeZone: 'UTC',
      items: [{ kind: 'task', title: 'Good', dueAt: 'not a date' }, { kind: 'task', title: 'Also good' }],
    });
    expect(parseTryPreview(raw)?.items).toEqual([{ kind: 'task', title: 'Also good' }]);
  });
});

describe('the homepage wires it in', () => {
  const page = readFileSync('app/(marketing)/page.tsx', 'utf8');
  const section = readFileSync('components/marketing/try-bubaly.tsx', 'utf8');
  const header = readFileSync('components/marketing/site-header.tsx', 'utf8');

  it('right after the hero, with the hero’s second button pointing at it', () => {
    const hero = page.indexOf('<h1');
    const tryAt = page.indexOf('<TryBubalySection />');
    expect(tryAt).toBeGreaterThan(hero);
    expect(tryAt).toBeLessThan(page.indexOf('<BotCapabilities />'));
    expect(page.slice(hero, tryAt)).toContain('href="#try-bubaly"');
    expect(section).toContain('id="try-bubaly"');
  });

  it('keeps "What families say" on the page', () => {
    expect(page).toContain('<SocialProofBand />');
  });

  it('saves before going to sign-up, and says nothing leaves the browser until then', () => {
    expect(section).toContain('href="/signup?from=try"');
    expect(section).toContain('TRY_PREVIEW_STORAGE_KEY');
    expect(section).toContain("t('tryBubaly.privacy')");
  });

  it('sends every header "Get started" straight to sign-up', () => {
    expect(header).not.toContain('href="/welcome"');
    expect(header.match(/href="\/signup"/g)?.length).toBe(3);
  });
});

describe('the copy is translated', () => {
  const en = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;
  const keys = Object.keys(en).filter((k) => k.startsWith('tryBubaly.'));
  it.each(['de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'])('%s', (locale) => {
    const catalogue = JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
    expect(keys.length).toBeGreaterThan(30);
    for (const key of [...keys, 'botHome.ctaTry']) {
      expect(catalogue[key], `${locale} ${key}`).toBeTruthy();
      if (en[key].length > 24) expect(catalogue[key], `${locale} ${key} is still English`).not.toBe(en[key]);
    }
  });
});
