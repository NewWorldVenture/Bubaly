// components/modules/moving-module.tsx — the Move Planner. One page plans a
// move (MoveForm), works its eight-week checklist (TaskRow, TaskForm, the
// template buttons), tracks numbered boxes (BoxCard, BoxForm, the box search)
// and hands a date change to MoveDateRecalculation.
//
// Every control is driven the way a person would use it, against the REAL
// component and the real planner helpers, with tests/helpers/module-harness.tsx:
// the database is an InMemorySupabase, the realtime hook is the screen, and the
// date review's network call is the one `fetch` boundary stubbed here.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, withFaults } from './helpers/in-memory-supabase';
import { HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, change, click, deliver, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The real ErrorState, so its "Try again" button (the module's onRetry) is on screen.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await import('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);

const { MovingModule } = await import('@/components/modules/moving-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
const PARENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BEN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MOVE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OTHER_MOVE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const MOVE_UPDATED_AT = '2026-10-01T00:00:00.000Z';

let db: ReturnType<typeof createInMemorySupabase>;

const screen = (): ReactNode => render(h.hooks, createElement(MovingModule));
const dialog = (tree: ReactNode, title: string): Node | undefined =>
  nodes(tree).find((n) => n.props.role === 'dialog' && n.props['aria-label'] === title);
const field = (scope: ReactNode, name: string): Node => {
  const found = nodes(scope).find((n) => n.props.name === name);
  if (!found) throw new Error(`no field named ${name}`);
  return found;
};
const pressed = (scope: ReactNode, label: string): Node => {
  const found = nodes(scope).find((n) => n.type === 'button' && n.props['aria-pressed'] !== undefined && has(n, label));
  if (!found) throw new Error(`no toggle ${label}`);
  return found;
};
const checkbox = (scope: ReactNode): Node => {
  const found = nodes(scope).find((n) => n.type === 'input' && n.props.type === 'checkbox');
  if (!found) throw new Error('no checkbox');
  return found;
};
const tick = (box: Node, checked: boolean) => (box.props.onChange as (e: unknown) => void)({ target: { checked } });
const row = (table: string, id: string) => db.table(table).find((r) => r.id === id);

function seedMove(extra: Record<string, unknown> = {}) {
  db.seed('moves', [{ id: MOVE, title: 'To Portland', move_date: '2026-10-25', status: 'planning', created_by: 'user-parent', updated_at: MOVE_UPDATED_AT, ...extra }]);
}
function seedTasks(tasks: Record<string, unknown>[]) {
  db.seed('move_tasks', tasks.map((task) => ({ move_id: MOVE, due_date: '2026-10-22', ...task })));
}
function seedBoxes() {
  db.seed('move_boxes', [{ id: 'box-1', move_id: MOVE, box_number: 1, label: 'Kitchen plates', to_room: 'Kitchen', contents: ['kettle', 'mugs'], status: 'empty' }]);
}
async function openBoxesTab() {
  await click(byName(screen(), /^Boxes \(\d+\)$/, 'button'));
  return screen();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS, uniques: { move_boxes: [['move_id', 'box_number']] } });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  const parent = { id: PARENT, display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
  const ben = { id: BEN, display_name: 'Ben', role: 'teen', is_active: true, color: null, birthday: null };
  h.app.familyId = FAMILY;
  h.app.userId = 'user-parent';
  h.app.selfMember = parent;
  h.app.members = [parent, ben];
  (h.app as unknown as { role: string }).role = 'parent';
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the move planner page', () => {
  it('a failed read shows the error with a Try again button that re-reads moves, tasks and boxes', async () => {
    seedMove();
    h.readErrors = { moves: 'network down' };
    const tree = screen();
    expect(has(tree, t('movingModule.couldNotLoadYourMove'))).toBe(true);
    expect(has(tree, 'To Portland')).toBe(false);

    await click(byName(tree, t('states.tryAgain'), 'button'));

    expect(h.refreshes).toEqual(['moves', 'move_tasks', 'move_boxes']);
    const after = screen();
    expect(has(after, t('movingModule.couldNotLoadYourMove'))).toBe(false);
    expect(has(after, 'To Portland')).toBe(true);
  });

  it('with no move, Plan a move opens the empty Plan a move form', async () => {
    const tree = screen();
    expect(has(tree, t('moving.noMovePlanned'))).toBe(true);
    expect(dialog(tree, t('dialogTitle.planAMove'))).toBeUndefined();

    await click(byName(tree, t('moving.planAMove'), 'button'));

    const open = dialog(screen(), t('dialogTitle.planAMove'));
    expect(open).toBeDefined();
    expect(field(open, 'title').props.defaultValue).toBe('');
    // Eight weeks from the family's today.
    expect(field(open, 'move_date').props.defaultValue).toBe('2026-12-15');
    expect(field(open, 'move_date').props.readOnly).toBe(false);
  });

  it('the header New move button opens a blank Plan a move form', async () => {
    seedMove();
    await click(byName(screen(), t('moving.newMove'), 'button'));
    const open = dialog(screen(), t('dialogTitle.planAMove'));
    expect(open).toBeDefined();
    expect(field(open, 'title').props.defaultValue).toBe('');
  });

  it('the header Task button opens the Add a task form for the selected move', async () => {
    seedMove();
    await click(byName(screen(), t('moving.task'), 'button'));
    const open = dialog(screen(), t('dialogTitle.addATask'));
    expect(open).toBeDefined();
    expect(field(open, 'title').props.defaultValue).toBe('');
  });

  it('the header Box button opens a new box form numbered after the move\'s last box', async () => {
    seedMove();
    seedBoxes();
    await click(byName(screen(), 'Box', 'button'));
    const open = dialog(screen(), t('moving.boxN', { n: 2 }));
    expect(open).toBeDefined();
    expect(field(open, 'box_number').props.defaultValue).toBe(2);
    expect(field(open, 'packed_by').props.defaultValue).toBe(PARENT);
  });

  it('the move tabs switch which move is shown and mark the selected one', async () => {
    seedMove();
    db.seed('moves', [{ id: OTHER_MOVE, title: 'Back to Austin', move_date: '2027-03-01', status: 'planning', created_by: 'user-parent' }]);
    const tree = screen();
    const portland = byName(tree, /^To Portland/, 'button');
    const austin = byName(tree, /^Back to Austin/, 'button');
    expect(portland.props.role).toBe('tab');
    expect(portland.props['aria-selected']).toBe(true);
    expect(austin.props['aria-selected']).toBe(false);
    expect(has(portland, 'Oct 25')).toBe(true);

    await click(austin);

    const after = screen();
    expect(byName(after, /^Back to Austin/, 'button').props['aria-selected']).toBe(true);
    expect(byName(after, /^To Portland/, 'button').props['aria-selected']).toBe(false);
    expect(nodes(after).find((n) => n.type === 'h2')?.props.children).toBe('Back to Austin');
  });

  it('the status shortcut marks the move with the status its date suggests', async () => {
    seedMove();
    const shortcut = byName(screen(), `${t('moving.mark')} ${t('moving.statusPacking')} →`, 'button');
    await click(shortcut);
    expect(row('moves', MOVE)?.status).toBe('packing');
    expect(h.toasts.success).toEqual([t('moving.moveStatusIs', { status: t('moving.statusPacking') })]);
  });

  it('Edit move opens the move form filled with the move, its date read-only', async () => {
    seedMove({ from_address: '12 Old Road', budget_cents: 500000, has_pets: true });
    await click(byName(screen(), t('moving.editMove'), 'button'));
    const open = dialog(screen(), t('dialogTitle.editMove'));
    expect(open).toBeDefined();
    expect(field(open, 'title').props.defaultValue).toBe('To Portland');
    expect(field(open, 'move_date').props.readOnly).toBe(true);
    expect(field(open, 'from_address').props.defaultValue).toBe('12 Old Road');
    expect(field(open, 'budget').props.defaultValue).toBe('5000');
    expect(pressed(open, t('moving.pets')).props['aria-pressed']).toBe(true);
    expect(has(open, t('movingModule.useChangeDateOnThe'))).toBe(true);
  });

  it('Delete move asks first, then removes the move with its tasks and boxes from the screen', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers' }]);
    seedBoxes();

    h.confirmAnswer = false;
    await click(byName(screen(), t('moving.deleteMove'), 'button'));
    expect(row('moves', MOVE)).toBeDefined();
    expect(h.toasts.success).toEqual([]);

    h.confirmAnswer = true;
    await click(byName(screen(), t('moving.deleteMove'), 'button'));
    expect(row('moves', MOVE)).toBeUndefined();
    expect(h.rows.move_tasks).toEqual([]);
    expect(h.rows.move_boxes).toEqual([]);
    expect(h.toasts.success).toEqual([t('movingModule.moveDeleted')]);
    expect(has(screen(), t('moving.noMovePlanned'))).toBe(true);
  });

  it('Change date opens the date review, and a reviewed, applied change shows its receipt and re-reads the move', async () => {
    seedMove();
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      sent.push(body);
      const preview = { version: 1, familyId: FAMILY, moveId: MOVE, memberId: PARENT, fromDate: '2026-10-25', toDate: body.date, moveUpdatedAt: MOVE_UPDATED_AT, tasks: [], changes: 0 };
      const reply = body.requestId
        ? { preview, applied: true, requestId: body.requestId, appliedAt: '2026-10-20T15:00:00.000Z' }
        : { preview, applied: false, requestId: null, appliedAt: null };
      return { ok: true, status: 200, json: async () => reply };
    }));

    const title = t('moveDateRecalculation.reviewMoveDateChange');
    expect(dialog(screen(), title)).toBeUndefined();
    await click(byName(screen(), t('moving.changeDate'), 'button'));
    const review = dialog(screen(), title);
    expect(review).toBeDefined();
    expect(has(review, 'Recorded move date: 2026-10-25.')).toBe(true);

    change(byName(review, t('moveDateRecalculation.newMoveDate'), 'input'), '2026-11-01');
    await click(byName(screen(), t('moveDateRecalculation.reviewDateChange'), 'button'));
    await click(byName(screen(), t('moveDateRecalculation.applyReviewedDateChange'), 'button'));

    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual({ familyId: FAMILY, memberId: PARENT, moveId: MOVE, date: '2026-11-01' });
    expect(sent[1]).toMatchObject({ moveId: MOVE, date: '2026-11-01' });
    const after = screen();
    expect(dialog(after, title)).toBeUndefined();
    expect(has(after, 'Saved move date 2026-10-25 to 2026-11-01; 0 reviewed deadlines shifted.')).toBe(true);
    expect(h.refreshes).toEqual(['moves', 'move_tasks', 'move_boxes']);
    expect(h.toasts.success).toEqual([t('movingModule.moveDateAndReviewedDeadlines')]);
  });

  it('the date review closes on Cancel without changing anything', async () => {
    seedMove();
    await click(byName(screen(), t('moving.changeDate'), 'button'));
    const title = t('moveDateRecalculation.reviewMoveDateChange');
    await click(byName(dialog(screen(), title), t('moveDateRecalculation.cancel'), 'button'));
    expect(dialog(screen(), title)).toBeUndefined();
    expect(h.refreshes).toEqual([]);
  });
});

