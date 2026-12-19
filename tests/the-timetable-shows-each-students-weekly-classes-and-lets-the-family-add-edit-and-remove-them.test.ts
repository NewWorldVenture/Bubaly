// components/modules/timetable-module.tsx — the Timetable. A family keeps each
// student's classes on a Monday-to-Friday grid: filtered by student, switched
// between alternating A and B weeks, added and edited in one form, and removed
// after a named question. Every control on the screen is driven here the way a
// user would — click, type, pick, submit — and the outcome is read back from
// the database, the screen and the toasts.
//
// The REAL TimetableModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook (its list changes only when the component re-reads it), the
// Supabase client, app context, toast, confirm, the locale provider and the UI
// primitives (plain host elements).
//
// The family's clock is New York and the device runs in whatever TZ the suite
// is given. The clock is set to Monday 02:00 UTC, which is still Sunday evening
// in New York, so "this week" is read on the family's clock or it is wrong.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES, getMessages } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness confirm, which also keeps what was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);

const { TimetableModule } = await import('@/components/modules/timetable-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const TABLE = 'school_classes';
// Monday 12 October 02:00 UTC = Sunday 11 October 22:00 in New York. The week
// of the 5th is an A week; the week of the 12th is a B week.
const NOW = '2026-10-12T02:00:00.000Z';
const ADA = 'member-1';
const BO = 'member-2';
const CY = 'member-3';
const MON = 1; const TUE = 2; const WED = 3; const THU = 4; const FRI = 5;
const DAYS = [MON, TUE, WED, THU, FRI];
const fail = { code: 'XX000', message: 'database unavailable' };

type Row = Record<string, unknown>;
let db: ReturnType<typeof createInMemorySupabase>;
/** Holds the next insert until released, as a slow network would. */
let slowInsert: Promise<void> | null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  slowInsert = null;
  h.db = {
    table: (name: string) => db.table(name),
    rpc: (name: string, args?: Record<string, unknown>) => db.rpc(name, args),
    from: (table: string) => {
      const builder = db.from(table);
      const gate = slowInsert;
      if (!gate) return builder;
      // Only the insert waits; the read that follows a save answers as usual.
      const insert = builder.insert.bind(builder);
      return Object.assign(builder, {
        insert: (row: Row) => ({
          select: (list: string) => ({
            then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => gate.then(() => insert(row).select(list)).then(resolve, reject),
          }),
        }),
      });
    },
  };
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true;
  h.timeZone = 'America/New_York';
  h.app.members = [
    { id: ADA, display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null },
    { id: BO, display_name: 'Bo', role: 'child', is_active: true, color: null, birthday: null },
    { id: CY, display_name: 'Cy', role: 'teen', is_active: true, color: null, birthday: null },
  ];
  (h.app as Record<string, unknown>).role = 'parent';
  asked.length = 0;
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function lesson(id: string, subject: string, extra: Row = {}): Row {
  return {
    id, family_id: FAMILY, member_id: BO, subject, teacher: null, room: null, time_slot: null,
    day_of_week: MON, week_pattern: 'all', school_name: null, created_by: 'user-1', ...extra,
  };
}
/** Bo's and Cy's every-week classes: no alternating weeks anywhere. */
function seedPlainWeek() {
  db.seed(TABLE, [
    lesson('c-math', 'Math', { teacher: 'Ms. Lee', room: 'Room 204', time_slot: '9:00 AM', school_name: 'Hill Primary' }),
    lesson('c-art', 'Art', { time_slot: '8:15 AM' }),
    lesson('c-pe', 'PE', { member_id: CY, day_of_week: WED, time_slot: '1:30 PM', room: 'Gym' }),
    lesson('c-read', 'Reading', { member_id: CY, day_of_week: null, time_slot: '3:00 PM' }),
  ]);
}
/** The plain week plus one class that only runs in A weeks and one only in B weeks. */
function seedAlternatingWeeks() {
  seedPlainWeek();
  db.seed(TABLE, [
    lesson('c-swim', 'Swimming', { day_of_week: TUE, week_pattern: 'a', time_slot: '10:00 AM' }),
    lesson('c-chess', 'Chess', { day_of_week: THU, week_pattern: 'b', time_slot: '11:00 AM' }),
  ]);
}

const screen = () => render(h.hooks, createElement(TimetableModule));
/** The screen once anything a handler left running has finished. */
async function show(): Promise<ReactNode> {
  await settle();
  return screen();
}
function one<T>(found: T[], what: string): T {
  if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`);
  return found[0];
}
const cls = (n: Node) => (typeof n.props.className === 'string' ? n.props.className : '');
const stored = (id: string): Row => one(db.table(TABLE).filter((row) => row.id === id), `stored row ${id}`);
const storedBySubject = (subject: string) => db.table(TABLE).filter((row) => row.subject === subject);
const writes = () => h.calls.filter((call) => call.table === TABLE && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const failWrites = (method: string) => { h.fault = (table, calls) => (table === TABLE && calls.includes(method) ? fail : null); };

/** One weekday's column of the grid. */
const column = (tree: ReactNode, day: number) =>
  one(nodes(tree).filter((n) => n.type === 'div' && n.key === String(day) && cls(n).includes('rounded-2xl')), `column for day ${day}`);
const cardsIn = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'div' && cls(n).includes('group rounded-xl'));
/** The subjects shown under one weekday, top to bottom. */
const subjects = (tree: ReactNode, day: number) =>
  cardsIn(column(tree, day)).map((card) => text(one(nodes(card).filter((n) => cls(n).includes('font-semibold text-sm')), 'subject line')));
const week = (tree: ReactNode) => DAYS.map((day) => subjects(tree, day));
/** The weekdays the grid has a column for, left to right. */
const columnDays = (tree: ReactNode) =>
  nodes(tree).filter((n) => n.type === 'div' && cls(n).includes('rounded-2xl') && cls(n).includes('p-2.5')).map((n) => Number(n.key));
/** The card for one class under one weekday. */
const card = (tree: ReactNode, day: number, id: string) => one(cardsIn(column(tree, day)).filter((n) => n.key === id), `card ${id} on day ${day}`);
const dialogs = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'dialog');
const dialog = (tree: ReactNode) => one(dialogs(tree), 'dialog');
const addButtons = (tree: ReactNode) => allByName(tree, t('timetable.addClass'), 'button').filter((b) => b.props.type !== 'submit');
/** The student filter above the grid (the form has a Student picker of its own). */
const studentFilter = (tree: ReactNode) =>
  one(nodes(tree).filter((n) => n.type === 'select' && n.props['aria-label'] === t('timetable.student')), 'student filter');
const weekButton = (tree: ReactNode, name: RegExp) => one(allByName(tree, name, 'button'), `week button ${name}`);
const isActive = (button: Node) => cls(button).includes('bg-brand text-white');
/** The control inside the form's field labelled `label`. */
const field = (tree: ReactNode, label: string, type: 'input' | 'select') => {
  const labelled = nodes(form(tree)).filter((n) => n.type === 'label' && text(n).startsWith(label));
  return one(nodes(one(labelled, `field labelled ${label}`)).filter((n) => n.type === type), `${type} in ${label}`);
};
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => [String(n.props.value), text(n)]);
const submitButton = (tree: ReactNode) => one(nodes(form(tree)).filter((n) => n.type === 'button' && n.props.type === 'submit'), 'submit button');

/** Open the Add form from the header, as a parent does. */
async function openAdd(): Promise<void> {
  await click(addButtons(await show())[0]);
  expect(dialog(screen()).props['aria-label']).toBe('Add class');
}
/** Pick the student and type the subject — the two things the form will not save without. */
function fillRequired(student: string, subject: string) {
  change(field(screen(), t('timetable.student'), 'select'), student);
  change(field(screen(), t('timetable.subject'), 'input'), subject);
}
async function save(): Promise<ReactNode> {
  const open = screen();
  expect(submitButton(open).props.disabled).toBe(false);
  await submit(form(open));
  return show();
}

describe('the timetable with no classes on it', () => {
  it('the empty state\'s Add class button opens a blank Add class form', async () => {
    const tree = await show();
    expect(has(tree, t('timetable.noClassesScheduled'))).toBe(true);
    expect(has(tree, t('timetableModule.addClassesWithADay'))).toBe(true);
    expect(dialogs(tree)).toHaveLength(0);
    // The header's and the empty state's.
    const buttons = addButtons(tree);
    expect(buttons).toHaveLength(2);

    await click(buttons[1]);

    const open = screen();
    expect(dialog(open).props['aria-label']).toBe('Add class');
    expect(field(open, t('timetable.student'), 'select').props.value).toBe('');
    expect(field(open, t('timetable.subject'), 'input').props.value).toBe('');
    expect(field(open, 'Day', 'select').props.value).toBe('1');
    expect(field(open, t('timetable.time'), 'input').props.value).toBe('');
    expect(field(open, t('timetable.teacher'), 'input').props.value).toBe('');
    expect(field(open, t('timetable.room'), 'input').props.value).toBe('');
    expect(field(open, t('timetable.repeats'), 'select').props.value).toBe('all');
    expect(text(submitButton(open))).toBe('Add class');
    expect(writes()).toHaveLength(0);
  });
});

describe('the timetable', () => {
  beforeEach(seedPlainWeek);

  it('lays the week out Monday to Friday, each day in time order, with a daily class on every day', async () => {
    const tree = await show();
    expect(week(tree)).toEqual([
      ['Art', 'Math', 'Reading'],
      ['Reading'],
      ['PE', 'Reading'],
      ['Reading'],
      ['Reading'],
    ]);
    const math = text(card(tree, MON, 'c-math'));
    expect(math).toContain('9:00 AM');
    expect(math).toContain('Room 204');
    expect(math).toContain('Bo');
    expect(text(card(tree, WED, 'c-pe'))).toContain('Cy');
    expect(has(tree, t('timetable.noClassesScheduled'))).toBe(false);
    // No class alternates, so there is no week to choose.
    expect(allByName(tree, /weeks/, 'button')).toHaveLength(0);
    // Nobody has a weekend class, so the grid is the five school days.
    expect(columnDays(tree)).toEqual([MON, TUE, WED, THU, FRI]);
  });

  it('the Add class button in the header opens a blank Add class form, also after a class was open for editing', async () => {
    const tree = await show();
    expect(dialogs(tree)).toHaveLength(0);
    // With classes on the grid the header's is the only one.
    const button = one(addButtons(tree), 'Add class button');
    expect(text(button).trim()).toBe('Add class');

    await click(byName(card(tree, MON, 'c-math'), t('timetable.edit'), 'button'));
    expect(field(screen(), t('timetable.subject'), 'input').props.value).toBe('Math');
    (dialog(screen()).props.onClose as () => void)();
    await click(one(addButtons(await show()), 'Add class button'));

    const open = screen();
    expect(dialog(open).props['aria-label']).toBe('Add class');
    expect(field(open, t('timetable.subject'), 'input').props.value).toBe('');
    expect(field(open, t('timetable.student'), 'select').props.value).toBe('');
    expect(field(open, t('timetable.room'), 'input').props.value).toBe('');
    expect(text(submitButton(open))).toBe('Add class');
  });

  it('the student filter narrows the grid to one student\'s classes and back to everyone\'s', async () => {
    const tree = await show();
    const filter = studentFilter(tree);
    expect(filter.props.value).toBe('all');
    expect(options(filter)).toEqual([['all', 'All students'], [ADA, 'Ada'], [BO, 'Bo'], [CY, 'Cy']]);

    change(filter, BO);
    const bo = await show();
    expect(studentFilter(bo).props.value).toBe(BO);
    expect(week(bo)).toEqual([['Art', 'Math'], [], [], [], []]);
    expect(text(column(bo, TUE))).toContain(t('timetable.noClasses'));

    change(studentFilter(bo), CY);
    expect(week(await show())).toEqual([['Reading'], ['Reading'], ['PE', 'Reading'], ['Reading'], ['Reading']]);

    // Ada has no classes: the grid gives way to the empty state.
    change(studentFilter(screen()), ADA);
    const ada = await show();
    expect(has(ada, t('timetable.noClassesScheduled'))).toBe(true);
    expect(cardsIn(ada)).toHaveLength(0);

    change(studentFilter(ada), 'all');
    expect(week(await show())[0]).toEqual(['Art', 'Math', 'Reading']);
    expect(writes()).toHaveLength(0);
  });

  it('the pencil on a class opens the Edit class form filled in with that class', async () => {
    const tree = await show();
    const button = byName(card(tree, MON, 'c-math'), t('timetable.edit'), 'button');
    expect(button.props['aria-label']).toBe('Edit');

    await click(button);

    const open = screen();
    expect(dialog(open).props['aria-label']).toBe('Edit class');
    expect(field(open, t('timetable.student'), 'select').props.value).toBe(BO);
    expect(field(open, t('timetable.subject'), 'input').props.value).toBe('Math');
    expect(field(open, 'Day', 'select').props.value).toBe('1');
    expect(field(open, t('timetable.time'), 'input').props.value).toBe('9:00 AM');
    expect(field(open, t('timetable.teacher'), 'input').props.value).toBe('Ms. Lee');
    expect(field(open, t('timetable.room'), 'input').props.value).toBe('Room 204');
    expect(field(open, t('timetable.repeats'), 'select').props.value).toBe('all');
    expect(text(submitButton(open))).toBe('Save changes');
    expect(writes()).toHaveLength(0);

    // A different class opens with its own values: a daily class has no weekday.
    (dialog(open).props.onClose as () => void)();
    await click(byName(card(await show(), FRI, 'c-read'), t('timetable.edit'), 'button'));
    const other = screen();
    expect(field(other, t('timetable.subject'), 'input').props.value).toBe('Reading');
    expect(field(other, t('timetable.student'), 'select').props.value).toBe(CY);
    expect(field(other, 'Day', 'select').props.value).toBe('');
    expect(field(other, t('timetable.teacher'), 'input').props.value).toBe('');
  });

  describe('the bin on a class', () => {
    it('asks by the class\'s name, then removes it from the family\'s timetable and from the grid', async () => {
      const tree = await show();
      const button = byName(card(tree, MON, 'c-math'), t('timetable.remove'), 'button');
      expect(button.props['aria-label']).toBe('Remove');

      await click(button);

      expect(asked).toEqual([{ title: 'Remove “Math”?', body: 'This can’t be undone.' }]);
      expect(storedBySubject('Math')).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(3);
      expect(h.toasts.success).toEqual([t('timetableModule.classRemoved')]);
      expect(h.toasts.error).toEqual([]);
      expect(week(await show())[0]).toEqual(['Art', 'Reading']);
    });

    it('removes nothing when the question is answered no', async () => {
      h.confirmAnswer = false;
      await click(byName(card(await show(), WED, 'c-pe'), t('timetable.remove'), 'button'));

      expect(asked).toEqual([{ title: 'Remove “PE”?', body: 'This can’t be undone.' }]);
      expect(writes()).toHaveLength(0);
      expect(stored('c-pe').subject).toBe('PE');
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(week(await show())[2]).toEqual(['PE', 'Reading']);
    });

    it('says the class was not removed when the database fails, and leaves it on the grid', async () => {
      failWrites('delete');
      await click(byName(card(await show(), MON, 'c-art'), t('timetable.remove'), 'button'));

      expect(h.toasts.error).toEqual([t('timetableModule.failedToRemoveClass')]);
      expect(h.toasts.success).toEqual([]);
      expect(stored('c-art').subject).toBe('Art');
      expect(week(await show())[0]).toEqual(['Art', 'Math', 'Reading']);
    });

    it('does not claim a removal the database did not make', async () => {
      const tree = await show();
      // Someone else removed it first: this delete matches no row.
      await db.from(TABLE).delete().eq('id', 'c-art');
      await click(byName(card(tree, MON, 'c-art'), t('timetable.remove'), 'button'));

      expect(h.toasts.error).toEqual([t('timetableModule.failedToRemoveClass')]);
      expect(h.toasts.success).toEqual([]);
    });
  });

  describe('the class form', () => {
    it('closes from the dialog\'s own close without saving what was typed', async () => {
      await openAdd();
      fillRequired(CY, 'Drama');

      (dialog(screen()).props.onClose as () => void)();

      expect(dialogs(await show())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(storedBySubject('Drama')).toHaveLength(0);
    });

    it('the Cancel button closes the form without saving what was typed', async () => {
      await openAdd();
      fillRequired(CY, 'Drama');
      const cancel = byName(form(screen()), t('timetable.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(await show())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(storedBySubject('Drama')).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('submitting the form adds the class for this family and shows it on the grid', async () => {
      await openAdd();
      fillRequired(CY, 'Drama');
      expect(form(screen()).props.onSubmit).toBeTypeOf('function');

      const tree = await save();

      const row = one(storedBySubject('Drama'), 'Drama row');
      expect(row).toMatchObject({
        family_id: FAMILY, created_by: h.app.userId, member_id: CY, subject: 'Drama',
        teacher: null, room: null, time_slot: null, day_of_week: MON, week_pattern: 'all', school_name: null,
      });
      expect(h.toasts).toEqual({ success: ['Class added'], error: [] });
      expect(dialogs(tree)).toHaveLength(0);
      expect(week(tree)[0]).toEqual(['Art', 'Math', 'Reading', 'Drama']);
      expect(text(card(tree, MON, String(row.id)))).toContain('Cy');
    });

    it('the Student picker lists the family and decides whose class it is', async () => {
      await openAdd();
      const student = field(screen(), t('timetable.student'), 'select');
      expect(options(student)).toEqual([['', 'Select…'], [ADA, 'Ada'], [BO, 'Bo'], [CY, 'Cy']]);

      change(student, ADA);
      expect(field(screen(), t('timetable.student'), 'select').props.value).toBe(ADA);
      change(field(screen(), t('timetable.subject'), 'input'), 'Pottery');
      const tree = await save();

      const row = one(storedBySubject('Pottery'), 'Pottery row');
      expect(row.member_id).toBe(ADA);
      expect(text(card(tree, MON, String(row.id)))).toContain('Ada');
    });

    it('will not save a class with no student picked', async () => {
      await openAdd();
      change(field(screen(), t('timetable.subject'), 'input'), 'Drama');

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([t('timetableModule.pickAFamilyMember')]);
      expect(writes()).toHaveLength(0);
      expect(dialog(await show()).props['aria-label']).toBe('Add class');
    });

    it('the Subject box names the class, without the spaces typed around it', async () => {
      await openAdd();
      const subject = field(screen(), t('timetable.subject'), 'input');
      expect(subject.props.placeholder).toBe('Math');

      change(field(screen(), t('timetable.student'), 'select'), BO);
      change(subject, '  Geography  ');
      expect(field(screen(), t('timetable.subject'), 'input').props.value).toBe('  Geography  ');
      const tree = await save();

      expect(one(storedBySubject('Geography'), 'Geography row').member_id).toBe(BO);
      expect(week(tree)[0]).toContain('Geography');
    });

    it('will not save a class whose subject is blank', async () => {
      await openAdd();
      change(field(screen(), t('timetable.student'), 'select'), BO);
      change(field(screen(), t('timetable.subject'), 'input'), '   ');

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([t('timetableModule.subjectIsRequired')]);
      expect(writes()).toHaveLength(0);
      expect(dialog(await show()).props['aria-label']).toBe('Add class');
    });

    it('the Day picker puts the class under the chosen weekday, or under every day', async () => {
      await openAdd();
      const day = field(screen(), 'Day', 'select');
      expect(options(day)).toEqual([['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['', 'Every day']]);

      fillRequired(BO, 'Coding');
      change(day, '4');
      expect(field(screen(), 'Day', 'select').props.value).toBe('4');
      const thursday = await save();

      expect(one(storedBySubject('Coding'), 'Coding row').day_of_week).toBe(THU);
      expect(week(thursday).map((names) => names.includes('Coding'))).toEqual([false, false, false, true, false]);

      await openAdd();
      fillRequired(BO, 'Assembly');
      change(field(screen(), 'Day', 'select'), '');
      const daily = await save();

      expect(one(storedBySubject('Assembly'), 'Assembly row').day_of_week).toBeNull();
      expect(week(daily).map((names) => names.includes('Assembly'))).toEqual([true, true, true, true, true]);
    });

    it('the Time box sets when the class starts, which is where it sits in its day', async () => {
      await openAdd();
      const time = field(screen(), t('timetable.time'), 'input');
      expect(time.props.placeholder).toBe('9:00 AM');

      fillRequired(BO, 'Choir');
      change(time, ' 8:40 AM ');
      const tree = await save();

      const row = one(storedBySubject('Choir'), 'Choir row');
      expect(row.time_slot).toBe('8:40 AM');
      // Between Art at 8:15 and Math at 9:00.
      expect(week(tree)[0]).toEqual(['Art', 'Choir', 'Math', 'Reading']);
      expect(text(card(tree, MON, String(row.id)))).toContain('8:40 AM');
    });

    it('the Teacher box records who teaches the class', async () => {
      await openAdd();
      const teacher = field(screen(), t('timetable.teacher'), 'input');
      expect(teacher.props.placeholder).toBe('Ms. Lee');

      fillRequired(BO, 'French');
      change(teacher, ' Mr. Okafor ');
      expect(field(screen(), t('timetable.teacher'), 'input').props.value).toBe(' Mr. Okafor ');
      const tree = await save();

      const row = one(storedBySubject('French'), 'French row');
      expect(row.teacher).toBe('Mr. Okafor');
      // And it is what the form shows when the class is opened again.
      await click(byName(card(tree, MON, String(row.id)), t('timetable.edit'), 'button'));
      expect(field(screen(), t('timetable.teacher'), 'input').props.value).toBe('Mr. Okafor');
    });

    it('the Room box records where the class is, shown on its card', async () => {
      await openAdd();
      const room = field(screen(), t('timetable.room'), 'input');
      expect(room.props.placeholder).toBe('Room 204');

      fillRequired(BO, 'Biology');
      change(room, ' Lab 3 ');
      const tree = await save();

      const row = one(storedBySubject('Biology'), 'Biology row');
      expect(row.room).toBe('Lab 3');
      expect(text(card(tree, MON, String(row.id)))).toContain('Lab 3');
    });

    it('the Repeats picker makes a class every week, A weeks only or B weeks only', async () => {
      await openAdd();
      const repeats = field(screen(), t('timetable.repeats'), 'select');
      expect(options(repeats)).toEqual([['all', 'Every week'], ['a', 'A weeks'], ['b', 'B weeks']]);

      fillRequired(BO, 'Orchestra');
      change(repeats, 'b');
      expect(field(screen(), t('timetable.repeats'), 'select').props.value).toBe('b');
      const tree = await save();

      expect(one(storedBySubject('Orchestra'), 'Orchestra row').week_pattern).toBe('b');
      // It is Sunday of an A week for this family: the B-week class is not in
      // this week, and the week switch has appeared to reach it.
      expect(week(tree)[0]).toEqual(['Art', 'Math', 'Reading']);
      await click(weekButton(tree, /^B weeks/));
      const b = await show();
      expect(week(b)[0]).toEqual(['Art', 'Math', 'Reading', 'Orchestra']);
      expect(text(card(b, MON, String(one(storedBySubject('Orchestra'), 'Orchestra row').id)))).toContain('B weeks');
    });

    describe('its submit button', () => {
      it('reads Add class, and is switched off and reads Saving… while the class is being added', async () => {
        await openAdd();
        fillRequired(CY, 'Drama');
        const before = submitButton(screen());
        expect(before.props.type).toBe('submit');
        expect(text(before)).toBe('Add class');
        expect(before.props.disabled).toBe(false);

        let release = () => {};
        slowInsert = new Promise<void>((resolve) => { release = resolve; });
        const saving = submit(form(screen()));
        await settle();
        const during = submitButton(screen());
        expect(during.props.disabled).toBe(true);
        expect(text(during)).toBe('Saving…');
        expect(storedBySubject('Drama')).toHaveLength(0);

        release();
        await saving;
        slowInsert = null;
        const tree = await show();
        expect(storedBySubject('Drama')).toHaveLength(1);
        expect(dialogs(tree)).toHaveLength(0);
        expect(week(tree)[0]).toContain('Drama');
      });

      it('reads Save changes on a class being edited and saves every field over that class', async () => {
        await click(byName(card(await show(), MON, 'c-math'), t('timetable.edit'), 'button'));
        const editing = submitButton(screen());
        expect(editing.props.type).toBe('submit');
        expect(text(editing)).toBe('Save changes');

        change(field(screen(), t('timetable.student'), 'select'), CY);
        change(field(screen(), t('timetable.subject'), 'input'), 'Further Math');
        change(field(screen(), 'Day', 'select'), '5');
        change(field(screen(), t('timetable.time'), 'input'), '2:00 PM');
        change(field(screen(), t('timetable.teacher'), 'input'), 'Dr. Vance');
        change(field(screen(), t('timetable.room'), 'input'), 'Annex');
        const tree = await save();

        expect(stored('c-math')).toMatchObject({
          member_id: CY, subject: 'Further Math', day_of_week: FRI, time_slot: '2:00 PM',
          teacher: 'Dr. Vance', room: 'Annex', week_pattern: 'all',
          // What the form does not show is kept.
          school_name: 'Hill Primary', family_id: FAMILY,
        });
        expect(db.table(TABLE)).toHaveLength(4);
        expect(h.toasts).toEqual({ success: ['Class updated'], error: [] });
        expect(dialogs(tree)).toHaveLength(0);
        expect(week(tree)[0]).toEqual(['Art', 'Reading']);
        expect(week(tree)[4]).toEqual(['Further Math', 'Reading']);
        const moved = text(card(tree, FRI, 'c-math'));
        expect(moved).toContain('Cy');
        expect(moved).toContain('Annex');
        expect(moved).toContain('2:00 PM');
      });

      it('says the class was not added when the database fails, and keeps the form open with what was typed', async () => {
        await openAdd();
        fillRequired(CY, 'Drama');
        failWrites('insert');

        await submit(form(screen()));

        expect(h.toasts).toEqual({ success: [], error: [t('timetableModule.failedToAddClass')] });
        expect(storedBySubject('Drama')).toHaveLength(0);
        const open = await show();
        expect(dialog(open).props['aria-label']).toBe('Add class');
        expect(field(open, t('timetable.subject'), 'input').props.value).toBe('Drama');
        expect(submitButton(open).props.disabled).toBe(false);
      });

      it('says the class was not updated when the database fails, and leaves the grid as it was', async () => {
        await click(byName(card(await show(), MON, 'c-math'), t('timetable.edit'), 'button'));
        change(field(screen(), t('timetable.subject'), 'input'), 'Further Math');
        failWrites('update');

        await submit(form(screen()));

        expect(h.toasts).toEqual({ success: [], error: [t('timetableModule.failedToUpdateClass')] });
        expect(stored('c-math').subject).toBe('Math');
        const open = await show();
        expect(dialog(open).props['aria-label']).toBe('Edit class');
        expect(week(open)[0]).toEqual(['Art', 'Math', 'Reading']);
      });

      it('does not claim an edit the database did not make', async () => {
        await click(byName(card(await show(), MON, 'c-math'), t('timetable.edit'), 'button'));
        change(field(screen(), t('timetable.subject'), 'input'), 'Further Math');
        // The class was removed elsewhere while the form was open: the update matches no row.
        await db.from(TABLE).delete().eq('id', 'c-math');

        await submit(form(screen()));

        expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
        expect(dialog(await show()).props['aria-label']).toBe('Edit class');
      });
    });
  });
});

describe('the timetable of a family with alternating weeks', () => {
  beforeEach(seedAlternatingWeeks);

  it('the A weeks and B weeks buttons switch the grid between the two weeks, opening on the family\'s current one', async () => {
    const tree = await show();
    const a = weekButton(tree, /^A weeks/);
    const b = weekButton(tree, /^B weeks/);
    // Sunday evening in New York is still the A week; in UTC it is already Monday of the B week.
    expect(text(a)).toBe('A weeks(now)');
    expect(text(b)).toBe('B weeks');
    expect(isActive(a)).toBe(true);
    expect(isActive(b)).toBe(false);
    expect(week(tree)[1]).toEqual(['Swimming', 'Reading']);
    expect(week(tree)[3]).toEqual(['Reading']);
    expect(text(card(tree, TUE, 'c-swim'))).toContain('A weeks');

    await click(b);

    const second = await show();
    expect(isActive(weekButton(second, /^B weeks/))).toBe(true);
    expect(isActive(weekButton(second, /^A weeks/))).toBe(false);
    // "now" stays on the week it is, not the week being looked at.
    expect(text(weekButton(second, /^A weeks/))).toBe('A weeks(now)');
    expect(week(second)[1]).toEqual(['Reading']);
    expect(week(second)[3]).toEqual(['Chess', 'Reading']);
    expect(text(card(second, THU, 'c-chess'))).toContain('B weeks');
    // Every-week classes are in both.
    expect(week(second)[0]).toEqual(['Art', 'Math', 'Reading']);

    await click(weekButton(second, /^A weeks/));

    const back = await show();
    expect(isActive(weekButton(back, /^A weeks/))).toBe(true);
    expect(week(back)[1]).toEqual(['Swimming', 'Reading']);
    expect(week(back)[3]).toEqual(['Reading']);
    expect(writes()).toHaveLength(0);
  });

  it('marks the B week as now once the family\'s own Monday has come', async () => {
    // 05:00 UTC on Monday the 12th is 1 AM Monday in New York.
    vi.setSystemTime(new Date('2026-10-12T05:00:00.000Z'));
    const tree = await show();
    expect(text(weekButton(tree, /^B weeks/))).toBe('B weeks(now)');
    expect(text(weekButton(tree, /^A weeks/))).toBe('A weeks');
    expect(isActive(weekButton(tree, /^B weeks/))).toBe(true);
    expect(week(tree)[3]).toEqual(['Chess', 'Reading']);
  });
});

// The School page's class form offers all seven days. The timetable drew
// Monday to Friday only, so a Saturday class was saved, read and never shown.
describe('the timetable of a family with a weekend class', () => {
  const SAT = 6; const SUN = 0;

  it('tells a family whose only class is on a Saturday about it, instead of "No classes scheduled"', async () => {
    db.seed(TABLE, [lesson('c-foot', 'Football', { day_of_week: SAT, time_slot: '10:00 AM', room: 'Pitch 2' })]);
    const tree = await show();

    expect(has(tree, t('timetable.noClassesScheduled'))).toBe(false);
    expect(columnDays(tree)).toEqual([MON, TUE, WED, THU, FRI, SAT]);
    expect(text(column(tree, SAT))).toContain('Sat');
    expect(subjects(tree, SAT)).toEqual(['Football']);
    expect(text(card(tree, SAT, 'c-foot'))).toContain('Pitch 2');
    expect(text(column(tree, MON))).toContain(t('timetable.noClasses'));
  });

  it('shows Saturday and Sunday after Friday, in time order, without the daily classes of the school week', async () => {
    seedPlainWeek();
    db.seed(TABLE, [
      lesson('c-foot', 'Football', { day_of_week: SAT, time_slot: '10:00 AM' }),
      lesson('c-swim', 'Swim club', { member_id: CY, day_of_week: SAT, time_slot: '8:00 AM' }),
      lesson('c-lang', 'Greek school', { member_id: CY, day_of_week: SUN, time_slot: '11:00 AM' }),
    ]);
    const tree = await show();

    expect(columnDays(tree)).toEqual([MON, TUE, WED, THU, FRI, SAT, SUN]);
    // Reading is every school day; it is not put on the weekend.
    expect(subjects(tree, SAT)).toEqual(['Swim club', 'Football']);
    expect(subjects(tree, SUN)).toEqual(['Greek school']);
    expect(week(tree)[4]).toEqual(['Reading']);

    // The student filter applies to the weekend too: Bo has Saturday only.
    change(studentFilter(tree), BO);
    const bo = await show();
    expect(columnDays(bo)).toEqual([MON, TUE, WED, THU, FRI, SAT]);
    expect(subjects(bo, SAT)).toEqual(['Football']);
  });

  it('the page description does not promise Monday to Friday when the grid shows the weekend, in any language', async () => {
    db.seed(TABLE, [lesson('c-foot', 'Football', { day_of_week: SAT, time_slot: '10:00 AM' })]);
    const tree = await show();
    expect(columnDays(tree)).toEqual([MON, TUE, WED, THU, FRI, SAT]);

    const header = one(nodes(tree).filter((n) => n.type === 'header'), 'page header');
    const description = text(header).slice(t('timetable.timetable').length);
    const keys = Object.entries(SOURCE_MESSAGES).filter(([, value]) => value && description.startsWith(value)).map(([key]) => key);
    const key = one(keys, 'the description\'s catalogue key');
    const weekdaysOnly = /Mon–Fri|Mo–Fr|lunes a viernes|lundi au vendredi|lunedì a venerdì|ma t\/m vr|segunda a sexta/i;
    for (const locale of ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'] as const) {
      const said = translate(getMessages(locale), key);
      expect(said, locale).not.toMatch(weekdaysOnly);
      expect(said.length, locale).toBeGreaterThan(0);
    }
  });

  it('shows a weekend class only in the weeks it runs', async () => {
    db.seed(TABLE, [
      lesson('c-math', 'Math'),
      lesson('c-foot', 'Football', { day_of_week: SAT, week_pattern: 'b' }),
    ]);
    const tree = await show();
    // The family is in an A week.
    expect(columnDays(tree)).toEqual([MON, TUE, WED, THU, FRI]);

    await click(weekButton(tree, /^B weeks/));

    const b = await show();
    expect(columnDays(b)).toEqual([MON, TUE, WED, THU, FRI, SAT]);
    expect(subjects(b, SAT)).toEqual(['Football']);
  });

  it('a Saturday class opens for editing on Saturday, stays there when saved, and can be removed', async () => {
    db.seed(TABLE, [lesson('c-math', 'Math'), lesson('c-foot', 'Football', { day_of_week: SAT })]);
    await click(byName(card(await show(), SAT, 'c-foot'), t('timetable.edit'), 'button'));

    const day = field(screen(), 'Day', 'select');
    expect(day.props.value).toBe('6');
    // The picker offers the day the class is on, so what it shows is what is saved.
    expect(options(day)).toEqual([['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat'], ['', 'Every day']]);
    change(field(screen(), t('timetable.room'), 'input'), 'Pitch 2');
    const tree = await save();

    expect(stored('c-foot')).toMatchObject({ day_of_week: SAT, room: 'Pitch 2' });
    expect(text(card(tree, SAT, 'c-foot'))).toContain('Pitch 2');

    await click(byName(card(tree, SAT, 'c-foot'), t('timetable.remove'), 'button'));

    expect(asked).toEqual([{ title: 'Remove “Football”?', body: 'This can’t be undone.' }]);
    expect(storedBySubject('Football')).toHaveLength(0);
    expect(columnDays(await show())).toEqual([MON, TUE, WED, THU, FRI]);
  });

  it('a Saturday class can be moved into the school week', async () => {
    db.seed(TABLE, [lesson('c-foot', 'Football', { day_of_week: SAT })]);
    await click(byName(card(await show(), SAT, 'c-foot'), t('timetable.edit'), 'button'));
    change(field(screen(), 'Day', 'select'), '3');
    // Saturday is still offered while the form is open, to change it back.
    expect(options(field(screen(), 'Day', 'select')).map(([value]) => value)).toEqual(['1', '2', '3', '4', '5', '6', '']);
    const tree = await save();

    expect(stored('c-foot').day_of_week).toBe(WED);
    expect(columnDays(tree)).toEqual([MON, TUE, WED, THU, FRI]);
    expect(subjects(tree, WED)).toEqual(['Football']);
  });
});
