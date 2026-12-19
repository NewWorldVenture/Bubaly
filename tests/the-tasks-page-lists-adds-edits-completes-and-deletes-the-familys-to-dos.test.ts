// components/modules/todos-module.tsx — the Tasks page. The family's open
// to-dos grouped by due date under four tabs with a search, a right rail
// (summary, the member's top priorities, tasks assigned to others, Quick Add),
// and two dialogs: New/Edit task and New category. Every control is driven here
// the way a user would — click, type, pick, press Enter, submit — and the
// outcome is read back from the server action's arguments, the database, the
// toasts and, after every write, the screen.
//
// The REAL TodosModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook
// (the one that shows what the component's own fetcher answered, because this
// page reads `todo_items` four ways), the Supabase client, the four to-do
// server actions (stand-ins that write the same in-memory database, so the
// re-read after a write shows what a server would have stored), app context,
// toast, the locale provider, `window.confirm`, and the UI primitives (plain
// host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), complete: vi.fn(), remove: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).fetchedQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
vi.mock('@/app/(app)/dashboard/todos/actions', () => ({
  createTodoAction: actions.create, updateTodoAction: actions.update,
  completeTodoAction: actions.complete, deleteTodoAction: actions.remove,
}));

const { TodosModule } = await import('@/components/modules/todos-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'parent', is_active: true, color: null, birthday: null };
const NEW_TASK = t('dialogTitle.newTask');
const EDIT_TASK = t('dialogTitle.editTask');
const NEW_CATEGORY = t('todos.newCategory');
const REFUSED = 'Your account can’t make that change.';

let db: InMemorySupabase;
/** A database call answered with an error instead: given the table and the builder calls made on it. */
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;
let confirmAnswer: boolean;
let confirmAsked: string[];
let created: number;

const list = (id: string, name: string, icon: string, sort: number) =>
  ({ id, family_id: FAMILY, name, icon, color: 'violet', is_shared: true, sort_order: sort, archived_at: null, created_by: ADA.id });
const task = (id: string, title: string, over: Record<string, unknown>) => ({
  id, family_id: FAMILY, list_id: 'list-1', title, notes: null, is_done: false, priority: 'medium', due_date: null,
  created_by: ADA.id, assigned_to_id: null, completed_at: null, tags: [], sort_order: 0, idempotency_key: null, ...over,
});

/** Two categories; five open tasks spread over the tabs and the rail; one finished. Today is 2026-10-10. */
function seedHousehold() {
  db.seed('todo_lists', [list('list-1', 'Household', '🏠', 0), list('list-2', 'Errands', '🛒', 1)]);
  db.seed('todo_items', [
    task('t1', 'Pay rent', { due_date: '2026-10-09', priority: 'high', assigned_to_id: ADA.id }),
    task('t2', 'Book dentist', { due_date: '2026-10-10', assigned_to_id: BEN.id }),
    task('t3', 'Walk dog', { due_date: '2026-10-12', priority: 'urgent', created_by: BEN.id, assigned_to_id: ADA.id }),
    task('t4', 'Buy stamps', { created_by: BEN.id }),
    task('t5', 'Mow lawn', { due_date: '2026-10-11', created_by: BEN.id, assigned_to_id: BEN.id }),
    task('d1', 'Old chore', { is_done: true, completed_at: '2026-10-01T10:00:00Z' }),
  ]);
}

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
function dialog(tree: ReactNode, title: string): Node {
  const found = dialogs(tree).find((node) => node.props['aria-label'] === title);
  if (!found) throw new Error(`no dialog titled ${title}`);
  return found;
}
function formIn(node: Node): Node {
  const found = nodes(node).find((n) => n.type === 'form');
  if (!found) throw new Error('that dialog holds no form');
  return found;
}

/**
 * The screen once its reads have answered. A dialog that is no longer rendered
 * has unmounted, so its state is forgotten here as React forgets it — the
 * harness keys state by position and would otherwise reopen it with old values.
 */
async function show(): Promise<ReactNode> {
  let tree = render(h.hooks, createElement(TodosModule));
  for (let pass = 0; pass < 4; pass++) {
    await settle();
    const open = dialogTitles(tree);
    const gone = [
      ...(open.includes(NEW_TASK) || open.includes(EDIT_TASK) ? [] : ['>ItemModal']),
      ...(open.includes(NEW_CATEGORY) ? [] : ['>NewListModal']),
    ];
    for (const path of [...h.hooks.byPath.keys()]) if (gone.some((name) => path.includes(name))) h.hooks.byPath.delete(path);
    tree = render(h.hooks, createElement(TodosModule));
  }
  return tree;
}

const cls = (node: Node) => String(node.props.className ?? '');
/** The task rows of the main column, top to bottom. */
const rows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div' && cls(node).startsWith('group flex items-center gap-3'));
const rowTitle = (node: Node) => text(nodes(node).find((n) => n.type === 'p'));
const listed = (tree: ReactNode) => rows(tree).map(rowTitle);
function row(tree: ReactNode, title: string): Node {
  const found = rows(tree).find((node) => rowTitle(node) === title);
  if (!found) throw new Error(`no row for ${title}`);
  return found;
}
/** A tab reads as its label followed by its count. */
const tab = (tree: ReactNode, label: string) => {
  const found = nodes(tree).find((node) => node.type === 'button' && cls(node).includes('rounded-lg px-3 py-1.5') && text(node).startsWith(label));
  if (!found) throw new Error(`no tab ${label}`);
  return found;
};
const tabCount = (tree: ReactNode, label: string) => Number(text(tab(tree, label)).slice(label.length));
const selectedTab = (tree: ReactNode) => nodes(tree)
  .filter((node) => node.type === 'button' && cls(node).includes('rounded-lg px-3 py-1.5') && cls(node).includes('bg-brand/15'))
  .map((node) => text(node).replace(/\d+$/, ''));
const TAB = {
  all: t('todosModule.tab.allTasks'), mine: t('todosModule.tab.myTasks'),
  assigned: t('todosModule.tab.assignedToMe'), completed: t('todosModule.tab.completed'),
};

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);

const searchBox = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'input' && node.props.placeholder === t('todos.searchTasks')) as Node;
const quickBox = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'input' && typeof node.props.onKeyDown === 'function') as Node;
const headerOf = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'header') as Node;
const railButton = (tree: ReactNode, title: string) => {
  const found = nodes(tree).find((node) => node.type === 'button' && cls(node).startsWith('flex w-full items-center gap-2') && cls(node).endsWith('text-left') && text(node).includes(title));
  if (!found) throw new Error(`no rail entry for ${title}`);
  return found;
};