describe('the checklist', () => {
  it('the Timeline and Boxes tabs switch between the checklist and the box inventory', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers' }]);
    seedBoxes();
    const tree = screen();
    expect(byName(tree, 'Timeline (1)', 'button').props['aria-selected']).toBe(true);
    expect(byName(tree, 'Boxes (1)', 'button').props['aria-selected']).toBe(false);
    expect(has(tree, 'Book the movers')).toBe(true);

    await click(byName(tree, 'Boxes (1)', 'button'));

    const after = screen();
    expect(byName(after, 'Boxes (1)', 'button').props['aria-selected']).toBe(true);
    expect(has(after, 'Book the movers')).toBe(false);
    expect(has(after, 'Kitchen plates')).toBe(true);
    expect(allByName(after, t('moving.searchBoxes'), 'input')).toHaveLength(1);
  });

  it('Complete marks a task done, stamps it and says so', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers' }]);
    const complete = byName(screen(), 'Complete Book the movers', 'button');
    expect(complete.props.disabled).toBe(false);
    await click(complete);
    expect(row('move_tasks', 'task-1')?.status).toBe('done');
    expect(row('move_tasks', 'task-1')?.completed_at).toBe('2026-10-20T15:00:00.000Z');
    expect(h.toasts.success).toEqual([t('movingModule.done')]);
  });

  it('Complete reports a refused write instead of calling it done', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers' }]);
    const complete = byName(screen(), 'Complete Book the movers', 'button');
    await db.from('move_tasks').delete().eq('id', 'task-1');
    await click(complete);
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
  });

  it('Show done reveals finished tasks, and Reopen puts one back to do', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers', status: 'done', completed_at: '2026-10-19T00:00:00Z' }, { id: 'task-2', title: 'Pack books' }]);
    const tree = screen();
    expect(has(tree, 'Book the movers')).toBe(false);
    const showDone = checkbox(nodes(tree).find((n) => n.type === 'label' && has(n, t('moving.showDone'))));
    expect(showDone.props.checked).toBe(false);

    tick(showDone, true);

    const after = screen();
    expect(checkbox(nodes(after).find((n) => n.type === 'label' && has(n, t('moving.showDone')))).props.checked).toBe(true);
    await click(byName(after, 'Reopen Book the movers', 'button'));
    expect(row('move_tasks', 'task-1')).toMatchObject({ status: 'todo', completed_at: null });
    expect(h.toasts.success).toEqual([]);
  });

  it('Mark in progress moves a to-do task to doing', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers' }]);
    const button = byName(screen(), t('moving.markInProgress'), 'button');
    expect(button.props.title).toBe(t('moving.inProgress'));
    await click(button);
    expect(row('move_tasks', 'task-1')?.status).toBe('doing');
    expect(h.toasts.error).toEqual([]);
  });

  it('Skip sets a task aside', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers', status: 'doing' }]);
    await click(byName(screen(), t('itemAction.skip', { name: 'Book the movers' }), 'button'));
    expect(row('move_tasks', 'task-1')?.status).toBe('skipped');
  });

  it('Restore brings a skipped task back to do', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers', status: 'skipped' }]);
    const tree = screen();
    expect(allByName(tree, t('itemAction.skip', { name: 'Book the movers' }))).toHaveLength(0);
    await click(byName(tree, t('itemAction.restore', { name: 'Book the movers' }), 'button'));
    expect(row('move_tasks', 'task-1')?.status).toBe('todo');
  });

  it('Edit opens the task form filled with the task', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers', category: 'movers', assignee_id: BEN, date_mode: 'relative' }]);
    await click(byName(screen(), t('itemAction.edit', { name: 'Book the movers' }), 'button'));
    const open = dialog(screen(), t('dialogTitle.editTask'));
    expect(open).toBeDefined();
    expect(field(open, 'title').props.defaultValue).toBe('Book the movers');
    expect(field(open, 'category').props.defaultValue).toBe('movers');
    expect(field(open, 'due_date').props.defaultValue).toBe('2026-10-22');
    expect(field(open, 'assignee_id').props.defaultValue).toBe(BEN);
    expect(checkbox(open).props.checked).toBe(true);
  });

  it('Delete asks first, then removes the task from the database and the screen', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers' }]);
    const name = t('itemAction.delete', { name: 'Book the movers' });

    h.confirmAnswer = false;
    await click(byName(screen(), name, 'button'));
    expect(row('move_tasks', 'task-1')).toBeDefined();

    h.confirmAnswer = true;
    await click(byName(screen(), name, 'button'));
    expect(row('move_tasks', 'task-1')).toBeUndefined();
    expect(has(screen(), 'Book the movers')).toBe(false);
    expect(h.toasts.success).toEqual([t('movingModule.taskDeleted')]);
  });

  it('Add the checklist on an empty timeline inserts every template step for the move', async () => {
    seedMove();
    const tree = screen();
    expect(has(tree, t('moving.noTasksYet'))).toBe(true);
    await click(byName(tree, t('moving.addTheChecklist'), 'button'));
    const added = db.table('move_tasks');
    expect(added.length).toBeGreaterThan(1);
    expect(added.every((task) => task.move_id === MOVE && task.date_mode === 'relative' && task.status === 'todo' && typeof task.template_key === 'string')).toBe(true);
    expect(h.rows.move_tasks).toHaveLength(added.length);
    expect(h.toasts.success).toEqual([t('moving.tasksAddedToTimelineMany', { count: added.length })]);
    expect(byName(screen(), t('moving.checklistComplete'), 'button').props.disabled).toBe(true);
  });

  it('the Add the N-step checklist button adds only the steps still missing', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Set the budget', template_key: 'budget' }]);
    const button = byName(screen(), /^Add the \d+-step checklist$/, 'button');
    const steps = Number(/(\d+)-step/.exec(text(button))?.[1]);
    expect(button.props.disabled).toBe(false);
    await click(button);
    const keys = db.table('move_tasks').map((task) => task.template_key);
    expect(keys.filter((key) => key === 'budget')).toHaveLength(1);
    expect(db.table('move_tasks')).toHaveLength(steps + 1);
    expect(h.toasts.success).toEqual([t('moving.tasksAddedToTimelineMany', { count: steps })]);
  });
});

