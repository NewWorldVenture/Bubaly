// components/modules/next-actions-module.tsx — "Next Best Actions" at
// /dashboard/next-best-actions. It merges the family's upcoming calendar
// events, open to-dos and open sign-up opportunities into one ranked list,
// grouped Overdue → Someday. Its controls: the error state's retry, a "Mark
// done" button on every task row, and an "Open" link on every row.
//
// The REAL NextActionsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. The list reads go through the component's own
// fetchers (fetchedQueryModule), so a done task, a closed opportunity or an
// event outside the horizon is left out exactly as the queries leave it out.
// Only module boundaries are replaced: the realtime hook, the Supabase client,
// the to-do server action, app context, toast, the locale provider and the UI
// primitives (plain host elements).
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, click, has, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({
  completeTodoAction: null as unknown as (id: string, done: boolean) => Promise<{ ok: true; id: string } | { ok: false; error: string }>,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).fetchedQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/dashboard/todos/actions', () => ({
  completeTodoAction: (id: string, done: boolean) => action.completeTodoAction(id, done),
}));
// As the career hub test does: the shared ErrorState with its retry button, so
// the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { NextActionsModule } = await import('@/components/modules/next-actions-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY_ID = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let completeCalls: [string, boolean][];

const TASKS = [
  { id: 'task-overdue', family_id: FAMILY_ID, title: 'Renew passport', is_done: false, priority: 'high', due_date: '2026-10-08' },
  { id: 'task-today', family_id: FAMILY_ID, title: 'Book dentist', is_done: false, priority: 'medium', due_date: '2026-10-10' },
  // Already done: the read asks for open to-dos only.
  { id: 'task-done', family_id: FAMILY_ID, title: 'Old chore list', is_done: true, priority: 'low', due_date: '2026-10-09' },
];
const EVENTS = [
  { id: 'event-swim', family_id: FAMILY_ID, title: 'Swim meet', starts_at: '2026-10-12T17:00:00Z', ends_at: '2026-10-12T19:00:00Z' },
];
const OPPS = [
  { id: 'opp-camp', family_id: FAMILY_ID, title: 'Robotics camp', status: 'interested', deadline: '2026-10-25' },
  // Closed out: not in the worklist.
  { id: 'opp-old', family_id: FAMILY_ID, title: 'Spring league', status: 'declined', deadline: '2026-10-11' },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null; h.realtime = {};
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  completeCalls = [];
  // The server action: what completeTodo writes, scoped to the family.
  action.completeTodoAction = async (id, done) => {
    completeCalls.push([id, done]);
    const row = db.table('todo_items').find((r) => r.id === id && r.family_id === FAMILY_ID);
    if (!row) return { ok: false, error: 'That task could not be found.' };
    row.is_done = done;
    return { ok: true, id };
  };
  db.seed('todo_items', TASKS.map((row) => ({ ...row })));
  db.seed('calendar_events', EVENTS.map((row) => ({ ...row })));
  db.seed('opportunities', OPPS.map((row) => ({ ...row })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const draw = () => render(h.hooks, createElement(NextActionsModule));
/** Mount: the first render starts the three reads, the next shows them. */
async function screen(): Promise<ReactNode> {
  draw();
  await settle();
  return draw();
}
const rowOf = (tree: ReactNode, title: string) => {
  const row = nodes(tree).find((node) => node.type === 'li' && text(node).includes(title));
  if (!row) throw new Error(`no row for ${title}`);
  return row;
};
const sections = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'section').map((node) => text(nodes(node).find((n) => n.type === 'h2')));

describe('the Next Best Actions page', () => {
  it('ranks the open work into buckets and leaves out done tasks and closed sign-ups', async () => {
    const tree = await screen();
    expect(has(tree, t('nextActions.nextBestActions'))).toBe(true);
    expect(sections(tree)).toEqual(['Overdue · 1', 'Today · 1', 'This week · 1', 'Later · 1']);
    expect(text(rowOf(tree, 'Renew passport'))).toContain('Task · Overdue by 2 days');
    expect(text(rowOf(tree, 'Book dentist'))).toContain('Task · Due today');
    expect(text(rowOf(tree, 'Swim meet'))).toContain('Event · Due Mon');
    expect(text(rowOf(tree, 'Robotics camp'))).toContain('Opportunity · Due 2026-10-25');
    expect(has(tree, 'Old chore list')).toBe(false);
    expect(has(tree, 'Spring league')).toBe(false);
  });

  it('CONTROL-F6A9B6DE9941 a failed read shows the error, and its Try again re-reads all three lists and shows the worklist', async () => {
    faultOn = (table) => (table === 'opportunities' ? fail : null);
    const broken = await screen();
    const alert = nodes(broken).find((node) => node.props.role === 'alert');
    expect(alert).toBeTruthy();
    expect(text(alert)).toContain(t('nextActionsModule.couldNotLoadNextActions'));
    expect(has(broken, 'Renew passport')).toBe(false);

    faultOn = null;
    h.refreshes = [];
    const retry = byName(broken, 'Try again', 'button');
    await click(retry);
    expect([...h.refreshes].sort()).toEqual(['calendar_events', 'opportunities', 'todo_items']);

    const healed = draw();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Robotics camp')).toBe(true);
    expect(has(healed, 'Renew passport')).toBe(true);
  });

  it('CONTROL-6F688FA32D5C the Mark done button sits on task rows only, completes that task through the server action, and the task leaves the list', async () => {
    const tree = await screen();
    const markDone = allByName(tree, t('nextActions.markDone'), 'button');
    // One per task row; events and opportunities have no Mark done.
    expect(markDone).toHaveLength(2);
    expect(nodes(rowOf(tree, 'Swim meet')).some((node) => node.type === 'button')).toBe(false);
    expect(nodes(rowOf(tree, 'Robotics camp')).some((node) => node.type === 'button')).toBe(false);

    const passportDone = byName(rowOf(tree, 'Renew passport'), t('nextActions.markDone'), 'button');
    expect(passportDone.props.title).toBe('Mark done');
    await click(passportDone);

    expect(completeCalls).toEqual([['task-overdue', true]]);
    expect(db.table('todo_items').find((row) => row.id === 'task-overdue')?.is_done).toBe(true);
    expect(db.table('todo_items').find((row) => row.id === 'task-today')?.is_done).toBe(false);
    expect(h.toasts.success).toEqual([t('nextActionsModule.niceOneLessThing')]);
    expect(h.toasts.error).toEqual([]);

    // todo_items is on the realtime publication: the UPDATE re-reads the list.
    await h.realtime.todo_items();
    const after = draw();
    expect(has(after, 'Renew passport')).toBe(false);
    expect(has(after, 'Book dentist')).toBe(true);
    expect(sections(after)).toEqual(['Today · 1', 'This week · 1', 'Later · 1']);
  });

  it('CONTROL-6F688FA32D5C the Mark done button reports a refused completion and keeps the task on screen', async () => {
    action.completeTodoAction = async (id, done) => {
      completeCalls.push([id, done]);
      return { ok: false, error: t('actionRefusal.notAllowed') };
    };
    const tree = await screen();
    await click(byName(rowOf(tree, 'Book dentist'), t('nextActions.markDone'), 'button'));
    expect(completeCalls).toEqual([['task-today', true]]);
    expect(h.toasts.error).toEqual([t('actionRefusal.notAllowed')]);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('todo_items').find((row) => row.id === 'task-today')?.is_done).toBe(false);
    await h.realtime.todo_items();
    expect(has(draw(), 'Book dentist')).toBe(true);
  });

  it('CONTROL-82989DF46F80 each row has a named Open link to the page that owns the item', async () => {
    const tree = await screen();
    const links = allByName(tree, t('nextActions.open'), 'a');
    expect(links).toHaveLength(4);
    const hrefOf = (title: string) => byName(rowOf(tree, title), t('nextActions.open'), 'a').props.href;
    expect(hrefOf('Renew passport')).toBe('/dashboard/todos');
    expect(hrefOf('Book dentist')).toBe('/dashboard/todos');
    expect(hrefOf('Swim meet')).toBe('/dashboard/calendar');
    expect(hrefOf('Robotics camp')).toBe('/dashboard/signups');
    for (const link of links) expect(link.props.title).toBe('Open');
    expect(existsSync('app/(app)/dashboard/todos/page.tsx')).toBe(true);
    expect(existsSync('app/(app)/dashboard/calendar/page.tsx')).toBe(true);
    expect(existsSync('app/(app)/dashboard/signups/page.tsx')).toBe(true);
  });

  it('shows the caught-up state when nothing is open', async () => {
    db.table('todo_items').forEach((row) => { row.is_done = true; });
    db.table('opportunities').forEach((row) => { row.status = 'declined'; });
    db.table('calendar_events').forEach((row) => { row.starts_at = '2027-03-01T10:00:00Z'; });
    const tree = await screen();
    expect(has(tree, t('nextActions.youreAllCaughtUp'))).toBe(true);
    expect(allByName(tree, t('nextActions.open'), 'a')).toHaveLength(0);
  });
});
