// components/modules/billing-module.tsx — /dashboard/billing?view=manage, the
// Finances page. A parent or adult sees the household's accounts, transactions,
// budgets, bills and savings goals, adds and removes each through its own
// modal, and (a parent only) picks, cancels or resumes the family's plan.
//
// The REAL BillingModule, PlanManager and SelectedPlanReview, driven with
// tests/helpers/module-harness.tsx the way tests/money-screens-add-up-every-
// row-in-its-period.test.ts drives this module: every read and every direct
// write (accounts, bills) goes to an in-memory database, and the module
// boundaries are the only fakes — the billing server actions, the billing API
// routes (fetch), the router's search params and the subscription hook.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Fetcher = (client: unknown) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const live = vi.hoisted(() => ({
  queries: new Map<string, { fetcher: Fetcher; data: unknown[]; error: string | null; loaded: boolean }>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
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
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The real ErrorState (it carries the Try again button); the other states stubbed.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await vi.importActual<typeof import('@/components/ui/states-client')>('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/badge', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// One value across renders, as the real hooks keep theirs.
const billing = vi.hoisted(() => ({
  search: new URLSearchParams(),
  subscription: {
    subscription: null as Record<string, unknown> | null,
    status: 'ready' as 'ready' | 'loading' | 'unavailable',
    reload: async () => {},
    isCurrentReady: () => true,
  },
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => billing.search }));
vi.mock('@/lib/hooks/use-billing-subscription', () => ({ useBillingSubscription: () => billing.subscription }));
// These two cards read the family's own usage over the network; not this page's controls.
vi.mock('@/components/billing/family-delivered-value', () => ({ FamilyDeliveredValue: () => null }));
vi.mock('@/components/billing/family-value-comparison', () => ({ FamilyValueComparison: () => null }));
vi.mock('@/components/ai/ai-insight', () => ({ AiInsight: () => null }));
const actions = vi.hoisted(() => ({
  deleteBudgetAction: vi.fn(), setBudgetAction: vi.fn(), createTransactionAction: vi.fn(),
  createSavingsGoalAction: vi.fn(), deleteSavingsGoalAction: vi.fn(), deleteTransactionAction: vi.fn(),
  confirmBillScheduleAction: vi.fn(),
}));
vi.mock('@/app/(app)/dashboard/billing/actions', () => actions);

const { BillingModule } = await import('@/components/modules/billing-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const USER = h.app.userId;
let db: ReturnType<typeof createInMemorySupabase>;
let fetchCalls: { url: string; body: unknown }[];
let replies: { status: number; body: unknown }[];

/** Render, run every read the screen registered, and render what came back. */
async function show(): Promise<ReactNode> {
  for (let pass = 0; pass < 6; pass++) {
    render(h.hooks, createElement(BillingModule));
    const pending = [...live.queries.values()].filter((q) => !q.loaded);
    if (!pending.length) break;
    for (const query of pending) {
      const { data, error } = await query.fetcher((await import('./helpers/module-harness')).clientFor(h));
      query.loaded = true;
      query.error = error ? error.message : null;
      query.data = error ? [] : data ?? [];
    }
  }
  return render(h.hooks, createElement(BillingModule));
}

function setRole(role: string) { (h.app as Record<string, unknown>).role = role; }

/** The input or select a labelled Field holds. */
function field(scope: ReactNode, label: string): Node {
  const holder = nodes(scope).find((n) => n.type === 'label' && Array.isArray(n.props.children) && (n.props.children as unknown[])[0] === label);
  if (!holder) throw new Error(`no field labelled ${label}`);
  const control = nodes(holder.props.children as ReactNode).find((n) => n.type === 'input' || n.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}

/** Type into (or pick in) a field of the open form, then render the result. */
async function fill(label: string, value: string): Promise<ReactNode> {
  change(field(form(await show()), label), value);
  return show();
}

/** The one button named `name` in the innermost block that shows `rowText`. */
function rowButton(tree: ReactNode, rowText: string, name: string): Node {
  const rows = nodes(tree).filter((n) => n.type === 'div' && text(n).includes(rowText) && allByName(n, name, 'button').length === 1);
  if (!rows.length) throw new Error(`no row showing ${rowText} with a ${name} button`);
  return byName(rows[rows.length - 1], name, 'button');
}

const dialog = (tree: ReactNode, title: string) => nodes(tree).filter((n) => n.props.role === 'dialog' && n.props['aria-label'] === title);
const submitButton = (tree: ReactNode) => {
  const found = nodes(form(tree)).find((n) => n.type === 'button' && n.props.type === 'submit');
  if (!found) throw new Error('the open form has no submit button');
  return found;
};
const activeTab = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'button' && String(n.props.className).includes('tab-item-active')).map(text);

async function openTab(tab: string): Promise<ReactNode> {
  await click(byName(await show(), t(`billingModule.tab.${tab}`), 'button'));
  return show();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function seedHousehold() {
  db.seed('financial_accounts', [{ id: 'acct-1', family_id: FAMILY, name: 'Everyday Checking', type: 'checking', institution: 'Ally', last_four: '4823', balance: 2000, currency: 'USD', created_by: USER }]);
  db.seed('transactions', [{ id: 'tx-1', family_id: FAMILY, name: 'Corner shop', merchant: null, amount: 50, category: 'Groceries', date: '2026-10-05', type: 'expense', status: 'posted', member_id: null, account_id: null, notes: null, created_by: USER }]);
  db.seed('budgets', [{ id: 'bud-1', family_id: FAMILY, category: 'Groceries', amount: 300, period: 'monthly', created_by: USER, created_at: '2026-01-01T00:00:00Z' }]);
  db.seed('bills', [{
    id: 'bill-1', family_id: FAMILY, name: 'Water bill', amount: 80, due_date: '2026-10-20', status: 'upcoming',
    is_recurring: false, recurrence: null, due_day: null, category: 'Utilities', autopay: false, created_by: USER,
    created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z',
  }]);
  db.seed('savings_goals', [{ id: 'goal-1', family_id: FAMILY, name: 'Beach trip', target_amount: 5000, current_amount: 1000, target_date: null, emoji: '🏖️', created_by: USER }]);
}

const PAID = { plan: 'basic_annual', status: 'active', provider_ref: 'sub_1', cancel_at_period_end: false, current_period_end: '2026-11-13T00:00:00Z' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
  resetHookSlots(h.hooks);
  live.queries.clear();
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  setRole('parent');
  h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'UTC' };
  billing.search = new URLSearchParams();
  billing.subscription.subscription = null;
  billing.subscription.status = 'ready';
  billing.subscription.reload = vi.fn(async () => {});
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue({ ok: true });
  fetchCalls = [];
  replies = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
    fetchCalls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined });
    const reply = replies.shift() ?? { status: 200, body: {} };
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'Content-Type': 'application/json' } });
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the plan card', () => {
  it('CONTROL-9A89563084C4 CONTROL-DC8023D43954 the Monthly and Yearly toggle switches the prices shown and the plan a Choose button buys', async () => {
    let tree = await show();
    const chooseBasic = t('billingModule.change.choose', { plan: t('billingModule.plan.basic.name') });
    // Yearly is the default: the save badge and the per-year line show.
    expect(has(tree, t('billing.saveUpTo'))).toBe(true);
    expect(has(tree, t('billing.billedMonthly'))).toBe(false);

    await click(byName(tree, t('billing.monthly'), 'button'));
    tree = await show();
    expect(has(tree, t('billing.billedMonthly'))).toBe(true);
    expect(has(tree, t('billing.saveUpTo'))).toBe(false);
    await click(byName(tree, chooseBasic, 'button'));
    expect(fetchCalls).toEqual([{ url: '/api/billing/change-plan', body: { plan: 'basic_monthly' } }]);

    await click(byName(await show(), t('billing.yearly'), 'button'));
    tree = await show();
    expect(has(tree, t('billing.saveUpTo'))).toBe(true);
    expect(has(tree, t('billing.billedMonthly'))).toBe(false);
    await click(byName(tree, chooseBasic, 'button'));
    expect(fetchCalls[1]).toEqual({ url: '/api/billing/change-plan', body: { plan: 'basic_annual' } });
  });

  it('CONTROL-3EEDCE9496CF CONTROL-9941D3D82CA2 a tier button posts its plan to change-plan, confirms it and re-reads the subscription; the current plan is named and disabled', async () => {
    billing.subscription.subscription = { ...PAID };
    let tree = await show();
    const current = byName(tree, t('billingModule.change.current'), 'button');
    expect(current.props.disabled).toBe(true);
    const upgrade = byName(tree, t('billingModule.change.upgrade'), 'button');
    expect(upgrade.props.disabled).toBe(false);

    replies.push({ status: 200, body: { changed: true } });
    await click(upgrade);
    expect(fetchCalls).toEqual([{ url: '/api/billing/change-plan', body: { plan: 'plus_annual' } }]);
    expect(h.toasts.success).toEqual([t('billingModule.planUpdatedYourNextInvoice')]);
    expect(billing.subscription.reload).toHaveBeenCalledTimes(1);

    // A refusal is shown, in the route's words, and nothing is re-read.
    replies.push({ status: 402, body: { error: 'Card declined' } });
    tree = await show();
    await click(byName(tree, t('billingModule.change.upgrade'), 'button'));
    expect(h.toasts.error).toEqual(['Card declined']);
    expect(billing.subscription.reload).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-9941D3D82CA2 only a parent is offered the plan picker and the subscription controls; an adult is told to ask', async () => {
    billing.subscription.subscription = { ...PAID };
    setRole('adult');
    const tree = await show();
    expect(allByName(tree, t('billingModule.change.upgrade'), 'button')).toHaveLength(0);
    expect(allByName(tree, t('billing.paymentAmpInvoices'), 'button')).toHaveLength(0);
    expect(allByName(tree, t('billing.cancelAmpDowngradeToFree'), 'button')).toHaveLength(0);
    expect(has(tree, t('billing.contactYourFamilyAdminToManage'))).toBe(true);
  });

  it('CONTROL-A3A4DC5EAC9B Payment & invoices opens the billing portal, and says so when it cannot', async () => {
    billing.subscription.subscription = { ...PAID };
    const tree = await show();
    const portal = byName(tree, t('billing.paymentAmpInvoices'), 'button');
    expect(portal.props.disabled).toBe(false);

    replies.push({ status: 400, body: { error: 'No billing account yet.' } });
    await click(portal);
    expect(fetchCalls).toEqual([{ url: '/api/billing/portal', body: undefined }]);
    expect(h.toasts.error).toEqual(['No billing account yet.']);

    replies.push({ status: 500, body: {} });
    await click(portal);
    expect(h.toasts.error[1]).toBe(t('billingModule.portalUnavailable'));

    const location = { href: '/dashboard/billing?view=manage' };
    vi.stubGlobal('window', { location });
    replies.push({ status: 200, body: { url: 'https://billing.stripe.invalid/session' } });
    await click(portal);
    expect(location.href).toBe('https://billing.stripe.invalid/session');
    expect(h.toasts.error).toHaveLength(2);
  });

  it('CONTROL-118B90E147D7 Resume plan undoes a scheduled cancel and re-reads the subscription', async () => {
    billing.subscription.subscription = { ...PAID, cancel_at_period_end: true };
    const tree = await show();
    expect(allByName(tree, t('billing.cancelAmpDowngradeToFree'), 'button')).toHaveLength(0);
    const resume = byName(tree, t('billing.resumePlan'), 'button');
    expect(resume.props.disabled).toBe(false);

    await click(resume);
    expect(fetchCalls).toEqual([{ url: '/api/billing/cancel', body: { resume: true } }]);
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.error).toEqual([]);
    expect(billing.subscription.reload).toHaveBeenCalledTimes(1);

    replies.push({ status: 403, body: { error: 'Only a parent can change the plan.' } });
    await click(byName(await show(), t('billing.resumePlan'), 'button'));
    expect(h.toasts.error).toEqual(['Only a parent can change the plan.']);
  });

  it('CONTROL-A087FEE3A07A Cancel & downgrade to Free schedules the cancel for a paying family', async () => {
    billing.subscription.subscription = { ...PAID };
    const tree = await show();
    expect(allByName(tree, t('billing.resumePlan'), 'button')).toHaveLength(0);
    const cancel = byName(tree, t('billing.cancelAmpDowngradeToFree'), 'button');
    expect(cancel.props.disabled).toBe(false);

    await click(cancel);
    expect(fetchCalls).toEqual([{ url: '/api/billing/cancel', body: { resume: false } }]);
    expect(h.toasts.success).toHaveLength(1);
    expect(billing.subscription.reload).toHaveBeenCalledTimes(1);

    // A free family has nothing to cancel.
    billing.subscription.subscription = null;
    resetHookSlots(h.hooks);
    expect(allByName(await show(), t('billing.cancelAmpDowngradeToFree'), 'button')).toHaveLength(0);
  });

  it('CONTROL-1F4D5BC5A7C3 a failed subscription read says so, and Try again re-reads it', async () => {
    billing.subscription.status = 'unavailable';
    const tree = await show();
    expect(has(tree, t('changePlan.subscriptionStatusIsTemporarilyUnavailable'))).toBe(true);
    expect(allByName(tree, t('billingModule.change.choose', { plan: t('billingModule.plan.basic.name') }), 'button')).toHaveLength(0);
    await click(byName(tree, t('states.tryAgain'), 'button'));
    expect(billing.subscription.reload).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-1986DD0AC3A1 a plan chosen on the pricing page is reviewed, and only its Confirm button pays for it', async () => {
    billing.search = new URLSearchParams('reviewPlan=plus_monthly');
    const tree = await show();
    // The review replaces the picker, so no other button buys a plan.
    expect(allByName(tree, t('billingModule.change.choose', { plan: t('billingModule.plan.basic.name') }), 'button')).toHaveLength(0);
    expect(fetchCalls).toEqual([]);

    replies.push({ status: 200, body: { changed: true, providerRef: 'sub_new' } });
    await click(byName(tree, t('billingReview.confirm'), 'button'));
    expect(fetchCalls).toEqual([{ url: '/api/billing/change-plan', body: { plan: 'plus_monthly', expectedUserId: USER, expectedFamilyId: FAMILY } }]);
    expect(h.toasts.success).toEqual([t('billingReview.changeConfirmed')]);
    expect(billing.subscription.reload).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-C309D50062BA an unreadable plan choice says so and links back to pricing', async () => {
    billing.search = new URLSearchParams('reviewPlan=gold_forever');
    const tree = await show();
    const notice = nodes(tree).find((n) => n.props.role === 'status');
    expect(notice && text(notice)).toContain(t('billingReview.invalid'));
    const link = byName(tree, t('billingReview.chooseAgain'), 'a');
    expect(link.props.href).toBe('/pricing');
    expect(allByName(tree, t('billingReview.confirm'), 'button')).toHaveLength(0);
  });
});

