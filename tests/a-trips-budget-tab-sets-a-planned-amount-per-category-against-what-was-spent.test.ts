// components/vacations/trip-budget.tsx — a trip's Budget tab. Each budget
// category shows "spent / planned" as a button; clicking it swaps in a number
// field for the planned amount, which saves on Enter or when the field loses
// focus. A read that fails shows an error with a retry.
//
// The REAL TripBudget, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, app context, toast, the locale provider and the UI
// primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { byName, change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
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
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    LoadingBlock: () => null,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { TripBudget } = await import('@/components/vacations/trip-budget');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-26T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({
    defaults: { vacation_expenses: { spent_on: '2026-10-26', notes: null, paid_by_member_id: null } },
    uniques: { vacation_budgets: [['vacation_id', 'category']] },
  });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  vi.stubGlobal('confirm', () => true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db.seed('vacations', [{ id: 'trip-1', family_id: FAMILY, title: 'Lake week', start_date: '2026-11-07', end_date: '2026-11-14' }]);
  db.seed('vacation_budgets', [{ id: 'b-food', family_id: FAMILY, vacation_id: 'trip-1', category: 'food', planned_cents: 50000, notes: null }]);
  db.seed('vacation_expenses', [{ id: 'x-1', family_id: FAMILY, vacation_id: 'trip-1', description: 'Dinner', amount_cents: 12000, category: 'food', spent_on: '2026-10-20' }]);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const screen = (): ReactNode => render(h.hooks, createElement(TripBudget, { vacationId: 'trip-1' }));

/** The card of one budget category, found by the label the user reads. */
function categoryCard(tree: ReactNode, label: string): Node {
  const card = nodes(tree).find((node) => node.type === 'div' && typeof node.props.className === 'string'
    && node.props.className.includes('rounded-xl') && nodes(node.props.children as ReactNode).some((n) => n.type === 'span' && text(n).trim().endsWith(label)));
  if (!card) throw new Error(`no budget card for ${label}`);
  return card;
}
/** The "spent / planned" button of one category. */
function amountButton(tree: ReactNode, label: string): Node {
  const button = nodes(categoryCard(tree, label).props.children as ReactNode).find((node) => node.type === 'button');
  if (!button) throw new Error(`the ${label} card shows no amount button`);
  return button;
}
/** The planned-amount field of one category, located by its accessible name. */
function plannedField(tree: ReactNode, label: string): Node {
  const field = nodes(categoryCard(tree, label).props.children as ReactNode).find((node) => node.type === 'input');
  if (!field) throw new Error(`the ${label} card shows no field`);
  expect(field.props['aria-label']).toBe(t('tripBudget.planned'));
  expect(field.props.type).toBe('number');
  return field;
}
/** A StatPill reads "<label><value>". */
const pill = (tree: ReactNode, labelKey: string) =>
  nodes(tree).filter((n) => n.type === 'div' && text(n).startsWith(t(labelKey))).map((n) => text(n).slice(t(labelKey).length)).find((v) => v.length < 20);

const pressEnter = (field: Node) => (field.props.onKeyDown as (e: { key: string }) => void)({ key: 'Enter' });
const blur = (field: Node) => (field.props.onBlur as () => void)();

describe("a trip's budget tab", () => {
  it('CONTROL-D76BD56AC4D2 a failed read shows the error with a retry that re-reads the budgets and the expenses', async () => {
    h.readErrors = { vacation_budgets: 'network down' };
    const broken = screen();
    const alert = nodes(broken).find((node) => node.props.role === 'alert');
    expect(alert).toBeTruthy();
    expect(text(alert)).toContain(t('tripBudget.couldNotLoadThisTrip'));
    expect(text(broken)).not.toContain('Food');

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['vacation_budgets', 'vacation_expenses']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(pill(healed, 'tripBudget.planned')).toBe('$500');
    expect(text(amountButton(healed, 'Food'))).toContain('$120 / $500');
  });

  it("CONTROL-1903EC17A380 a category's spent/planned button opens the planned-amount field filled with the current plan", async () => {
    const tree = screen();
    const food = amountButton(tree, 'Food');
    expect(text(food).replace(/\s+/g, ' ').trim()).toBe('$120 / $500 ✎');
    // Lodging has no plan yet; it shows nothing spent and nothing planned.
    expect(text(amountButton(tree, 'Lodging')).replace(/\s+/g, ' ').trim()).toBe('$0 / $0 ✎');

    await click(food);
    const editing = screen();
    expect(plannedField(editing, 'Food').props.value).toBe('500');
    // Only the clicked category swaps its button for the field.
    expect(nodes(categoryCard(editing, 'Food').props.children as ReactNode).some((n) => n.type === 'button')).toBe(false);
    expect(text(amountButton(editing, 'Lodging'))).toContain('$0 / $0');

    // A category without a plan opens with an empty field, not "0".
    await click(amountButton(screen(), 'Lodging'));
    expect(plannedField(screen(), 'Lodging').props.value).toBe('');
  });

  describe('the planned-amount field', () => {
    it('CONTROL-FDDEED32EF7A saves a typed amount on Enter, updates the existing plan, and shows it at once', async () => {
      await click(amountButton(screen(), 'Food'));
      change(plannedField(screen(), 'Food'), '650.25');
      pressEnter(plannedField(screen(), 'Food'));
      await settle();

      expect(db.table('vacation_budgets')).toHaveLength(1);
      expect(db.table('vacation_budgets')[0]).toMatchObject({ id: 'b-food', category: 'food', planned_cents: 65025 });
      expect(h.toasts.success).toEqual([t('tripBudget.budgetUpdated')]);
      expect(h.toasts.error).toEqual([]);
      const after = screen();
      expect(nodes(categoryCard(after, 'Food').props.children as ReactNode).some((n) => n.type === 'input')).toBe(false);
      expect(text(amountButton(after, 'Food'))).toContain('$120 / $650');
      expect(pill(after, 'tripBudget.planned')).toBe('$650');
      expect(pill(after, 'tripBudget.remaining')).toBe('$530');
    });

    it('CONTROL-FDDEED32EF7A saves on leaving the field, creating the plan for a category that had none', async () => {
      await click(amountButton(screen(), 'Lodging'));
      change(plannedField(screen(), 'Lodging'), '1200');
      blur(plannedField(screen(), 'Lodging'));
      await settle();

      const lodging = db.table('vacation_budgets').find((row) => row.category === 'lodging');
      expect(lodging).toMatchObject({ family_id: FAMILY, vacation_id: 'trip-1', planned_cents: 120000, created_by: h.app.userId });
      expect(h.toasts.success).toEqual([t('tripBudget.budgetUpdated')]);
      const after = screen();
      expect(text(amountButton(after, 'Lodging'))).toContain('$0 / $1,200');
      expect(pill(after, 'tripBudget.planned')).toBe('$1,700');
    });

    it('CONTROL-FDDEED32EF7A reports a failed or refused save and leaves the plan as it was', async () => {
      faultOn = (table, calls) => (table === 'vacation_budgets' && calls.some((c) => c.method === 'update') ? fail : null);
      await click(amountButton(screen(), 'Food'));
      change(plannedField(screen(), 'Food'), '800');
      pressEnter(plannedField(screen(), 'Food'));
      await settle();

      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(h.toasts.success).toEqual([]);
      expect(db.table('vacation_budgets')[0].planned_cents).toBe(50000);
      expect(text(amountButton(screen(), 'Food'))).toContain('$120 / $500');

      // An update that matched no row (refused under RLS) is not "updated" either.
      faultOn = null;
      db.replace('vacation_budgets', []);
      await click(amountButton(screen(), 'Food'));
      change(plannedField(screen(), 'Food'), '800');
      pressEnter(plannedField(screen(), 'Food'));
      await settle();
      expect(h.toasts.error).toEqual([describeDbError(fail), t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([]);
    });
    it('CONTROL-FDDEED32EF7A saves once when Enter is followed by leaving the field before the save answers', async () => {
      await click(amountButton(screen(), 'Lodging'));
      change(plannedField(screen(), 'Lodging'), '300');
      const field = plannedField(screen(), 'Lodging');
      // Enter starts the save; the user tabs away before it answers, so the same field blurs.
      pressEnter(field);
      blur(field);
      await settle();

      expect(writes('vacation_budgets')).toHaveLength(1);
      expect(db.table('vacation_budgets').filter((row) => row.category === 'lodging')).toHaveLength(1);
      expect(h.toasts.error).toEqual([]);
      expect(h.toasts.success).toEqual([t('tripBudget.budgetUpdated')]);
      expect(text(amountButton(screen(), 'Lodging'))).toContain('$0 / $300');
    });

    it('CONTROL-FDDEED32EF7A closes without a write or a "Budget updated" toast when the amount was not changed', async () => {
      await click(amountButton(screen(), 'Lodging'));
      blur(plannedField(screen(), 'Lodging'));
      await settle();
      await click(amountButton(screen(), 'Food'));
      pressEnter(plannedField(screen(), 'Food'));
      await settle();

      expect(writes('vacation_budgets')).toHaveLength(0);
      expect(db.table('vacation_budgets')).toEqual([expect.objectContaining({ id: 'b-food', planned_cents: 50000 })]);
      expect(h.toasts.success).toEqual([]);
      expect(h.toasts.error).toEqual([]);
      const after = screen();
      expect(nodes(after).some((n) => n.type === 'input')).toBe(false);
      expect(text(amountButton(after, 'Food'))).toContain('$120 / $500');
    });
  });
});
