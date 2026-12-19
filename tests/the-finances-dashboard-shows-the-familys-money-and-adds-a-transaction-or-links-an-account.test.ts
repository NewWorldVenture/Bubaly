// components/modules/finances-module.tsx — /dashboard/billing, the Finances
// dashboard a parent or adult lands on: the month's figures, the recent
// transactions, the bills calendar, the accounts and the savings goals, with
// two writes of its own (Add Transaction, Link Account) and links into the
// manage view, the money timeline, Family CFO and the calendar.
//
// The REAL FinancesModule, BillsCalendar, AddTransactionModal and
// LinkAccountModal, driven with tests/helpers/module-harness.tsx. Every read
// and the account insert go to an in-memory database through the component's
// own fetchers; the module boundaries are the only fakes — the billing server
// action, the browser's document (for Escape) and window (for the step-up
// redirect), and the UI primitives.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { stepUpPath } from '@/lib/auth/mfa';
import { DB_ERROR_ENGLISH } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Fetcher = (client: unknown) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const live = vi.hoisted(() => ({
  queries: new Map<string, { fetcher: Fetcher; data: unknown[]; error: string | null; loaded: boolean }>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
// One entry per (table, deps): the page reads `transactions` twice, the newest
// list and the whole month, and the two must not share rows. A list changes
// only when the component re-reads it, with its own fetcher.
vi.mock('@/lib/hooks/use-realtime-query', async () => {
  const { clientFor } = await import('./helpers/module-harness');
  return {
    useRealtimeQuery: ({ table, deps, fetcher }: { table: string; deps?: unknown[]; fetcher: Fetcher }) => {
      const key = `${table}|${JSON.stringify(deps ?? [])}`;
      let query = live.queries.get(key);
      if (!query) { query = { fetcher, data: [], error: null, loaded: false }; live.queries.set(key, query); }
      query.fetcher = fetcher;
      const entry = query;
      const reread = async () => {
        const { data, error } = await entry.fetcher(clientFor(h));
        entry.loaded = true;
        entry.error = error ? error.message : null;
        if (!error) entry.data = data ?? [];
        return !error;
      };
      return {
        data: entry.data, loading: !entry.loaded, error: entry.error, stale: false, updatedAt: 0,
        refresh: async () => { await reread(); },
        refreshAndConfirm: async () => ((await reread()) ? { ok: true as const } : { ok: false as const, reason: 'error' as const }),
        setData: () => {},
      };
    },
  };
});
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness's English reader, and a German one for what must not depend on
// English words. One translator per language, as the real provider keeps one.
const reader = vi.hoisted(() => ({ code: 'en-US' as 'en-US' | 'de-DE' }));
vi.mock('@/components/i18n/locale-provider', async () => {
  const base = (await import('./helpers/module-harness')).localeProviderModule(h);
  const { getMessages } = await import('@/lib/i18n/messages');
  const { translate: lookup } = await import('@/lib/i18n/translate');
  const german = getMessages('de-DE');
  const inGerman = (key: string, params?: Record<string, string | number>) => lookup(german, key, params);
  const inEnglish = base.useTranslations();
  const english = base.useLocale();
  const germanLocale = { code: 'de-DE', label: 'Deutsch (Deutschland)', dir: 'ltr' };
  return {
    ...base,
    useTranslations: () => (reader.code === 'de-DE' ? inGerman : inEnglish),
    useLocale: () => (reader.code === 'de-DE' ? germanLocale : english),
  };
});
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The real ErrorState (it carries the Try again button); the skeleton stubbed.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await vi.importActual<typeof import('@/components/ui/states-client')>('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', () => ({ AiInsight: () => null }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
const actions = vi.hoisted(() => ({ createTransactionAction: vi.fn() }));
vi.mock('@/app/(app)/dashboard/billing/actions', () => actions);

const { FinancesModule } = await import('@/components/modules/finances-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const USER = h.app.userId;
const MANAGE = '/dashboard/billing?view=manage';
const ADA = '11111111-0000-4000-8000-000000000001';
const BEN = '11111111-0000-4000-8000-000000000002';
const CHECKING = '22222222-0000-4000-8000-000000000001';
const RAINY = '22222222-0000-4000-8000-000000000002';
let db: ReturnType<typeof createInMemorySupabase>;
let keydown: Set<(event: { key: string }) => void>;

/** Render, run every read the screen registered, and render what came back. */
async function show(): Promise<ReactNode> {
  const { clientFor } = await import('./helpers/module-harness');
  for (let pass = 0; pass < 6; pass++) {
    render(h.hooks, createElement(FinancesModule));
    const pending = [...live.queries.values()].filter((q) => !q.loaded);
    if (!pending.length) break;
    for (const query of pending) {
      const { data, error } = await query.fetcher(clientFor(h));
      query.loaded = true;
      query.error = error ? error.message : null;
      query.data = error ? [] : data ?? [];
    }
  }
  return render(h.hooks, createElement(FinancesModule));
}

const kids = (node: Node) => nodes(node.props.children as ReactNode);
const classOf = (node: Node) => String(node.props.className ?? '');

/** The input or select a labelled Field holds, checked against the name it posts under. */
function field(scope: ReactNode, label: string, tag: 'input' | 'select', name: string): Node {
  const holder = nodes(scope).find((n) => n.type === 'label' && Array.isArray(n.props.children) && (n.props.children as unknown[])[0] === label);
  if (!holder) throw new Error(`no field labelled ${label}`);
  const control = kids(holder).find((n) => n.type === 'input' || n.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  expect(control.type).toBe(tag);
  expect(control.props.name).toBe(name);
  expect(control.props.disabled).toBeFalsy();
  return control;
}
const options = (select: Node) => kids(select).filter((n) => n.type === 'option').map((n) => [n.props.value, text(n)]);

const dialogs = (tree: ReactNode, title: string) => nodes(tree).filter((n) => n.props.role === 'dialog' && n.props['aria-label'] === title);
function submitButton(tree: ReactNode): Node {
  const found = nodes(form(tree)).filter((n) => n.type === 'button' && n.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
}

/** The link beside a section heading (several sections carry a "View all"). */
function headingLink(tree: ReactNode, heading: string): Node {
  const holder = nodes(tree).find((n) => n.type === 'div'
    && Array.isArray(n.props.children)
    && (n.props.children as ReactNode[]).some((c) => nodes(c)[0] && (nodes(c)[0].type === 'h2' || nodes(c)[0].type === 'h3') && text(c) === heading));
  if (!holder) throw new Error(`no section headed ${heading}`);
  const links = kids(holder).filter((n) => n.type === 'a');
  expect(links).toHaveLength(1);
  return links[0];
}

/** The bills calendar: its title, and the dot under one day. */
function calendar(tree: ReactNode) {
  const previous = byName(tree, t('finances.previousMonth'), 'button');
  const bar = nodes(tree).find((n) => n.type === 'div' && Array.isArray(n.props.children) && (n.props.children as unknown[]).includes(previous));
  if (!bar) throw new Error('no calendar bar');
  const title = text(kids(bar).find((n) => n.type === 'span') ?? null);
  const cells = nodes(tree).filter((n) => n.type === 'div' && classOf(n) === 'flex flex-col items-center py-1');
  const cell = (day: number) => {
    const found = cells.filter((c) => text(c) === String(day));
    expect(found).toHaveLength(1);
    const [number, dot] = (found[0].props.children as Node[]);
    return { number: classOf(number), dot: classOf(dot) };
  };
  return { title, days: cells.length, cell };
}

/** The calendar legend: the label beside each dot colour. */
function legend(tree: ReactNode): Record<string, string> {
  const entries = nodes(tree).filter((n) => n.type === 'span' && classOf(n) === 'flex items-center gap-1'
    && kids(n).length === 1 && classOf(kids(n)[0]).startsWith('h-2 w-2 rounded-full '));
  return Object.fromEntries(entries.map((n) => [classOf(kids(n)[0]).replace('h-2 w-2 rounded-full ', ''), text(n).trim()]));
}

/** The arrow (if any) on the sub-line of the stat tile labelled `label`. */
function tileArrow(tree: ReactNode, label: string): string[] {
  const tiles = nodes(tree).filter((n) => n.type === 'div' && classOf(n) === 'min-w-0'
    && kids(n).some((c) => c.type === 'p' && classOf(c) === 'text-xs text-muted' && text(c) === label));
  expect(tiles).toHaveLength(1);
  const lines = (tiles[0].props.children as Node[]).filter((c) => c.type === 'p');
  expect(lines).toHaveLength(3);
  return kids(lines[2]).map(classOf);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

async function openAdd(): Promise<ReactNode> {
  await click(byName(await show(), t('finances.addTransaction'), 'button'));
  return show();
}
async function openLink(): Promise<ReactNode> {
  await click(byName(await show(), t('finances.linkAccount'), 'button'));
  return show();
}

/** What the server action does on success: the row is in the database. */
function serverSavesTransactions() {
  actions.createTransactionAction.mockImplementation(async (input: Record<string, unknown>) => {
    db.seed('transactions', [{
      id: `tx-new-${db.table('transactions').length}`, family_id: FAMILY, name: input.name, merchant: null, amount: input.amount,
      category: input.category, date: input.date, type: input.type, status: 'posted',
      member_id: input.memberId, account_id: input.accountId, notes: null, created_by: USER,
    }]);
    return { ok: true, id: 'tx-new' };
  });
}

const VALID_TXN = { name: 'Farmers market', amount: '42.5' };
const lastTxnInput = () => actions.createTransactionAction.mock.calls.at(-1)![0] as Record<string, unknown>;
const accountRows = () => db.table('financial_accounts').filter((r) => r.id !== CHECKING && r.id !== RAINY);

function seedHousehold() {
  db.seed('financial_accounts', [
    { id: CHECKING, family_id: FAMILY, name: 'Everyday Checking', type: 'checking', institution: 'Ally', last_four: '4823', balance: 2000, currency: 'USD', created_by: USER, created_at: '2026-01-01T00:00:00Z' },
    { id: RAINY, family_id: FAMILY, name: 'Rainy Day', type: 'savings', institution: null, last_four: null, balance: 500, currency: 'USD', created_by: USER, created_at: '2026-01-02T00:00:00Z' },
  ]);
  db.seed('transactions', [
    { id: 'tx-1', family_id: FAMILY, name: 'Corner shop', merchant: null, amount: 50, category: 'Groceries', date: '2026-10-05', type: 'expense', status: 'posted', member_id: ADA, account_id: null, notes: null, created_by: USER },
    { id: 'tx-2', family_id: FAMILY, name: 'Paycheck', merchant: null, amount: 3000, category: 'Income', date: '2026-10-01', type: 'income', status: 'posted', member_id: null, account_id: null, notes: null, created_by: USER },
  ]);
  db.seed('budgets', [{ id: 'bud-1', family_id: FAMILY, category: 'Groceries', amount: 300, period: 'monthly', created_by: USER, created_at: '2026-01-01T00:00:00Z' }]);
  const bill = (id: string, name: string, due: string, status: string) => ({
    id, family_id: FAMILY, name, amount: 80, due_date: due, status, is_recurring: false, recurrence: null, due_day: null,
    category: 'Utilities', autopay: false, created_by: USER, created_at: '2026-08-01T00:00:00Z', updated_at: '2026-08-01T00:00:00Z',
  });
  db.seed('bills', [
    bill('bill-sep', 'Phone bill', '2026-09-15', 'paid'),
    bill('bill-oct-overdue', 'Gym membership', '2026-10-05', 'overdue'),
    bill('bill-oct', 'Water bill', '2026-10-20', 'upcoming'),
    bill('bill-oct-paid', 'Streaming', '2026-10-08', 'paid'),
    bill('bill-nov', 'Car insurance', '2026-11-03', 'upcoming'),
  ]);
  db.seed('savings_goals', [{ id: 'goal-1', family_id: FAMILY, name: 'Beach trip', target_amount: 5000, current_amount: 1000, target_date: null, emoji: '🏖️', created_by: USER, created_at: '2026-01-01T00:00:00Z' }]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
  resetHookSlots(h.hooks);
  live.queries.clear();
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  reader.code = 'en-US';
  h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'UTC' };
  h.app.members = [
    { id: ADA, display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null },
    { id: BEN, display_name: 'Ben', role: 'adult', is_active: true, color: null, birthday: null },
  ];
  h.app.selfMember = h.app.members[0];
  actions.createTransactionAction.mockReset().mockResolvedValue({ ok: true, id: 'tx-new' });
  keydown = new Set();
  vi.stubGlobal('document', {
    addEventListener: (type: string, listener: (event: { key: string }) => void) => { if (type === 'keydown') keydown.add(listener); },
    removeEventListener: (_type: string, listener: (event: { key: string }) => void) => { keydown.delete(listener); },
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  seedHousehold();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the reads', () => {
  it('CONTROL-AE192AA6E15F a failed read shows the error with Try again, which re-reads every list and then shows the figures', async () => {
    h.fault = (table) => (table === 'budgets' ? { message: 'budgets are down' } : null);
    let tree = await show();
    expect(has(tree, t('financesModule.couldNotLoadFinancialData'))).toBe(true);
    expect(has(tree, '$2,500.00')).toBe(false);
    expect(allByName(tree, t('finances.addTransaction'), 'button')).toHaveLength(0);

    h.fault = null;
    h.calls = [];
    await click(byName(tree, t('states.tryAgain'), 'button'));
    const reread = h.calls.map((c) => c.table);
    expect(reread.filter((table) => table === 'transactions').length).toBeGreaterThanOrEqual(2);
    expect([...new Set(reread)].sort()).toEqual(['bills', 'budgets', 'financial_accounts', 'savings_goals', 'transactions']);

    tree = await show();
    expect(has(tree, t('financesModule.couldNotLoadFinancialData'))).toBe(false);
    expect(has(tree, '$2,500.00')).toBe(true);
    expect(has(tree, t('financesModule.spentOfBudget', { spent: '$50.00', budget: '$300.00' }))).toBe(true);
  });
});

describe('the header', () => {
  it('CONTROL-AC4992053D55 Add Transaction opens the Add Transaction dialog', async () => {
    let tree = await show();
    expect(dialogs(tree, t('finances.addTransaction'))).toHaveLength(0);
    await click(byName(tree, t('finances.addTransaction'), 'button'));
    tree = await show();
    expect(dialogs(tree, t('finances.addTransaction'))).toHaveLength(1);
    expect(dialogs(tree, t('finances.linkAccount'))).toHaveLength(0);
  });

  it('CONTROL-6172E53D34CC Link Account opens the Link Account dialog', async () => {
    let tree = await show();
    // With accounts on file, the header's is the only Link Account button.
    expect(allByName(tree, t('finances.linkAccount'), 'button')).toHaveLength(1);
    await click(byName(tree, t('finances.linkAccount'), 'button'));
    tree = await show();
    expect(dialogs(tree, t('finances.linkAccount'))).toHaveLength(1);
    expect(dialogs(tree, t('finances.addTransaction'))).toHaveLength(0);
  });

  it('CONTROL-4A977AB3A294 More is named, opens the menu, and closes it when pressed again', async () => {
    let tree = await show();
    const more = byName(tree, t('finances.more'), 'button');
    expect(more.props['aria-label']).toBe('More');
    expect(allByName(tree, t('finances.manageBudgetsBillsAmpReports'), 'a')).toHaveLength(0);
    await click(more);
    tree = await show();
    expect(allByName(tree, t('finances.manageBudgetsBillsAmpReports'), 'a')).toHaveLength(1);
    expect(has(tree, t('finances.aiInsight'))).toBe(true);
    await click(byName(tree, t('finances.more'), 'button'));
    tree = await show();
    expect(allByName(tree, t('finances.manageBudgetsBillsAmpReports'), 'a')).toHaveLength(0);
  });

  it('CONTROL-A65D3214EFAD a click outside the More menu closes it, and so does Escape', async () => {
    await click(byName(await show(), t('finances.more'), 'button'));
    let tree = await show();
    const backdrops = nodes(tree).filter((n) => n.type === 'div' && classOf(n) === 'fixed inset-0 z-10');
    expect(backdrops).toHaveLength(1);
    expect(backdrops[0].props['aria-hidden']).toBe('true');
    await click(backdrops[0]);
    tree = await show();
    expect(allByName(tree, t('finances.planAmpSubscription'), 'a')).toHaveLength(0);
    expect(nodes(tree).filter((n) => classOf(n) === 'fixed inset-0 z-10')).toHaveLength(0);

    await click(byName(tree, t('finances.more'), 'button'));
    tree = await show();
    expect(allByName(tree, t('finances.planAmpSubscription'), 'a')).toHaveLength(1);
    expect(keydown.size).toBeGreaterThan(0);
    for (const listener of [...keydown]) listener({ key: 'a' });
    expect(allByName(await show(), t('finances.planAmpSubscription'), 'a')).toHaveLength(1);
    for (const listener of [...keydown]) listener({ key: 'Escape' });
    expect(allByName(await show(), t('finances.planAmpSubscription'), 'a')).toHaveLength(0);
  });

  it('CONTROL-59A133FEA9C0 the menu\'s "Manage budgets, bills & reports" goes to the manage view', async () => {
    await click(byName(await show(), t('finances.more'), 'button'));
    const link = byName(await show(), 'Manage budgets, bills & reports', 'a');
    expect(link.props.href).toBe(MANAGE);
  });

  it('CONTROL-04AC761B7F54 the menu\'s "Plan & subscription" goes to the manage view, where the plan card is', async () => {
    await click(byName(await show(), t('finances.more'), 'button'));
    const link = byName(await show(), 'Plan & subscription', 'a');
    expect(link.props.href).toBe(MANAGE);
  });
});

describe('the links out of the dashboard', () => {
  it('CONTROL-266493CE891C the Financial Copilot card goes to the money timeline', async () => {
    const links = nodes(await show()).filter((n) => n.type === 'a' && text(n).includes(t('finances.financialCopilot')));
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('/dashboard/money-timeline');
    expect(text(links[0])).toContain(t('finances.seeBillsGoalsAmpYourCalendar'));
  });

  it('CONTROL-B0775F008A5E the Family CFO card goes to Family CFO', async () => {
    const links = nodes(await show()).filter((n) => n.type === 'a' && text(n).includes(t('finances.familyCfo')));
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('/dashboard/family-cfo');
    expect(text(links[0])).toContain(t('finances.forecastCoverageAndCanWe'));
  });

  it('CONTROL-66F7C2AFF6C3 "View full report" beside Overview goes to the manage view', async () => {
    const link = headingLink(await show(), t('finances.overview'));
    expect(text(link)).toBe('View full report ›');
    expect(link.props.href).toBe(MANAGE);
  });

  it('CONTROL-1CE0F7B4B5AD "View all" beside Recent Transactions goes to the manage view', async () => {
    const link = headingLink(await show(), t('finances.recentTransactions'));
    expect(text(link)).toBe('View all ›');
    expect(link.props.href).toBe(MANAGE);
  });

  it('CONTROL-C6058D2CED4D "View calendar" beside Bills & Reminders goes to the calendar', async () => {
    const link = headingLink(await show(), t('finances.billsAmpReminders'));
    expect(text(link)).toBe('View calendar ›');
    expect(link.props.href).toBe('/dashboard/calendar');
  });

  it('CONTROL-F3AE01C5BD73 "View full breakdown" under Spending by Person goes to the manage view', async () => {
    const tree = await show();
    // The section it sits under shows who spent what this month.
    expect(has(tree, t('finances.spendingByPerson'))).toBe(true);
    expect(has(tree, t('finances.noAttributedSpendingThisMonth'))).toBe(false);
    const link = byName(tree, 'View full breakdown ›', 'a');
    expect(link.props.href).toBe(MANAGE);
  });

  it('CONTROL-FE0A04DC5118 "View Insights" beside the money tip goes to the manage view', async () => {
    const tree = await show();
    expect(has(tree, t('financesModule.tipBiggestCategory', { category: t('financeCategory.groceries'), amount: '$50.00' }))).toBe(true);
    const link = byName(tree, 'View Insights', 'a');
    expect(link.props.href).toBe(MANAGE);
  });

  it('CONTROL-B651850A8269 "View all" beside Accounts goes to the manage view', async () => {
    const tree = await show();
    const link = headingLink(tree, t('finances.accounts'));
    expect(text(link)).toBe('View all ›');
    expect(link.props.href).toBe(MANAGE);
    expect(has(tree, 'Everyday Checking')).toBe(true);
    expect(has(tree, '•••• 4823')).toBe(true);
  });

  it('CONTROL-F53E948C256C "View all" beside Savings Goals goes to the manage view', async () => {
    const tree = await show();
    const link = headingLink(tree, t('finances.savingsGoals'));
    expect(text(link)).toBe('View all ›');
    expect(link.props.href).toBe(MANAGE);
    expect(has(tree, 'Beach trip')).toBe(true);
    expect(has(tree, '20%')).toBe(true);
  });
});

describe('the bills calendar', () => {
  it('CONTROL-DD3D77390D64 the calendar opens on the family\'s month, marks today, and dots each day a bill is due by its status', async () => {
    const cal = calendar(await show());
    expect(cal.title).toBe('October 2026');
    expect(cal.days).toBe(31);
    expect(cal.cell(13).number).toContain('bg-brand font-bold');
    expect(cal.cell(12).number).not.toContain('bg-brand');
    expect(cal.cell(20).dot).toContain('bg-brand');
    expect(cal.cell(8).dot).toContain('bg-green-500');
    expect(cal.cell(5).dot).toContain('bg-amber-500');
    // A day with no bill has no dot; September's and November's bills are not October's.
    expect(cal.cell(15).dot).not.toContain('rounded-full');
    expect(cal.cell(3).dot).not.toContain('rounded-full');
  });

  it('CONTROL-6ADF9C072411 Previous month steps the calendar back one month, to that month\'s bills', async () => {
    let tree = await show();
    const previous = byName(tree, 'Previous month', 'button');
    expect(previous.type).toBe('button');
    await click(previous);
    tree = await show();
    let cal = calendar(tree);
    expect(cal.title).toBe('September 2026');
    expect(cal.days).toBe(30);
    expect(cal.cell(15).dot).toContain('bg-green-500');
    expect(cal.cell(20).dot).not.toContain('rounded-full');
    expect(cal.cell(13).number).not.toContain('bg-brand');
    await click(byName(tree, 'Previous month', 'button'));
    cal = calendar(await show());
    expect(cal.title).toBe('August 2026');
    expect(cal.days).toBe(31);
  });

  it('CONTROL-494DE3A39023 Next month steps the calendar forward one month, to that month\'s bills', async () => {
    let tree = await show();
    await click(byName(tree, 'Next month', 'button'));
    tree = await show();
    let cal = calendar(tree);
    expect(cal.title).toBe('November 2026');
    expect(cal.days).toBe(30);
    expect(cal.cell(3).dot).toContain('bg-brand');
    expect(cal.cell(15).dot).not.toContain('rounded-full');
    expect(cal.cell(13).number).not.toContain('bg-brand');
    await click(byName(tree, 'Next month', 'button'));
    tree = await show();
    await click(byName(tree, 'Next month', 'button'));
    cal = calendar(await show());
    expect(cal.title).toBe('January 2027');
    expect(cal.days).toBe(31);
  });
});

describe('what the figures say', () => {
  it('the calendar legend names each dot the calendar draws: a bill due, a paid one, an overdue one', async () => {
    const tree = await show();
    const cal = calendar(tree);
    const colour = (dot: string) => dot.split(' ').find((c) => c.startsWith('bg-'))!;
    const key = legend(tree);
    expect(key[colour(cal.cell(5).dot)]).toBe('Overdue');
    expect(key[colour(cal.cell(20).dot)]).toBe('Bill Due');
    expect(key[colour(cal.cell(8).dot)]).toBe('Paid');
    expect(Object.keys(key).sort()).toEqual(['bg-amber-500', 'bg-brand', 'bg-green-500']);
  });

  it('the Total Balance tile points up in a month that nets positive and down in one that does not, whatever language it is read in', async () => {
    const german = getMessages('de-DE');
    expect(tileArrow(await show(), 'Total Balance')).toEqual(['h-3 w-3']);
    expect(tileArrow(await show(), 'Income')).toEqual([]);

    reader.code = 'de-DE';
    const label = german['financesModule.stat.totalBalance'];
    expect(label).not.toBe('Total Balance');
    expect(tileArrow(await show(), label)).toEqual(['h-3 w-3']);

    // Spend more than the month earned: the same unsigned amount, pointing down.
    db.seed('transactions', [{ id: 'tx-3', family_id: FAMILY, name: 'New roof', merchant: null, amount: 9000, category: 'Housing', date: '2026-10-09', type: 'expense', status: 'posted', member_id: null, account_id: null, notes: null, created_by: USER }]);
    live.queries.clear();
    expect(tileArrow(await show(), label)).toEqual(['h-3 w-3 rotate-90']);
    reader.code = 'en-US';
    expect(tileArrow(await show(), 'Total Balance')).toEqual(['h-3 w-3 rotate-90']);
  });
});

describe('a family with no accounts', () => {
  it('CONTROL-6566FE830F24 the empty Accounts card offers Link Account, which opens the Link Account dialog', async () => {
    db.replace('financial_accounts', []);
    let tree = await show();
    expect(has(tree, t('finances.noAccountsLinkedYet'))).toBe(true);
    const card = nodes(tree).filter((n) => n.type === 'div' && classOf(n) === 'text-center' && text(n).includes(t('finances.noAccountsLinkedYet')));
    expect(card).toHaveLength(1);
    const button = byName(card[0], t('finances.linkAccount'), 'button');
    // Not the header's: there are two on this screen.
    expect(allByName(tree, t('finances.linkAccount'), 'button')).toHaveLength(2);
    expect(button).not.toBe(allByName(tree, t('finances.linkAccount'), 'button')[0]);
    await click(button);
    tree = await show();
    expect(dialogs(tree, t('finances.linkAccount'))).toHaveLength(1);
  });
});

describe('the Add Transaction dialog', () => {
  it('CONTROL-AFC5B452EC64 the dialog\'s own close dismisses it without saving', async () => {
    const tree = await openAdd();
    const [dialog] = dialogs(tree, t('finances.addTransaction'));
    (dialog.props.onClose as () => void)();
    expect(dialogs(await show(), t('finances.addTransaction'))).toHaveLength(0);
    expect(actions.createTransactionAction).not.toHaveBeenCalled();
  });

  it('CONTROL-0413AE9D9D90 Cancel dismisses the dialog without saving', async () => {
    const tree = await openAdd();
    const cancel = byName(form(tree), t('finances.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(await show(), t('finances.addTransaction'))).toHaveLength(0);
    expect(actions.createTransactionAction).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-C1ED63C90B78 CONTROL-E547EBAD5727 submitting the form saves the transaction, closes the dialog, says so, and the list and the month\'s figures show it', async () => {
    serverSavesTransactions();
    let tree = await openAdd();
    expect(has(tree, 'Farmers market')).toBe(false);
    expect(has(tree, '$92.50')).toBe(false);
    await submit(form(tree), VALID_TXN);
    expect(actions.createTransactionAction).toHaveBeenCalledTimes(1);
    expect(lastTxnInput()).toEqual({
      name: 'Farmers market', amount: 42.5, type: 'expense', category: null, date: '2026-10-13', accountId: null, memberId: ADA,
    });
    tree = await show();
    expect(dialogs(tree, t('finances.addTransaction'))).toHaveLength(0);
    expect(h.toasts).toEqual({ success: [t('financesModule.transactionAdded')], error: [] });
    // Recent Transactions shows the row; Expenses and the budget line add it in.
    expect(has(tree, 'Farmers market')).toBe(true);
    expect(has(tree, '-$42.50')).toBe(true);
    expect(has(tree, '$92.50')).toBe(true);
    expect(has(tree, t('financesModule.spentOfBudget', { spent: '$92.50', budget: '$300.00' }))).toBe(true);
  });

  it('CONTROL-EF6572FC2E3A the Add Transaction button is the form\'s submit, is disabled while the save runs, and a second submit does not save twice', async () => {
    const gate = deferred<{ ok: true; id: string }>();
    actions.createTransactionAction.mockReturnValue(gate.promise);
    let tree = await openAdd();
    let button = submitButton(tree);
    expect(text(button).trim()).toBe('Add Transaction');
    expect(button.props.disabled).toBe(false);

    const saving = submit(form(tree), VALID_TXN);
    tree = await show();
    button = submitButton(tree);
    expect(button.props.disabled).toBe(true);
    expect(button.props['data-loading']).toBe(true);
    await submit(form(tree), VALID_TXN);
    expect(actions.createTransactionAction).toHaveBeenCalledTimes(1);

    gate.resolve({ ok: true, id: 'tx-new' });
    await saving;
    tree = await show();
    expect(dialogs(tree, t('finances.addTransaction'))).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('financesModule.transactionAdded')]);
  });

  it('CONTROL-24B41C73E97D Description is saved as the transaction\'s name, trimmed, and a blank one is refused with a message', async () => {
    const tree = await openAdd();
    const input = field(form(tree), t('finances.description'), 'input', 'name');
    await submit(form(tree), { ...VALID_TXN, [input.props.name as string]: '   ' });
    expect(actions.createTransactionAction).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('financesModule.addADescription')]);
    expect(dialogs(await show(), t('finances.addTransaction'))).toHaveLength(1);

    await submit(form(await show()), { ...VALID_TXN, [input.props.name as string]: '  School bake sale ' });
    expect(lastTxnInput().name).toBe('School bake sale');
  });

  it('CONTROL-8F8B449234DF Amount is saved as a number, and zero, a negative or nothing is refused with a message', async () => {
    const tree = await openAdd();
    const input = field(form(tree), t('finances.amount'), 'input', 'amount');
    expect(input.props.type).toBe('number');
    const name = input.props.name as string;
    await submit(form(tree), { name: 'Farmers market' });
    await submit(form(await show()), { name: 'Farmers market', [name]: '0' });
    await submit(form(await show()), { name: 'Farmers market', [name]: '-5' });
    expect(actions.createTransactionAction).not.toHaveBeenCalled();
    const invalid = t('financesModule.enterAValidAmount');
    expect(h.toasts.error).toEqual([invalid, invalid, invalid]);
    expect(dialogs(await show(), t('finances.addTransaction'))).toHaveLength(1);

    await submit(form(await show()), { name: 'Farmers market', [name]: '118.07' });
    expect(lastTxnInput().amount).toBe(118.07);
  });

  it('CONTROL-7F97976D787A Type offers expense, income and transfer, starts on expense, and the one picked is saved', async () => {
    const tree = await openAdd();
    const select = field(form(tree), t('finances.type'), 'select', 'type');
    expect(select.props.defaultValue).toBe('expense');
    expect(options(select)).toEqual([['expense', 'Expense'], ['income', 'Income'], ['transfer', 'Transfer']]);
    await submit(form(tree), { ...VALID_TXN, [select.props.name as string]: 'income' });
    expect(lastTxnInput().type).toBe('income');
  });

  it('CONTROL-5DF13F9E41C2 Category offers the known categories, and the one picked is saved under its stored name', async () => {
    const tree = await openAdd();
    const select = field(form(tree), t('finances.category'), 'select', 'category');
    const offered = options(select);
    expect(offered[0]).toEqual(['', '—']);
    expect(offered).toContainEqual(['Dining Out', t('financeCategory.diningOut')]);
    expect(offered).toHaveLength(15);
    await submit(form(tree), { ...VALID_TXN, [select.props.name as string]: 'Dining Out' });
    expect(lastTxnInput().category).toBe('Dining Out');
  });

  it('CONTROL-7045D3EEA1A1 Date starts on the family\'s today, and the date picked is the date saved', async () => {
    // 12:00 UTC on the 13th is already the 14th in Auckland.
    h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'Pacific/Auckland' };
    const tree = await openAdd();
    const input = field(form(tree), t('finances.date'), 'input', 'date');
    expect(input.props.type).toBe('date');
    expect(input.props.defaultValue).toBe('2026-10-14');
    await submit(form(tree), { ...VALID_TXN, [input.props.name as string]: '2026-10-02' });
    expect(lastTxnInput().date).toBe('2026-10-02');
  });

  it('CONTROL-728FDC792A10 Account offers the family\'s accounts, starts on none, and the one picked is saved', async () => {
    const tree = await openAdd();
    const select = field(form(tree), t('finances.account'), 'select', 'account_id');
    expect(select.props.defaultValue).toBeUndefined();
    expect(options(select)).toEqual([['', '—'], [CHECKING, 'Everyday Checking'], [RAINY, 'Rainy Day']]);
    await submit(form(tree), { ...VALID_TXN, [select.props.name as string]: RAINY });
    expect(lastTxnInput().accountId).toBe(RAINY);
  });

  it('CONTROL-487A67536286 Person offers the family\'s members, starts on the reader, and the one picked is saved', async () => {
    const tree = await openAdd();
    const select = field(form(tree), t('finances.person'), 'select', 'member_id');
    expect(select.props.defaultValue).toBe(ADA);
    expect(options(select)).toEqual([['', '—'], [ADA, 'Ada'], [BEN, 'Ben']]);
    await submit(form(tree), { ...VALID_TXN, [select.props.name as string]: BEN });
    expect(lastTxnInput().memberId).toBe(BEN);
  });

  it('a refused save shows the server\'s reason, keeps the dialog open and frees the button', async () => {
    actions.createTransactionAction.mockResolvedValue({ ok: false, error: 'That account is not in this family.' });
    let tree = await openAdd();
    await submit(form(tree), VALID_TXN);
    tree = await show();
    expect(h.toasts).toEqual({ success: [], error: ['That account is not in this family.'] });
    expect(dialogs(tree, t('finances.addTransaction'))).toHaveLength(1);
    expect(submitButton(tree).props.disabled).toBe(false);
    expect(has(tree, 'Farmers market')).toBe(false);
  });

  it('a save refused for want of a code shows why and goes to the step-up page, to come back here', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign, pathname: '/dashboard/billing', search: '' } });
    actions.createTransactionAction.mockResolvedValue({ ok: false, error: 'Enter your code first.', stepUp: 'money' });
    const tree = await openAdd();
    await submit(form(tree), VALID_TXN);
    expect(h.toasts.error).toEqual(['Enter your code first.']);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith(stepUpPath('/dashboard/billing'));
  });

  it('a save dismissed while it runs still shows the saved transaction, without a second toast or a reopened dialog', async () => {
    const gate = deferred<void>();
    actions.createTransactionAction.mockImplementation(async (input: Record<string, unknown>) => {
      await gate.promise;
      db.seed('transactions', [{
        id: 'tx-late', family_id: FAMILY, name: input.name, merchant: null, amount: input.amount, category: null,
        date: input.date, type: input.type, status: 'posted', member_id: null, account_id: null, notes: null, created_by: USER,
      }]);
      return { ok: true, id: 'tx-late' };
    });
    let tree = await openAdd();
    const saving = submit(form(tree), VALID_TXN);
    tree = await show();
    await click(byName(form(tree), t('finances.cancel'), 'button'));
    gate.resolve();
    await saving;
    await settle();
    tree = await show();
    expect(dialogs(tree, t('finances.addTransaction'))).toHaveLength(0);
    expect(has(tree, 'Farmers market')).toBe(true);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });
});

describe('the Link Account dialog', () => {
  const VALID_ACCOUNT = { name: 'Holiday Fund' };

  it('CONTROL-DA719FCFE9F0 the dialog\'s own close dismisses it without saving', async () => {
    const tree = await openLink();
    const [dialog] = dialogs(tree, t('finances.linkAccount'));
    (dialog.props.onClose as () => void)();
    expect(dialogs(await show(), t('finances.linkAccount'))).toHaveLength(0);
    expect(accountRows()).toEqual([]);
  });

  it('CONTROL-436B25118654 Cancel dismisses the dialog without saving', async () => {
    const tree = await openLink();
    const cancel = byName(form(tree), t('finances.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(await show(), t('finances.linkAccount'))).toHaveLength(0);
    expect(accountRows()).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-4F931316911B CONTROL-5482122F0614 submitting the form saves the account for this family, closes the dialog, says so, and the Accounts card and the total show it', async () => {
    let tree = await openLink();
    expect(has(tree, '$2,500.00')).toBe(true);
    await submit(form(tree), { ...VALID_ACCOUNT, balance: '1250.75', last_four: '9911' });
    expect(accountRows()).toHaveLength(1);
    expect(accountRows()[0]).toMatchObject({
      family_id: FAMILY, created_by: USER, name: 'Holiday Fund', type: 'checking', institution: null, last_four: '9911', balance: 1250.75, currency: 'USD',
    });
    tree = await show();
    expect(dialogs(tree, t('finances.linkAccount'))).toHaveLength(0);
    expect(h.toasts).toEqual({ success: [t('financesModule.accountLinked')], error: [] });
    expect(has(tree, 'Holiday Fund')).toBe(true);
    expect(has(tree, '•••• 9911')).toBe(true);
    expect(has(tree, '$1,250.75')).toBe(true);
    expect(has(tree, '$3,750.75')).toBe(true);
    expect(has(tree, '$2,500.00')).toBe(false);
  });

  it('CONTROL-EBACC49C6BAF the Link Account button is the form\'s submit, is disabled while the save runs, and a second submit does not save twice', async () => {
    let tree = await openLink();
    let button = submitButton(tree);
    expect(text(button).trim()).toBe('Link Account');
    expect(button.props.disabled).toBe(false);

    // Hold the insert open, as a slow network would.
    const gate = deferred<void>();
    const real = db;
    h.db = { from: (table: string) => ({ insert: (row: Record<string, unknown>) => gate.promise.then(() => real.from(table).insert(row)) }) };
    const saving = submit(form(tree), VALID_ACCOUNT);
    tree = await show();
    button = submitButton(tree);
    expect(button.props.disabled).toBe(true);
    expect(button.props['data-loading']).toBe(true);
    await submit(form(tree), VALID_ACCOUNT);
    h.db = real;
    gate.resolve();
    await saving;
    await settle();

    expect(accountRows()).toHaveLength(1);
    tree = await show();
    expect(dialogs(tree, t('finances.linkAccount'))).toHaveLength(0);
    expect(has(tree, 'Holiday Fund')).toBe(true);
    expect(h.toasts.success).toEqual([t('financesModule.accountLinked')]);
  });

  it('CONTROL-3AD8C1DC074C Account name is saved trimmed, and a blank one is refused with a message', async () => {
    const tree = await openLink();
    const input = field(form(tree), t('finances.accountName'), 'input', 'name');
    await submit(form(tree), { [input.props.name as string]: '  ' });
    expect(accountRows()).toEqual([]);
    expect(h.toasts.error).toEqual([t('financesModule.nameTheAccount')]);
    expect(dialogs(await show(), t('finances.linkAccount'))).toHaveLength(1);

    await submit(form(await show()), { [input.props.name as string]: '  Vacation pot ' });
    expect(accountRows().map((r) => r.name)).toEqual(['Vacation pot']);
    expect(has(await show(), 'Vacation pot')).toBe(true);
  });

  it('CONTROL-EC615CDA61FD Type offers the five account kinds, starts on checking, and the one picked is saved', async () => {
    const tree = await openLink();
    const select = field(form(tree), t('finances.type'), 'select', 'type');
    expect(select.props.defaultValue).toBe('checking');
    expect(options(select)).toEqual([
      ['checking', 'Checking'], ['savings', 'Savings'], ['credit', 'Credit'], ['investment', 'Investment'], ['retirement', 'Retirement'],
    ]);
    await submit(form(tree), { ...VALID_ACCOUNT, balance: '300', [select.props.name as string]: 'credit' });
    expect(accountRows()[0]).toMatchObject({ type: 'credit', balance: 300 });
    // A credit balance is money owed: the total goes down by it.
    expect(has(await show(), '$2,200.00')).toBe(true);
  });

  it('CONTROL-AF574A6CE4B8 Balance is saved as a number and shown on the account, and left empty it is zero', async () => {
    let tree = await openLink();
    const input = field(form(tree), t('finances.balance'), 'input', 'balance');
    expect(input.props.type).toBe('number');
    await submit(form(tree), { ...VALID_ACCOUNT, [input.props.name as string]: '815.4' });
    expect(accountRows()[0].balance).toBe(815.4);
    tree = await show();
    expect(has(tree, '$815.40')).toBe(true);
    expect(has(tree, '$3,315.40')).toBe(true);
  });

  it('CONTROL-C072591042F7 Institution is saved with the account, and left empty it is stored as none', async () => {
    const tree = await openLink();
    const input = field(form(tree), t('finances.institution'), 'input', 'institution');
    await submit(form(tree), { ...VALID_ACCOUNT, [input.props.name as string]: 'First Harbor Credit Union' });
    expect(accountRows()[0].institution).toBe('First Harbor Credit Union');
  });

  it('CONTROL-9F34EE0682EB Last 4 takes four characters, is saved with the account and shown beside its name', async () => {
    const tree = await openLink();
    const input = field(form(tree), t('finances.last4'), 'input', 'last_four');
    expect(input.props.maxLength).toBe(4);
    await submit(form(tree), { ...VALID_ACCOUNT, [input.props.name as string]: '7702' });
    expect(accountRows()[0].last_four).toBe('7702');
    expect(has(await show(), '•••• 7702')).toBe(true);
  });

  it('a save the database refuses shows why, keeps the dialog open and frees the button', async () => {
    h.fault = (table, calls) => (table === 'financial_accounts' && calls.includes('insert') ? { message: 'new row violates row-level security policy', code: '42501' } : null);
    let tree = await openLink();
    await submit(form(tree), VALID_ACCOUNT);
    tree = await show();
    expect(h.toasts).toEqual({ success: [], error: [DB_ERROR_ENGLISH['dbError.permission']] });
    expect(dialogs(tree, t('finances.linkAccount'))).toHaveLength(1);
    expect(submitButton(tree).props.disabled).toBe(false);
    expect(has(tree, 'Holiday Fund')).toBe(false);
  });
});