describe('who sees the household money', () => {
  it('a teen sees the plan card and none of the money controls', async () => {
    seedHousehold();
    setRole('teen');
    const tree = await show();
    expect(has(tree, t('billing.bubalySubscription'))).toBe(true);
    expect(has(tree, 'Everyday Checking')).toBe(false);
    expect(allByName(tree, t('billing.addTransaction'), 'button')).toHaveLength(0);
    expect(allByName(tree, t('billingModule.tab.bills'), 'button')).toHaveLength(0);
    expect(allByName(tree, t('a11y.delete'), 'button')).toHaveLength(0);
  });
});

describe('the page and its tabs', () => {
  it('CONTROL-00AF9D98BD0C a failed read shows its error, and Try again re-reads every list', async () => {
    seedHousehold();
    h.fault = (table, calls) => (table === 'savings_goals' && calls.includes('select') ? { message: 'savings goals could not be read' } : null);
    let tree = await show();
    expect(has(tree, 'savings goals could not be read')).toBe(true);
    expect(has(tree, 'Everyday Checking')).toBe(false);

    h.fault = null;
    await click(byName(tree, t('states.tryAgain'), 'button'));
    tree = await show();
    expect(has(tree, 'savings goals could not be read')).toBe(false);
    expect(has(tree, 'Beach trip')).toBe(true);
    expect(has(tree, 'Everyday Checking')).toBe(true);
  });

  it('CONTROL-3F8B0C00346C each tab button opens its tab', async () => {
    seedHousehold();
    const tabs: [string, string][] = [
      ['transactions', t('billing.allTransactions')], ['budgets', t('billing.budgets')], ['bills', t('billing.bills')],
      ['savingsGoals', t('billing.savingsGoals')], ['reports', t('billing.monthlyReport')], ['overview', t('billing.overview')],
    ];
    expect(activeTab(await show())).toEqual([t('billingModule.tab.overview')]);
    for (const [tab, heading] of tabs) {
      const tree = await openTab(tab);
      expect(activeTab(tree)).toEqual([t(`billingModule.tab.${tab}`)]);
      expect(nodes(tree).some((n) => n.type === 'h2' && text(n) === heading)).toBe(true);
    }
  });

  it('CONTROL-0AAF3017D095 CONTROL-DA6F0EEB3902 CONTROL-69E31E186F21 CONTROL-F992EC860890 CONTROL-5C3160C01C9E the overview and sidebar links open the full report, transactions, bills and savings goals tabs', async () => {
    seedHousehold();
    const links: [string, number, string][] = [
      [t('billing.viewFullReport'), 0, 'reports'],
      [t('billing.viewAll'), 0, 'transactions'], // Recent transactions
      [t('billing.viewCalendar'), 0, 'bills'],
      [t('billing.viewFullBreakdown'), 0, 'reports'], // Spending by person
      [t('billing.viewAll'), 1, 'savingsGoals'], // the sidebar's Savings goals
    ];
    for (const [name, index, tab] of links) {
      resetHookSlots(h.hooks);
      const overview = await show();
      expect(activeTab(overview)).toEqual([t('billingModule.tab.overview')]);
      await click(allByName(overview, name, 'button')[index]);
      expect(activeTab(await show())).toEqual([t(`billingModule.tab.${tab}`)]);
    }
  });

  it('CONTROL-F5274435DA2E Set a monthly budget opens the budgets tab when there is no budget', async () => {
    let tree = await show();
    expect(has(tree, t('billing.onTrack'))).toBe(false);
    await click(byName(tree, t('billing.setAMonthlyBudget'), 'button'));
    tree = await show();
    expect(activeTab(tree)).toEqual([t('billingModule.tab.budgets')]);
    expect(has(tree, t('billing.noBudgets'))).toBe(true);
  });
});

