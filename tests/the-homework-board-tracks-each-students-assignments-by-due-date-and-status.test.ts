// components/modules/homework-module.tsx — the Homework board. A family keeps
// each student's assignments on it: grouped by when they are due on the
// family's clock, filtered by student, ticked from assigned to in progress to
// done, added and edited in one form, and deleted after a named question.
// Every control on the screen is driven here the way a user would — click,
// type, pick, tick, submit — and the outcome is read back from the database,
// the screen and the toasts.
//
// The REAL HomeworkModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook (homework_assignments is not in the realtime publication, so a
// list changes only when the component re-reads it; the module reads the table
// three ways, so the stand-in is keyed by the query's deps), the Supabase
// client, app context, toast, confirm, the locale provider and the UI
// primitives (plain host elements).
//
// The family's clock is New York and the device runs in whatever TZ the suite
// is given, so a due time that passes here was read on the family's clock.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).fetchedQueryModule(h));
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

const { HomeworkModule } = await import('@/components/modules/homework-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const TABLE = 'homework_assignments';
const NOW = '2026-10-13T12:00:00.000Z'; // 8 AM on Tuesday the 13th in New York
const ADA = 'member-1';
const BO = 'member-2';
const CY = 'member-3';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

type Row = Record<string, unknown>;
let db: ReturnType<typeof createInMemorySupabase>;
/** Holds the next insert until released, as a slow network would. */
let slowInsert: Promise<void> | null;

function as(role: string) { (h.app as Record<string, unknown>).role = role; }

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
      // Only the insert waits; the reads that follow a save answer as usual.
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
  as('parent');
  asked.length = 0;
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function homework(id: string, title: string, extra: Row = {}): Row {
  return { id, family_id: FAMILY, member_id: null, subject: null, title, details: null, due_at: null, status: 'assigned', completed_at: null, created_by: 'user-1', ...extra };
}
/** Four open assignments — one in each due group — and three finished ones. */
function seedBoard() {
  db.seed(TABLE, [
    homework('hw-over', 'Fractions worksheet', { member_id: BO, subject: 'Math', details: 'Page 12, odd numbers', due_at: '2026-10-12T20:00:00Z' }),
    homework('hw-today', 'Essay on rivers', { member_id: CY, subject: 'Geography', status: 'in_progress', due_at: '2026-10-13T21:00:00Z' }),
    homework('hw-up', 'Spelling list', { member_id: BO, due_at: '2026-10-16T19:00:00Z' }),
    homework('hw-none', 'Read chapter 4'),
    homework('hw-done', 'Science poster', { member_id: CY, status: 'done', completed_at: '2026-10-10T16:00:00Z' }),
    homework('hw-done-2', 'Map of Europe', { member_id: CY, status: 'done', completed_at: '2026-10-08T16:00:00Z' }),
    homework('hw-sub', 'Book report', { member_id: BO, status: 'submitted', completed_at: '2026-10-09T16:00:00Z' }),
  ]);
}

const screen = () => render(h.hooks, createElement(HomeworkModule));
/** The screen once its reads have answered. */
async function show(): Promise<ReactNode> {
  let tree = screen();
  for (let i = 0; i < 4; i++) { await settle(); tree = screen(); }
  return tree;
}
function one<T>(found: T[], what: string): T {
  if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`);
  return found[0];
}
const stored = (id: string): Row => one(db.table(TABLE).filter((row) => row.id === id), `stored row ${id}`);
const storedByTitle = (title: string) => db.table(TABLE).filter((row) => row.title === title);
const writes = () => h.calls.filter((call) => call.table === TABLE && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const failWrites = (method: string) => { h.fault = (table, calls) => (table === TABLE && calls.includes(method) ? fail : null); };

const tiles = (tree: ReactNode) => nodes(tree)
  .filter((n) => n.type === 'div' && typeof n.props.className === 'string' && n.props.className.includes('text-2xl font-bold')).map((n) => text(n));
const headings = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'h2').map((n) => text(n).trim());
const card = (tree: ReactNode, id: string) => one(nodes(tree).filter((n) => n.type === 'div' && n.key === id), `card ${id}`);
const onBoard = (tree: ReactNode, id: string) => nodes(tree).some((n) => n.type === 'div' && n.key === id);
const dialogs = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'dialog');
const dialog = (tree: ReactNode) => one(dialogs(tree), 'dialog');
const addButtons = (tree: ReactNode) => allByName(tree, t('homework.addHomework'), 'button').filter((b) => b.props.type !== 'submit');
const filterButton = (tree: ReactNode, name: string) => byName(tree, name, 'button');
const isActive = (button: Node) => String(button.props.className).includes('bg-brand text-white');
const showCompletedLabel = (tree: ReactNode) => one(nodes(tree).filter((n) => n.type === 'label' && text(n).trim() === t('homework.showCompleted')), 'Show completed label');
const showCompletedBox = (tree: ReactNode) => one(nodes(showCompletedLabel(tree)).filter((n) => n.type === 'input'), 'Show completed checkbox');
const tick = (box: Node, checked: boolean) => (box.props.onChange as (event: unknown) => void)({ target: { checked } });
/** The control inside the form's field labelled `label`. */
const field = (tree: ReactNode, label: string, type: 'input' | 'select' | 'textarea') => {
  const labelled = nodes(form(tree)).filter((n) => n.type === 'label' && text(n).startsWith(label));
  return one(nodes(one(labelled, `field labelled ${label}`)).filter((n) => n.type === type), `${type} in ${label}`);
};
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => String(n.props.value));
const optionLabels = (select: Node) => nodes(select.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => text(n));
const submitButton = (tree: ReactNode) => one(nodes(form(tree)).filter((n) => n.type === 'button' && n.props.type === 'submit'), 'submit button');

/** Open the Add form from the header, as a parent does. */
async function openAdd(): Promise<void> {
  await click(addButtons(await show())[0]);
}
/** Type an assignment name so the form can save, then whatever the test is about. */
function typeTitle(value: string) { change(field(screen(), t('homework.assignment'), 'input'), value); }

describe('the homework board with nothing on it', () => {
  it('the empty state\'s Add homework button opens a blank Add homework form', async () => {
    const tree = await show();
    expect(has(tree, t('homework.noHomeworkYet'))).toBe(true);
    expect(has(tree, t('homeworkModule.addAssignmentsToTrackDue'))).toBe(true);
    expect(dialogs(tree)).toHaveLength(0);
    // The header's and the empty state's.
    const buttons = addButtons(tree);
    expect(buttons).toHaveLength(2);

    await click(buttons[1]);

    const open = screen();
    expect(dialog(open).props['aria-label']).toBe('Add homework');
    expect(field(open, t('homework.assignment'), 'input').props.value).toBe('');
    expect(field(open, t('homework.student'), 'select').props.value).toBe(BO);
  });
});

describe('the homework board with everything finished', () => {
  it('says all the homework is done rather than showing a blank board, and Show completed lists it', async () => {
    db.seed(TABLE, [
      homework('hw-done', 'Science poster', { member_id: CY, status: 'done', completed_at: '2026-10-10T16:00:00Z' }),
      homework('hw-sub', 'Book report', { member_id: BO, status: 'submitted', completed_at: '2026-10-09T16:00:00Z' }),
    ]);
    const tree = await show();
    expect(headings(tree)).toEqual([]);
    expect(has(tree, t('homeworkModule.allDoneTitle'))).toBe(true);
    expect(has(tree, t('homeworkModule.allDoneBody'))).toBe(true);
    expect(has(tree, t('homework.noHomeworkYet'))).toBe(false);

    tick(showCompletedBox(tree), true);
    const shown = await show();
    expect(headings(shown)).toEqual(['Completed (2)']);
    expect(has(shown, t('homeworkModule.allDoneTitle'))).toBe(false);
  });
});

describe('the homework board', () => {
  beforeEach(seedBoard);

  it('lists open homework by when it is due on the family\'s clock, with who it is for and where it stands', async () => {
    const tree = await show();
    expect(headings(tree)).toEqual(['Overdue (1)', 'Due today (1)', 'Upcoming (1)', 'No due date (1)']);
    expect(tiles(tree)).toEqual(['4', '1', '43%']);
    const overdue = card(tree, 'hw-over');
    expect(text(overdue)).toContain('Math');
    expect(text(overdue)).toContain('Fractions worksheet');
    expect(text(overdue)).toContain('Page 12, odd numbers');
    expect(text(overdue)).toContain('Bo');
    // 20:00 UTC is 4 PM in New York, whatever the device's zone.
    expect(text(overdue)).toContain('Due Mon, Oct 12, 4:00 PM');
    expect(text(overdue)).toContain('· Assigned');
    expect(text(card(tree, 'hw-today'))).toContain('· In progress');
    expect(has(tree, t('homework.noHomeworkYet'))).toBe(false);
  });

  it('the Add homework button in the header opens a blank Add homework form with the first student picked', async () => {
    const tree = await show();
    expect(dialogs(tree)).toHaveLength(0);
    // With homework on the board the header's is the only one.
    const button = one(addButtons(tree), 'Add homework button');

    await click(button);

    const open = screen();
    expect(dialog(open).props['aria-label']).toBe('Add homework');
    expect(field(open, t('homework.assignment'), 'input').props.value).toBe('');
    expect(field(open, t('homework.subject'), 'input').props.value).toBe('');
    expect(field(open, t('homework.student'), 'select').props.value).toBe(BO);
    expect(field(open, 'Due', 'input').props.value).toBe('');
    expect(field(open, t('homework.status'), 'select').props.value).toBe('assigned');
    expect(field(open, t('homework.details'), 'textarea').props.value).toBe('');
    expect(writes()).toHaveLength(0);
  });

  it('a student\'s filter button narrows the board, the tiles and the completed count to that student, and Everyone brings the rest back', async () => {
    const all = await show();
    expect(allByName(all, /^(Everyone|Ada|Bo|Cy)$/, 'button').map((b) => text(b))).toEqual(['Everyone', 'Bo', 'Cy']);
    expect(isActive(filterButton(all, 'Everyone'))).toBe(true);
    expect(isActive(filterButton(all, 'Bo'))).toBe(false);

    await click(filterButton(all, 'Bo'));
    const bo = await show();
    expect(isActive(filterButton(bo, 'Bo'))).toBe(true);
    expect(isActive(filterButton(bo, 'Everyone'))).toBe(false);
    expect(headings(bo)).toEqual(['Overdue (1)', 'Upcoming (1)']);
    expect(onBoard(bo, 'hw-over')).toBe(true);
    expect(onBoard(bo, 'hw-up')).toBe(true);
    expect(onBoard(bo, 'hw-today')).toBe(false);
    expect(onBoard(bo, 'hw-none')).toBe(false);
    // Bo: two open, one of them overdue, one of three finished.
    expect(tiles(bo)).toEqual(['2', '1', '33%']);

    await click(filterButton(bo, 'Cy'));
    const cy = await show();
    expect(isActive(filterButton(cy, 'Cy'))).toBe(true);
    expect(headings(cy)).toEqual(['Due today (1)']);
    expect(onBoard(cy, 'hw-today')).toBe(true);
    expect(onBoard(cy, 'hw-over')).toBe(false);
    // Cy: one open, none overdue, two of three finished.
    expect(tiles(cy)).toEqual(['1', '0', '67%']);

    await click(filterButton(cy, 'Everyone'));
    const back = await show();
    expect(isActive(filterButton(back, 'Everyone'))).toBe(true);
    expect(headings(back)).toEqual(['Overdue (1)', 'Due today (1)', 'Upcoming (1)', 'No due date (1)']);
    expect(tiles(back)).toEqual(['4', '1', '43%']);
  });

  it('the Show completed label wraps its checkbox, so its words name the box and a tap on them ticks it', async () => {
    const tree = await show();
    const label = showCompletedLabel(tree);
    const boxes = nodes(label).filter((n) => n.type === 'input');
    expect(boxes).toHaveLength(1);
    expect(boxes[0].props.type).toBe('checkbox');
    expect(text(label).trim()).toBe('Show completed');
    // Named by the wrapping label alone: nothing else claims the name.
    expect(boxes[0].props['aria-label']).toBeUndefined();
    expect(label.props.htmlFor).toBeUndefined();
  });

  it('ticking Show completed lists finished homework under Completed with its count, and unticking hides it again', async () => {
    const tree = await show();
    const box = showCompletedBox(tree);
    expect(box.props.checked).toBe(false);
    expect(headings(tree)).not.toContain('Completed (3)');
    expect(onBoard(tree, 'hw-done')).toBe(false);

    tick(box, true);
    const shown = await show();
    expect(showCompletedBox(shown).props.checked).toBe(true);
    expect(headings(shown)).toEqual(['Overdue (1)', 'Due today (1)', 'Upcoming (1)', 'No due date (1)', 'Completed (3)']);
    expect(text(card(shown, 'hw-done'))).toContain('Science poster');
    expect(text(card(shown, 'hw-done'))).toContain('· Done');
    expect(text(card(shown, 'hw-sub'))).toContain('· Submitted');

    // With a student picked, it is that student's finished work and count.
    await click(filterButton(shown, 'Cy'));
    const cy = await show();
    expect(headings(cy)).toEqual(['Due today (1)', 'Completed (2)']);
    expect(onBoard(cy, 'hw-done-2')).toBe(true);
    expect(onBoard(cy, 'hw-sub')).toBe(false);

    tick(showCompletedBox(cy), false);
    const hidden = await show();
    expect(showCompletedBox(hidden).props.checked).toBe(false);
    expect(headings(hidden)).toEqual(['Due today (1)']);
    expect(onBoard(hidden, 'hw-done')).toBe(false);
  });

  describe('the status button on an assignment', () => {
    it('is named Cycle status and moves assigned homework to in progress', async () => {
      const button = byName(card(await show(), 'hw-over'), 'Cycle status', 'button');
      expect(button.props['aria-label']).toBe(t('homework.cycleStatus'));

      await click(button);

      expect(stored('hw-over')).toMatchObject({ status: 'in_progress', completed_at: null });
      // Only that assignment was written.
      expect(stored('hw-up')).toMatchObject({ status: 'assigned' });
      expect(writes()).toHaveLength(1);
      expect(h.toasts.error).toEqual([]);
      const after = await show();
      expect(text(card(after, 'hw-over'))).toContain('· In progress');
      expect(tiles(after)).toEqual(['4', '1', '43%']);
    });

    it('moves homework in progress to done and stamps when it was finished', async () => {
      await click(byName(card(await show(), 'hw-today'), 'Cycle status', 'button'));

      expect(stored('hw-today')).toMatchObject({ status: 'done', completed_at: NOW });
      expect(h.toasts.error).toEqual([]);
      // It leaves the open groups, and the tiles count it as finished.
      const after = await show();
      expect(onBoard(after, 'hw-today')).toBe(false);
      expect(headings(after)).toEqual(['Overdue (1)', 'Upcoming (1)', 'No due date (1)']);
      expect(tiles(after)).toEqual(['3', '1', '57%']);
    });

    it('moves finished homework, done or submitted, back to assigned and clears the stamp', async () => {
      tick(showCompletedBox(await show()), true);
      await click(byName(card(await show(), 'hw-done'), 'Cycle status', 'button'));
      expect(stored('hw-done')).toMatchObject({ status: 'assigned', completed_at: null });

      await click(byName(card(await show(), 'hw-sub'), 'Cycle status', 'button'));
      expect(stored('hw-sub')).toMatchObject({ status: 'assigned', completed_at: null });
      expect(h.toasts.error).toEqual([]);
      const after = await show();
      expect(headings(after)).toEqual(['Overdue (1)', 'Due today (1)', 'Upcoming (1)', 'No due date (3)', 'Completed (1)']);
      expect(text(card(after, 'hw-done'))).toContain('· Assigned');
      expect(tiles(after)).toEqual(['6', '1', '14%']);
    });

    it('walks one assignment round the whole cycle, the screen following each tap', async () => {
      await click(byName(card(await show(), 'hw-none'), 'Cycle status', 'button'));
      expect(stored('hw-none')).toMatchObject({ status: 'in_progress' });
      expect(text(card(await show(), 'hw-none'))).toContain('· In progress');

      await click(byName(card(await show(), 'hw-none'), 'Cycle status', 'button'));
      expect(stored('hw-none')).toMatchObject({ status: 'done', completed_at: NOW });
      tick(showCompletedBox(await show()), true);
      expect(text(card(await show(), 'hw-none'))).toContain('· Done');

      await click(byName(card(await show(), 'hw-none'), 'Cycle status', 'button'));
      expect(stored('hw-none')).toMatchObject({ status: 'assigned', completed_at: null });
      expect(text(card(await show(), 'hw-none'))).toContain('· Assigned');
    });

    it('says so and leaves the assignment as it was when the database refuses the change', async () => {
      const tree = await show();
      failWrites('update');
      await click(byName(card(tree, 'hw-over'), 'Cycle status', 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(stored('hw-over')).toMatchObject({ status: 'assigned', completed_at: null });
      expect(text(card(await show(), 'hw-over'))).toContain('· Assigned');
    });

    it('says the change was not saved when the write lands on no row', async () => {
      const tree = await show();
      // Deleted on another device: the write matches nothing and reports no error.
      db.table(TABLE).splice(db.table(TABLE).findIndex((row) => row.id === 'hw-over'), 1);
      await click(byName(card(tree, 'hw-over'), 'Cycle status', 'button'));
      expect(h.toasts.error).toEqual([notSaved]);
      expect(h.toasts.success).toEqual([]);
    });
  });

  it('the Edit button opens the Edit homework form filled with that assignment, its due time on the family\'s clock', async () => {
    const button = byName(card(await show(), 'hw-over'), 'Edit', 'button');
    expect(button.props['aria-label']).toBe(t('homework.edit'));

    await click(button);

    const open = screen();
    expect(dialog(open).props['aria-label']).toBe('Edit homework');
    expect(field(open, t('homework.assignment'), 'input').props.value).toBe('Fractions worksheet');
    expect(field(open, t('homework.subject'), 'input').props.value).toBe('Math');
    expect(field(open, t('homework.student'), 'select').props.value).toBe(BO);
    expect(field(open, 'Due', 'input').props.value).toBe('2026-10-12T16:00');
    expect(field(open, t('homework.status'), 'select').props.value).toBe('assigned');
    expect(field(open, t('homework.details'), 'textarea').props.value).toBe('Page 12, odd numbers');
    expect(text(submitButton(open))).toBe('Save changes');
    expect(writes()).toHaveLength(0);

    // A different assignment opens with its own values, blanks where it has none.
    (dialog(open).props.onClose as () => void)();
    await click(byName(card(await show(), 'hw-none'), 'Edit', 'button'));
    const other = screen();
    expect(field(other, t('homework.assignment'), 'input').props.value).toBe('Read chapter 4');
    expect(field(other, t('homework.student'), 'select').props.value).toBe('');
    expect(field(other, 'Due', 'input').props.value).toBe('');
  });

  describe('the Delete button on an assignment', () => {
    it('asks by the assignment\'s name and, on yes, deletes that assignment and no other', async () => {
      const button = byName(card(await show(), 'hw-up'), 'Delete', 'button');
      expect(button.props['aria-label']).toBe(t('homework.delete'));

      await click(button);

      expect(asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Spelling list' }), body: t('confirm.cannotBeUndone') }]);
      expect(asked[0].title).toContain('Spelling list');
      expect(storedByTitle('Spelling list')).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(6);
      expect(h.toasts.success).toEqual([t('homeworkModule.homeworkDeleted')]);
      expect(h.toasts.error).toEqual([]);
      // And it is off the board, and out of the count, without a reload.
      const after = await show();
      expect(onBoard(after, 'hw-up')).toBe(false);
      expect(headings(after)).toEqual(['Overdue (1)', 'Due today (1)', 'No due date (1)']);
      expect(tiles(after)).toEqual(['3', '1', '50%']);
    });

    it('deletes nothing when the answer is no', async () => {
      h.confirmAnswer = false;
      await click(byName(card(await show(), 'hw-up'), 'Delete', 'button'));
      expect(asked).toHaveLength(1);
      expect(writes()).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(7);
      expect(h.toasts.success).toEqual([]);
      expect(onBoard(await show(), 'hw-up')).toBe(true);
    });

    it('says so and keeps the assignment when the database refuses the delete', async () => {
      const tree = await show();
      failWrites('delete');
      await click(byName(card(tree, 'hw-up'), 'Delete', 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(storedByTitle('Spelling list')).toHaveLength(1);
      expect(onBoard(await show(), 'hw-up')).toBe(true);
    });

    it('does not claim a delete that removed no row', async () => {
      const tree = await show();
      db.table(TABLE).splice(db.table(TABLE).findIndex((row) => row.id === 'hw-up'), 1);
      await click(byName(card(tree, 'hw-up'), 'Delete', 'button'));
      expect(h.toasts.error).toEqual([notSaved]);
      expect(h.toasts.success).toEqual([]);
    });
  });

  it('the dialog\'s own close puts the form away without saving', async () => {
    await openAdd();
    typeTitle('Half-typed assignment');
    const open = screen();
    expect(dialogs(open)).toHaveLength(1);

    (dialog(open).props.onClose as () => void)();

    expect(dialogs(await show())).toHaveLength(0);
    expect(writes()).toHaveLength(0);
    expect(db.table(TABLE)).toHaveLength(7);
  });

  describe('the homework form', () => {
    it('submitting it for a new assignment saves one row for this family, by this user, and closes with "Homework added"', async () => {
      await openAdd();
      typeTitle('Volcano model');
      const open = screen();
      expect(form(open).props.onSubmit).toBeTypeOf('function');

      await submit(form(open));

      const saved: Row = one(storedByTitle('Volcano model'), 'saved row');
      expect(saved).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', member_id: BO, subject: null, title: 'Volcano model',
        details: null, due_at: null, status: 'assigned', completed_at: null,
      });
      expect(db.table(TABLE)).toHaveLength(8);
      expect(writes()).toHaveLength(1);
      expect(h.toasts.success).toEqual(['Homework added']);
      expect(h.toasts.error).toEqual([]);
      expect(dialogs(screen())).toHaveLength(0);
      // And the board shows it, counted, without a reload.
      const after = await show();
      expect(headings(after)).toEqual(['Overdue (1)', 'Due today (1)', 'Upcoming (1)', 'No due date (2)']);
      expect(text(card(after, String(saved.id)))).toContain('Volcano model');
      expect(tiles(after)).toEqual(['5', '1', '38%']);
    });

    it('submitting it for an existing assignment changes that row only and closes with "Homework updated"', async () => {
      await click(byName(card(await show(), 'hw-over'), 'Edit', 'button'));
      typeTitle('Fractions worksheet B');

      await submit(form(screen()));

      expect(stored('hw-over')).toMatchObject({
        family_id: FAMILY, member_id: BO, subject: 'Math', title: 'Fractions worksheet B', details: 'Page 12, odd numbers', status: 'assigned', completed_at: null,
      });
      // The due time went through the form and came back the same instant.
      expect(Date.parse(String(stored('hw-over').due_at))).toBe(Date.parse('2026-10-12T20:00:00Z'));
      expect(db.table(TABLE)).toHaveLength(7);
      expect(stored('hw-up')).toMatchObject({ title: 'Spelling list' });
      expect(h.toasts.success).toEqual(['Homework updated']);
      expect(dialogs(screen())).toHaveLength(0);
      expect(text(card(await show(), 'hw-over'))).toContain('Fractions worksheet B');
    });

    it('editing finished homework keeps the time it was finished', async () => {
      tick(showCompletedBox(await show()), true);
      await click(byName(card(await show(), 'hw-done'), 'Edit', 'button'));
      typeTitle('Science poster (photo attached)');

      await submit(form(screen()));

      expect(stored('hw-done')).toMatchObject({ title: 'Science poster (photo attached)', status: 'done' });
      expect(Date.parse(String(stored('hw-done').completed_at))).toBe(Date.parse('2026-10-10T16:00:00Z'));

      // Reopened through the form, the stamp is cleared; finished again, it is now.
      await click(byName(card(await show(), 'hw-done'), 'Edit', 'button'));
      change(field(screen(), t('homework.status'), 'select'), 'in_progress');
      await submit(form(screen()));
      expect(stored('hw-done')).toMatchObject({ status: 'in_progress', completed_at: null });
      await click(byName(card(await show(), 'hw-done'), 'Edit', 'button'));
      change(field(screen(), t('homework.status'), 'select'), 'done');
      await submit(form(screen()));
      expect(stored('hw-done')).toMatchObject({ status: 'done', completed_at: NOW });
    });

    it('refuses a blank assignment name with "Title is required" and saves nothing', async () => {
      await openAdd();
      typeTitle('   ');

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([t('homeworkModule.titleIsRequired')]);
      expect(writes()).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(7);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('says so and keeps the form open with what was typed when the database refuses the save', async () => {
      await openAdd();
      typeTitle('Volcano model');
      failWrites('insert');

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(storedByTitle('Volcano model')).toHaveLength(0);
      const still = screen();
      expect(dialogs(still)).toHaveLength(1);
      expect(field(still, t('homework.assignment'), 'input').props.value).toBe('Volcano model');
      expect(submitButton(still).props.disabled).toBe(false);
    });

    it('does not claim an edit that changed no row', async () => {
      await click(byName(card(await show(), 'hw-over'), 'Edit', 'button'));
      typeTitle('Fractions worksheet B');
      db.table(TABLE).splice(db.table(TABLE).findIndex((row) => row.id === 'hw-over'), 1);

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([notSaved]);
      expect(h.toasts.success).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('the Assignment field is the name the homework is saved under, trimmed', async () => {
      await openAdd();
      const input = field(screen(), t('homework.assignment'), 'input');
      expect(input.props.placeholder).toBe(t('homework.eGChapter7Problems1'));
      expect(input.props.id).toBe('field');

      change(input, '  Chapter 9 questions 1–12  ');
      expect(field(screen(), t('homework.assignment'), 'input').props.value).toBe('  Chapter 9 questions 1–12  ');
      await submit(form(screen()));

      expect(storedByTitle('Chapter 9 questions 1–12')).toHaveLength(1);
    });

    it('the Subject field is saved as the assignment\'s subject', async () => {
      await openAdd();
      typeTitle('Timeline of the Romans');
      const input = field(screen(), t('homework.subject'), 'input');
      expect(input.props.placeholder).toBe(t('homework.math'));

      change(input, ' History ');
      expect(field(screen(), t('homework.subject'), 'input').props.value).toBe(' History ');
      await submit(form(screen()));

      expect(storedByTitle('Timeline of the Romans')).toMatchObject([{ subject: 'History' }]);
    });

    it('the Student select offers Unassigned and every member, and saves the one picked', async () => {
      await openAdd();
      typeTitle('Violin practice log');
      const select = field(screen(), t('homework.student'), 'select');
      expect(optionValues(select)).toEqual(['', ADA, BO, CY]);
      expect(optionLabels(select)).toEqual(['Unassigned', 'Ada', 'Bo', 'Cy']);
      expect(select.props.value).toBe(BO);

      change(select, CY);
      expect(field(screen(), t('homework.student'), 'select').props.value).toBe(CY);
      await submit(form(screen()));

      expect(storedByTitle('Violin practice log')).toMatchObject([{ member_id: CY }]);

      // Unassigned saves no student at all.
      await openAdd();
      typeTitle('Family reading night');
      change(field(screen(), t('homework.student'), 'select'), '');
      await submit(form(screen()));
      expect(storedByTitle('Family reading night')).toMatchObject([{ member_id: null }]);
    });

    it('the Due field is a date and time read on the family\'s clock, not the device\'s', async () => {
      await openAdd();
      typeTitle('Poem to learn');
      const input = field(screen(), 'Due', 'input');
      expect(input.props.type).toBe('datetime-local');

      change(input, '2026-10-20T18:30');
      expect(field(screen(), 'Due', 'input').props.value).toBe('2026-10-20T18:30');
      await submit(form(screen()));

      // 6:30 PM in New York (UTC−4 in October).
      expect(storedByTitle('Poem to learn')).toMatchObject([{ due_at: '2026-10-20T22:30:00.000Z' }]);
    });

    it('the Status select offers the four statuses and saves the one picked, stamping a finished one', async () => {
      await openAdd();
      typeTitle('Reading diary');
      const select = field(screen(), t('homework.status'), 'select');
      expect(optionValues(select)).toEqual(['assigned', 'in_progress', 'done', 'submitted']);
      expect(optionLabels(select)).toEqual(['Assigned', 'In progress', 'Done', 'Submitted']);
      expect(select.props.value).toBe('assigned');

      change(select, 'submitted');
      expect(field(screen(), t('homework.status'), 'select').props.value).toBe('submitted');
      await submit(form(screen()));

      expect(storedByTitle('Reading diary')).toMatchObject([{ status: 'submitted', completed_at: NOW }]);

      // A status that is still to do carries no finish time.
      await openAdd();
      typeTitle('Times tables');
      change(field(screen(), t('homework.status'), 'select'), 'in_progress');
      await submit(form(screen()));
      expect(storedByTitle('Times tables')).toMatchObject([{ status: 'in_progress', completed_at: null }]);
    });

    it('the Details box is saved as the assignment\'s details', async () => {
      await openAdd();
      typeTitle('Circuit diagram');
      const box = field(screen(), t('homework.details'), 'textarea');
      expect(box.props.placeholder).toBe(t('homework.instructionsResourcesPageNumbers'));

      change(box, ' Pages 40–44, label every component ');
      expect(field(screen(), t('homework.details'), 'textarea').props.value).toBe(' Pages 40–44, label every component ');
      await submit(form(screen()));

      expect(storedByTitle('Circuit diagram')).toMatchObject([{ details: 'Pages 40–44, label every component' }]);
    });

    it('Cancel closes the form without saving, and the next Add starts blank', async () => {
      await openAdd();
      typeTitle('Abandoned assignment');
      const cancel = byName(form(screen()), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(await show())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(7);

      await openAdd();
      expect(field(screen(), t('homework.assignment'), 'input').props.value).toBe('');
    });

    it('the submit button reads Add homework or Save changes, and is disabled reading Saving… while the save is under way', async () => {
      await openAdd();
      typeTitle('Slow assignment');
      const before = submitButton(screen());
      expect(before.props.type).toBe('submit');
      expect(text(before)).toBe('Add homework');
      expect(before.props.disabled).toBe(false);

      let release!: () => void;
      slowInsert = new Promise<void>((resolve) => { release = resolve; });
      const saving = submit(form(screen()));
      await settle();
      const during = submitButton(screen());
      expect(during.props.disabled).toBe(true);
      expect(text(during)).toBe('Saving…');
      expect(storedByTitle('Slow assignment')).toHaveLength(0);

      release();
      await saving;
      slowInsert = null;
      await settle();
      expect(storedByTitle('Slow assignment')).toHaveLength(1);
      expect(dialogs(screen())).toHaveLength(0);
      expect(headings(await show())).toContain('No due date (2)');

      // For an assignment that exists it is the same submit, reading Save changes.
      await click(byName(card(await show(), 'hw-over'), 'Edit', 'button'));
      const editing = submitButton(screen());
      expect(editing.props.type).toBe('submit');
      expect(text(editing)).toBe('Save changes');
      expect(editing.props.disabled).toBe(false);
    });
  });

  describe('a guest, whose writes the database refuses', () => {
    it('sees the board but is offered no Add, Edit or Delete, and a status button that does nothing', async () => {
      as('guest');
      const tree = await show();
      expect(headings(tree)).toEqual(['Overdue (1)', 'Due today (1)', 'Upcoming (1)', 'No due date (1)']);
      expect(text(card(tree, 'hw-over'))).toContain('Fractions worksheet');
      expect(addButtons(tree)).toHaveLength(0);
      expect(allByName(tree, 'Edit', 'button')).toHaveLength(0);
      expect(allByName(tree, 'Delete', 'button')).toHaveLength(0);
      const status = allByName(tree, 'Cycle status', 'button');
      expect(status).toHaveLength(4);
      expect(status.map((b) => b.props.disabled)).toEqual([true, true, true, true]);
      expect(writes()).toHaveLength(0);
    });

    it('is not told to add homework on an empty board', async () => {
      as('guest');
      db.table(TABLE).splice(0);
      const tree = await show();
      expect(has(tree, t('homework.noHomeworkYet'))).toBe(true);
      expect(addButtons(tree)).toHaveLength(0);
    });

    it('a child, who may write, keeps every control', async () => {
      as('child');
      const tree = await show();
      expect(addButtons(tree)).toHaveLength(1);
      expect(allByName(tree, 'Edit', 'button')).toHaveLength(4);
      expect(allByName(tree, 'Delete', 'button')).toHaveLength(4);
      expect(allByName(tree, 'Cycle status', 'button').map((b) => Boolean(b.props.disabled))).toEqual([false, false, false, false]);
    });
  });
});
