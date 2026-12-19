// components/finance/payments-view.tsx — /dashboard/payments, the family's
// payment history. Its two controls narrow the list it shows: the type filter
// buttons (all / income / expense / transfer) and the search box. Neither
// writes anything; the "this month" tiles are read from the month whole and
// must not move while the list is narrowed.
//
// The REAL PaymentsView, rendered with tests/helpers/module-harness.tsx; its
// own fetchers run against an in-memory database.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).fetchedQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);

const { PaymentsView } = await import('@/components/finance/payments-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;

function txn(id: string, date: string, amount: number, name: string, extra: Record<string, unknown> = {}) {
  return { id, family_id: FAMILY, name, merchant: null, amount, category: null, date, type: 'expense', status: 'posted', member_id: null, account_id: null, notes: null, created_by: 'user-1', ...extra };
}

/** Mount, let the page's own reads answer, and render what came back. */
async function show(): Promise<ReactNode> {
  render(h.hooks, createElement(PaymentsView));
  await settle();
  await settle();
  return render(h.hooks, createElement(PaymentsView));
}
const again = () => render(h.hooks, createElement(PaymentsView));

/** The names the list shows, top to bottom. */
const listed = (tree: ReactNode) =>
  nodes(tree).filter((n) => n.type === 'p' && String(n.props.className).includes('font-semibold')).map(text);

/** A "this month" tile's figure. */
function figure(tree: ReactNode, label: string): string {
  const card = nodes(tree).find((n) => n.props.className === 'stat-card' && text(n).endsWith(label));
  if (!card) throw new Error(`no tile ${label}`);
  return text(nodes(card).find((n) => String(n.props.className ?? '').includes('tabular-nums')));
}

/** The search box, found by what it tells the reader it is for. */
function searchBox(tree: ReactNode): Node {
  const box = nodes(tree).find((n) => n.type === 'input' && n.props.placeholder === t('payments.searchPayments'));
  if (!box) throw new Error('no search box');
  return box;
}

const selected = (button: Node) => String(button.props.className).includes('bg-brand/15');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
  resetHookSlots(h.hooks);
  h.rows = {};
  h.readErrors = {};
  h.refreshes = [];
  h.calls = [];
  h.timeZone = 'UTC';
  (h.app as Record<string, unknown>).role = 'parent';
  const db = createInMemorySupabase({ maxRows: 1000 });
  h.db = db;
  db.seed('transactions', [
    txn('t1', '2026-10-01', 3000, 'Salary', { type: 'income', category: 'Pay' }),
    txn('t2', '2026-10-03', 4.5, 'Coffee', { merchant: 'Bean There', category: 'Dining' }),
    txn('t3', '2026-10-02', 1200, 'Rent', { category: 'Housing' }),
    txn('t4', '2026-10-05', 500, 'To savings', { type: 'transfer' }),
    txn('t5', '2026-09-20', 80, 'Groceries', { category: 'Food' }),
  ]);
});
afterEach(() => { vi.useRealTimers(); });

describe('the payments page', () => {
  it('CONTROL-2201592084D7 the type filter buttons narrow the list to income, expense or transfer, and All brings every row back', async () => {
    let tree: ReactNode = await show();
    expect(listed(tree)).toEqual(['To savings', 'Bean There', 'Rent', 'Salary', 'Groceries']);
    expect(figure(tree, 'In · this month')).toBe('+$3,000.00');
    expect(figure(tree, 'Out · this month')).toBe('-$1,204.50');

    const all = byName(tree, 'all', 'button');
    expect(selected(all)).toBe(true);
    for (const name of ['income', 'expense', 'transfer']) expect(selected(byName(tree, name, 'button'))).toBe(false);

    await click(byName(tree, 'income', 'button'));
    tree = again();
    expect(listed(tree)).toEqual(['Salary']);
    expect(selected(byName(tree, 'income', 'button'))).toBe(true);
    expect(selected(byName(tree, 'all', 'button'))).toBe(false);
    // The tiles are the month's, not the filtered list's.
    expect(figure(tree, 'Out · this month')).toBe('-$1,204.50');
    expect(figure(tree, 'Transactions')).toBe('4');

    await click(byName(tree, 'expense', 'button'));
    tree = again();
    expect(listed(tree)).toEqual(['Bean There', 'Rent', 'Groceries']);
    expect(has(tree, 'September 2026')).toBe(true);

    await click(byName(tree, 'transfer', 'button'));
    tree = again();
    expect(listed(tree)).toEqual(['To savings']);
    expect(has(tree, 'September 2026')).toBe(false);

    await click(byName(tree, 'all', 'button'));
    tree = again();
    expect(listed(tree)).toEqual(['To savings', 'Bean There', 'Rent', 'Salary', 'Groceries']);
    expect(selected(byName(tree, 'all', 'button'))).toBe(true);
  });

  it('CONTROL-162B92E83533 typing in the search box narrows the list by name or category, case-insensitively, and says when nothing matches', async () => {
    let tree: ReactNode = await show();
    const box = searchBox(tree);
    expect(box.props.value).toBe('');

    change(box, 'RENT');
    tree = again();
    expect(searchBox(tree).props.value).toBe('RENT');
    expect(listed(tree)).toEqual(['Rent']);
    // Searching does not move the month's tiles.
    expect(figure(tree, 'Transactions')).toBe('4');

    change(searchBox(tree), 'dining');
    tree = again();
    expect(listed(tree)).toEqual(['Bean There']);

    // Search and filter together: an income named "dining" there is not.
    await click(byName(tree, 'income', 'button'));
    tree = again();
    expect(listed(tree)).toEqual([]);
    expect(has(tree, t('payments.noPayments'))).toBe(true);
    expect(has(tree, 'No transactions match your filters.')).toBe(true);

    await click(byName(tree, 'all', 'button'));
    change(searchBox(again()), '  ');
    tree = again();
    expect(listed(tree)).toEqual(['To savings', 'Bean There', 'Rent', 'Salary', 'Groceries']);
  });

  it('CONTROL-162B92E83533 the search box finds a row by the merchant name it shows', async () => {
    let tree: ReactNode = await show();
    // The row reads "Bean There" (its merchant); its stored name is "Coffee".
    expect(listed(tree)).toContain('Bean There');
    change(searchBox(tree), 'bean');
    tree = again();
    expect(listed(tree)).toEqual(['Bean There']);
    expect(has(tree, t('payments.noPayments'))).toBe(false);
  });
});