describe('accounts', () => {
  it('CONTROL-6C7EB69ACD42 CONTROL-FCC1FC1B5671 CONTROL-9F23E6F916BB CONTROL-D81D32DC69E4 Link Account and Add Account open the account form, and closing it closes it', async () => {
    seedHousehold();
    let tree = await show();
    expect(dialog(tree, t('billing.addAccount'))).toHaveLength(0);
    await click(byName(tree, t('billing.linkAccount'), 'button'));
    tree = await show();
    expect(dialog(tree, t('billing.addAccount'))).toHaveLength(1);
    (dialog(tree, t('billing.addAccount'))[0].props.onClose as () => void)();
    tree = await show();
    expect(dialog(tree, t('billing.addAccount'))).toHaveLength(0);

    // The sidebar's Add Account is the same form.
    await click(byName(tree, t('billing.addAccount'), 'button'));
    expect(dialog(await show(), t('billing.addAccount'))).toHaveLength(1);
  });

  it('CONTROL-9CFAEE583A05 CONTROL-5D25AC77DAB2 CONTROL-80CA8F37E856 CONTROL-9B82C88038E0 CONTROL-D986A4490304 CONTROL-AC4A74229742 CONTROL-50B8BF35CDCF the account form saves the account with every field the family typed and shows it', async () => {
    seedHousehold();
    await click(byName(await show(), t('billing.addAccount'), 'button'));
    await fill(t('billing.accountName'), '  Joint Savings ');
    await fill(t('billing.type'), 'savings');
    await fill(t('billing.institution'), ' Fidelity ');
    // Last 4 keeps digits only, and four of them.
    const tree = await fill(t('billing.last4Digits'), '12ab3456');
    expect(field(form(tree), t('billing.last4Digits')).props.value).toBe('1234');
    await fill(t('billing.currentBalance'), '1500.50');

    const submit = submitButton(await show());
    expect(submit.props.disabled).toBe(false);
    expect(text(submit)).toBe(t('billing.addAccount'));
    const { submit: send } = await import('./helpers/module-harness');
    await send(form(await show()));

    expect(db.table('financial_accounts').find((r) => r.name === 'Joint Savings')).toMatchObject({
      family_id: FAMILY, created_by: USER, type: 'savings', institution: 'Fidelity', last_four: '1234', balance: 1500.5, currency: 'USD',
    });
    expect(h.toasts.success).toEqual([t('billingModule.accountAdded')]);
    const after = await show();
    expect(dialog(after, t('billing.addAccount'))).toHaveLength(0);
    expect(has(after, 'Joint Savings')).toBe(true);
  });

  it('an account the database refuses is reported and the form stays open', async () => {
    await click(byName(await show(), t('billing.addAccount'), 'button'));
    await fill(t('billing.accountName'), 'Card');
    await fill(t('billing.currentBalance'), '10');
    h.fault = (table, calls) => (table === 'financial_accounts' && calls.includes('insert') ? { message: 'permission denied for table financial_accounts', code: '42501' } : null);
    const { submit: send } = await import('./helpers/module-harness');
    await send(form(await show()));
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.success).toEqual([]);
    expect(dialog(await show(), t('billing.addAccount'))).toHaveLength(1);
  });

  it('CONTROL-80BD1324BD0B an account\'s Delete asks first, then removes it from the household', async () => {
    seedHousehold();
    h.confirmAnswer = false;
    await click(rowButton(await show(), 'Everyday Checking', t('a11y.delete')));
    expect(db.table('financial_accounts')).toHaveLength(1);

    h.confirmAnswer = true;
    await click(rowButton(await show(), 'Everyday Checking', t('a11y.delete')));
    expect(db.table('financial_accounts')).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('billingModule.accountRemoved')]);
    expect(has(await show(), 'Everyday Checking')).toBe(false);
  });
});