describe('the box inventory', () => {
  it('the next-status button advances a box and records who packed it', async () => {
    seedMove();
    seedBoxes();
    const tree = await openBoxesTab();
    await click(byName(tree, 'Packed', 'button'));
    expect(row('move_boxes', 'box-1')).toMatchObject({ status: 'packed', packed_by: PARENT });
    expect(h.toasts.error).toEqual([]);
  });

  it('Edit box opens the box form filled with the box', async () => {
    seedMove();
    seedBoxes();
    const tree = await openBoxesTab();
    await click(byName(tree, t('moving.editBoxN', { number: 1 }), 'button'));
    const open = dialog(screen(), t('moving.editBox', { n: 1 }));
    expect(open).toBeDefined();
    expect(field(open, 'label').props.defaultValue).toBe('Kitchen plates');
    expect(field(open, 'contents').props.defaultValue).toBe('kettle, mugs');
  });

  it('Delete box asks first, then removes the box from the database and the screen', async () => {
    seedMove();
    seedBoxes();
    const tree = await openBoxesTab();
    h.confirmAnswer = false;
    await click(byName(tree, t('moving.deleteBoxN', { number: 1 }), 'button'));
    expect(row('move_boxes', 'box-1')).toBeDefined();
    h.confirmAnswer = true;
    await click(byName(screen(), t('moving.deleteBoxN', { number: 1 }), 'button'));
    expect(row('move_boxes', 'box-1')).toBeUndefined();
    expect(has(screen(), 'Kitchen plates')).toBe(false);
    expect(h.toasts.success).toEqual([t('movingModule.boxDeleted')]);
  });

  it('the box search finds a box by what is inside it, and says when nothing matches', async () => {
    seedMove();
    seedBoxes();
    const tree = await openBoxesTab();
    const search = byName(tree, t('moving.searchBoxes'), 'input');
    expect(search.props.placeholder).toBe(t('moving.whichBoxIsTheKettleIn'));

    change(search, 'kettle');
    const found = screen();
    expect(byName(found, t('moving.searchBoxes'), 'input').props.value).toBe('kettle');
    expect(has(found, 'Kitchen plates')).toBe(true);

    change(byName(found, t('moving.searchBoxes'), 'input'), 'piano');
    const none = screen();
    expect(has(none, 'Kitchen plates')).toBe(false);
    expect(has(none, `${t('moving.nothingLabelledOrListedAs')}piano”.`)).toBe(true);
  });

  it('with no boxes, Add box #1 opens the form for box 1', async () => {
    seedMove();
    const tree = await openBoxesTab();
    expect(has(tree, t('moving.noBoxesYet'))).toBe(true);
    await click(byName(tree, t('moving.addBox1'), 'button'));
    const open = dialog(screen(), t('moving.boxN', { n: 1 }));
    expect(open).toBeDefined();
    expect(field(open, 'box_number').props.defaultValue).toBe(1);
  });
});

