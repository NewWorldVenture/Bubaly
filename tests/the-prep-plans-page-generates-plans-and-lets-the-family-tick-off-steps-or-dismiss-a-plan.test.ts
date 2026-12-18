// components/modules/planning-module.tsx — the Prep Plans page
// (app/(app)/dashboard/prep-plans/page.tsx). The assistant turns what is on the
// horizon (a trip, a birthday, an expiring document) into timed plans with
// ordered steps. A member generates plans, ticks steps off, follows a step's
// link and dismisses a plan; a failed read offers a retry.
//
// The REAL PlanningModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the realtime
// hook, the Supabase client, the generate server action, app context, toast,
// confirm, the locale provider and the UI primitives (plain host elements).
//
// prep_plans and prep_plan_steps are NOT in the realtime publication
// (lib/realtime/published-tables.ts), so the real hook opens no channel for
// them: the screen changes only when the component itself re-reads. The
// harness models exactly that, so nothing here is helped past an event that
// does not exist.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const generatePrepPlansAction = vi.hoisted(() => vi.fn());
// What useConfirm() was asked, so a test can read the question the person saw.
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the
// user sees it (as tests/the-career-hub-keeps-a-members-job-search-applications-and-resumes.test.ts does).
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
vi.mock('@/app/(app)/dashboard/prep-plans/prep-actions', () => ({ generatePrepPlansAction }));