/** Start a handler and leave it running, to look at the screen while it is in flight. */
function start(node: Node, prop: 'onClick' | 'onSubmit' = 'onClick'): Promise<unknown> {
  return Promise.resolve((node.props[prop] as (event: unknown) => unknown)({ preventDefault() {}, stopPropagation() {} }));
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

async function openNewTask(): Promise<ReactNode> {
  await click(byName(headerOf(await show()), t('todos.addTask'), 'button'));
  return show();
}
async function openEdit(title: string): Promise<ReactNode> {
  await click(byName(row(await show(), title), t('todos.editTask'), 'button'));
  return show();
}
/** New task → New, which opens the category dialog over it. */
async function openNewCategory(): Promise<ReactNode> {
  await click(byName(dialog(await openNewTask(), NEW_TASK), 'New', 'button'));
  return show();
}
const find = (id: string) => db.table('todo_items').find((r) => r.id === id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null; h.realtime = {};
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  confirmAnswer = true; confirmAsked = []; created = 0;
  vi.stubGlobal('confirm', (message: string) => { confirmAsked.push(message); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});

  // What the server actions store, on the same database the page reads.
  actions.create.mockReset().mockImplementation(async (input: Record<string, unknown>) => {
    const id = `new-${++created}`;
    db.seed('todo_items', [task(id, String(input.title), {
      list_id: input.listId, notes: input.notes ?? null, priority: input.priority, due_date: input.dueDate ?? null,
      assigned_to_id: input.assigneeId ?? null,
    })]);
    return { ok: true, id };
  });
  actions.update.mockReset().mockImplementation(async (id: string, patch: Record<string, unknown>) => {
    Object.assign(find(id)!, { title: patch.title, notes: patch.notes, priority: patch.priority, due_date: patch.dueDate, assigned_to_id: patch.assigneeId });
    return { ok: true, id };
  });
  actions.complete.mockReset().mockImplementation(async (id: string, done: boolean) => {
    Object.assign(find(id)!, { is_done: done, completed_at: done ? new Date().toISOString() : null });
    return { ok: true, id };
  });
  actions.remove.mockReset().mockImplementation(async (id: string) => {
    db.replace('todo_items', db.table('todo_items').filter((r) => r.id !== id));
    return { ok: true, id };
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the tasks page', () => {
  it('CONTROL-7CB38B265194 a failed read shows the error with a retry that re-reads the categories and the tasks', async () => {
    seedHousehold();
    faultOn = (table, calls) => (table === 'todo_lists' && !calls.some((c) => c.method === 'insert') ? { message: 'network down' } : null);
    const broken = await show();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('todosModule.couldNotLoadTasksRefresh'));
    expect(listed(broken)).toEqual([]);

    faultOn = null;
    h.refreshes = [];
    await click(byName(broken, 'Try again', 'button'));

    expect([...h.refreshes].sort()).toEqual(['todo_items', 'todo_items', 'todo_items', 'todo_items', 'todo_lists']);
    const healed = await show();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(listed(healed)).toEqual(['Pay rent', 'Book dentist', 'Mow lawn', 'Walk dog', 'Buy stamps']);
  });

  describe('a task row', () => {
    it('CONTROL-A7827959520B the round button ticks a task off, and un-ticks a finished one, moving it between the lists and the counts', async () => {
      seedHousehold();
      const before = await show();
      expect(tabCount(before, TAB.all)).toBe(5);
      expect(tabCount(before, TAB.completed)).toBe(1);

      await click(byName(row(before, 'Buy stamps'), t('uiText.markDone'), 'button'));

      expect(actions.complete.mock.calls).toEqual([['t4', true]]);
      const after = await show();
      expect(listed(after)).toEqual(['Pay rent', 'Book dentist', 'Mow lawn', 'Walk dog']);
      expect(tabCount(after, TAB.all)).toBe(4);
      expect(tabCount(after, TAB.completed)).toBe(2);

      await click(tab(after, TAB.completed));
      const done = await show();
      expect(listed(done)).toEqual(['Buy stamps', 'Old chore']);
      // A finished task's button offers the way back.
      expect(allByName(row(done, 'Old chore'), t('uiText.markDone'), 'button')).toHaveLength(0);
      await click(byName(row(done, 'Old chore'), t('uiText.markNotDone'), 'button'));

      expect(actions.complete.mock.calls[1]).toEqual(['d1', false]);
      const undone = await show();
      expect(listed(undone)).toEqual(['Buy stamps']);
      expect(tabCount(undone, TAB.all)).toBe(5);
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-A7827959520B the round button is disabled while its save is in flight, and a refusal is shown and leaves the task open', async () => {
      seedHousehold();
      const gate = deferred<{ ok: false; error: string }>();
      actions.complete.mockReset().mockReturnValue(gate.promise);
      const running = start(byName(row(await show(), 'Buy stamps'), t('uiText.markDone'), 'button'));

      const busy = render(h.hooks, createElement(TodosModule));
      expect(byName(row(busy, 'Buy stamps'), t('uiText.markDone'), 'button').props.disabled).toBe(true);
      expect(byName(row(busy, 'Pay rent'), t('uiText.markDone'), 'button').props.disabled).toBe(false);

      gate.resolve({ ok: false, error: REFUSED });
      await running;
      const after = await show();
      expect(h.toasts.error).toEqual([REFUSED]);
      expect(byName(row(after, 'Buy stamps'), t('uiText.markDone'), 'button').props.disabled).toBe(false);
      expect(tabCount(after, TAB.all)).toBe(5);
    });

    it('CONTROL-B6D2C559D689 the pencil opens that task in the edit dialog', async () => {
      seedHousehold();
      const tree = await show();
      expect(allByName(tree, t('todos.editTask'), 'button')).toHaveLength(5);

      await click(byName(row(tree, 'Walk dog'), t('todos.editTask'), 'button'));

      const editing = await show();
      expect(dialogTitles(editing)).toEqual([EDIT_TASK]);
      expect(field(editing, t('todos.title')).props.value).toBe('Walk dog');
      expect(field(editing, t('todos.priority')).props.value).toBe('urgent');
      expect(field(editing, t('todos.dueDate')).props.value).toBe('2026-10-12');
    });

    it('CONTROL-62BC3EDC19D1 the bin deletes the task after a confirm, leaves it on a decline, and shows a refusal', async () => {
      seedHousehold();
      const tree = await show();

      confirmAnswer = false;
      await click(byName(row(tree, 'Mow lawn'), t('todos.deleteTask'), 'button'));
      expect(confirmAsked).toEqual([t('todosModule.deleteThisTask')]);
      expect(actions.remove).not.toHaveBeenCalled();
      expect(listed(await show())).toContain('Mow lawn');

      confirmAnswer = true;
      actions.remove.mockResolvedValueOnce({ ok: false, error: t('actions.onlyAParentGuardianCan16') });
      await click(byName(row(tree, 'Mow lawn'), t('todos.deleteTask'), 'button'));
      expect(h.toasts.error).toEqual([t('actions.onlyAParentGuardianCan16')]);
      expect(listed(await show())).toContain('Mow lawn');

      await click(byName(row(await show(), 'Mow lawn'), t('todos.deleteTask'), 'button'));
      expect(actions.remove.mock.calls).toEqual([['t5'], ['t5']]);
      const after = await show();
      expect(listed(after)).toEqual(['Pay rent', 'Book dentist', 'Walk dog', 'Buy stamps']);
      expect(tabCount(after, TAB.all)).toBe(4);
    });

    it('CONTROL-62BC3EDC19D1 the bin is disabled while its delete is in flight', async () => {
      seedHousehold();
      const gate = deferred<{ ok: true; id: string }>();
      actions.remove.mockReset().mockReturnValue(gate.promise);
      const running = start(byName(row(await show(), 'Mow lawn'), t('todos.deleteTask'), 'button'));

      const busy = render(h.hooks, createElement(TodosModule));
      expect(byName(row(busy, 'Mow lawn'), t('todos.deleteTask'), 'button').props.disabled).toBe(true);
      expect(byName(row(busy, 'Pay rent'), t('todos.deleteTask'), 'button').props.disabled).toBe(false);

      gate.resolve({ ok: true, id: 't5' });
      await running;
      expect(byName(row(await show(), 'Mow lawn'), t('todos.deleteTask'), 'button').props.disabled).toBe(false);
    });
  });

  describe('the header, tabs and search', () => {
    it('CONTROL-FEE5152C9B67 the header Add Task opens a blank new task, filed under the first category', async () => {
      seedHousehold();
      const tree = await openNewTask();
      expect(dialogTitles(tree)).toEqual([NEW_TASK]);
      expect(field(tree, t('todos.title')).props.value).toBe('');
      expect(field(tree, t('todos.category')).props.value).toBe('list-1');
      expect(db.table('todo_lists')).toHaveLength(2);
    });

    it('CONTROL-FEE5152C9B67 with no category yet the header Add Task makes the family one called Tasks before opening', async () => {
      const empty = await show();
      await click(byName(headerOf(empty), t('todos.addTask'), 'button'));

      expect(db.table('todo_lists')).toHaveLength(1);
      expect(db.table('todo_lists')[0]).toMatchObject({ family_id: FAMILY, name: t('todosModule.defaultListName'), icon: '📋', color: 'violet', is_shared: true, created_by: ADA.id });
      const tree = await show();
      expect(dialogTitles(tree)).toEqual([NEW_TASK]);
      expect(optionValues(field(tree, t('todos.category')))).toEqual([db.table('todo_lists')[0].id]);
    });

    it('CONTROL-FEE5152C9B67 the first Add Task of a family files the task under the new Tasks category even when the dialog opens before that category is read back', async () => {
      const empty = await show();
      // The page's re-read of the categories is slow; the insert that makes one is not.
      const reread = deferred<void>();
      const real = h.db as InMemorySupabase;
      h.db = new Proxy(real, {
        get(target, property, receiver) {
          if (property !== 'from') return Reflect.get(target, property, receiver);
          return (table: string) => {
            const builder = target.from(table) as unknown as PromiseLike<unknown> & Record<string, unknown>;
            if (table !== 'todo_lists') return builder;
            let writes = false;
            const slow: object = new Proxy(builder, {
              get(object, key) {
                if (key === 'then') {
                  return (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
                    (writes ? Promise.resolve() : reread.promise).then(() => object.then(resolve, reject));
                }
                const value = Reflect.get(object, key);
                if (typeof value !== 'function') return value;
                return (...args: unknown[]) => {
                  if (key === 'insert') writes = true;
                  const result = Reflect.apply(value, object, args);
                  return result === object ? slow : result;
                };
              },
            });
            return slow;
          };
        },
      });

      await start(byName(headerOf(empty), t('todos.addTask'), 'button'));

      // The dialog is up, and the category it was made for has not been read yet.
      const early = render(h.hooks, createElement(TodosModule));
      expect(dialogTitles(early)).toEqual([NEW_TASK]);
      expect(text(field(early, t('todos.category')))).toBe(t('todos.noCategoriesYet'));
      const made = db.table('todo_lists')[0].id;

      reread.resolve();
      const tree = await show();
      const category = field(tree, t('todos.category'));
      expect(optionValues(category)).toEqual([made]);
      expect(category.props.value).toBe(made);

      change(field(tree, t('todos.title')), 'First task');
      await submit(formIn(dialog(await show(), NEW_TASK)));

      expect(h.toasts.error).toEqual([]);
      expect(actions.create.mock.calls.map((call) => call[0])).toEqual([expect.objectContaining({ title: 'First task', listId: made })]);
      const after = await show();
      expect(dialogTitles(after)).toEqual([]);
      expect(listed(after)).toEqual(['First task']);
      expect(text(row(after, 'First task'))).toContain(t('todosModule.defaultListName'));
    });

    it('CONTROL-6D0D7482DFAE the header My Tasks button opens the My Tasks tab: the tasks I created', async () => {
      seedHousehold();
      const header = byName(headerOf(await show()), t('todos.myTasks'), 'button');
      expect(text(header).trim()).toBe(TAB.mine);

      await click(header);

      const tree = await show();
      expect(selectedTab(tree)).toEqual([TAB.mine]);
      expect(listed(tree)).toEqual(['Pay rent', 'Book dentist']);
    });

    it('CONTROL-551E95D6687C each tab lists its own tasks and carries its own count', async () => {
      seedHousehold();
      let tree = await show();
      expect(selectedTab(tree)).toEqual([TAB.all]);
      expect([TAB.all, TAB.mine, TAB.assigned, TAB.completed].map((label) => tabCount(tree, label))).toEqual([5, 2, 2, 1]);

      await click(tab(tree, TAB.mine));
      tree = await show();
      expect(selectedTab(tree)).toEqual([TAB.mine]);
      expect(listed(tree)).toEqual(['Pay rent', 'Book dentist']);

      await click(tab(tree, TAB.assigned));
      tree = await show();
      expect(selectedTab(tree)).toEqual([TAB.assigned]);
      expect(listed(tree)).toEqual(['Pay rent', 'Walk dog']);

      await click(tab(tree, TAB.completed));
      tree = await show();
      expect(selectedTab(tree)).toEqual([TAB.completed]);
      expect(listed(tree)).toEqual(['Old chore']);

      await click(tab(tree, TAB.all));
      tree = await show();
      expect(selectedTab(tree)).toEqual([TAB.all]);
      expect(listed(tree)).toEqual(['Pay rent', 'Book dentist', 'Mow lawn', 'Walk dog', 'Buy stamps']);
    });

    it('CONTROL-5F99E7352052 typing in the search narrows the list to matching titles, whatever the case', async () => {
      seedHousehold();
      const box = searchBox(await show());
      expect(box.props.value).toBe('');

      change(box, 'DOG');

      const tree = await show();
      expect(searchBox(tree).props.value).toBe('DOG');
      expect(listed(tree)).toEqual(['Walk dog']);

      change(searchBox(tree), 'zebra');
      const none = await show();
      expect(listed(none)).toEqual([]);
      expect(has(none, 'All clear!')).toBe(true);
    });

    it('CONTROL-99D6F7BA1447 the clear button appears once something is typed, empties the search and goes away', async () => {
      seedHousehold();
      const first = await show();
      expect(allByName(first, t('todos.clearSearch'), 'button')).toHaveLength(0);
      change(searchBox(first), 'rent');
      const searched = await show();
      expect(listed(searched)).toEqual(['Pay rent']);

      await click(byName(searched, t('todos.clearSearch'), 'button'));

      const cleared = await show();
      expect(searchBox(cleared).props.value).toBe('');
      expect(listed(cleared)).toHaveLength(5);
      expect(allByName(cleared, t('todos.clearSearch'), 'button')).toHaveLength(0);
    });

    it('CONTROL-18E9E559F533 with no tasks the empty state offers Add Task, which opens a new task; the empty Completed tab offers none', async () => {
      db.seed('todo_lists', [list('list-1', 'Household', '🏠', 0)]);
      const empty = await show();
      const state = nodes(empty).find((node) => node.type === 'div' && Array.isArray(node.props.children) && node.props.children[0] === 'All clear!') as Node;
      expect(text(state)).toContain('No tasks here yet');

      await click(byName(state, t('todos.addTask'), 'button'));
      const opened = await show();
      expect(dialogTitles(opened)).toEqual([NEW_TASK]);

      await click(tab(opened, TAB.completed));
      const completed = await show();
      const none = nodes(completed).find((node) => node.type === 'div' && Array.isArray(node.props.children) && node.props.children[0] === 'No completed tasks') as Node;
      expect(allByName(none, t('todos.addTask'), 'button')).toHaveLength(0);
    });

    it('CONTROL-19678D0A0C18 the dashed Add Task under the list opens a new task', async () => {
      seedHousehold();
      const dashed = allByName(await show(), t('todos.addTask'), 'button').filter((node) => cls(node).includes('border-dashed'));
      expect(dashed).toHaveLength(1);

      await click(dashed[0]);

      const tree = await show();
      expect(dialogTitles(tree)).toEqual([NEW_TASK]);
      expect(field(tree, t('todos.title')).props.value).toBe('');
    });
  });

  describe('the right rail', () => {
    it('CONTROL-32A5367C11B5 View all tasks under the summary returns to the All tab', async () => {
      seedHousehold();
      await click(tab(await show(), TAB.completed));
      const away = await show();
      expect(listed(away)).toEqual(['Old chore']);

      await click(byName(away, t('todos.viewAllTasks'), 'button'));

      const back = await show();
      expect(selectedTab(back)).toEqual([TAB.all]);
      expect(listed(back)).toHaveLength(5);
    });

    it('CONTROL-790B55799F74 a top priority opens that task for editing, overdue first then by priority', async () => {
      seedHousehold();
      const tree = await show();
      const entries = nodes(tree).filter((node) => node.type === 'button' && cls(node) === 'flex w-full items-center gap-2 text-left');
      expect(entries.map((node) => text(nodes(node).find((n) => n.type === 'span' && cls(n).includes('truncate'))))).toEqual(['Pay rent', 'Walk dog', 'Book dentist']);

      await click(entries[1]);

      const editing = await show();
      expect(dialogTitles(editing)).toEqual([EDIT_TASK]);
      expect(field(editing, t('todos.title')).props.value).toBe('Walk dog');
      expect(field(editing, t('todos.assignTo')).props.value).toBe(ADA.id);
    });

    it('CONTROL-DDB1185D0C00 View my tasks opens the My Tasks tab', async () => {
      seedHousehold();
      await click(byName(await show(), t('todos.viewMyTasks'), 'button'));

      const tree = await show();
      expect(selectedTab(tree)).toEqual([TAB.mine]);
      expect(listed(tree)).toEqual(['Pay rent', 'Book dentist']);
    });

    it('CONTROL-7ACBCC5BE3D4 View all beside Assigned to Others returns to the All tab', async () => {
      seedHousehold();
      await click(tab(await show(), TAB.assigned));
      const away = await show();
      expect(listed(away)).toEqual(['Pay rent', 'Walk dog']);

      await click(byName(away, t('todos.viewAll'), 'button'));

      const back = await show();
      expect(selectedTab(back)).toEqual([TAB.all]);
      expect(listed(back)).toHaveLength(5);
    });

    it('CONTROL-DB7EE1A3A397 a task assigned to someone else is named for them and opens for editing', async () => {
      seedHousehold();
      const tree = await show();
      const entries = nodes(tree).filter((node) => node.type === 'button' && cls(node) === 'flex w-full items-center gap-2.5 text-left');
      expect(entries.map((node) => nodes(node).filter((n) => n.type === 'p').map((n) => text(n)))).toEqual([['Ben', 'Book dentist'], ['Ben', 'Mow lawn']]);

      await click(railButton(tree, 'Mow lawn'));

      const editing = await show();
      expect(dialogTitles(editing)).toEqual([EDIT_TASK]);
      expect(field(editing, t('todos.title')).props.value).toBe('Mow lawn');
      expect(field(editing, t('todos.assignTo')).props.value).toBe(BEN.id);
    });
  });

  describe('quick add', () => {
    it('CONTROL-1EB46FD49BBA typing a task and pressing Enter adds it for today, assigned to me, and clears the box', async () => {
      seedHousehold();
      const first = await show();
      expect(quickBox(first).props.placeholder).toBe(t('todos.whatNeedsToBeDone'));
      change(quickBox(first), '  Call plumber ');
      const typed = await show();
      expect(quickBox(typed).props.value).toBe('  Call plumber ');

      // Any other key is just typing.
      let prevented = 0;
      (quickBox(typed).props.onKeyDown as (e: unknown) => void)({ key: 'a', preventDefault() { prevented++; } });
      await settle();
      expect(actions.create).not.toHaveBeenCalled();

      (quickBox(typed).props.onKeyDown as (e: unknown) => void)({ key: 'Enter', preventDefault() { prevented++; } });
      const after = await show();

      expect(prevented).toBe(1);
      expect(actions.create).toHaveBeenCalledTimes(1);
      expect(actions.create.mock.calls[0][0]).toEqual({
        title: 'Call plumber', listId: 'list-1', dueDate: '2026-10-10', priority: 'medium', assigneeId: ADA.id,
        submissionId: expect.stringMatching(UUID),
      });
      expect(h.toasts.success).toEqual([t('todosModule.taskAdded')]);
      expect(quickBox(after).props.value).toBe('');
      expect(listed(after)).toContain('Call plumber');
      expect(tabCount(after, TAB.all)).toBe(6);
    });

    it('CONTROL-1EB46FD49BBA Enter on an empty box asks for a task first, and a refused add keeps what was typed', async () => {
      seedHousehold();
      const first = await show();
      (quickBox(first).props.onKeyDown as (e: unknown) => void)({ key: 'Enter', preventDefault() {} });
      await settle();
      expect(h.toasts.error).toEqual([t('todosModule.typeATaskFirst')]);
      expect(actions.create).not.toHaveBeenCalled();

      actions.create.mockResolvedValueOnce({ ok: false, error: REFUSED });
      change(quickBox(first), 'Call plumber');
      (quickBox(await show()).props.onKeyDown as (e: unknown) => void)({ key: 'Enter', preventDefault() {} });
      const after = await show();
      expect(h.toasts.error).toEqual([t('todosModule.typeATaskFirst'), REFUSED]);
      expect(h.toasts.success).toEqual([]);
      expect(quickBox(after).props.value).toBe('Call plumber');
      expect(quickBox(after).props.disabled).toBe(false);
      expect(listed(after)).not.toContain('Call plumber');
    });

    it('CONTROL-DEA55FB8EE7D Today, Tomorrow and This Week each add the typed task due on that day', async () => {
      seedHousehold();
      const due: string[] = [];
      for (const [label, title] of [
        [t('todosModule.when.today'), 'First'], [t('todosModule.when.tomorrow'), 'Second'], [t('todosModule.when.thisWeek'), 'Third'],
      ] as const) {
        change(quickBox(await show()), title);
        await click(byName(await show(), label, 'button'));
        due.push(String(db.table('todo_items').find((r) => r.title === title)?.due_date));
      }

      expect(due).toEqual(['2026-10-10', '2026-10-11', '2026-10-17']);
      expect(actions.create.mock.calls.map(([input]) => [input.title, input.dueDate, input.assigneeId])).toEqual([
        ['First', '2026-10-10', ADA.id], ['Second', '2026-10-11', ADA.id], ['Third', '2026-10-17', ADA.id],
      ]);
      // Three presses, three tasks: each is its own submission.
      expect(new Set(actions.create.mock.calls.map(([input]) => input.submissionId)).size).toBe(3);
      const after = await show();
      expect(listed(after)).toEqual(expect.arrayContaining(['First', 'Second', 'Third']));
      expect(h.toasts.success).toHaveLength(3);
    });

    it('CONTROL-DEA55FB8EE7D the day buttons and the box are disabled while an add is in flight, and a press after a lost response is the same submission', async () => {
      seedHousehold();
      change(quickBox(await show()), 'Call plumber');
      let lose!: (reason: Error) => void;
      actions.create.mockReset().mockReturnValueOnce(new Promise((_, reject) => { lose = reject; }));
      const running = start(byName(await show(), t('todosModule.when.tomorrow'), 'button'));
      await settle();

      const busy = render(h.hooks, createElement(TodosModule));
      expect(quickBox(busy).props.disabled).toBe(true);
      expect([t('todosModule.when.today'), t('todosModule.when.tomorrow'), t('todosModule.when.thisWeek'), t('todos.pickDate')]
        .map((label) => byName(busy, label, 'button').props.disabled)).toEqual([true, true, true, true]);

      lose(new Error('Failed to fetch'));
      await running;
      const failed = await show();
      expect(h.toasts.error).toEqual([describeDbError(new Error('Failed to fetch'))]);
      expect(quickBox(failed).props.disabled).toBe(false);
      expect(quickBox(failed).props.value).toBe('Call plumber');

      actions.create.mockResolvedValueOnce({ ok: true, id: 'new-1' });
      await click(byName(failed, t('todosModule.when.tomorrow'), 'button'));
      expect(actions.create).toHaveBeenCalledTimes(2);
      expect(actions.create.mock.calls[1][0].submissionId).toBe(actions.create.mock.calls[0][0].submissionId);
      expect(h.toasts.success).toEqual([t('todosModule.taskAdded')]);
    });

    it('CONTROL-DEA55FB8EE7D with no category yet a quick add makes the family one called Tasks and files the task under it', async () => {
      change(quickBox(await show()), 'First ever');
      await click(byName(await show(), t('todosModule.when.today'), 'button'));

      expect(db.table('todo_lists')).toHaveLength(1);
      expect(db.table('todo_lists')[0]).toMatchObject({ name: t('todosModule.defaultListName'), family_id: FAMILY, created_by: ADA.id });
      expect(actions.create.mock.calls[0][0]).toMatchObject({ title: 'First ever', listId: db.table('todo_lists')[0].id });
      expect(listed(await show())).toEqual(['First ever']);
    });

    it('CONTROL-97C27E4EA2D0 Pick Date opens the new task dialog, where a date can be chosen', async () => {
      seedHousehold();
      await click(byName(await show(), t('todos.pickDate'), 'button'));

      const tree = await show();
      expect(dialogTitles(tree)).toEqual([NEW_TASK]);
      expect(field(tree, t('todos.dueDate')).props.type).toBe('date');
      expect(actions.create).not.toHaveBeenCalled();
    });
  });

  describe('quick add, Pick Date', () => {
    it('CONTROL-97C27E4EA2D0 Pick Date carries the typed task into the dialog, and saving it there empties the Quick Add box', async () => {
      seedHousehold();
      change(quickBox(await show()), 'Renew passport');
      await click(byName(await show(), t('todos.pickDate'), 'button'));

      const tree = await show();
      expect(dialogTitles(tree)).toEqual([NEW_TASK]);
      expect(field(tree, t('todos.title')).props.value).toBe('Renew passport');
      expect(actions.create).not.toHaveBeenCalled();

      change(field(tree, t('todos.dueDate')), '2026-10-20');
      await submit(formIn(dialog(await show(), NEW_TASK)));

      expect(actions.create.mock.calls.map((call) => call[0])).toEqual([expect.objectContaining({ title: 'Renew passport', dueDate: '2026-10-20' })]);
      const after = await show();
      expect(dialogTitles(after)).toEqual([]);
      expect(listed(after)).toContain('Renew passport');
      expect(quickBox(after).props.value).toBe('');
    });

    it('CONTROL-97C27E4EA2D0 a Pick Date dialog that is cancelled keeps the typed task in the Quick Add box, and the next Add Task opens blank', async () => {
      seedHousehold();
      change(quickBox(await show()), 'Renew passport');
      await click(byName(await show(), t('todos.pickDate'), 'button'));
      await click(byName(dialog(await show(), NEW_TASK), t('todos.cancel'), 'button'));

      const closed = await show();
      expect(dialogTitles(closed)).toEqual([]);
      expect(quickBox(closed).props.value).toBe('Renew passport');
      expect(actions.create).not.toHaveBeenCalled();

      const blank = await openNewTask();
      expect(field(blank, t('todos.title')).props.value).toBe('');
    });
  });

  describe('the task dialog', () => {
    it('CONTROL-A63AB340C49B the dialog saves a new task and the list re-reads to show it', async () => {
      seedHousehold();
      const tree = await openNewTask();
      change(field(tree, t('todos.title')), 'Renew passport');
      h.refreshes = [];

      await submit(formIn(dialog(await show(), NEW_TASK)));

      expect(h.refreshes.filter((table) => table === 'todo_items')).toHaveLength(4);
      const after = await show();
      expect(dialogTitles(after)).toEqual([]);
      expect(listed(after)).toContain('Renew passport');
      expect(tabCount(after, TAB.all)).toBe(6);
    });

    it('CONTROL-1FB2A4AD91EE dismissing the dialog closes it without saving', async () => {
      seedHousehold();
      const tree = await openNewTask();
      change(field(tree, t('todos.title')), 'Never saved');

      (dialog(await show(), NEW_TASK).props.onClose as () => void)();

      const after = await show();
      expect(dialogTitles(after)).toEqual([]);
      expect(actions.create).not.toHaveBeenCalled();
      // Reopened, it is a fresh task.
      expect(field(await openNewTask(), t('todos.title')).props.value).toBe('');
    });

    it('CONTROL-A4497A505A30 submitting a new task sends every field to the create action and shows the task under its day, person and category', async () => {
      seedHousehold();
      let tree = await openNewTask();
      change(field(tree, t('todos.title')), '  Renew passport  ');
      change(field(tree, t('todos.notes')), ' Bring photos ');
      change(field(tree, t('todos.category')), 'list-2');
      change(field(tree, t('todos.priority')), 'high');
      change(field(tree, t('todos.dueDate')), '2026-11-03');
      change(field(tree, t('todos.assignTo')), BEN.id);
      tree = await show();

      await submit(formIn(dialog(tree, NEW_TASK)));

      expect(actions.create).toHaveBeenCalledTimes(1);
      expect(actions.create.mock.calls[0][0]).toEqual({
        title: 'Renew passport', notes: 'Bring photos', priority: 'high', dueDate: '2026-11-03', assigneeId: BEN.id,
        listId: 'list-2', submissionId: expect.stringMatching(UUID),
      });
      expect(actions.update).not.toHaveBeenCalled();
      const after = await show();
      expect(dialogTitles(after)).toEqual([]);
      const added = row(after, 'Renew passport');
      expect(text(added)).toContain('Ben · Errands');
      expect(text(added)).toContain(t('todos.important'));
      expect(text(added)).toContain('Nov 3');
    });

    it('CONTROL-A4497A505A30 submitting an edit sends the changes to the update action for that task and the row shows them', async () => {
      seedHousehold();
      const tree = await openEdit('Walk dog');
      change(field(tree, t('todos.title')), 'Walk the dog');
      change(field(tree, t('todos.assignTo')), BEN.id);

      await submit(formIn(dialog(await show(), EDIT_TASK)));

      expect(actions.update.mock.calls).toEqual([['t3', { title: 'Walk the dog', notes: null, priority: 'urgent', dueDate: '2026-10-12', assigneeId: BEN.id }]]);
      expect(actions.create).not.toHaveBeenCalled();
      const after = await show();
      expect(dialogTitles(after)).toEqual([]);
      expect(listed(after)).not.toContain('Walk dog');
      expect(text(row(after, 'Walk the dog'))).toContain('Ben · Household');
    });

    it('CONTROL-A4497A505A30 a refused save is shown and the dialog stays open with what was typed', async () => {
      seedHousehold();
      actions.update.mockResolvedValueOnce({ ok: false, error: REFUSED });
      const tree = await openEdit('Walk dog');
      change(field(tree, t('todos.title')), 'Walk the dog');

      await submit(formIn(dialog(await show(), EDIT_TASK)));

      const after = await show();
      expect(h.toasts.error).toEqual([REFUSED]);
      expect(dialogTitles(after)).toEqual([EDIT_TASK]);
      expect(field(after, t('todos.title')).props.value).toBe('Walk the dog');
      expect(byName(dialog(after, EDIT_TASK), 'Save', 'button').props.disabled).toBe(false);
      expect(listed(after)).toContain('Walk dog');
    });

    it('CONTROL-F3A75FCF705F the Title box is required, trimmed and capped at 200 characters', async () => {
      seedHousehold();
      const tree = await openNewTask();
      const title = field(tree, t('todos.title'));
      expect(title.type).toBe('input');
      expect(title.props.placeholder).toBe(t('todos.whatNeedsToBeDone'));

      await submit(formIn(dialog(tree, NEW_TASK)));
      change(title, '   ');
      await submit(formIn(dialog(await show(), NEW_TASK)));
      change(title, 'x'.repeat(201));
      await submit(formIn(dialog(await show(), NEW_TASK)));
      expect(h.toasts.error).toEqual([t('todosModule.addATaskTitle'), t('todosModule.addATaskTitle'), t('validation.titleTooLong', { max: 200 })]);
      expect(actions.create).not.toHaveBeenCalled();

      change(title, ' Defrost freezer ');
      const typed = await show();
      expect(field(typed, t('todos.title')).props.value).toBe(' Defrost freezer ');
      await submit(formIn(dialog(typed, NEW_TASK)));
      expect(actions.create.mock.calls[0][0]).toMatchObject({ title: 'Defrost freezer' });
      expect(listed(await show())).toContain('Defrost freezer');
    });

    it('CONTROL-37923AE5B56A the Notes box is saved trimmed, and saved as nothing when left blank', async () => {
      seedHousehold();
      const tree = await openNewTask();
      const notes = field(tree, t('todos.notes'));
      expect(notes.type).toBe('textarea');
      change(field(tree, t('todos.title')), 'With notes');
      change(notes, '  Ask for the long form  ');
      const typed = await show();
      expect(field(typed, t('todos.notes')).props.value).toBe('  Ask for the long form  ');
      await submit(formIn(dialog(typed, NEW_TASK)));
      expect(actions.create.mock.calls[0][0]).toMatchObject({ title: 'With notes', notes: 'Ask for the long form' });
      expect(db.table('todo_items').find((r) => r.title === 'With notes')?.notes).toBe('Ask for the long form');

      // Editing it shows the saved notes; blanked, they are cleared.
      const editing = await openEdit('With notes');
      expect(field(editing, t('todos.notes')).props.value).toBe('Ask for the long form');
      change(field(editing, t('todos.notes')), '   ');
      await submit(formIn(dialog(await show(), EDIT_TASK)));
      expect(actions.update.mock.calls[0][1]).toMatchObject({ notes: null });
    });

    it('CONTROL-E7E673107EF4 the Category select offers the family’s categories for a new task and is fixed on an existing one', async () => {
      seedHousehold();
      const tree = await openNewTask();
      const category = field(tree, t('todos.category'));
      expect(category.type).toBe('select');
      expect(optionValues(category)).toEqual(['list-1', 'list-2']);
      expect(nodes(category.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => text(n))).toEqual(['🏠 Household', '🛒 Errands']);
      expect(category.props.value).toBe('list-1');
      expect(category.props.disabled).toBe(false);

      change(category, 'list-2');
      change(field(tree, t('todos.title')), 'Post parcel');
      const picked = await show();
      expect(field(picked, t('todos.category')).props.value).toBe('list-2');
      await submit(formIn(dialog(picked, NEW_TASK)));
      expect(actions.create.mock.calls[0][0]).toMatchObject({ title: 'Post parcel', listId: 'list-2' });
      expect(text(row(await show(), 'Post parcel'))).toContain('Errands');

      const editing = await openEdit('Post parcel');
      expect(field(editing, t('todos.category')).props.value).toBe('list-2');
      expect(field(editing, t('todos.category')).props.disabled).toBe(true);
    });

    it('CONTROL-94A6ED79E1BD New beside the category opens the new category dialog over the task, and is not offered on an existing task', async () => {
      seedHousehold();
      const tree = await openNewTask();
      const button = byName(dialog(tree, NEW_TASK), 'New', 'button');
      expect(button.props.type).toBe('button');

      await click(button);

      const both = await show();
      expect([...dialogTitles(both)].sort()).toEqual([NEW_CATEGORY, NEW_TASK].sort());
      expect(actions.create).not.toHaveBeenCalled();

      (dialog(both, NEW_CATEGORY).props.onClose as () => void)();
      (dialog(await show(), NEW_TASK).props.onClose as () => void)();
      const editing = await openEdit('Walk dog');
      expect(allByName(dialog(editing, EDIT_TASK), 'New', 'button')).toHaveLength(0);
    });

    it('CONTROL-FB0B350434DB the Priority select offers four levels and the chosen one is saved and badged', async () => {
      seedHousehold();
      const tree = await openNewTask();
      const priority = field(tree, t('todos.priority'));
      expect(priority.type).toBe('select');
      expect(optionValues(priority)).toEqual(['low', 'medium', 'high', 'urgent']);
      expect(nodes(priority.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => text(n))).toEqual(['Low', 'Medium', 'High', 'Urgent']);
      expect(priority.props.value).toBe('medium');

      change(priority, 'urgent');
      change(field(tree, t('todos.title')), 'Fix leak');
      const picked = await show();
      expect(field(picked, t('todos.priority')).props.value).toBe('urgent');
      await submit(formIn(dialog(picked, NEW_TASK)));

      expect(actions.create.mock.calls[0][0]).toMatchObject({ title: 'Fix leak', priority: 'urgent' });
      expect(text(row(await show(), 'Fix leak'))).toContain(t('todos.urgent'));
    });

    it('CONTROL-A51A0B0591B6 the Due date box takes a calendar date, saved as picked and shown on the row; left empty the task has no date', async () => {
      seedHousehold();
      const tree = await openNewTask();
      const due = field(tree, t('todos.dueDate'));
      expect(due.props.type).toBe('date');
      expect(due.props.value).toBe('');

      change(due, '2026-10-11');
      change(field(tree, t('todos.title')), 'Return books');
      const picked = await show();
      expect(field(picked, t('todos.dueDate')).props.value).toBe('2026-10-11');
      await submit(formIn(dialog(picked, NEW_TASK)));
      expect(actions.create.mock.calls[0][0]).toMatchObject({ title: 'Return books', dueDate: '2026-10-11' });
      expect(text(row(await show(), 'Return books'))).toContain('Tomorrow');

      // Cleared on an edit, the date is removed.
      const editing = await openEdit('Return books');
      expect(field(editing, t('todos.dueDate')).props.value).toBe('2026-10-11');
      change(field(editing, t('todos.dueDate')), '');
      await submit(formIn(dialog(await show(), EDIT_TASK)));
      expect(actions.update.mock.calls[0][1]).toMatchObject({ dueDate: null });
      expect(text(row(await show(), 'Return books'))).not.toContain('Tomorrow');
    });

    it('CONTROL-D3A0D8D1FE65 the Assign to select offers every member and Unassigned, and the chosen person is saved and named on the row', async () => {
      seedHousehold();
      const tree = await openNewTask();
      const assign = field(tree, t('todos.assignTo'));
      expect(assign.type).toBe('select');
      expect(optionValues(assign)).toEqual(['', ADA.id, BEN.id]);
      expect(nodes(assign.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => text(n))).toEqual([t('todos.unassigned'), 'Ada', 'Ben']);
      expect(assign.props.value).toBe('');

      change(assign, BEN.id);
      change(field(tree, t('todos.title')), 'Wash car');
      const picked = await show();
      expect(field(picked, t('todos.assignTo')).props.value).toBe(BEN.id);
      await submit(formIn(dialog(picked, NEW_TASK)));
      expect(actions.create.mock.calls[0][0]).toMatchObject({ title: 'Wash car', assigneeId: BEN.id });
      expect(text(row(await show(), 'Wash car'))).toContain('Ben · Household');

      // Back to Unassigned on an edit.
      const editing = await openEdit('Wash car');
      expect(field(editing, t('todos.assignTo')).props.value).toBe(BEN.id);
      change(field(editing, t('todos.assignTo')), '');
      await submit(formIn(dialog(await show(), EDIT_TASK)));
      expect(actions.update.mock.calls[0][1]).toMatchObject({ assigneeId: null });
      expect(text(row(await show(), 'Wash car'))).not.toContain('Ben');
    });

    it('CONTROL-D750A8657F1C Cancel closes the dialog and saves nothing', async () => {
      seedHousehold();
      const tree = await openEdit('Walk dog');
      change(field(tree, t('todos.title')), 'Changed my mind');
      const cancel = byName(dialog(await show(), EDIT_TASK), t('todos.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      const after = await show();
      expect(dialogTitles(after)).toEqual([]);
      expect(actions.update).not.toHaveBeenCalled();
      expect(listed(after)).toContain('Walk dog');
    });

    it('CONTROL-953074F92994 the submit button is the form’s own, reads Add Task or Save, and is busy while the save is in flight', async () => {
      seedHousehold();
      const editing = await openEdit('Walk dog');
      const save = byName(dialog(editing, EDIT_TASK), 'Save', 'button');
      expect(save.props.type).toBe('submit');
      expect(nodes(formIn(dialog(editing, EDIT_TASK))).includes(save)).toBe(true);
      (dialog(editing, EDIT_TASK).props.onClose as () => void)();

      const tree = await openNewTask();
      const add = byName(dialog(tree, NEW_TASK), t('todos.addTask'), 'button');
      expect(add.props.type).toBe('submit');
      expect(nodes(formIn(dialog(tree, NEW_TASK))).includes(add)).toBe(true);
      expect(add.props.disabled).toBe(false);

      change(field(tree, t('todos.title')), 'Slow save');
      const gate = deferred<{ ok: true; id: string }>();
      actions.create.mockReset().mockReturnValue(gate.promise);
      const running = start(formIn(dialog(await show(), NEW_TASK)), 'onSubmit');
      const busy = render(h.hooks, createElement(TodosModule));
      const pending = byName(dialog(busy, NEW_TASK), t('todos.addTask'), 'button');
      expect(pending.props.disabled).toBe(true);
      expect(pending.props['data-loading']).toBe(true);
      // A second submit while the first is in flight is ignored.
      await start(formIn(dialog(busy, NEW_TASK)), 'onSubmit');
      expect(actions.create).toHaveBeenCalledTimes(1);

      gate.resolve({ ok: true, id: 'new-1' });
      await running;
      expect(dialogTitles(await show())).toEqual([]);
    });
  });

  describe('the new category dialog', () => {
    it('CONTROL-E5CCD841DC3A a created category closes its dialog and is offered in the task’s Category select', async () => {
      seedHousehold();
      const tree = await openNewCategory();
      change(field(dialog(tree, NEW_CATEGORY), t('todos.name')), 'School');
      h.refreshes = [];

      await submit(formIn(dialog(await show(), NEW_CATEGORY)));

      expect(h.refreshes).toEqual(['todo_lists']);
      const after = await show();
      expect(dialogTitles(after)).toEqual([NEW_TASK]);
      const school = db.table('todo_lists').find((r) => r.name === 'School');
      expect(optionValues(field(after, t('todos.category')))).toEqual(['list-1', 'list-2', school?.id]);
    });

    it('CONTROL-E5CCD841DC3A a category created from the task dialog is the one selected, and the task is filed under it', async () => {
      seedHousehold();
      const tree = await openNewCategory();
      expect(field(dialog(tree, NEW_TASK), t('todos.category')).props.value).toBe('list-1');
      change(field(dialog(tree, NEW_CATEGORY), t('todos.name')), 'School');

      await submit(formIn(dialog(await show(), NEW_CATEGORY)));

      const after = await show();
      expect(dialogTitles(after)).toEqual([NEW_TASK]);
      const school = db.table('todo_lists').find((r) => r.name === 'School');
      expect(school).toBeDefined();
      expect(field(after, t('todos.category')).props.value).toBe(school?.id);

      change(field(after, t('todos.title')), 'Buy pencils');
      await submit(formIn(dialog(await show(), NEW_TASK)));

      expect(actions.create.mock.calls.map((call) => call[0])).toEqual([expect.objectContaining({ title: 'Buy pencils', listId: school?.id })]);
      expect(text(row(await show(), 'Buy pencils'))).toContain('School');
    });

    it('CONTROL-A074C8FFFCF3 dismissing the category dialog closes it, creates nothing and leaves the task dialog open', async () => {
      seedHousehold();
      const tree = await openNewCategory();
      change(field(dialog(tree, NEW_CATEGORY), t('todos.name')), 'Never made');

      (dialog(await show(), NEW_CATEGORY).props.onClose as () => void)();

      const after = await show();
      expect(dialogTitles(after)).toEqual([NEW_TASK]);
      expect(db.table('todo_lists')).toHaveLength(2);
    });

    it('CONTROL-A75FBDA2B1ED submitting creates a family-wide category by me, and a database refusal is shown with the dialog left open', async () => {
      seedHousehold();
      const tree = await openNewCategory();
      change(field(dialog(tree, NEW_CATEGORY), t('todos.name')), '  School  ');

      faultOn = (table, calls) => (table === 'todo_lists' && calls.some((c) => c.method === 'insert') ? { message: 'boom', code: 'XX000' } : null);
      await submit(formIn(dialog(await show(), NEW_CATEGORY)));
      const refused = await show();
      expect(h.toasts.error).toEqual([describeDbError({ code: 'XX000', message: 'boom' })]);
      expect(dialogTitles(refused)).toContain(NEW_CATEGORY);
      expect(field(dialog(refused, NEW_CATEGORY), t('todos.name')).props.value).toBe('  School  ');
      expect(byName(dialog(refused, NEW_CATEGORY), t('todos.create'), 'button').props.disabled).toBe(false);
      expect(db.table('todo_lists')).toHaveLength(2);

      faultOn = null;
      await submit(formIn(dialog(refused, NEW_CATEGORY)));
      expect(db.table('todo_lists')).toHaveLength(3);
      expect(db.table('todo_lists')[2]).toMatchObject({ family_id: FAMILY, name: 'School', icon: '📋', color: 'violet', is_shared: true, created_by: ADA.id });
      const after = await show();
      expect(dialogTitles(after)).toEqual([NEW_TASK]);
      expect(text(dialog(after, NEW_TASK))).toContain('School');
    });

    it('CONTROL-D2FA9B7B5B69 the Name box is required and capped at 80 characters', async () => {
      seedHousehold();
      const tree = await openNewCategory();
      const name = field(dialog(tree, NEW_CATEGORY), t('todos.name'));
      expect(name.type).toBe('input');
      expect(name.props.placeholder).toBe(t('todos.schoolShoppingChores'));
      expect(name.props.value).toBe('');

      await submit(formIn(dialog(tree, NEW_CATEGORY)));
      change(name, '   ');
      await submit(formIn(dialog(await show(), NEW_CATEGORY)));
      change(name, 'n'.repeat(81));
      await submit(formIn(dialog(await show(), NEW_CATEGORY)));
      expect(h.toasts.error).toEqual([t('todosModule.giveYourCategoryAName'), t('todosModule.giveYourCategoryAName'), t('validation.nameTooLong', { max: 80 })]);
      expect(db.table('todo_lists')).toHaveLength(2);

      change(name, 'n'.repeat(80));
      const typed = await show();
      expect(field(dialog(typed, NEW_CATEGORY), t('todos.name')).props.value).toBe('n'.repeat(80));
      await submit(formIn(dialog(typed, NEW_CATEGORY)));
      expect(db.table('todo_lists').map((r) => r.name)).toEqual(['Household', 'Errands', 'n'.repeat(80)]);
    });

    it('CONTROL-746C331E286A an icon button picks the category’s icon, which is highlighted, saved and shown in the Category select', async () => {
      seedHousehold();
      const tree = await openNewCategory();
      const icons = nodes(dialog(tree, NEW_CATEGORY))
        .filter((node) => node.type === 'button' && cls(node).includes('text-xl'));
      expect(icons.map((node) => text(node))).toEqual(['📋', '🏠', '💼', '🛒', '🎯', '📚', '🏋️', '✈️', '💡', '🎉']);
      expect(icons.map((node) => node.props.type)).toEqual(Array(10).fill('button'));
      expect(icons.filter((node) => cls(node).includes('ring-2')).map((node) => text(node))).toEqual(['📋']);

      await click(byName(dialog(tree, NEW_CATEGORY), '🎯', 'button'));
      change(field(dialog(tree, NEW_CATEGORY), t('todos.name')), 'Goals');

      const picked = await show();
      expect(nodes(dialog(picked, NEW_CATEGORY)).filter((node) => node.type === 'button' && cls(node).includes('text-xl') && cls(node).includes('ring-2')).map((node) => text(node))).toEqual(['🎯']);
      await submit(formIn(dialog(picked, NEW_CATEGORY)));
      expect(db.table('todo_lists').find((r) => r.name === 'Goals')).toMatchObject({ icon: '🎯', color: 'violet' });
      expect(text(field(await show(), t('todos.category')))).toContain('🎯 Goals');
    });

    it('CONTROL-A009A2CA3362 a colour swatch is named, shows which is pressed, and the picked colour is saved', async () => {
      seedHousehold();
      const tree = await openNewCategory();
      const swatches = (source: ReactNode) => nodes(dialog(source, NEW_CATEGORY)).filter((node) => node.type === 'button' && 'aria-pressed' in node.props);
      expect(swatches(tree).map((node) => node.props['aria-label'])).toEqual(['Violet', 'Blue', 'Green', 'Amber', 'Rose', 'Teal']);
      expect(swatches(tree).map((node) => node.props.type)).toEqual(Array(6).fill('button'));
      expect(swatches(tree).filter((node) => node.props['aria-pressed']).map((node) => node.props['aria-label'])).toEqual(['Violet']);

      await click(byName(dialog(tree, NEW_CATEGORY), t('shared.colorName.teal'), 'button'));
      change(field(dialog(tree, NEW_CATEGORY), t('todos.name')), 'Garden');

      const picked = await show();
      expect(swatches(picked).filter((node) => node.props['aria-pressed']).map((node) => node.props['aria-label'])).toEqual(['Teal']);
      await submit(formIn(dialog(picked, NEW_CATEGORY)));
      expect(db.table('todo_lists').find((r) => r.name === 'Garden')).toMatchObject({ color: 'teal', icon: '📋' });
    });

    it('CONTROL-44C2C02C3E6D Cancel closes the category dialog, creates nothing and leaves the task dialog open', async () => {
      seedHousehold();
      const tree = await openNewCategory();
      change(field(dialog(tree, NEW_CATEGORY), t('todos.name')), 'Never made');
      const cancel = byName(dialog(await show(), NEW_CATEGORY), t('todos.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      const after = await show();
      expect(dialogTitles(after)).toEqual([NEW_TASK]);
      expect(db.table('todo_lists')).toHaveLength(2);
      expect(h.calls.filter((call) => call.table === 'todo_lists' && call.calls.includes('insert'))).toHaveLength(0);
    });

    it('CONTROL-84BCBDA51C93 Create is the form’s submit button and is busy while the category is being saved', async () => {
      seedHousehold();
      const tree = await openNewCategory();
      const create = byName(dialog(tree, NEW_CATEGORY), t('todos.create'), 'button');
      expect(create.props.type).toBe('submit');
      expect(nodes(formIn(dialog(tree, NEW_CATEGORY))).includes(create)).toBe(true);
      expect(create.props.disabled).toBe(false);
      change(field(dialog(tree, NEW_CATEGORY), t('todos.name')), 'School');

      const running = start(formIn(dialog(await show(), NEW_CATEGORY)), 'onSubmit');
      const busy = render(h.hooks, createElement(TodosModule));
      const pending = byName(dialog(busy, NEW_CATEGORY), t('todos.create'), 'button');
      expect(pending.props.disabled).toBe(true);
      expect(pending.props['data-loading']).toBe(true);
      // A second submit while the first is in flight is ignored.
      await start(formIn(dialog(busy, NEW_CATEGORY)), 'onSubmit');

      await running;
      expect(db.table('todo_lists').filter((r) => r.name === 'School')).toHaveLength(1);
      expect(dialogTitles(await show())).toEqual([NEW_TASK]);
    });
  });
});
