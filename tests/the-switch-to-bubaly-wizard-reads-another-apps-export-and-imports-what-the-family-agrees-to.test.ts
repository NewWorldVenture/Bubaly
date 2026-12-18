// components/migrate/migrate-wizard.tsx — the "Switch to Bubaly" wizard on
// /dashboard/migrate. Four steps: pick the app being left, hand over its export
// files (.ics, .csv, .vcf — parsed in the browser), review who each item belongs
// to and what the family already has (`prepareImport`), then commit what was
// agreed (`commitImport`) and land on a summary.
//
// The REAL MigrateWizard, rendered with tests/helpers/module-harness.tsx. The
// parsers, the competitor list, the formatters and the entity resolution
// (lib/migrate/resolve.ts, which the mocked `prepareImport` answers with) are
// all real. Only module boundaries are replaced: the two server actions, the
// router, next/link, the locale provider and React's hooks (slots, no DOM).
//
// The harness's `useTransition` never reports pending, so a spinner or a
// "disabled while sending" state cannot be observed here; the Import button's
// other disabled rule (nothing left to import) is.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPETITORS, OTHER_SOURCE, SWITCH_SOURCES } from '@/lib/migrate/competitors';
import { resolveImportedItems, type ExistingMember } from '@/lib/migrate/resolve';
import { isSubmissionId } from '@/lib/utils/submission-id';
import type { ImportPayload, ImportResult, PrepareResult } from '@/app/(app)/dashboard/migrate/actions';
import { allByName, byName, change, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ prepareImport: vi.fn(), commitImport: vi.fn() }));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/dashboard/migrate/actions', () => actions);
// "Keep it in sync" sits under the steps for apps with a calendar link; no link is added here.
vi.mock('@/app/(app)/dashboard/sync/feeds/actions', () => ({ addCalendarFeed: vi.fn() }));

const { MigrateWizard } = await import('@/components/migrate/migrate-wizard');

// ── the family the export is resolved against ───────────────────────────────

const MEMBERS: ExistingMember[] = [
  { id: 'member-ada', displayName: 'Ada' },
  { id: 'member-emma', displayName: 'Emma' },
];
// What the family already holds: one of the two events, one of the two
// contacts, one task, one grocery item and one note of each file below.
const EXISTING = {
  existingEvents: [{ title: 'Soccer practice', startsAt: '2026-11-05T17:00:00.000Z' }],
  existingContacts: [{ name: 'Grandma Rose', email: 'rose@example.com', phone: null }],
  existingTasks: [{ name: 'Take out the bins', extra: null }],
  existingGrocery: [{ name: 'Milk' }],
  existingNotes: [{ name: 'Wifi password is on the fridge', extra: null }],
};

const file = (name: string, body: string) => new File([body], name);
const CALENDAR = file('family.ics', [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT', 'SUMMARY:Emma dentist', 'DTSTART:20261104T150000Z', 'DTEND:20261104T160000Z', 'END:VEVENT',
  'BEGIN:VEVENT', 'SUMMARY:Soccer practice', 'DTSTART:20261105T170000Z', 'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n'));
const CARDS = file('people.vcf', [
  'BEGIN:VCARD', 'VERSION:3.0', 'FN:Grandma Rose', 'EMAIL:rose@example.com', 'END:VCARD',
  'BEGIN:VCARD', 'VERSION:3.0', 'FN:Emma Coach Patel', 'EMAIL:patel@example.com', 'END:VCARD',
].join('\r\n'));
const CHORES = file('chores.csv', 'Task,Notes\nEmma feeds the cat,daily\nTake out the bins,\n');
const SHOPPING = file('shopping.csv', 'Item,Quantity\nMilk,2\nEggs,12\nBread,1\n');
const JOTTINGS = file('jottings.csv', 'Title\nWifi password is on the fridge\nPlumber comes Tuesday\n');

const view = () => render(h.hooks, createElement(MigrateWizard));
const of = (tree: ReactNode, type: string) => nodes(tree).filter((node) => node.type === type);
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map(text);
const fileInput = (tree: ReactNode) => {
  const inputs = of(tree, 'input').filter((node) => node.props.type === 'file');
  expect(inputs).toHaveLength(1);
  return inputs[0];
};
const dropZone = (tree: ReactNode) => {
  const zones = of(tree, 'div').filter((node) => node.props.role === 'button');
  expect(zones).toHaveLength(1);
  return zones[0];
};

/** Open the wizard on one app's upload step. */
async function pickApp(name: string) {
  await click(byName(view(), new RegExp(`Migrate from ${name}$`), 'button'));
  return view();
}

/** Choose files in the browser's file dialog. */
async function choose(...files: File[]) {
  const onChange = fileInput(view()).props.onChange as (event: unknown) => Promise<void>;
  await onChange({ target: { files, value: `C:\\fakepath\\${files[0].name}` } });
  return view();
}

/** The uploaded-file row for one file name. */
function fileRow(tree: ReactNode, name: string): Node {
  const rows = of(tree, 'li').filter((node) => of(node, 'p').some((p) => text(p) === name));
  expect(rows).toHaveLength(1);
  return rows[0];
}

/** The "Ready to import" tallies, by label. */
function ready(tree: ReactNode): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of of(tree, 'li')) {
    const match = /^(\d+)(Calendar events|Tasks & chores|Grocery items|Notes|Contacts)$/.exec(text(item));
    if (match) out[match[2]] = Number(match[1]);
  }
  return out;
}

