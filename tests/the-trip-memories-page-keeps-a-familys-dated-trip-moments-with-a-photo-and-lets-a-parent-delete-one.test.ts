// components/modules/trip-memories-module.tsx — the Trip Memories page. A
// member adds a memory (a title, a day, a place, the trip it belongs to, who it
// is about, a note and an optional photo), sees the family's memories grouped
// by trip with their photos, and a parent or adult deletes one together with
// its photo. Every control on the page and in its dialog is driven here the
// way a person would: click, type, pick, submit; and the outcome is read back
// from the database, the bucket, the screen and the toasts.
//
// The REAL TripMemoriesModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase and a documents bucket. Only module boundaries
// are replaced: the realtime hook (its list is the screen, and changes only
// when the component re-reads it — `trip_memories` is not in the realtime
// publication), the Supabase client, app context, toast, the locale provider,
// the browser's own "are you sure" and the UI primitives (plain host elements).
//
// The form's fields carry no `name`: the component reads its own state, not
// FormData, so each field is found by the label a person reads and typed into,
// and `submit` is never handed an override.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the
// user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { TripMemoriesModule } = await import('@/components/modules/trip-memories-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };
const ADA = { id: 'aaaaaaaa-0000-4000-8000-000000000001', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'aaaaaaaa-0000-4000-8000-000000000002', display_name: 'Ben', role: 'teen', is_active: true, color: null, birthday: null };
const MAUI = { id: 'bbbbbbbb-0000-4000-8000-000000000001', family_id: FAMILY, title: 'Maui 2026', created_at: '2026-06-01T00:00:00Z' };
const ROME = { id: 'bbbbbbbb-0000-4000-8000-000000000002', family_id: FAMILY, title: 'Rome 2025', created_at: '2025-03-01T00:00:00Z' };
const PHOTO = `${FAMILY}/trip-memories/1-sunset.jpg`;
const SUNSET = {
  id: 'cccccccc-0000-4000-8000-000000000001', family_id: FAMILY, vacation_id: MAUI.id, title: 'Sunset at Kaanapali',
  memory_date: '2026-08-01', note: 'Turtles at dusk', location: 'Kaanapali', photo_path: PHOTO, member_id: BEN.id, created_by: 'user-1',
};
const GELATO = {
  id: 'cccccccc-0000-4000-8000-000000000002', family_id: FAMILY, vacation_id: ROME.id, title: 'Gelato by the Pantheon',
  memory_date: '2025-04-12', note: null, location: null, photo_path: null, member_id: null, created_by: 'user-1',
};
const PICNIC = {
  id: 'cccccccc-0000-4000-8000-000000000003', family_id: FAMILY, vacation_id: null, title: 'Picnic in the park',
  memory_date: '2026-05-20', note: null, location: null, photo_path: null, member_id: null, created_by: 'user-1',
};

let db: ReturnType<typeof createInMemorySupabase>;
/** What the browser's own "are you sure" answers, and what it was asked. */
let confirmAnswer: boolean;
let asked: string[];