describe('the move form', () => {
  async function openNewMove() {
    await click(byName(screen(), t('moving.planAMove'), 'button'));
    return dialog(screen(), t('dialogTitle.planAMove'))!;
  }

  it('saving a first move writes every field and toggle, closes the form and selects the move', async () => {
    const open = await openNewMove();
    expect(open.props['aria-label']).toBe(t('dialogTitle.planAMove'));
    expect(pressed(open, t('moving.kidsInSchoolChildcare')).props['aria-pressed']).toBe(true);
    expect(pressed(open, t('moving.pets')).props['aria-pressed']).toBe(false);
    expect(pressed(open, t('moving.rentingOutTheOldPlace')).props['aria-pressed']).toBe(false);
    expect(field(open, 'move_kind').props.defaultValue).toBe('local');
    expect(field(open, 'status').props.defaultValue).toBe('planning');

    await click(pressed(open, t('moving.kidsInSchoolChildcare')));
    await click(pressed(screen(), t('moving.pets')));
    await click(pressed(screen(), t('moving.rentingOutTheOldPlace')));
    const toggled = dialog(screen(), t('dialogTitle.planAMove'));
    expect(pressed(toggled, t('moving.kidsInSchoolChildcare')).props['aria-pressed']).toBe(false);
    expect(pressed(toggled, t('moving.pets')).props['aria-pressed']).toBe(true);
    expect(pressed(toggled, t('moving.rentingOutTheOldPlace')).props['aria-pressed']).toBe(true);

    await submit(form(screen()), {
      title: ' To Seattle ', move_date: '2026-12-01', from_address: '12 Old Road', to_address: '34 Maple Street',
      move_kind: 'long_distance', status: 'packing', budget: '5000', spent: '250.50', mover_quote: '1,200',
      mover_name: 'Two Guys', mover_phone: '555-0100', notes: 'Elevator booked',
    });

    const [saved] = db.table('moves');
    expect(saved).toMatchObject({
      family_id: FAMILY, created_by: 'user-parent', title: 'To Seattle', move_date: '2026-12-01',
      from_address: '12 Old Road', to_address: '34 Maple Street', move_kind: 'long_distance', status: 'packing',
      budget_cents: 500000, spent_cents: 25050, mover_quote_cents: 120000, mover_name: 'Two Guys', mover_phone: '555-0100',
      has_kids: false, has_pets: true, is_renting_out: true, notes: 'Elevator booked',
    });
    expect(h.toasts.success).toEqual([t('movingModule.moveSaved')]);
    expect(dialog(screen(), t('dialogTitle.planAMove'))).toBeUndefined();
    // The realtime INSERT re-reads the moves; the saved move is the one shown.
    deliver(h, 'moves');
    expect(nodes(screen()).find((n) => n.type === 'h2')?.props.children).toBe('To Seattle');
  });

  it('the move form refuses a nameless move or an invalid date and writes nothing', async () => {
    const open = await openNewMove();
    await submit(form(open), { title: '   ' });
    expect(h.toasts.error).toEqual([t('movingModule.nameTheMove')]);
    await submit(form(screen()), { title: 'To Seattle', move_date: '2026-02-30' });
    expect(h.toasts.error).toEqual([t('movingModule.nameTheMove'), t('movingModule.pickAValidMoveDate')]);
    expect(db.table('moves')).toHaveLength(0);
    expect(dialog(screen(), t('dialogTitle.planAMove'))).toBeDefined();
  });

  it('editing a move saves its fields but sends a date change to Change date', async () => {
    seedMove();
    await click(byName(screen(), t('moving.editMove'), 'button'));
    await submit(form(screen()), { move_date: '2026-11-01' });
    expect(h.toasts.error).toEqual([t('movingModule.useChangeDateToReview')]);
    expect(row('moves', MOVE)?.move_date).toBe('2026-10-25');

    await submit(form(screen()), { title: 'To Portland, Oregon', mover_name: 'Two Guys' });
    expect(row('moves', MOVE)).toMatchObject({ title: 'To Portland, Oregon', mover_name: 'Two Guys', move_date: '2026-10-25' });
    expect(h.toasts.success).toEqual([t('movingModule.moveSaved')]);
    expect(dialog(screen(), t('dialogTitle.editMove'))).toBeUndefined();
  });

  it('a refused move save shows the database error and keeps the form open', async () => {
    h.db = withFaults(db, (table, calls) => (table === 'moves' && calls.some((c) => c.method === 'insert') ? { code: '42501', message: 'new row violates row-level security policy' } : null));
    const open = await openNewMove();
    await submit(form(open), { title: 'To Seattle' });
    expect(db.table('moves')).toHaveLength(0);
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.success).toEqual([]);
    expect(dialog(screen(), t('dialogTitle.planAMove'))).toBeDefined();
  });

  it('Cancel and the dialog close both close the move form without saving', async () => {
    const open = await openNewMove();
    await click(byName(open, t('moving.cancel'), 'button'));
    expect(dialog(screen(), t('dialogTitle.planAMove'))).toBeUndefined();

    const again = await openNewMove();
    (again.props.onClose as () => void)();
    expect(dialog(screen(), t('dialogTitle.planAMove'))).toBeUndefined();
    expect(db.table('moves')).toHaveLength(0);
  });
});