/** The review row for one item, by the title it shows. */
function reviewRow(tree: ReactNode, title: string): Node {
  const rows = of(tree, 'li').filter((node) => of(node, 'span').some((span) => text(span) === title));
  expect(rows).toHaveLength(1);
  return rows[0];
}
const memberSelect = (row: Node) => {
  const selects = of(row, 'select');
  expect(selects).toHaveLength(1);
  return selects[0];
};
const skipBox = (row: Node) => {
  const boxes = of(row, 'input').filter((node) => node.props.type === 'checkbox');
  expect(boxes).toHaveLength(1);
  return boxes[0];
};
const tick = (box: Node, checked: boolean) => (box.props.onChange as (event: unknown) => void)({ target: { checked } });
const flagged = (row: Node) => has(row, 'Already here');

/** From a fresh wizard to the review step with the given files. */
async function review(app: string, ...files: File[]) {
  await pickApp(app);
  const tree = await choose(...files);
  await click(byName(tree, /^Review \d+ items$/, 'button'));
  return view();
}

const sent = () => actions.commitImport.mock.calls.map(([payload]) => payload as ImportPayload);
const lastSent = () => {
  const all = sent();
  expect(all.length).toBeGreaterThan(0);
  return all[all.length - 1];
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.timeZone = 'UTC';
  router.refresh.mockReset();
  // The review the server would propose: the real resolution, over EXISTING.
  actions.prepareImport.mockReset().mockImplementation(async (payload: ImportPayload): Promise<PrepareResult> => ({
    ok: true,
    members: MEMBERS,
    plan: resolveImportedItems({
      members: MEMBERS,
      events: payload.events, tasks: payload.tasks, grocery: payload.grocery, notes: payload.notes,
      contacts: (payload.contacts ?? []).map((c) => ({ name: c.name, emails: c.emails, phones: c.phones, organization: c.organization ?? null, notes: c.notes ?? null })),
      ...EXISTING,
    }),
  }));
  // The commit answers with what it was told to write.
  actions.commitImport.mockReset().mockImplementation(async (payload: ImportPayload): Promise<ImportResult> => {
    const kept = <T extends { skip?: boolean }>(rows: T[] | undefined) => (rows ?? []).filter((row) => !row.skip);
    const all: { skip?: boolean; memberId?: string | null }[] = [
      ...(payload.events ?? []), ...(payload.tasks ?? []), ...(payload.grocery ?? []), ...(payload.notes ?? []), ...(payload.contacts ?? []),
    ];
    return {
      ok: true,
      counts: {
        events: kept(payload.events).length, tasks: kept(payload.tasks).length, grocery: kept(payload.grocery).length,
        notes: kept(payload.notes).length, contacts: kept(payload.contacts).length,
      },
      skipped: all.filter((row) => row.skip).length,
      assigned: all.filter((row) => !row.skip && row.memberId).length,
    };
  });
});

describe('step 1 — which app the family is leaving', () => {
  it('CONTROL-0CDF17CE9A76 each app card is a button that opens that app’s own export steps', async () => {
    const tree = view();
    expect(COMPETITORS.map((c) => c.name)).toEqual(['Cozi', 'FamilyWall', 'Google Calendar', 'Apple Calendar', 'OurHome']);
    // Every named app the switch page offers has a card; "Another app?" is its own button.
    const cards = allByName(tree, /Migrate from .+$/, 'button');
    expect(cards).toHaveLength(SWITCH_SOURCES.length - 1);
    expect(cards.every((card) => card.props.type === 'button')).toBe(true);
    // Nothing is asked of the server just for looking.
    expect(of(tree, 'input')).toHaveLength(0);

    const google = await pickApp('Google Calendar');
    expect(text(google)).toContain('Export from Google Calendar');
    expect(text(google)).toContain('Open Google Calendar on the web (calendar.google.com).');
    expect(text(google)).not.toContain('Open the Calendar app on your Mac.');
    fileInput(google);

    // A different card lands on a different app's steps.
    resetHookSlots(h.hooks);
    const apple = await pickApp('Apple Calendar');
    expect(text(apple)).toContain('Export from Apple Calendar');
    expect(text(apple)).toContain('Open the Calendar app on your Mac.');
    expect(text(apple)).not.toContain('calendar.google.com');
    expect(actions.prepareImport).not.toHaveBeenCalled();
  });

  it('CONTROL-29D6F5187853 Another app? opens a generic upload step, not Cozi’s, and the import is recorded as coming from another app', async () => {
    const other = byName(view(), /^Another app\?/, 'button');
    expect(other.props.type).toBe('button');
    expect(text(other)).toContain('Upload any .ics or .csv export');
    await click(other);
    let tree: ReactNode = view();
    // No named app was chosen, so none is named and none's steps are shown.
    expect(text(tree)).toContain('Export from your other app');
    // The generic steps also point at a calendar link and at Paste anything.
    expect(text(tree)).toContain('Look in the app’s settings for words like Export, Share calendar, iCal, ICS or CSV.');
    expect(OTHER_SOURCE.key).toBe('other');
    expect(COMPETITORS.filter((c) => text(tree).includes(c.name))).toEqual([]);
    expect(COMPETITORS.flatMap((c) => c.steps ?? []).filter((step) => text(tree).includes(step))).toEqual([]);

    tree = await choose(CALENDAR);
    await click(byName(tree, 'Review 2 items', 'button'));
    expect((actions.prepareImport.mock.calls[0] as [ImportPayload])[0].source).toBe('other');
    await click(byName(view(), 'Import 1 items', 'button'));
    expect(lastSent().source).toBe('other');
    tree = view();
    expect(text(tree)).toContain('You’re all moved in!');
    expect(text(tree)).toContain('Imported from another app into your family.');
    expect(text(tree)).not.toContain('Cozi');
  });
});