function as(role: string) { Object.assign(h.app, { role }); }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 03:00 UTC on the 10th is still the 9th in Los Angeles.
  vi.setSystemTime(new Date('2026-10-10T03:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.storage = { objects: new Map(), refused: new Set() };
  h.toasts = { success: [], error: [] }; h.timeZone = 'America/Los_Angeles';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'America/Los_Angeles' };
  as('parent');
  confirmAnswer = true; asked = [];
  vi.stubGlobal('confirm', (question: string) => { asked.push(question); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(TripMemoriesModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const bucket = () => [...(h.storage.objects.get('documents') ?? [])];
const saved = () => db.table('trip_memories');
const writes = (table: string) => h.calls.filter((call) => call.table === table
  && call.calls.some((method) => method === 'insert' || method === 'update' || method === 'delete'));

function seed() {
  db.seed('vacations', [MAUI, ROME]);
  db.seed('trip_memories', [SUNSET, GELATO, PICNIC]);
  h.storage.objects.set('documents', new Set([PHOTO]));
}

/** The control inside the dialog's field with this label. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(form(tree)).find((node) => node.type === 'label'
    && (node.props.children as ReactNode[])[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`the field labelled ${label} holds no control`);
  return control;
}
const fieldLabels = (tree: ReactNode) => nodes(form(tree)).filter((node) => node.type === 'label')
  .map((node) => (node.props.children as ReactNode[])[0]);
const options = (select: Node) => nodes(select).filter((node) => node.type === 'option')
  .map((node) => [node.props.value, text(node)]);

/** A memory's card on screen: the tile that carries its title. */
function card(tree: ReactNode, title: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div'
    && typeof node.props.className === 'string' && node.props.className.includes('rounded-2xl')
    && nodes(node).some((inner) => inner.type === 'p' && text(inner) === title));
  if (!found) throw new Error(`no memory called ${title} on screen`);
  return found;
}
const headings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h4').map((node) => text(node).trim());
const deleteOf = (tree: ReactNode, title: string) => byName(card(tree, title), t('tripMemories.delete'), 'button');

const openForm = () => click(byName(screen(), t('tripMemories.addMemory'), 'button'));
const typeTitle = (title: string) => change(field(screen(), t('tripMemories.title')), title);

describe('the trip memories page', () => {
  it('lists the family\'s memories grouped by trip, newest trip first, with each one\'s place, member, note and signed photo', async () => {
    seed();
    screen();
    await settle();
    const tree = screen();

    expect(headings(tree)).toEqual([`${MAUI.title}· 1`, `${ROME.title}· 1`, 'Other memories· 1']);
    const sunset = text(card(tree, SUNSET.title));
    expect(sunset).toContain('Kaanapali');
    expect(sunset).toContain(' · Ben');
    expect(sunset).toContain('Turtles at dusk');
    // A memory's day carries its year: the 2025 and 2026 trips must not read alike.
    expect(sunset).toContain('Aug 1, 2026');
    expect(text(card(tree, GELATO.title))).toContain('Apr 12, 2025');
    const img = nodes(card(tree, SUNSET.title)).find((node) => node.type === 'img');
    expect(img?.props.src).toBe(`https://signed.invalid/documents/${PHOTO}`);
    expect(img?.props.alt).toBe(SUNSET.title);
    // A memory with no photo keeps its placeholder and asks the bucket for nothing.
    expect(nodes(card(tree, GELATO.title)).some((node) => node.type === 'img')).toBe(false);
  });

  it('shows the empty state when the family has no memories yet', () => {
    const tree = screen();
    expect(has(tree, t('tripMemories.noMemoriesYet'))).toBe(true);
    expect(has(tree, t('tripMemoriesModule.captureMomentsFromYourTrips'))).toBe(true);
  });

  it('CONTROL-1DAD0DD7B78D a failed read shows the error with a retry that re-reads the memories and the trips', async () => {
    seed();
    h.readErrors = { trip_memories: 'network down' };
    const broken = screen();
    const alert = nodes(broken).find((node) => node.props.role === 'alert');
    expect(text(alert)).toContain(t('tripMemoriesModule.couldNotLoadTripMemories'));
    expect(has(broken, SUNSET.title)).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect([...h.refreshes].sort()).toEqual(['trip_memories', 'vacations']);
    const healed = screen();
    expect(nodes(healed).some((node) => node.props.role === 'alert')).toBe(false);
    expect(has(healed, SUNSET.title)).toBe(true);
  });

  it('CONTROL-E3F55C62E0D6 the Add memory button opens a blank dialog dated today on the family\'s calendar', async () => {
    seed();
    const add = byName(screen(), t('tripMemories.addMemory'), 'button');
    expect(dialogs(screen())).toHaveLength(0);

    await click(add);

    const tree = screen();
    expect(dialogs(tree)).toHaveLength(1);
    expect(dialogs(tree)[0].props['aria-label']).toBe(t('tripMemories.addTripMemory'));
    expect(field(tree, t('tripMemories.title')).props.value).toBe('');
    // 03:00 UTC on 10 October is still 9 October in the family's Los Angeles.
    expect(field(tree, t('tripMemories.date')).props.value).toBe('2026-10-09');
    expect(field(tree, t('tripMemories.location')).props.value).toBe('');
    expect(field(tree, t('tripMemories.trip')).props.value).toBe('');
    expect(field(tree, t('tripMemories.member')).props.value).toBe('');
    expect(field(tree, t('tripMemories.note')).props.value).toBe('');
  });

  describe('the add dialog', () => {
    it('CONTROL-5066FB2564D4 closing the dialog dismisses it and saves nothing', async () => {
      await openForm();
      typeTitle('Never saved');
      const dialog = dialogs(screen())[0];

      (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(saved()).toEqual([]);
      expect(writes('trip_memories')).toHaveLength(0);
    });

    it('CONTROL-C5ACE7C0F3BB submitting the form saves the memory with everything entered, closes the dialog and says so', async () => {
      seed();
      await openForm();
      typeTitle('  Snorkel at Molokini  ');
      change(field(screen(), t('tripMemories.date')), '2026-08-03');
      change(field(screen(), t('tripMemories.location')), '  Molokini crater  ');
      change(field(screen(), t('tripMemories.trip')), MAUI.id);
      change(field(screen(), t('tripMemories.member')), BEN.id);
      change(field(screen(), t('tripMemories.note')), '  Saw a reef shark  ');
      change(field(screen(), t('tripMemories.photoOptional')), [{ name: 'reef shark.jpg', size: 4096, type: 'image/jpeg' }]);

      await submit(form(screen()));

      const added = saved().filter((row) => row.title === 'Snorkel at Molokini');
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', title: 'Snorkel at Molokini', memory_date: '2026-08-03',
        location: 'Molokini crater', vacation_id: MAUI.id, member_id: BEN.id, note: 'Saw a reef shark',
      });
      expect(added[0].photo_path).toMatch(new RegExp(`^${FAMILY}/trip-memories/\\d+-reef_shark\\.jpg$`));
      expect(bucket()).toContain(added[0].photo_path);
      expect(h.toasts.success).toEqual([t('tripMemoriesModule.memorySaved')]);
      expect(h.toasts.error).toEqual([]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      // The page shows the new memory at once, under its trip, without a reload.
      expect(headings(after)[0]).toBe(`${MAUI.title}· 2`);
      expect(text(card(after, 'Snorkel at Molokini'))).toContain('Molokini crater');
    });

    it('a blank title is refused out loud, and nothing is saved or uploaded', async () => {
      await openForm();
      typeTitle('   ');
      change(field(screen(), t('tripMemories.photoOptional')), [{ name: 'orphan.jpg', size: 1024, type: 'image/jpeg' }]);

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([t('actions.aTitleIsRequired')]);
      expect(h.toasts.success).toEqual([]);
      expect(saved()).toEqual([]);
      expect(bucket()).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('a refused save removes the photo it uploaded, so no file is left that no memory points at', async () => {
      h.fault = (table, calls) => (table === 'trip_memories' && calls.includes('insert') ? fail : null);
      await openForm();
      typeTitle('Refused with a photo');
      change(field(screen(), t('tripMemories.photoOptional')), [{ name: 'beach.jpg', size: 2048, type: 'image/jpeg' }]);

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(saved()).toEqual([]);
      expect(bucket()).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('a memory with only a title is saved for today with nothing else', async () => {
      await openForm();
      typeTitle('Road trip singalong');

      await submit(form(screen()));

      expect(saved()).toHaveLength(1);
      expect(saved()[0]).toMatchObject({
        title: 'Road trip singalong', memory_date: '2026-10-09',
        location: null, vacation_id: null, member_id: null, note: null, photo_path: null,
      });
      expect(bucket()).toEqual([]);
    });

    it('a failed save says why, keeps the dialog and what was typed, and saves nothing', async () => {
      h.fault = (table, calls) => (table === 'trip_memories' && calls.includes('insert') ? fail : null);
      await openForm();
      typeTitle('Kept on failure');

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(h.toasts.success).toEqual([]);
      expect(saved()).toEqual([]);
      const tree = screen();
      expect(dialogs(tree)).toHaveLength(1);
      expect(field(tree, t('tripMemories.title')).props.value).toBe('Kept on failure');
    });

    it('CONTROL-99EE07424591 the title field takes what is typed and is saved trimmed', async () => {
      await openForm();
      const title = field(screen(), t('tripMemories.title'));
      expect(title.type).toBe('input');
      expect(title.props.placeholder).toBe(t('tripMemories.sunsetAtTheBeach'));

      change(title, '  Whale breach off Lahaina  ');
      expect(field(screen(), t('tripMemories.title')).props.value).toBe('  Whale breach off Lahaina  ');

      await submit(form(screen()));
      expect(saved().map((row) => row.title)).toEqual(['Whale breach off Lahaina']);
    });

    it('CONTROL-97AE812D01A7 the date field is a date picker and saves the day picked', async () => {
      await openForm();
      typeTitle('First swim');
      const date = field(screen(), t('tripMemories.date'));
      expect(date.type).toBe('input');
      expect(date.props.type).toBe('date');

      change(date, '2024-07-04');
      expect(field(screen(), t('tripMemories.date')).props.value).toBe('2024-07-04');

      await submit(form(screen()));
      expect(saved().map((row) => row.memory_date)).toEqual(['2024-07-04']);
    });

    it('CONTROL-42D84E8BC5E7 the location field takes a place and saves it trimmed', async () => {
      await openForm();
      typeTitle('Lava fields');
      const location = field(screen(), t('tripMemories.location'));
      expect(location.type).toBe('input');
      expect(location.props.placeholder).toBe(t('tripMemories.mauiHi'));

      change(location, '  Hilo, HI  ');
      expect(field(screen(), t('tripMemories.location')).props.value).toBe('  Hilo, HI  ');

      await submit(form(screen()));
      expect(saved().map((row) => row.location)).toEqual(['Hilo, HI']);
    });

    it('CONTROL-024189F6AD06 the trip select offers none and each of the family\'s trips and saves the one picked', async () => {
      db.seed('vacations', [MAUI, ROME]);
      await openForm();
      typeTitle('Colosseum at night');
      const trip = field(screen(), t('tripMemories.trip'));
      expect(trip.type).toBe('select');
      expect(trip.props.value).toBe('');
      expect(options(trip)).toEqual([['', t('tripMemories.none')], [MAUI.id, MAUI.title], [ROME.id, ROME.title]]);

      change(trip, ROME.id);
      expect(field(screen(), t('tripMemories.trip')).props.value).toBe(ROME.id);

      await submit(form(screen()));
      expect(saved().map((row) => row.vacation_id)).toEqual([ROME.id]);
    });

    it('the trip select is not offered when the family has no trips', async () => {
      await openForm();
      expect(fieldLabels(screen())).not.toContain(t('tripMemories.trip'));
      expect(fieldLabels(screen())).toContain(t('tripMemories.member'));
    });

    it('CONTROL-64596AB25EAC the member select offers none and each family member and saves the one picked', async () => {
      await openForm();
      typeTitle('Ben\'s first wave');
      const member = field(screen(), t('tripMemories.member'));
      expect(member.type).toBe('select');
      expect(member.props.value).toBe('');
      expect(options(member)).toEqual([['', t('tripMemories.none')], [ADA.id, 'Ada'], [BEN.id, 'Ben']]);

      change(member, BEN.id);
      expect(field(screen(), t('tripMemories.member')).props.value).toBe(BEN.id);

      await submit(form(screen()));
      expect(saved().map((row) => row.member_id)).toEqual([BEN.id]);
    });

    it('CONTROL-BF8B83C539BA the note field takes what is typed and is saved trimmed', async () => {
      await openForm();
      typeTitle('Night market');
      const note = field(screen(), t('tripMemories.note'));
      expect(note.type).toBe('textarea');
      expect(note.props.placeholder).toBe(t('tripMemories.whatMadeThisSpecial'));

      change(note, '  The best dumplings we ever had  ');
      expect(field(screen(), t('tripMemories.note')).props.value).toBe('  The best dumplings we ever had  ');

      await submit(form(screen()));
      expect(saved().map((row) => row.note)).toEqual(['The best dumplings we ever had']);
    });

    it('CONTROL-837E7BA71025 the photo field takes an image, uploads it with the memory, and refuses one too large out loud', async () => {
      await openForm();
      typeTitle('Waterfall hike');
      const photo = field(screen(), t('tripMemories.photoOptional'));
      expect(photo.type).toBe('input');
      expect(photo.props.type).toBe('file');
      expect(photo.props.accept).toBe('image/*');

      const tooBig = { target: { value: 'C:\\fakepath\\huge.jpg', files: [{ name: 'huge.jpg', size: 25 * 1024 * 1024 + 1, type: 'image/jpeg' }] } };
      (photo.props.onChange as (event: unknown) => void)(tooBig);
      expect(h.toasts.error).toEqual([t('modules.fileTooLargeNamed', { name: 'huge.jpg', max: 25 })]);
      // The picker is cleared, so the refused file cannot ride along on Save.
      expect(tooBig.target.value).toBe('');

      change(field(screen(), t('tripMemories.photoOptional')), [{ name: 'falls.jpg', size: 2048, type: 'image/jpeg' }]);
      await submit(form(screen()));

      expect(saved()).toHaveLength(1);
      expect(saved()[0].photo_path).toMatch(new RegExp(`^${FAMILY}/trip-memories/\\d+-falls\\.jpg$`));
      expect(bucket()).toEqual([saved()[0].photo_path]);
    });

    it('CONTROL-B6BD4DC47227 Cancel closes the dialog and saves nothing', async () => {
      await openForm();
      typeTitle('Changed my mind');
      const cancel = byName(form(screen()), t('tripMemories.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(saved()).toEqual([]);
      expect(writes('trip_memories')).toHaveLength(0);
    });

    it('CONTROL-451B23AFFB02 Save memory is the form\'s submit button and shows it is busy while the memory is saved', async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const from = db.from.bind(db);
      (h.db as { from: unknown }).from = (table: string) => {
        const builder = from(table);
        if (table !== 'trip_memories') return builder;
        const insert = builder.insert.bind(builder);
        builder.insert = (rows: Parameters<typeof insert>[0]) => {
          const pending = insert(rows);
          return { then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => gate.then(() => pending).then(resolve, reject) } as unknown as ReturnType<typeof insert>;
        };
        return builder;
      };
      await openForm();
      typeTitle('Sunrise at Haleakala');
      const save = byName(form(screen()), t('tripMemories.saveMemory'), 'button');
      expect(save.props.type).toBe('submit');
      expect(save.props.disabled).toBe(false);

      const running = (form(screen()).props.onSubmit as (event: unknown) => Promise<unknown>)({ preventDefault() {} });
      await settle();
      const busy = byName(form(screen()), t('tripMemories.saveMemory'), 'button');
      expect(busy.props['data-loading']).toBe(true);
      expect(busy.props.disabled).toBe(true);

      release();
      await running;
      await settle();
      expect(saved().map((row) => row.title)).toEqual(['Sunrise at Haleakala']);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });

  describe('deleting a memory', () => {
    it('CONTROL-D9DA10C89D94 a parent\'s delete asks first, then removes the memory and its photo and says so', async () => {
      seed();
      const del = deleteOf(screen(), SUNSET.title);
      expect(del.props['aria-label']).toBe(t('tripMemories.delete'));

      await click(del);

      expect(asked).toEqual([t('tripMemoriesModule.deleteThisMemory')]);
      expect(saved().map((row) => row.id)).not.toContain(SUNSET.id);
      expect(bucket()).not.toContain(PHOTO);
      expect(h.toasts.success).toEqual([t('tripMemoriesModule.deleted')]);
      expect(h.toasts.error).toEqual([]);
      // The page drops the memory at once, without a reload.
      const after = screen();
      expect(has(after, SUNSET.title)).toBe(false);
      expect(has(after, GELATO.title)).toBe(true);
    });

    it('declining the question keeps the memory and its photo', async () => {
      seed();
      confirmAnswer = false;

      await click(deleteOf(screen(), SUNSET.title));

      expect(asked).toHaveLength(1);
      expect(saved().map((row) => row.id)).toContain(SUNSET.id);
      expect(bucket()).toContain(PHOTO);
      expect(writes('trip_memories')).toHaveLength(0);
    });

    it('a failed delete says why and keeps the memory on screen', async () => {
      seed();
      h.fault = (table, calls) => (table === 'trip_memories' && calls.includes('delete') ? fail : null);

      await click(deleteOf(screen(), GELATO.title));

      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(h.toasts.success).toEqual([]);
      expect(saved().map((row) => row.id)).toContain(GELATO.id);
      expect(has(screen(), GELATO.title)).toBe(true);
    });

    it('an adult may delete too, and a teen is offered no delete', () => {
      seed();
      as('adult');
      expect(allByName(card(screen(), SUNSET.title), t('tripMemories.delete'), 'button')).toHaveLength(1);
      as('teen');
      expect(allByName(screen(), t('tripMemories.delete'), 'button')).toHaveLength(0);
    });
  });

  describe('who may add a memory', () => {
    // 0481 trip_memories_insert: any member but a guest adds their own memory.
    it.each(['parent', 'adult', 'teen', 'child', 'caregiver'])('a %s is offered Add memory', (role) => {
      as(role);
      expect(allByName(screen(), t('tripMemories.addMemory'), 'button')).toHaveLength(1);
    });

    it('a guest, whom the database refuses, is offered no Add memory', () => {
      seed();
      as('guest');
      const tree = screen();
      expect(allByName(tree, t('tripMemories.addMemory'), 'button')).toHaveLength(0);
      expect(has(tree, SUNSET.title)).toBe(true);
    });
  });
});