describe('transactions', () => {
  it('CONTROL-229762A5B1E6 CONTROL-6DCA69D7CDB2 CONTROL-23A5E82017DB CONTROL-40DC5E9DD35B CONTROL-CED9F1364B1F every Add Transaction button opens the transaction form, and closing it closes it', async () => {
    let tree = await openTab('transactions');
    // Empty: the header's Add Transaction, the tab's own Add and the empty state's.
    const opens = [
      ...allByName(tree, t('billing.addTransaction'), 'button'),
      byName(tree, 'Add', 'button'),
    ];
    expect(opens).toHaveLength(3);
    for (const index of [0, 1, 2]) {
      tree = await show();
      const buttons = [...allByName(tree, t('billing.addTransaction'), 'button'), byName(tree, 'Add', 'button')];
      await click(buttons[index]);
      tree = await show();
      expect(dialog(tree, t('billing.addTransaction'))).toHaveLength(1);
      (dialog(tree, t('billing.addTransaction'))[0].props.onClose as () => void)();
      expect(dialog(await show(), t('billing.addTransaction'))).toHaveLength(0);
    }
  });

  it('CONTROL-27D6D3F33A4E CONTROL-3DDAB8395776 CONTROL-7937A8155A19 CONTROL-1EE2AEFF4A5F CONTROL-D2207A99107C CONTROL-0A87F07FAA59 CONTROL-86619C0D1140 CONTROL-18BC73BEC7D7 the transaction form sends name, unsigned amount, type, category, date and account to the server action', async () => {
    seedHousehold();
    await click(byName(await show(), t('billing.addTransaction'), 'button'));
    // The family's today is the default date.
    expect(field(form(await show()), t('billing.date')).props.value).toBe('2026-10-13');
    await fill(t('billing.name'), ' Paycheck ');
    await fill(t('billing.amount'), '2500');
    await fill(t('billing.type'), 'income');
    await fill(t('billing.category'), 'Education');
    await fill(t('billing.date'), '2026-10-12');
    await fill(t('billing.account'), 'acct-1');

    const pending = deferred<{ ok: true }>();
    actions.createTransactionAction.mockReturnValueOnce(pending.promise);
    const sent = (form(await show()).props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
    // While it saves, the submit button is busy.
    const busy = submitButton(await show());
    expect(busy.props['data-loading']).toBe(true);
    expect(busy.props.disabled).toBe(true);
    pending.resolve({ ok: true });
    await sent;
    await settle();

    expect(actions.createTransactionAction).toHaveBeenCalledWith({
      name: 'Paycheck', amount: 2500, category: 'Education', date: '2026-10-12', type: 'income', accountId: 'acct-1', notes: null,
    });
    expect(h.toasts.success).toEqual([t('billingModule.transactionAdded')]);
    expect(dialog(await show(), t('billing.addTransaction'))).toHaveLength(0);
  });

  it('a refused transaction is reported in the server\'s words and the form stays open', async () => {
    actions.createTransactionAction.mockResolvedValueOnce({ ok: false, error: 'Amounts must be positive.' });
    await click(byName(await show(), t('billing.addTransaction'), 'button'));
    await fill(t('billing.name'), 'Lunch');
    await fill(t('billing.amount'), '12');
    const { submit: send } = await import('./helpers/module-harness');
    await send(form(await show()));
    expect(h.toasts.error).toEqual(['Amounts must be positive.']);
    expect(dialog(await show(), t('billing.addTransaction'))).toHaveLength(1);
  });

  it('CONTROL-6CF148A5A567 a transaction\'s Delete asks first, removes it through the server action and reports a lost request', async () => {
    seedHousehold();
    h.confirmAnswer = false;
    await click(rowButton(await openTab('transactions'), 'Corner shop', t('a11y.delete')));
    expect(actions.deleteTransactionAction).not.toHaveBeenCalled();

    h.confirmAnswer = true;
    await click(rowButton(await show(), 'Corner shop', t('a11y.delete')));
    expect(actions.deleteTransactionAction).toHaveBeenCalledWith('tx-1');
    expect(h.toasts.success).toEqual([t('billingModule.transactionRemoved')]);

    actions.deleteTransactionAction.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(rowButton(await show(), 'Corner shop', t('a11y.delete')));
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.success).toHaveLength(1);
  });
});