describe('step 2 — handing over the export files', () => {
  it('CONTROL-A1D272E97D1E Choose a different app returns to the app list and forgets the files and the error', async () => {
    await pickApp('Cozi');
    let tree: ReactNode = await choose(CALENDAR, file('empty.ics', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR'));
    expect(has(tree, 'family.ics')).toBe(true);
    expect(alerts(tree)).toEqual(['No events found in empty.ics.']);

    const back = byName(tree, 'Choose a different app', 'button');
    expect(back.props.type).toBe('button');
    await click(back);
    tree = view();
    expect(allByName(tree, /Migrate from .+$/, 'button')).toHaveLength(SWITCH_SOURCES.length - 1);
    expect(has(tree, 'Export from')).toBe(false);

    // Picking another app starts clean: FamilyWall's steps, no file, no error.
    tree = await pickApp('FamilyWall');
    expect(text(tree)).toContain('Export from FamilyWall');
    expect(has(tree, 'family.ics')).toBe(false);
    expect(has(tree, 'Ready to import')).toBe(false);
    expect(alerts(tree)).toEqual([]);
  });

  it('CONTROL-C1F16256E149 the drop zone is a keyboard-reachable button that opens the file dialog, and takes dropped files', async () => {
    const tree = await pickApp('Cozi');
    const zone = dropZone(tree);
    expect(zone.props.tabIndex).toBe(0);
    expect(text(zone)).toContain('Drop files here or click to browse');
    expect(text(zone)).toContain('ICS, CSV or VCF');

    // The zone opens the hidden input's own dialog: stand in for the DOM node
    // the ref would hold.
    const dialog = vi.fn();
    (fileInput(tree).props.ref as { current: unknown }).current = { click: dialog };
    await click(zone);
    expect(dialog).toHaveBeenCalledTimes(1);
    const key = (name: string) => {
      const event = { key: name, preventDefault: vi.fn() };
      (zone.props.onKeyDown as (e: unknown) => void)(event);
      return event.preventDefault;
    };
    expect(key('Enter')).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveBeenCalledTimes(2);
    expect(key(' ')).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveBeenCalledTimes(3);
    expect(key('Tab')).not.toHaveBeenCalled();
    expect(dialog).toHaveBeenCalledTimes(3);

    // Dragging over must be allowed, or the browser refuses the drop.
    const over = { preventDefault: vi.fn() };
    (zone.props.onDragOver as (e: unknown) => void)(over);
    expect(over.preventDefault).toHaveBeenCalledTimes(1);

    // A drop is read, not navigated to.
    const drop = { preventDefault: vi.fn(), dataTransfer: { files: [SHOPPING] } };
    (zone.props.onDrop as (e: unknown) => void)(drop);
    expect(drop.preventDefault).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(has(view(), 'shopping.csv')).toBe(true));
    expect(text(fileRow(view(), 'shopping.csv'))).toContain('3 rows');
  });

  it('CONTROL-CB1ACC9C49E8 the file input takes several .ics, .vcf and .csv files, lists what each holds and says which could not be read', async () => {
    let tree: ReactNode = await pickApp('OurHome');
    const input = fileInput(tree);
    expect(input.props.multiple).toBe(true);
    expect(input.props.accept).toBe('.ics,.csv,.vcf,text/calendar,text/csv,text/vcard');
    expect(has(tree, 'Ready to import')).toBe(false);

    tree = await choose(CALENDAR, CARDS, CHORES);
    expect(text(fileRow(tree, 'family.ics'))).toContain('2 events');
    expect(text(fileRow(tree, 'people.vcf'))).toContain('2 contacts');
    expect(text(fileRow(tree, 'chores.csv'))).toContain('2 rows');
    expect(alerts(tree)).toEqual([]);
    expect(ready(tree)).toEqual({ 'Calendar events': 2, 'Tasks & chores': 2, 'Grocery items': 0, Notes: 0, Contacts: 2 });
    // The sample shows the events' titles and their day.
    expect(text(tree)).toContain('Sample events');
    expect(text(tree)).toContain('Emma dentist11/4/2026');
    byName(tree, 'Review 6 items', 'button');

    // A second visit to the dialog adds to the list rather than replacing it.
    tree = await choose(SHOPPING);
    expect(of(tree, 'li').filter((row) => allByName(row, 'Remove', 'button').length === 1)).toHaveLength(4);

    // Each kind of unreadable file says so, by name, and is not listed.
    tree = await choose(file('empty.ics', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR'));
    expect(alerts(tree)).toEqual(['No events found in empty.ics.']);
    tree = await choose(file('nobody.vcf', 'BEGIN:VCARD\r\nVERSION:3.0\r\nEND:VCARD'));
    expect(alerts(tree)).toEqual(['No contacts found in nobody.vcf.']);
    tree = await choose(file('blank.csv', ''));
    expect(alerts(tree)).toEqual(['Could not read blank.csv as CSV.']);
    expect(has(tree, 'empty.ics')).toBe(false);
    expect(has(tree, 'nobody.vcf')).toBe(false);
    expect(of(tree, 'li').filter((row) => allByName(row, 'Remove', 'button').length === 1)).toHaveLength(4);

    // A good file after a bad one clears the message.
    tree = await choose(JOTTINGS);
    expect(alerts(tree)).toEqual([]);
  });

  it('a file that was removed can be chosen again: the input is emptied after every pick', async () => {
    await pickApp('Cozi');
    const pick = async () => {
      const target = { files: [CALENDAR], value: 'C:\\fakepath\\family.ics' };
      await (fileInput(view()).props.onChange as (event: unknown) => Promise<void>)({ target });
      return target;
    };
    // A browser fires no change event when the same path is chosen twice in a
    // row, so the input must not keep the path it was just given.
    expect((await pick()).value).toBe('');
    expect(text(fileRow(view(), 'family.ics'))).toContain('2 events');
    await click(byName(fileRow(view(), 'family.ics'), 'Remove', 'button'));
    expect(has(view(), 'family.ics')).toBe(false);
    expect((await pick()).value).toBe('');
    expect(text(fileRow(view(), 'family.ics'))).toContain('2 events');
  });

  it('Review says so in place when the server could not be reached, and works on the next press', async () => {
    await pickApp('Cozi');
    let tree: ReactNode = await choose(CALENDAR);
    actions.prepareImport.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(tree, 'Review 2 items', 'button'));
    tree = view();
    expect(alerts(tree)).toEqual(['Could not reach Bubaly. Check your connection and try again.']);
    expect(has(tree, 'Check who each item belongs to')).toBe(false);
    expect(text(fileRow(tree, 'family.ics'))).toContain('2 events');

    await click(byName(tree, 'Review 2 items', 'button'));
    tree = view();
    expect(alerts(tree)).toEqual([]);
    expect(text(tree)).toContain('Check who each item belongs to');
  });

  it('CONTROL-013A54E2CADC the “What is in this file” select on a CSV decides which list its rows join, file by file', async () => {
    await pickApp('OurHome');
    let tree: ReactNode = await choose(CALENDAR, CHORES, SHOPPING, JOTTINGS);
    // A calendar file is always events: it has no select.
    expect(of(fileRow(tree, 'family.ics'), 'select')).toHaveLength(0);
    expect(allByName(tree, 'What is in this file', 'select')).toHaveLength(3);
    // Every CSV starts as tasks.
    expect(ready(tree)).toEqual({ 'Calendar events': 2, 'Tasks & chores': 7, 'Grocery items': 0, Notes: 0, Contacts: 0 });

    const select = (name: string) => byName(fileRow(view(), name), 'What is in this file', 'select');
    expect(select('shopping.csv').props.value).toBe('tasks');
    expect(of(select('shopping.csv'), 'option').map((option) => [option.props.value, text(option)])).toEqual([
      ['tasks', 'Tasks & chores'], ['grocery', 'Grocery items'], ['notes', 'Notes'], ['contacts', 'Contacts'],
    ]);

    change(select('shopping.csv'), 'grocery');
    change(select('jottings.csv'), 'notes');
    tree = view();
    expect(select('shopping.csv').props.value).toBe('grocery');
    expect(select('jottings.csv').props.value).toBe('notes');
    expect(select('chores.csv').props.value).toBe('tasks');
    expect(ready(tree)).toEqual({ 'Calendar events': 2, 'Tasks & chores': 2, 'Grocery items': 3, Notes: 2, Contacts: 0 });

    // …and that is what the review is asked about.
    await click(byName(tree, 'Review 9 items', 'button'));
    const [asked] = actions.prepareImport.mock.calls[0] as [ImportPayload];
    expect(asked.tasks).toEqual([{ name: 'Emma feeds the cat', extra: 'daily' }, { name: 'Take out the bins', extra: null }]);
    expect(asked.grocery).toEqual([{ name: 'Milk', extra: '2' }, { name: 'Eggs', extra: '12' }, { name: 'Bread', extra: '1' }]);
    expect(asked.notes).toEqual([{ name: 'Wifi password is on the fridge', extra: null }, { name: 'Plumber comes Tuesday', extra: null }]);
    expect(asked.contacts).toEqual([]);
  });

  it('a notes CSV keeps each note’s title apart from its text, and a note with no title column is named by its first line', async () => {
    await pickApp('OurHome');
    const titled = file('keep.csv', 'Title,Note\nWifi,The password is on the fridge\n');
    const untitled = file('memo.csv', 'Note\n"Plumber comes Tuesday\nLet him in through the side gate"\n');
    await choose(titled, untitled);
    change(byName(fileRow(view(), 'keep.csv'), 'What is in this file', 'select'), 'notes');
    change(byName(fileRow(view(), 'memo.csv'), 'What is in this file', 'select'), 'notes');
    await click(byName(view(), 'Review 2 items', 'button'));
    const [asked] = actions.prepareImport.mock.calls[0] as [ImportPayload];
    expect(asked.notes).toEqual([
      { name: 'Wifi', extra: 'The password is on the fridge' },
      { name: 'Plumber comes Tuesday', extra: 'Plumber comes Tuesday\nLet him in through the side gate' },
    ]);
  });

  it('a CSV marked as contacts is read as people, with their email', async () => {
    await pickApp('Cozi');
    await choose(file('address-book.csv', 'Name,Email\nUncle Bo,bo@example.com\n'));
    change(byName(fileRow(view(), 'address-book.csv'), 'What is in this file', 'select'), 'contacts');
    const tree = view();
    expect(ready(tree)).toEqual({ 'Calendar events': 0, 'Tasks & chores': 0, 'Grocery items': 0, Notes: 0, Contacts: 1 });
    await click(byName(tree, 'Review 1 items', 'button'));
    const [asked] = actions.prepareImport.mock.calls[0] as [ImportPayload];
    expect(asked.contacts).toMatchObject([{ name: 'Uncle Bo', emails: ['bo@example.com'] }]);
    expect(asked.tasks).toEqual([]);
    expect(text(reviewRow(view(), 'Uncle Bo'))).toContain('bo@example.com');
  });

  it('CONTROL-E29B38087FE8 Remove takes that one file off the list and out of the tallies', async () => {
    await pickApp('Cozi');
    let tree: ReactNode = await choose(CALENDAR, CARDS);
    expect(ready(tree)).toEqual({ 'Calendar events': 2, 'Tasks & chores': 0, 'Grocery items': 0, Notes: 0, Contacts: 2 });
    expect(allByName(tree, 'Remove', 'button')).toHaveLength(2);

    const remove = byName(fileRow(tree, 'people.vcf'), 'Remove', 'button');
    expect(remove.props.type).toBe('button');
    await click(remove);
    tree = view();
    expect(has(tree, 'people.vcf')).toBe(false);
    expect(has(tree, 'family.ics')).toBe(true);
    expect(ready(tree)).toEqual({ 'Calendar events': 2, 'Tasks & chores': 0, 'Grocery items': 0, Notes: 0, Contacts: 0 });
    byName(tree, 'Review 2 items', 'button');

    // The last file gone, there is nothing to review.
    await click(byName(fileRow(tree, 'family.ics'), 'Remove', 'button'));
    tree = view();
    expect(has(tree, 'family.ics')).toBe(false);
    expect(has(tree, 'Ready to import')).toBe(false);
    expect(allByName(tree, /^Review \d+ items$/, 'button')).toHaveLength(0);
    expect(actions.prepareImport).not.toHaveBeenCalled();
  });

  it('CONTROL-056864238947 Review asks the server about exactly what was parsed, shows a refusal in place, and opens the review once it answers', async () => {
    await pickApp('FamilyWall');
    let tree: ReactNode = await choose(CALENDAR, CARDS);
    const button = byName(tree, 'Review 4 items', 'button');
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    actions.prepareImport.mockResolvedValueOnce({ ok: false, error: 'Could not check your calendar for duplicates. Try again.', retryable: true });
    await click(button);
    tree = view();
    expect(alerts(tree)).toEqual(['Could not check your calendar for duplicates. Try again.']);
    // Still on the files, with nothing lost.
    expect(has(tree, 'Check who each item belongs to')).toBe(false);
    expect(has(tree, 'family.ics')).toBe(true);
    expect(has(tree, 'people.vcf')).toBe(true);

    await click(byName(tree, 'Review 4 items', 'button'));
    tree = view();
    expect(actions.prepareImport).toHaveBeenCalledTimes(2);
    expect(actions.prepareImport.mock.calls[1]).toEqual([{
      source: 'familywall',
      events: [
        { title: 'Emma dentist', startsAt: '2026-11-04T15:00:00.000Z', endsAt: '2026-11-04T16:00:00.000Z', allDay: false, location: null, description: null },
        { title: 'Soccer practice', startsAt: '2026-11-05T17:00:00.000Z', endsAt: null, allDay: false, location: null, description: null },
      ],
      tasks: [], grocery: [], notes: [],
      contacts: [expect.objectContaining({ name: 'Grandma Rose', emails: ['rose@example.com'] }), expect.objectContaining({ name: 'Emma Coach Patel', emails: ['patel@example.com'] })],
    }]);
    expect(alerts(tree)).toEqual([]);
    expect(text(tree)).toContain('Check who each item belongs to');
    expect(text(tree)).toContain('2 of these are already in your family. They are skipped unless you say otherwise.');
    expect(text(tree)).toContain('Calendar events · 2');
    expect(text(tree)).toContain('Contacts · 2');
    // Nothing is written by reviewing.
    expect(actions.commitImport).not.toHaveBeenCalled();
  });
});

describe('step 3 — reviewing who each item belongs to and what is already here', () => {
  it('CONTROL-E94A422D8107 Back to your files returns to the upload step with the files kept and the error cleared', async () => {
    let tree: ReactNode = await review('Cozi', CALENDAR);
    actions.commitImport.mockResolvedValueOnce({ ok: false, error: 'Could not start the import, so nothing was imported. Try again.', retryable: true });
    await click(byName(tree, 'Import 1 items', 'button'));
    tree = view();
    expect(alerts(tree)).toEqual(['Could not start the import, so nothing was imported. Try again.']);

    const back = byName(tree, 'Back to your files', 'button');
    expect(back.props.type).toBe('button');
    await click(back);
    tree = view();
    expect(has(tree, 'Check who each item belongs to')).toBe(false);
    expect(text(tree)).toContain('Export from Cozi');
    expect(text(fileRow(tree, 'family.ics'))).toContain('2 events');
    expect(alerts(tree)).toEqual([]);
    byName(tree, 'Review 2 items', 'button');
  });

  it('CONTROL-0C43281CF2AB CONTROL-66EC6FF8DA1D the Belongs to select on an event shows the proposed member and sends the reviewer’s choice', async () => {
    let tree: ReactNode = await review('Cozi', CALENDAR);
    const select = (title: string) => memberSelect(reviewRow(view(), title));
    const emma = select('Emma dentist');
    expect(emma.props['aria-label']).toBe('Belongs to');
    expect(of(emma, 'option').map((option) => [option.props.value, text(option)])).toEqual([
      ['', 'Whole family'], ['member-ada', 'Ada'], ['member-emma', 'Emma'],
    ]);
    // "Emma dentist" is proposed as Emma's; the practice names nobody.
    expect(emma.props.value).toBe('member-emma');
    expect(select('Soccer practice').props.value).toBe('');
    expect(text(reviewRow(tree, 'Emma dentist'))).toContain('11/4/2026');
    expect(text(reviewRow(tree, 'Soccer practice'))).toContain('11/5/2026');

    // Two rows, two different choices: the proposal is removed from one and a
    // person is given to the other.
    change(select('Emma dentist'), '');
    change(select('Soccer practice'), 'member-ada');
    tick(skipBox(reviewRow(view(), 'Soccer practice')), false);
    tree = view();
    expect(select('Emma dentist').props.value).toBe('');
    expect(select('Soccer practice').props.value).toBe('member-ada');

    await click(byName(tree, 'Import 2 items', 'button'));
    expect(lastSent().events).toMatchObject([
      { title: 'Emma dentist', memberId: null, skip: false },
      { title: 'Soccer practice', memberId: 'member-ada', skip: false },
    ]);
    expect(text(view())).toContain('1 assigned to someone in your family.');
  });

  it('an untouched Belongs to select sends the proposal, with the category the review inferred', async () => {
    const tree = await review('Cozi', CALENDAR);
    await click(byName(tree, 'Import 1 items', 'button'));
    expect(lastSent().events).toEqual([
      { title: 'Emma dentist', startsAt: '2026-11-04T15:00:00.000Z', endsAt: '2026-11-04T16:00:00.000Z', allDay: false, location: null, description: null, category: 'appointment', memberId: 'member-emma', skip: false },
      { title: 'Soccer practice', startsAt: '2026-11-05T17:00:00.000Z', endsAt: null, allDay: false, location: null, description: null, category: 'sports', memberId: null, skip: true },
    ]);
  });

  it('the Belongs to select on a contact and on a task sends the reviewer’s choice for that row only', async () => {
    let tree: ReactNode = await review('OurHome', CARDS, CHORES);
    const select = (title: string) => memberSelect(reviewRow(view(), title));
    expect(select('Emma Coach Patel').props['aria-label']).toBe('Belongs to');
    expect(select('Emma Coach Patel').props.value).toBe('member-emma');
    expect(select('Emma feeds the cat').props.value).toBe('member-emma');
    expect(select('Take out the bins').props.value).toBe('');
    expect(text(reviewRow(tree, 'Emma Coach Patel'))).toContain('patel@example.com');

    change(select('Emma Coach Patel'), 'member-ada');
    change(select('Emma feeds the cat'), '');
    tree = view();
    expect(select('Emma Coach Patel').props.value).toBe('member-ada');
    expect(select('Emma feeds the cat').props.value).toBe('');

    await click(byName(tree, 'Import 2 items', 'button'));
    expect(lastSent().contacts).toMatchObject([
      { name: 'Grandma Rose', memberId: null, skip: true },
      { name: 'Emma Coach Patel', memberId: 'member-ada', skip: false },
    ]);
    expect(lastSent().tasks).toEqual([
      { name: 'Emma feeds the cat', extra: 'daily', memberId: null, skip: false },
      { name: 'Take out the bins', extra: null, memberId: null, skip: true },
    ]);
  });

  it('CONTROL-94C154529CCC CONTROL-7FE816F505E1 the Skip box on an event is labelled, starts ticked only on what is already here, and decides what is sent', async () => {
    let tree: ReactNode = await review('Google Calendar', CALENDAR);
    const row = (title: string) => reviewRow(view(), title);
    // The box sits inside its label, so the word "Skip" names it and toggles it.
    const label = of(reviewRow(tree, 'Soccer practice'), 'label');
    expect(label).toHaveLength(1);
    expect(text(label[0]).trim()).toBe('Skip');
    expect(of(label[0], 'input')).toEqual([skipBox(reviewRow(tree, 'Soccer practice'))]);

    expect(flagged(row('Soccer practice'))).toBe(true);
    expect(skipBox(row('Soccer practice')).props.checked).toBe(true);
    expect(flagged(row('Emma dentist'))).toBe(false);
    expect(skipBox(row('Emma dentist')).props.checked).toBe(false);
    byName(tree, 'Import 1 items', 'button');

    // Reverse both: bring the duplicate in, leave the new one out.
    tick(skipBox(row('Soccer practice')), false);
    tree = view();
    expect(skipBox(row('Soccer practice')).props.checked).toBe(false);
    byName(tree, 'Import 2 items', 'button');
    tick(skipBox(row('Emma dentist')), true);
    tree = view();
    expect(skipBox(row('Emma dentist')).props.checked).toBe(true);
    // Still marked as already here: the badge is a fact, the box is the choice.
    expect(flagged(row('Soccer practice'))).toBe(true);

    await click(byName(tree, 'Import 1 items', 'button'));
    expect(lastSent().events).toMatchObject([
      { title: 'Emma dentist', skip: true },
      { title: 'Soccer practice', skip: false },
    ]);
    tree = view();
    expect(text(tree)).toContain('1 already in your family, skipped.');
  });

  it('CONTROL-9C2AAD9F5A4C CONTROL-A0E4ABF04E20 the Skip box on a contact is labelled, starts ticked only on who is already here, and decides who is sent', async () => {
    let tree: ReactNode = await review('Apple Calendar', CARDS);
    const row = (title: string) => reviewRow(view(), title);
    const label = of(reviewRow(tree, 'Grandma Rose'), 'label');
    expect(label).toHaveLength(1);
    expect(text(label[0]).trim()).toBe('Skip');
    expect(of(label[0], 'input')).toEqual([skipBox(reviewRow(tree, 'Grandma Rose'))]);

    expect(flagged(row('Grandma Rose'))).toBe(true);
    expect(skipBox(row('Grandma Rose')).props.checked).toBe(true);
    expect(flagged(row('Emma Coach Patel'))).toBe(false);
    expect(skipBox(row('Emma Coach Patel')).props.checked).toBe(false);

    tick(skipBox(row('Grandma Rose')), false);
    tick(skipBox(row('Emma Coach Patel')), true);
    tree = view();
    expect(skipBox(row('Grandma Rose')).props.checked).toBe(false);
    expect(skipBox(row('Emma Coach Patel')).props.checked).toBe(true);

    await click(byName(tree, 'Import 1 items', 'button'));
    expect(lastSent().contacts).toMatchObject([
      { name: 'Grandma Rose', skip: false },
      { name: 'Emma Coach Patel', skip: true },
    ]);
    expect(lastSent().events).toEqual([]);
  });

  it('the Skip boxes on tasks, grocery items and notes each decide their own row', async () => {
    await pickApp('OurHome');
    await choose(CHORES, SHOPPING, JOTTINGS);
    change(byName(fileRow(view(), 'shopping.csv'), 'What is in this file', 'select'), 'grocery');
    change(byName(fileRow(view(), 'jottings.csv'), 'What is in this file', 'select'), 'notes');
    await click(byName(view(), 'Review 7 items', 'button'));
    let tree = view();
    const row = (title: string) => reviewRow(view(), title);
    expect(text(tree)).toContain('3 of these are already in your family.');
    expect(['Take out the bins', 'Milk', 'Wifi password is on the fridge'].map((title) => skipBox(row(title)).props.checked)).toEqual([true, true, true]);
    expect(['Emma feeds the cat', 'Eggs', 'Bread', 'Plumber comes Tuesday'].map((title) => skipBox(row(title)).props.checked)).toEqual([false, false, false, false]);
    // Grocery items and notes belong to nobody: no member select on them.
    expect(of(row('Eggs'), 'select')).toHaveLength(0);
    expect(of(row('Plumber comes Tuesday'), 'select')).toHaveLength(0);
    expect(text(row('Eggs'))).toContain('12');
    byName(tree, 'Import 4 items', 'button');

    tick(skipBox(row('Take out the bins')), false);
    tick(skipBox(row('Eggs')), true);
    tick(skipBox(row('Wifi password is on the fridge')), false);
    tick(skipBox(row('Plumber comes Tuesday')), true);
    tree = view();
    await click(byName(tree, 'Import 4 items', 'button'));
    expect(lastSent().tasks?.map((task) => task.skip)).toEqual([false, false]);
    expect(lastSent().grocery).toEqual([
      { name: 'Milk', extra: '2', skip: true }, { name: 'Eggs', extra: '12', skip: true }, { name: 'Bread', extra: '1', skip: false },
    ]);
    expect(lastSent().notes).toEqual([
      { name: 'Wifi password is on the fridge', extra: null, skip: false }, { name: 'Plumber comes Tuesday', extra: null, skip: true },
    ]);
  });

  it('a timed event’s day is shown in the family’s zone, not the server’s', async () => {
    h.timeZone = 'Asia/Tokyo';
    const late = file('late.ics', ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'SUMMARY:Night flight', 'DTSTART:20261104T233000Z', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'));
    const tree = await review('Cozi', late);
    expect(text(reviewRow(tree, 'Night flight'))).toContain('11/5/2026');
  });

  it('CONTROL-A75FA976D262 Import sends what was agreed under one submission id, shows a refusal in place, and lands on the summary once it is saved', async () => {
    let tree: ReactNode = await review('Google Calendar', CALENDAR, CARDS);
    const button = byName(tree, 'Import 2 items', 'button');
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    // The server answers that it could not: the sentence shows, nothing moves on.
    actions.commitImport.mockResolvedValueOnce({ ok: false, error: 'The import stopped part way through.' });
    await click(button);
    tree = view();
    expect(alerts(tree)).toEqual(['The import stopped part way through.']);
    expect(text(tree)).toContain('Check who each item belongs to');
    expect(has(tree, 'You’re all moved in!')).toBe(false);
    expect(router.refresh).not.toHaveBeenCalled();

    await click(byName(tree, 'Import 2 items', 'button'));
    tree = view();
    expect(actions.commitImport).toHaveBeenCalledTimes(2);
    const [first, second] = sent();
    expect(second.source).toBe('google');
    expect(second.events?.map((event) => [event.title, event.skip])).toEqual([['Emma dentist', false], ['Soccer practice', true]]);
    expect(second.contacts?.map((contact) => [contact.name, contact.skip])).toEqual([['Grandma Rose', true], ['Emma Coach Patel', false]]);
    expect(second.tasks).toEqual([]);
    // An answered attempt is over, so the next press is a new save.
    expect(isSubmissionId(first.submissionId)).toBe(true);
    expect(isSubmissionId(second.submissionId)).toBe(true);
    expect(second.submissionId).not.toBe(first.submissionId);

    // The screen now says what was saved, and the pages behind it are re-read.
    expect(alerts(tree)).toEqual([]);
    expect(text(tree)).toContain('You’re all moved in!');
    expect(text(tree)).toContain('Imported from Google Calendar into your family.');
    expect(text(tree)).toContain('2 assigned to someone in your family.');
    expect(text(tree)).toContain('2 already in your family, skipped.');
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('Import says so in place when the answer never arrived, and the next press is the same save, not a second one', async () => {
    let tree: ReactNode = await review('Cozi', CALENDAR);
    actions.commitImport.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(tree, 'Import 1 items', 'button'));
    tree = view();
    expect(alerts(tree)).toEqual(['Could not reach Bubaly. Check your connection and try again.']);
    // Still on the review, with the reviewer's rows intact.
    expect(text(tree)).toContain('Check who each item belongs to');
    expect(memberSelect(reviewRow(tree, 'Emma dentist')).props.value).toBe('member-emma');
    expect(router.refresh).not.toHaveBeenCalled();

    await click(byName(tree, 'Import 1 items', 'button'));
    tree = view();
    const [first, second] = sent();
    // That first attempt may have landed: the retry carries its id, so the
    // server recognises it.
    expect(isSubmissionId(first.submissionId)).toBe(true);
    expect(second.submissionId).toBe(first.submissionId);
    expect(alerts(tree)).toEqual([]);
    expect(text(tree)).toContain('You’re all moved in!');
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('an all-day event keeps the day the export gave it, whatever zone the family is in', async () => {
    const holiday = file('holiday.ics', [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT', 'SUMMARY:Lake day', 'DTSTART;VALUE=DATE:20260704', 'DTEND;VALUE=DATE:20260705', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));
    h.timeZone = 'America/Los_Angeles';
    await pickApp('Cozi');
    let tree: ReactNode = await choose(holiday);
    expect(text(tree)).toContain('Lake day7/4/2026');
    await click(byName(tree, 'Review 1 items', 'button'));
    tree = view();
    expect(text(reviewRow(tree, 'Lake day'))).toContain('7/4/2026');
    // What is sent is the export's own day, untouched.
    await click(byName(tree, 'Import 1 items', 'button'));
    expect(lastSent().events).toMatchObject([{ title: 'Lake day', startsAt: '2026-07-04T00:00:00.000Z', allDay: true }]);

    resetHookSlots(h.hooks);
    h.timeZone = 'Asia/Tokyo';
    await pickApp('Cozi');
    tree = await choose(holiday);
    expect(text(tree)).toContain('Lake day7/4/2026');
  });

  it('Import is disabled once every row is skipped, and enabled again when one is brought back', async () => {
    let tree: ReactNode = await review('Cozi', CALENDAR);
    tick(skipBox(reviewRow(tree, 'Emma dentist')), true);
    tree = view();
    const none = byName(tree, 'Import 0 items', 'button');
    expect(none.props.disabled).toBe(true);
    tick(skipBox(reviewRow(tree, 'Emma dentist')), false);
    expect(byName(view(), 'Import 1 items', 'button').props.disabled).toBe(false);
    expect(actions.commitImport).not.toHaveBeenCalled();
  });
});

describe('step 4 — the summary', () => {
  async function imported() {
    await pickApp('OurHome');
    await choose(CALENDAR, CARDS, CHORES, SHOPPING, JOTTINGS);
    change(byName(fileRow(view(), 'shopping.csv'), 'What is in this file', 'select'), 'grocery');
    change(byName(fileRow(view(), 'jottings.csv'), 'What is in this file', 'select'), 'notes');
    await click(byName(view(), 'Review 11 items', 'button'));
    // Bring the duplicate contact in too, so no two tallies are the same by accident.
    tick(skipBox(reviewRow(view(), 'Grandma Rose')), false);
    tick(skipBox(reviewRow(view(), 'Take out the bins')), false);
    tick(skipBox(reviewRow(view(), 'Wifi password is on the fridge')), false);
    tick(skipBox(reviewRow(view(), 'Plumber comes Tuesday')), true);
    tick(skipBox(reviewRow(view(), 'Milk')), false);
    await click(byName(view(), 'Import 9 items', 'button'));
    return view();
  }

  it('CONTROL-A00CDB8C7B3A each tally is a link to the page that now holds those items', async () => {
    const tree = await imported();
    expect(text(tree)).toContain('Imported from OurHome into your family.');
    const links = of(tree, 'a').filter((link) => link.props.href !== '/dashboard');
    expect(links.map((link) => [link.props.href, text(link)])).toEqual([
      ['/dashboard/calendar', '1Calendar events'],
      ['/dashboard/chores', '2Tasks & chores'],
      ['/dashboard/grocery', '3Grocery items'],
      ['/dashboard/notes', '1Notes'],
      ['/dashboard/contacts', '2Contacts'],
    ]);
    expect(links.map((link) => existsSync(`app/(app)${String(link.props.href)}/page.tsx`))).toEqual([true, true, true, true, true]);
  });

  it('CONTROL-0E8EF6E19A76 Import more starts the wizard over with nothing carried across', async () => {
    let tree: ReactNode = await imported();
    const more = byName(tree, 'Import more', 'button');
    expect(more.props.type).toBe('button');
    await click(more);
    tree = view();
    expect(has(tree, 'You’re all moved in!')).toBe(false);
    expect(allByName(tree, /Migrate from .+$/, 'button')).toHaveLength(SWITCH_SOURCES.length - 1);

    // The next import is its own: another app, no old file, a new review.
    tree = await pickApp('Cozi');
    expect(text(tree)).toContain('Export from Cozi');
    expect(has(tree, 'family.ics')).toBe(false);
    expect(has(tree, 'Ready to import')).toBe(false);
    tree = await choose(CALENDAR);
    await click(byName(tree, 'Review 2 items', 'button'));
    tree = view();
    // The earlier review's choices are gone: the proposal is back.
    expect(skipBox(reviewRow(tree, 'Soccer practice')).props.checked).toBe(true);
    expect(memberSelect(reviewRow(tree, 'Emma dentist')).props.value).toBe('member-emma');
    await click(byName(tree, 'Import 1 items', 'button'));
    const [before, after] = sent();
    expect(after.source).toBe('cozi');
    expect(after.submissionId).not.toBe(before.submissionId);
    expect(after.tasks).toEqual([]);
  });

  it('CONTROL-31E47D23FB07 Go to dashboard is one link to the dashboard', async () => {
    const tree = await imported();
    const links = allByName(tree, 'Go to dashboard', 'a');
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('/dashboard');
    expect(existsSync('app/(app)/dashboard/page.tsx')).toBe(true);
    expect(of(links[0], 'button')).toHaveLength(0);
  });
});