describe('the task form', () => {
  async function openNewTask() {
    seedMove();
    await click(byName(screen(), t('moving.task'), 'button'));
    return dialog(screen(), t('dialogTitle.addATask'))!;
  }

  it('saving a new task writes its title, category, date, assignee and notes, and closes the form', async () => {
    const open = await openNewTask();
    expect(field(open, 'category').props.defaultValue).toBe('other');
    expect(field(open, 'due_date').props.defaultValue).toBe('2026-10-20');
    expect(field(open, 'assignee_id').props.defaultValue).toBe('');
    expect(nodes(field(open, 'assignee_id')).filter((n) => n.type === 'option').map((n) => n.props.value)).toEqual(['', PARENT, BEN]);

    await submit(form(open), { title: ' Return the cable box ', category: 'utilities', due_date: '2026-10-18', assignee_id: BEN, notes: 'Store on Main St' });

    const [saved] = db.table('move_tasks');
    expect(saved).toMatchObject({
      family_id: FAMILY, move_id: MOVE, created_by: 'user-parent', status: 'todo', title: 'Return the cable box',
      category: 'utilities', due_date: '2026-10-18', offset_days: -7, date_mode: 'fixed', assignee_id: BEN, notes: 'Store on Main St',
    });
    expect(h.toasts.success).toEqual([t('movingModule.taskSaved')]);
    expect(dialog(screen(), t('dialogTitle.addATask'))).toBeUndefined();
  });

  it('Follow the move date saves a deadline that moves with the move', async () => {
    const open = await openNewTask();
    expect(checkbox(open).props.checked).toBe(false);
    tick(checkbox(open), true);
    const ticked = dialog(screen(), t('dialogTitle.addATask'))!;
    expect(checkbox(ticked).props.checked).toBe(true);
    await submit(form(ticked), { title: 'Forward the mail', due_date: '2026-10-11' });
    expect(db.table('move_tasks')[0]).toMatchObject({ date_mode: 'relative', offset_days: -14, due_date: '2026-10-11' });

    await click(byName(screen(), t('moving.task'), 'button'));
    tick(checkbox(dialog(screen(), t('dialogTitle.addATask'))), true);
    await submit(form(screen()), { title: 'No date', due_date: '' });
    expect(h.toasts.error).toEqual([t('movingModule.aFollowingDeadlineNeedsA')]);
    expect(db.table('move_tasks')).toHaveLength(1);
  });

  it('the task form refuses a task without a title', async () => {
    const open = await openNewTask();
    await submit(form(open), { title: '' });
    expect(h.toasts.error).toEqual([t('movingModule.giveTheTaskATitle')]);
    expect(db.table('move_tasks')).toHaveLength(0);
  });

  it('editing a task updates that task', async () => {
    seedMove();
    seedTasks([{ id: 'task-1', title: 'Book the movers' }]);
    await click(byName(screen(), t('itemAction.edit', { name: 'Book the movers' }), 'button'));
    await submit(form(screen()), { title: 'Book the movers (confirmed)', notes: 'Paid deposit' });
    expect(db.table('move_tasks')).toHaveLength(1);
    expect(row('move_tasks', 'task-1')).toMatchObject({ title: 'Book the movers (confirmed)', notes: 'Paid deposit' });
    expect(h.toasts.success).toEqual([t('movingModule.taskSaved')]);
  });

  it('Cancel and the dialog close both close the task form without saving', async () => {
    const open = await openNewTask();
    await click(byName(open, t('moving.cancel'), 'button'));
    expect(dialog(screen(), t('dialogTitle.addATask'))).toBeUndefined();
    await click(byName(screen(), t('moving.task'), 'button'));
    (dialog(screen(), t('dialogTitle.addATask'))!.props.onClose as () => void)();
    expect(dialog(screen(), t('dialogTitle.addATask'))).toBeUndefined();
    expect(db.table('move_tasks')).toHaveLength(0);
  });
});

