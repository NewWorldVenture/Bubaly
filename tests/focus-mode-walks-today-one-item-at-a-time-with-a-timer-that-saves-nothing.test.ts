// components/modules/focus-module.tsx — Focus Mode, mounted at
// app/(app)/dashboard/focus/page.tsx. It reads today's events, the member's
// open chores and the family's open to-dos, and shows them one at a time with
// Mark done / Submit for approval / Next event, Skip, and a focus timer that
// never saves anything. Its retry and refresh buttons re-read the day.
//
// The REAL module and its own reads against an in-memory database; the two
// server actions it finishes work through are the mocked module boundary.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, click, change, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  setChoreStatusAction: vi.fn(),
  completeTodoAction: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/chores/actions', () => ({ setChoreStatusAction: actions.setChoreStatusAction }));
vi.mock('@/app/(app)/dashboard/todos/actions', () => ({ completeTodoAction: actions.completeTodoAction }));

const { FocusModule } = await import('@/components/modules/focus-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const SELF = 'member-self';
const NOW = new Date('2026-10-13T12:00:00Z').getTime();
let db: InMemorySupabase;

// No DOM here: the timer's interval is captured so a test can fire a tick.
let intervals: Map<number, () => void>;

const view = () => render(h.hooks, createElement(FocusModule));
async function show(): Promise<ReactNode> {
  view();
  for (let pass = 0; pass < 5; pass++) await settle();
  return view();
}
async function tickAt(ms: number): Promise<ReactNode> {
  // A render first, so the effect that starts the interval has run.
  view();
  expect(intervals.size).toBeGreaterThan(0);
  vi.setSystemTime(new Date(ms));
  for (const fire of intervals.values()) fire();
  return view();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const timerClock = (tree: ReactNode) => text(nodes(tree).find((node) => node.props.role === 'timer'));
const heading = (tree: ReactNode) => text(nodes(tree).find((node) => node.type === 'h1'));
const durationSelect = (tree: ReactNode): Node => {
  const label = nodes(tree).find((node) => node.type === 'label' && text(node) === 'Focus timer');
  expect(label).toBeDefined();
  const select = nodes(tree).find((node) => node.type === 'select' && node.props.id === label!.props.htmlFor);
  expect(select).toBeDefined();
  return select!;
};

function seedEvent() {
  db.seed('calendar_events', [{ id: 'ev-1', family_id: FAMILY, title: 'School assembly', starts_at: '2026-10-13T15:00:00Z', all_day: false, location: 'Main hall' }]);
}
function seedChore() {
  db.seed('chores', [{ id: 'chore-cat', family_id: FAMILY, title: 'Feed the cat', requires_approval: true, recurrence: 'none', points: 5, is_active: true }]);
  db.seed('chore_assignments', [{ id: 'asg-1', family_id: FAMILY, chore_id: 'chore-cat', member_id: SELF, status: 'todo', due_at: '2026-10-13T18:00:00Z' }]);
}
function seedTodos(...titles: string[]) {
  db.seed('todo_items', titles.map((title, i) => ({ id: `todo-${i + 1}`, family_id: FAMILY, title, is_done: false, created_at: `2026-10-0${i + 1}T09:00:00Z` })));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  intervals = new Map();
  let nextId = 1;
  vi.stubGlobal('window', {
    setInterval: (fn: () => void) => { const id = nextId++; intervals.set(id, fn); return id; },
    clearInterval: (id: number) => { intervals.delete(id); },
  });
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  (h.app as Record<string, unknown>).role = 'parent';
  h.app.selfMember = { id: SELF, display_name: 'Sam', role: 'parent', is_active: true, color: null, birthday: null, family_id: FAMILY };
  db.seed('family_members', [{ id: SELF, family_id: FAMILY, user_id: h.app.userId, display_name: 'Sam', role: 'parent', is_active: true }]);
  actions.setChoreStatusAction.mockReset();
  actions.completeTodoAction.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Focus Mode re-reads the day', () => {
  it('the Try again button on a failed load re-reads the day and shows the first item', async () => {
    seedTodos('Book the dentist');
    h.fault = (table) => (table === 'calendar_events' ? { message: 'connection reset' } : null);
    let tree: ReactNode = await show();
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(text(alert)).toContain(t('focus.couldntLoadYourDay'));
    expect(has(tree, 'Book the dentist')).toBe(false);

    h.fault = null;
    const retry = byName(tree, `${t('focus.tryAgain')}`, 'button');
    await click(retry);
    for (let pass = 0; pass < 5; pass++) await settle();
    tree = view();
    expect(nodes(tree).some((node) => node.props.role === 'alert')).toBe(false);
    expect(heading(tree)).toBe('Book the dentist');
  });

  it('the Refresh button on an empty day re-reads and picks up a to-do added since', async () => {
    let tree: ReactNode = await show();
    expect(heading(tree)).toBe('Nothing on your plate');
    expect(has(tree, t('focusModule.nothingToday'))).toBe(true);

    seedTodos('Water the plants');
    await click(byName(tree, t('focus.refresh'), 'button'));
    for (let pass = 0; pass < 5; pass++) await settle();
    tree = view();
    expect(heading(tree)).toBe('Water the plants');
    expect(has(tree, '1 of 1')).toBe(true);
  });
});

describe('Focus Mode finishes, submits, reviews and skips', () => {
  it('Mark done completes the to-do through its action, shows Saving and disables the buttons while pending, then moves on', async () => {
    seedTodos('Book the dentist', 'Renew passport');
    const pending = deferred<{ ok: true }>();
    actions.completeTodoAction.mockReturnValue(pending.promise);
    let tree: ReactNode = await show();
    expect(heading(tree)).toBe('Book the dentist');

    const done = byName(tree, t('focus.markDone'), 'button');
    const running = (done.props.onClick as () => Promise<void>)();
    tree = view();
    expect(actions.completeTodoAction).toHaveBeenCalledWith('todo-1', true);
    expect(byName(tree, t('focus.markDone'), 'button').props.disabled).toBe(true);
    expect(byName(tree, t('focus.skip'), 'button').props.disabled).toBe(true);
    expect(has(tree, t('focus.savingYourUpdate'))).toBe(true);

    pending.resolve({ ok: true });
    await running;
    await settle();
    tree = view();
    expect(h.toasts.success).toEqual([t('focusModule.toDoSavedAsDone')]);
    expect(heading(tree)).toBe('Renew passport');
    expect(has(tree, '2 of 2')).toBe(true);
    expect(has(tree, `1 ${t('focus.completedThisSession')}`)).toBe(true);
    expect(byName(tree, t('focus.markDone'), 'button').props.disabled).toBe(false);
  });

  it('Mark done that the server refuses shows the reason and keeps the to-do on screen', async () => {
    seedTodos('Book the dentist');
    actions.completeTodoAction.mockResolvedValue({ ok: false, error: 'That task could not be found.' });
    let tree: ReactNode = await show();
    await click(byName(tree, t('focus.markDone'), 'button'));
    tree = view();
    expect(h.toasts.error).toEqual(['That task could not be found.']);
    expect(h.toasts.success).toEqual([]);
    expect(heading(tree)).toBe('Book the dentist');
    expect(byName(tree, t('focus.markDone'), 'button').props.disabled).toBe(false);
  });

  it('Submit for approval sends the chore through its action and says it waits for approval; Next event reviews an event without saving', async () => {
    seedEvent();
    seedChore();
    actions.setChoreStatusAction.mockResolvedValue({ ok: true, status: 'submitted' });
    let tree: ReactNode = await show();
    expect(heading(tree)).toBe('School assembly');
    expect(has(tree, 'Main hall')).toBe(true);
    expect(has(tree, t('focus.nextReviewsThisEventOnlyIt'))).toBe(true);

    await click(byName(tree, 'Next event', 'button'));
    tree = view();
    expect(actions.setChoreStatusAction).not.toHaveBeenCalled();
    expect(actions.completeTodoAction).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    expect(heading(tree)).toBe('Feed the cat');
    expect(has(tree, t('focus.submittingRequestsApprovalItDoesNot'))).toBe(true);

    await click(byName(tree, 'Submit for approval', 'button'));
    tree = view();
    expect(actions.setChoreStatusAction).toHaveBeenCalledWith('asg-1', 'submitted');
    expect(h.toasts.success).toEqual([t('focusModule.choreSubmittedForApproval')]);
    expect(heading(tree)).toBe('Focus review finished');
    expect(has(tree, t('focusModule.reviewSummary', { total: 2, done: 0, submitted: 1 }))).toBe(true);
  });

  it('Submit for approval on a chore that needs none reports it as done and counts it separately', async () => {
    seedChore();
    actions.setChoreStatusAction.mockResolvedValue({ ok: true, status: 'done' });
    let tree: ReactNode = await show();
    await click(byName(tree, 'Submit for approval', 'button'));
    tree = view();
    expect(actions.setChoreStatusAction).toHaveBeenCalledWith('asg-1', 'submitted');
    expect(h.toasts.success).toEqual([t('focusModule.choreDoneNoApprovalNeeded')]);
    expect(has(tree, t('focusModule.choresFinishedSummary', { count: 1 }))).toBe(true);
  });

  it('Skip moves to the next item without saving anything, and the skipped to-do stays open', async () => {
    seedTodos('Book the dentist', 'Renew passport');
    let tree: ReactNode = await show();
    expect(heading(tree)).toBe('Book the dentist');
    await click(byName(tree, t('focus.skip'), 'button'));
    tree = view();
    expect(heading(tree)).toBe('Renew passport');
    expect(has(tree, '2 of 2')).toBe(true);
    await click(byName(tree, t('focus.skip'), 'button'));
    tree = view();
    expect(heading(tree)).toBe('Focus review finished');
    expect(has(tree, t('focusModule.reviewSummary', { total: 2, done: 0, submitted: 0 }))).toBe(true);
    expect(actions.completeTodoAction).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
  });
});

describe('the focus timer', () => {
  it('the Focus timer label names the duration select', async () => {
    seedTodos('Book the dentist');
    const tree = await show();
    const label = nodes(tree).find((node) => node.type === 'label' && text(node) === t('focus.focusTimer'));
    expect(label).toBeDefined();
    const select = durationSelect(tree);
    expect(select.props.id).toBe(label!.props.htmlFor);
    expect(typeof select.props.id).toBe('string');
    const section = nodes(tree).find((node) => node.type === 'section');
    expect(section?.props['aria-label']).toBe(t('focus.focusTimer'));
  });

  it('the duration select sets the timer length, and is locked during a session', async () => {
    seedTodos('Book the dentist');
    let tree: ReactNode = await show();
    expect(timerClock(tree)).toBe('25:00');
    change(durationSelect(tree), '45');
    tree = view();
    expect(durationSelect(tree).props.value).toBe(45);
    expect(timerClock(tree)).toBe('45:00');
    await click(byName(tree, 'Start timer', 'button'));
    tree = view();
    expect(durationSelect(tree).props.disabled).toBe(true);
  });

  it('Start timer counts down, and after expiry offers Start again without completing the task', async () => {
    seedTodos('Book the dentist');
    let tree: ReactNode = await show();
    change(durationSelect(tree), '5');
    tree = view();
    await click(byName(tree, 'Start timer', 'button'));
    tree = view();
    expect(allByName(tree, 'Start timer', 'button')).toHaveLength(0);
    tree = await tickAt(NOW + 61_000);
    expect(timerClock(tree)).toBe('03:59');
    tree = await tickAt(NOW + 5 * 60_000);
    expect(timerClock(tree)).toBe('00:00');
    expect(has(tree, 'Time is up. Your task is not marked complete.')).toBe(true);
    expect(actions.completeTodoAction).not.toHaveBeenCalled();
    expect(heading(tree)).toBe('Book the dentist');

    await click(byName(tree, 'Start again', 'button'));
    tree = view();
    expect(timerClock(tree)).toBe('05:00');
    expect(byName(tree, t('focus.pauseTimer'), 'button')).toBeDefined();
  });

  it('Pause timer freezes the remaining time', async () => {
    seedTodos('Book the dentist');
    let tree: ReactNode = await show();
    await click(byName(tree, 'Start timer', 'button'));
    tree = await tickAt(NOW + 30_000);
    await click(byName(tree, t('focus.pauseTimer'), 'button'));
    tree = view();
    expect(has(tree, 'Paused. Resume when you are ready.')).toBe(true);
    expect(timerClock(tree)).toBe('24:30');
    vi.setSystemTime(new Date(NOW + 10 * 60_000));
    tree = view();
    expect(timerClock(tree)).toBe('24:30');
    expect(allByName(tree, t('focus.pauseTimer'), 'button')).toHaveLength(0);
  });

  it('Resume timer continues from where it was paused', async () => {
    seedTodos('Book the dentist');
    let tree: ReactNode = await show();
    await click(byName(tree, 'Start timer', 'button'));
    tree = await tickAt(NOW + 30_000);
    await click(byName(tree, t('focus.pauseTimer'), 'button'));
    vi.setSystemTime(new Date(NOW + 10 * 60_000));
    tree = view();
    await click(byName(tree, t('focus.resumeTimer'), 'button'));
    tree = view();
    expect(has(tree, 'Paused. Resume when you are ready.')).toBe(false);
    tree = await tickAt(NOW + 10 * 60_000 + 15_000);
    expect(timerClock(tree)).toBe('24:15');
  });

  it('Cancel timer resets to the chosen length and unlocks the duration', async () => {
    seedTodos('Book the dentist');
    let tree: ReactNode = await show();
    change(durationSelect(tree), '15');
    tree = view();
    await click(byName(tree, 'Start timer', 'button'));
    tree = await tickAt(NOW + 90_000);
    expect(timerClock(tree)).toBe('13:30');
    await click(byName(tree, t('focus.cancelTimer'), 'button'));
    tree = view();
    expect(timerClock(tree)).toBe('15:00');
    expect(durationSelect(tree).props.disabled).toBe(false);
    expect(byName(tree, 'Start timer', 'button')).toBeDefined();
    expect(allByName(tree, t('focus.cancelTimer'), 'button')).toHaveLength(0);
  });
});