describe('budgets', () => {
  it('CONTROL-927EA1F838F9 CONTROL-3BE17F5DCAB0 CONTROL-149E14090D5D CONTROL-A6DD0C70F963 both Add Budget buttons open the budget form, and closing it closes it', async () => {
    let tree = await openTab('budgets');
    expect(allByName(tree, t('billing.addBudget'), 'button')).toHaveLength(2);
    for (const index of [0, 1]) {
      await click(allByName(await show(), t('billing.addBudget'), 'button')[index]);
      tree = await show();
      expect(dialog(tree, t('billing.addBudget'))).toHaveLength(1);
      (dialog(tree, t('billing.addBudget'))[0].props.onClose as () => void)();
      expect(dialog(await show(), t('billing.addBudget'))).toHaveLength(0);
    }
  });

  it('CONTROL-C89CE736EB3D CONTROL-C61EB46279A4 CONTROL-1F1F653663DB CONTROL-D9506AB25B86 CONTROL-65B8F3104283 the budget form sets the chosen category, amount and period', async () => {
    await openTab('budgets');
    await click(allByName(await show(), t('billing.addBudget'), 'button')[0]);
    await fill(t('billing.category'), 'Dining');
    await fill(t('billing.budgetAmount'), '250');
    await fill(t('billing.period'), 'weekly');

    const pending = deferred<{ ok: true }>();
    actions.setBudgetAction.mockReturnValueOnce(pending.promise);
    const sent = (form(await show()).props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
    expect(submitButton(await show()).props.disabled).toBe(true);
    pending.resolve({ ok: true });
    await sent;
    await settle();

    expect(actions.setBudgetAction).toHaveBeenCalledWith('Dining', 250, 'weekly');
    expect(h.toasts.success).toEqual([t('billingModule.budgetAdded')]);
    expect(dialog(await show(), t('billing.addBudget'))).toHaveLength(0);

    actions.setBudgetAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent or adult can set a budget.' });
    await click(allByName(await show(), t('billing.addBudget'), 'button')[0]);
    await fill(t('billing.budgetAmount'), '10');
    const { submit: send } = await import('./helpers/module-harness');
    await send(form(await show()));
    expect(h.toasts.error).toEqual(['Only a parent or adult can set a budget.']);
    expect(dialog(await show(), t('billing.addBudget'))).toHaveLength(1);
  });

  it('CONTROL-B9A8D5723481 a budget\'s Delete asks first and removes it through the server action', async () => {
    seedHousehold();
    h.confirmAnswer = false;
    await click(rowButton(await openTab('budgets'), '$50.00 / $300.00', t('a11y.delete')));
    expect(actions.deleteBudgetAction).not.toHaveBeenCalled();
    h.confirmAnswer = true;
    actions.deleteBudgetAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent or adult can remove a budget.' });
    const groceries = rowButton(await show(), '$50.00 / $300.00', t('a11y.delete'));
    await click(groceries);
    expect(actions.deleteBudgetAction).toHaveBeenCalledWith('bud-1');
    expect(h.toasts.error).toEqual(['Only a parent or adult can remove a budget.']);
    await click(rowButton(await show(), '$50.00 / $300.00', t('a11y.delete')));
    expect(h.toasts.success).toEqual([t('billingModule.budgetRemoved')]);
  });
});

describe('bills', () => {
  it('CONTROL-7A84B3F70B5D CONTROL-FFB3AA248A2B CONTROL-27BDDE5226FE CONTROL-094C5C8B91F0 both Add Bill buttons open the bill form for a parent or adult, and closing it closes it', async () => {
    setRole('adult');
    let tree = await openTab('bills');
    expect(allByName(tree, t('billing.addBill'), 'button')).toHaveLength(2);
    for (const index of [0, 1]) {
      await click(allByName(await show(), t('billing.addBill'), 'button')[index]);
      tree = await show();
      expect(dialog(tree, t('billing.addBill'))).toHaveLength(1);
      (dialog(tree, t('billing.addBill'))[0].props.onClose as () => void)();
      expect(dialog(await show(), t('billing.addBill'))).toHaveLength(0);
    }
  });

  it('CONTROL-A6B82EB2E52D CONTROL-B6B31CE0A7D9 CONTROL-8E2DC6A3B7F9 CONTROL-49C18E1DA2C4 CONTROL-D18E93DDC3A0 CONTROL-8B49987D7E50 CONTROL-0BC15F716F26 CONTROL-BEC9CD8126A7 CONTROL-7B755492449E the bill form saves a recurring bill with its cadence and day of month', async () => {
    await openTab('bills');
    await click(allByName(await show(), t('billing.addBill'), 'button')[0]);
    await fill(t('billing.billName'), ' Internet ');
    await fill(t('billing.amount'), '60');
    await fill(t('billing.dueDate'), '2026-10-31');
    await fill(t('billing.category'), 'Utilities');
    let tree = await show();
    // Recurrence and day of month show only for a recurring bill.
    expect(() => field(form(tree), t('billing.recurrence'))).toThrow();
    const box = nodes(form(tree)).find((n) => n.type === 'input' && n.props.id === 'recurring');
    const label = nodes(form(tree)).find((n) => n.type === 'label' && n.props.htmlFor === 'recurring');
    expect(box?.props.type).toBe('checkbox');
    expect(label && text(label)).toBe(t('billing.recurring'));
    (box!.props.onChange as (e: unknown) => void)({ target: { checked: true } });
    tree = await show();
    expect(field(form(tree), t('billing.recurrence')).props.value).toBe('monthly');
    expect(field(form(tree), t('bills.dayOfMonth')).props.value).toBe('31');
    await fill(t('billing.recurrence'), 'quarterly');
    tree = await fill(t('bills.dayOfMonth'), '15');
    // Picking the day moves the due date onto it.
    expect(field(form(tree), t('billing.dueDate')).props.value).toBe('2026-10-15');
    expect(text(submitButton(tree))).toBe(t('billing.addBill'));

    const { submit: send } = await import('./helpers/module-harness');
    await send(form(await show()));
    expect(db.table('bills')).toHaveLength(1);
    expect(db.table('bills')[0]).toMatchObject({
      family_id: FAMILY, created_by: USER, name: 'Internet', amount: 60, due_date: '2026-10-15',
      is_recurring: true, recurrence: 'quarterly', due_day: 15, status: 'upcoming', category: 'Utilities',
    });
    expect(h.toasts.success).toEqual([t('billingModule.billAdded')]);
    tree = await show();
    expect(dialog(tree, t('billing.addBill'))).toHaveLength(0);
    expect(has(tree, 'Internet')).toBe(true);
  });

  it('a one-off bill is saved without a cadence, and a refused insert is reported with the form left open', async () => {
    await openTab('bills');
    await click(allByName(await show(), t('billing.addBill'), 'button')[0]);
    await fill(t('billing.billName'), 'Car repair');
    await fill(t('billing.amount'), '420');
    await fill(t('billing.dueDate'), '2026-10-28');
    h.fault = (table, calls) => (table === 'bills' && calls.includes('insert') ? { message: 'permission denied for table bills', code: '42501' } : null);
    const { submit: send } = await import('./helpers/module-harness');
    await send(form(await show()));
    expect(h.toasts.error).toHaveLength(1);
    expect(dialog(await show(), t('billing.addBill'))).toHaveLength(1);

    h.fault = null;
    await send(form(await show()));
    expect(db.table('bills')[0]).toMatchObject({ name: 'Car repair', amount: 420, due_date: '2026-10-28', is_recurring: false, recurrence: null });
    expect(db.table('bills')[0]).not.toHaveProperty('due_day');
  });

  it('CONTROL-B504B813CC70 Mark paid marks a one-off bill paid in the database', async () => {
    seedHousehold();
    const tree = await openTab('bills');
    const markPaid = nodes(tree).filter((n) => n.type === 'button' && n.props.title === t('billing.markPaid'));
    expect(markPaid).toHaveLength(1);
    await click(markPaid[0]);
    expect(db.table('bills')[0]).toMatchObject({ id: 'bill-1', status: 'paid' });
    expect(h.toasts.success).toEqual([t('billingModule.billMarkedAsPaid')]);
    expect(nodes(await show()).filter((n) => n.type === 'button' && n.props.title === t('billing.markPaid'))).toHaveLength(0);
  });

  it('CONTROL-E24541AF78D6 a bill\'s Delete asks first, then removes it', async () => {
    seedHousehold();
    h.confirmAnswer = false;
    await click(rowButton(await openTab('bills'), 'Water bill', t('a11y.delete')));
    expect(db.table('bills')).toHaveLength(1);
    h.confirmAnswer = true;
    await click(rowButton(await show(), 'Water bill', t('a11y.delete')));
    expect(db.table('bills')).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('billingModule.billRemoved')]);
    expect(has(await show(), 'Water bill')).toBe(false);
  });
});