const { PlanningModule } = await import('@/components/modules/planning-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY_ID = h.app.familyId;
// 08:00 on Saturday 10 October in Los Angeles; 00:00 on Sunday the 11th in Tokyo.
const NOW = '2026-10-10T15:00:00Z';
const TZ = 'America/Los_Angeles';
const fail = { code: 'XX000', message: 'database unavailable' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

const TRIP = { id: 'plan-trip', family_id: FAMILY_ID, signal_kind: 'trip', signal_id: 'trip-1', title: 'Lisbon trip', target_date: '2026-10-13', urgency: 'soon', status: 'active', created_by: 'user-1' };
const BIRTHDAY = { id: 'plan-bday', family_id: FAMILY_ID, signal_kind: 'birthday', signal_id: 'member-2', title: 'Ben’s birthday', target_date: '2026-10-10', urgency: 'now', status: 'active', created_by: 'user-1' };
const PARKING = { id: 'step-parking', family_id: FAMILY_ID, plan_id: 'plan-trip', label: 'Book airport parking', href: '/dashboard/trips', due_date: '2026-10-11', lead_days: 2, is_done: false, sort_order: 0 };
const CHARGERS = { id: 'step-chargers', family_id: FAMILY_ID, plan_id: 'plan-trip', label: 'Pack chargers', href: 'https://evil.example/steal', due_date: null, lead_days: 1, is_done: true, sort_order: 1 };

function seedPlans() {
  db.seed('prep_plans', [BIRTHDAY, TRIP]);
  db.seed('prep_plan_steps', [PARKING, CHARGERS]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = TZ;
  generatePrepPlansAction.mockReset();
  asked.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = (tz = TZ) => render(h.hooks, createElement(PlanningModule, { tz }));
const plan = (id: string) => db.table('prep_plans').find((row) => row.id === id)!;
const step = (id: string) => db.table('prep_plan_steps').find((row) => row.id === id)!;
/** The card that holds a plan's title. */
function card(tree: ReactNode, title: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className ?? '').includes('rounded-xl border border-border bg-surface/40')
    && has(node, title));
  expect(cards).toHaveLength(1);
  return cards[0];
}
/** A step's row, by its label. */
function stepRow(tree: ReactNode, label: string): Node {
  const rows = nodes(tree).filter((node) => node.type === 'li' && has(node, label));
  expect(rows).toHaveLength(1);
  return rows[0];
}
const checkbox = (row: Node) => nodes(row).find((node) => node.type === 'button')!;
const link = (row: Node) => nodes(row).find((node) => node.type === 'a')!;
/** The generate button in the page header (the first one). */
const headerGenerate = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'header')!;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe('the Prep Plans page', () => {
  it('lists each active plan with its countdown in the family’s day, its urgency and its steps', () => {
    seedPlans();
    const tree = screen();
    const trip = card(tree, 'Lisbon trip');
    expect(text(trip)).toContain('in 3 days · 1/2 done');
    expect(text(trip)).toContain(t('planningModule.urgency.soon'));
    const bday = card(tree, 'Ben’s birthday');
    expect(text(bday)).toContain('today');
    expect(text(bday)).toContain(t('planningModule.urgency.now'));
    // The family's zone, not the host's: in Tokyo it is already the 11th.
    resetHookSlots(h.hooks);
    const tokyo = screen('Asia/Tokyo');
    expect(text(card(tokyo, 'Lisbon trip'))).toContain('in 2 days');
    expect(text(card(tokyo, 'Ben’s birthday'))).toContain('1 day ago');
  });

  it('CONTROL-C55AE2C9F785 the header Generate plans button asks the assistant to look ahead, shows it is working, and announces what it prepared', async () => {
    seedPlans();
    const pending = deferred<{ ok: boolean; plans?: number }>();
    generatePrepPlansAction.mockReturnValueOnce(pending.promise);
    let tree = screen();
    const button = byName(headerGenerate(tree), 'Generate plans', 'button');
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    const running = (button.props.onClick as () => Promise<void>)();
    tree = screen();
    const busy = byName(headerGenerate(tree), 'Looking ahead…', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(generatePrepPlansAction).toHaveBeenCalledTimes(1);
    expect(generatePrepPlansAction).toHaveBeenCalledWith();
    pending.resolve({ ok: true, plans: 2 });
    await running; await settle();
    tree = screen();
    expect(byName(headerGenerate(tree), 'Generate plans', 'button').props.disabled).toBe(false);
    expect(h.toasts.success).toEqual([t('planning.prepPlansReadyMany', { count: 2 })]);
    expect(h.toasts.error).toEqual([]);
  });

  it('Generate plans says one plan is ready, reports the assistant’s own error, and says when nothing is on the horizon', async () => {
    seedPlans();
    generatePrepPlansAction
      .mockResolvedValueOnce({ ok: true, plans: 1 })
      .mockResolvedValueOnce({ ok: false, error: 'You need a parent to generate plans.' })
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, plans: 0 });
    await click(byName(headerGenerate(screen()), 'Generate plans', 'button'));
    expect(h.toasts.success).toEqual([t('planning.prepPlanReadyOne', { count: 1 })]);
    await click(byName(headerGenerate(screen()), 'Generate plans', 'button'));
    await click(byName(headerGenerate(screen()), 'Generate plans', 'button'));
    await click(byName(headerGenerate(screen()), 'Generate plans', 'button'));
    expect(h.toasts.error).toEqual([
      'You need a parent to generate plans.',
      t('planningModule.couldNotGenerate'),
      t('planningModule.nothingOnTheHorizonYet'),
    ]);
    expect(byName(headerGenerate(screen()), 'Generate plans', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-3BB5912E2423 the empty-state Generate plans button runs the same generation and shows it is working', async () => {
    const pending = deferred<{ ok: boolean; plans?: number }>();
    generatePrepPlansAction.mockReturnValueOnce(pending.promise);
    let tree = screen();
    expect(has(tree, t('planning.nothingToPrepYet'))).toBe(true);
    const buttons = allByName(tree, 'Generate plans', 'button');
    expect(buttons).toHaveLength(2);
    const empty = buttons[1];
    expect(nodes(headerGenerate(tree))).not.toContain(empty);
    const running = (empty.props.onClick as () => Promise<void>)();
    tree = screen();
    const busy = allByName(tree, 'Looking ahead…', 'button');
    expect(busy).toHaveLength(2);
    expect(busy[1].props.disabled).toBe(true);
    expect(generatePrepPlansAction).toHaveBeenCalledWith();
    pending.resolve({ ok: true, plans: 3 });
    await running; await settle();
    expect(h.toasts.success).toEqual([t('planning.prepPlansReadyMany', { count: 3 })]);
    expect(allByName(screen(), 'Generate plans', 'button')[1].props.disabled).toBe(false);
  });

  it('CONTROL-C0852EFEC06A Try again on the load error re-reads plans and steps and shows the list', async () => {
    seedPlans();
    h.readErrors.prep_plans = 'network down';
    let tree = screen();
    const alert = nodes(tree).find((node) => node.props.role === 'alert')!;
    expect(text(alert)).toContain(t('planningModule.couldNotLoadPrepPlans'));
    expect(has(tree, 'Lisbon trip')).toBe(false);
    await click(byName(alert, 'Try again', 'button'));
    expect(h.refreshes).toEqual(['prep_plans', 'prep_plan_steps']);
    tree = screen();
    expect(nodes(tree).some((node) => node.props.role === 'alert')).toBe(false);
    expect(text(card(tree, 'Lisbon trip'))).toContain('1/2 done');
  });

  it('CONTROL-4B5D1B113D5A the dismiss button marks that plan dismissed and says so', async () => {
    seedPlans();
    const tree = screen();
    const dismiss = byName(card(tree, 'Lisbon trip'), t('planning.dismissPlan'), 'button');
    expect(allByName(tree, t('planning.dismissPlan'), 'button')).toHaveLength(2);
    await click(dismiss);
    expect(plan('plan-trip').status).toBe('dismissed');
    expect(plan('plan-bday').status).toBe('active');
    expect(h.toasts.success).toEqual([t('planningModule.planDismissed')]);
    expect(h.toasts.error).toEqual([]);
  });

  it('a dismiss the database refuses, or that touches no row, says so instead of claiming success', async () => {
    seedPlans();
    faultOn = (table, calls) => (table === 'prep_plans' && calls.some((call) => call.method === 'update') ? fail : null);
    await click(byName(card(screen(), 'Lisbon trip'), t('planning.dismissPlan'), 'button'));
    faultOn = null;
    // Under RLS a refused row comes back with no error and zero rows.
    db.replace('prep_plans', [BIRTHDAY]);
    await click(byName(card(screen(), 'Lisbon trip'), t('planning.dismissPlan'), 'button'));
    expect(h.toasts.error).toEqual([describeDbError(fail), t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-6B618FEA71D1 a step’s checkbox is named for what it does and flips the step done or not done', async () => {
    seedPlans();
    const tree = screen();
    const open = checkbox(stepRow(tree, 'Book airport parking'));
    const done = checkbox(stepRow(tree, 'Pack chargers'));
    expect(open.props['aria-label']).toBe(t('uiText.markDone'));
    expect(done.props['aria-label']).toBe(t('uiText.markNotDone'));
    await click(open);
    expect(step('step-parking').is_done).toBe(true);
    expect(step('step-chargers').is_done).toBe(true);
    await click(done);
    expect(step('step-chargers').is_done).toBe(false);
    expect(step('step-parking').is_done).toBe(true);
    expect(h.toasts.error).toEqual([]);
  });

  it('a step the database refuses to change, or that touches no row, says so', async () => {
    seedPlans();
    faultOn = (table, calls) => (table === 'prep_plan_steps' && calls.some((call) => call.method === 'update') ? fail : null);
    await click(checkbox(stepRow(screen(), 'Book airport parking')));
    faultOn = null;
    db.replace('prep_plan_steps', [CHARGERS]);
    await click(checkbox(stepRow(screen(), 'Book airport parking')));
    expect(h.toasts.error).toEqual([describeDbError(fail), t('errors.thatChangeWasNotSaved')]);
  });

  it('CONTROL-7409702763E4 a step’s link opens its in-app page, and a link that leaves the app goes nowhere', () => {
    seedPlans();
    const tree = screen();
    const parking = link(stepRow(tree, 'Book airport parking'));
    expect(parking.props.href).toBe('/dashboard/trips');
    expect(text(parking)).toBe('Book airport parking');
    expect(String(parking.props.className)).not.toContain('line-through');
    expect(text(stepRow(tree, 'Book airport parking'))).toContain('by 10-11');
    const chargers = link(stepRow(tree, 'Pack chargers'));
    expect(chargers.props.href).toBe('#');
    expect(String(chargers.props.className)).toContain('line-through');
  });

  it('plans the assistant just generated appear on the page without a reload', async () => {
    // The real action writes the rows on the server and answers a count.
    generatePrepPlansAction.mockImplementationOnce(async () => {
      seedPlans();
      return { ok: true, plans: 2 };
    });
    let tree = screen();
    expect(has(tree, t('planning.nothingToPrepYet'))).toBe(true);
    await click(allByName(tree, 'Generate plans', 'button')[1]);
    tree = screen();
    expect(has(tree, t('planning.nothingToPrepYet'))).toBe(false);
    expect(text(card(tree, 'Lisbon trip'))).toContain('in 3 days · 1/2 done');
    expect(text(card(tree, 'Ben’s birthday'))).toContain('today');
  });

  it('a generate request that fails outright gives the button back and says so', async () => {
    seedPlans();
    generatePrepPlansAction.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(byName(headerGenerate(screen()), 'Generate plans', 'button'));
    const tree = screen();
    expect(byName(headerGenerate(tree), 'Generate plans', 'button').props.disabled).toBe(false);
    expect(allByName(tree, 'Looking ahead…', 'button')).toEqual([]);
    expect(h.toasts.error).toEqual([t('planningModule.couldNotGenerate')]);
  });

  it('dismissing a plan asks first, keeps it when the person cancels, and takes it off the page when they confirm', async () => {
    seedPlans();
    h.confirmAnswer = false;
    await click(byName(card(screen(), 'Lisbon trip'), t('planning.dismissPlan'), 'button'));
    expect(asked).toEqual([{
      title: t('planningModule.dismissPlanQ', { name: 'Lisbon trip' }),
      body: t('planningModule.dismissPlanBody'),
      confirmLabel: t('planning.dismissPlan'),
    }]);
    expect(asked[0].title).toBe('Dismiss “Lisbon trip”?');
    expect(plan('plan-trip').status).toBe('active');
    expect(h.toasts.success).toEqual([]);
    expect(has(screen(), 'Lisbon trip')).toBe(true);
    h.confirmAnswer = true;
    await click(byName(card(screen(), 'Lisbon trip'), t('planning.dismissPlan'), 'button'));
    expect(asked).toHaveLength(2);
    expect(plan('plan-trip').status).toBe('dismissed');
    const tree = screen();
    expect(has(tree, 'Lisbon trip')).toBe(false);
    expect(has(tree, 'Book airport parking')).toBe(false);
    expect(text(card(tree, 'Ben’s birthday'))).toContain('today');
    expect(h.toasts.success).toEqual([t('planningModule.planDismissed')]);
  });

  it('ticking a step off shows it done on the page, and unticking shows it open again', async () => {
    seedPlans();
    await click(checkbox(stepRow(screen(), 'Book airport parking')));
    let tree = screen();
    let row = stepRow(tree, 'Book airport parking');
    expect(checkbox(row).props['aria-label']).toBe(t('uiText.markNotDone'));
    expect(String(link(row).props.className)).toContain('line-through');
    expect(text(card(tree, 'Lisbon trip'))).toContain('2/2 done');
    await click(checkbox(stepRow(tree, 'Pack chargers')));
    tree = screen();
    row = stepRow(tree, 'Pack chargers');
    expect(checkbox(row).props['aria-label']).toBe(t('uiText.markDone'));
    expect(String(link(row).props.className)).not.toContain('line-through');
    expect(text(card(tree, 'Lisbon trip'))).toContain('1/2 done');
  });
});