describe('the box form', () => {
  async function openNewBox(n = 1) {
    seedMove();
    await click(byName(screen(), 'Box', 'button'));
    return dialog(screen(), t('moving.boxN', { n }))!;
  }
  const fragileToggle = (scope: ReactNode) => nodes(scope).filter((n) => n.type === 'button' && n.props['aria-pressed'] !== undefined)[0];
  const essentialToggle = (scope: ReactNode) => pressed(scope, t('moving.firstNightEssentials'));

  it('saving a new box writes its number, label, rooms, contents, flags, status and packer', async () => {
    const open = await openNewBox();
    expect(field(open, 'status').props.defaultValue).toBe('packed');
    expect(fragileToggle(open).props['aria-pressed']).toBe(false);
    expect(essentialToggle(open).props['aria-pressed']).toBe(false);

    await click(fragileToggle(open));
    await click(essentialToggle(screen()));
    const toggled = dialog(screen(), t('moving.boxN', { n: 1 }));
    expect(fragileToggle(toggled).props['aria-pressed']).toBe(true);
    expect(essentialToggle(toggled).props['aria-pressed']).toBe(true);

    await submit(form(toggled), {
      box_number: '3', label: ' Kitchen — plates ', from_room: 'Kitchen', to_room: 'New kitchen',
      contents: 'kettle, mugs\ncoffee, ', status: 'loaded', packed_by: BEN, notes: 'Heavy',
    });

    const [saved] = db.table('move_boxes');
    expect(saved).toMatchObject({
      family_id: FAMILY, move_id: MOVE, created_by: 'user-parent', box_number: 3, label: 'Kitchen — plates',
      from_room: 'Kitchen', to_room: 'New kitchen', contents: ['kettle', 'mugs', 'coffee'], is_fragile: true, is_essential: true,
      status: 'loaded', packed_by: BEN, notes: 'Heavy',
    });
    expect(h.toasts.success).toEqual([t('movingModule.boxSaved')]);
    expect(dialog(screen(), t('moving.boxN', { n: 1 }))).toBeUndefined();
  });

  it('the box form refuses a box without a label, and names a box number already used', async () => {
    seedBoxes();
    const open = await openNewBox(2);
    await submit(form(open), { label: '' });
    expect(h.toasts.error).toEqual([t('movingModule.giveTheBoxALabel')]);
    await submit(form(screen()), { label: 'Books', box_number: '1' });
    expect(h.toasts.error).toEqual([t('movingModule.giveTheBoxALabel'), t('moving.boxExists', { n: 1 })]);
    expect(db.table('move_boxes')).toHaveLength(1);
  });

  it('editing a box updates that box', async () => {
    seedMove();
    seedBoxes();
    const tree = await openBoxesTab();
    await click(byName(tree, t('moving.editBoxN', { number: 1 }), 'button'));
    await submit(form(screen()), { label: 'Kitchen — everyday plates', contents: 'plates' });
    expect(db.table('move_boxes')).toHaveLength(1);
    expect(row('move_boxes', 'box-1')).toMatchObject({ label: 'Kitchen — everyday plates', contents: ['plates'] });
    expect(h.toasts.success).toEqual([t('movingModule.boxSaved')]);
  });

  it('Cancel and the dialog close both close the box form without saving', async () => {
    const open = await openNewBox();
    await click(byName(open, t('moving.cancel'), 'button'));
    expect(dialog(screen(), t('moving.boxN', { n: 1 }))).toBeUndefined();
    await click(byName(screen(), 'Box', 'button'));
    (dialog(screen(), t('moving.boxN', { n: 1 }))!.props.onClose as () => void)();
    expect(dialog(screen(), t('moving.boxN', { n: 1 }))).toBeUndefined();
    expect(db.table('move_boxes')).toHaveLength(0);
  });
});