describe('savings goals', () => {
  it('CONTROL-1DF9F1D8ECA9 CONTROL-4D075E920602 CONTROL-5F5EAC1D5277 CONTROL-535E53F2E4E7 CONTROL-631AE440E484 every Add Goal button opens the goal form, and closing it closes it', async () => {
    let tree = await openTab('savingsGoals');
    // The tab's header, its empty state and the sidebar's empty state.
    expect(allByName(tree, t('billing.addGoal'), 'button')).toHaveLength(3);
    for (const index of [0, 1, 2]) {
      await click(allByName(await show(), t('billing.addGoal'), 'button')[index]);
      tree = await show();
      expect(dialog(tree, t('billing.addSavingsGoal'))).toHaveLength(1);
      (dialog(tree, t('billing.addSavingsGoal'))[0].props.onClose as () => void)();
      expect(dialog(await show(), t('billing.addSavingsGoal'))).toHaveLength(0);
    }
  });

  it('CONTROL-38BECCEF0414 CONTROL-1A7E3442B4A9 CONTROL-9C9B8650696A CONTROL-C70953EABB2B CONTROL-43AE65B30D18 CONTROL-0158F5A24D4E CONTROL-4DABC031AB39 the goal form sends name, emoji, target, saved so far and target date to the server action', async () => {
    await openTab('savingsGoals');
    await click(allByName(await show(), t('billing.addGoal'), 'button')[0]);
    expect(field(form(await show()), t('billing.emoji')).props.value).toBe('🎯');
    await fill(t('billing.goalName'), ' New bike ');
    await fill(t('billing.emoji'), '🚲');
    await fill(t('billing.targetAmount'), '800');
    await fill(t('billing.savedSoFar'), '120');
    await fill(t('billing.targetDate'), '2027-03-01');

    const pending = deferred<{ ok: true }>();
    actions.createSavingsGoalAction.mockReturnValueOnce(pending.promise);
    const sent = (form(await show()).props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
    const busy = submitButton(await show());
    expect(text(busy)).toBe(t('billing.addGoal'));
    expect(busy.props.disabled).toBe(true);
    pending.resolve({ ok: true });
    await sent;
    await settle();

    expect(actions.createSavingsGoalAction).toHaveBeenCalledWith({
      name: 'New bike', targetAmount: 800, currentAmount: 120, targetDate: '2027-03-01', emoji: '🚲',
    });
    expect(h.toasts.success).toEqual([t('billingModule.savingsGoalAdded')]);
    expect(dialog(await show(), t('billing.addSavingsGoal'))).toHaveLength(0);

    actions.createSavingsGoalAction.mockResolvedValueOnce({ ok: false, error: 'Target must be positive.' });
    await click(allByName(await show(), t('billing.addGoal'), 'button')[0]);
    await fill(t('billing.goalName'), 'Oops');
    await fill(t('billing.targetAmount'), '1');
    const { submit: send } = await import('./helpers/module-harness');
    await send(form(await show()));
    expect(h.toasts.error).toEqual(['Target must be positive.']);
    expect(dialog(await show(), t('billing.addSavingsGoal'))).toHaveLength(1);
  });

  it('CONTROL-5FC9DC614D3B a goal\'s Delete asks first and removes it through the server action', async () => {
    seedHousehold();
    h.confirmAnswer = false;
    await click(rowButton(await openTab('savingsGoals'), 'Beach trip', t('a11y.delete')));
    expect(actions.deleteSavingsGoalAction).not.toHaveBeenCalled();
    h.confirmAnswer = true;
    await click(rowButton(await show(), 'Beach trip', t('a11y.delete')));
    expect(actions.deleteSavingsGoalAction).toHaveBeenCalledWith('goal-1');
    expect(h.toasts.success).toEqual([t('billingModule.goalRemoved')]);
  });
});
