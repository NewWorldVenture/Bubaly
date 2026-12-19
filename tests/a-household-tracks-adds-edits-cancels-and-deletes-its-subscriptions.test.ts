// components/modules/subscriptions-module.tsx — Subscription Tracking. A parent
// or adult keeps the household's recurring charges (subscriptions_tracked):
// adds one by hand or from a recurring-expense candidate, edits it, re-prices
// it from a recorded charge, marks it used, cancels or reactivates it, and
// deletes it. Every control on the screen and in its dialog is driven here the
// way a user would: click, type, pick, submit; and the outcome is read back
// from the database, the screen and the toasts.
//
// The REAL SubscriptionsModule (with its real candidate review, price-history
// review and savings card), rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, the network (`fetch`), the browser's
// confirm dialog, app context, toast, the locale provider and the UI
// primitives (plain host elements).
//
// `subscriptions_tracked` is not in the realtime publication
// (lib/realtime/published-tables.ts), so nothing but the module's own re-read
// can put a write on screen; the harness models exactly that.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { REALTIME_TABLES } from '@/lib/realtime/published-tables';
import { describeDbError } from '@/lib/supabase/errors';
import { detectSubscriptionCandidates, subscriptionCandidateDraft, type RecordedExpense, type SubscriptionCandidateResponse, type SubscriptionReviewContext } from '@/lib/finance/subscription-candidates';
import { reviewSubscriptionPriceHistory, type SubscriptionPriceHistoryResponse } from '@/lib/finance/subscription-price-history';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The harness dialog, carrying the description the user reads under the title.
vi.mock('@/components/ui/modal', async () => {
  const { createElement: el } = await import('react');
  return {
    Modal: ({ title, description, onClose, children }: { title?: string; description?: string; onClose?: () => void; children?: ReactNode }) =>
      el('div', { role: 'dialog', 'aria-label': title, 'aria-description': description, onClose }, children),
  };
});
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

const { SubscriptionsModule } = await import('@/components/modules/subscriptions-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TABLE = 'subscriptions_tracked';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

const NETFLIX = { id: 'sub-netflix', family_id: FAMILY, created_by: 'user-1', name: 'Netflix', cost_cents: 1599, cadence: 'monthly', category: 'Streaming', status: 'active', next_charge: null, last_used: null, note: null };
const GYM = { id: 'sub-gym', family_id: FAMILY, created_by: 'user-1', name: 'Gym', cost_cents: 30000, cadence: 'yearly', category: 'Fitness', status: 'paused', next_charge: '2027-01-05', last_used: '2026-09-30', note: 'Family plan' };
const OLD_PAPER = { id: 'sub-paper', family_id: FAMILY, created_by: 'user-1', name: 'Old Paper', cost_cents: 900, cadence: 'monthly', category: 'News', status: 'canceled', next_charge: null, last_used: null, note: null };
const MEDIA = { id: '10000000-0000-4000-8000-000000000001', family_id: FAMILY, created_by: 'user-1', name: 'Example Media', cost_cents: 1500, cadence: 'monthly', category: 'Music', status: 'trial', next_charge: '2026-11-15', last_used: '2026-10-01', note: 'Keep this note' };

const CONTEXT: SubscriptionReviewContext = { familyId: FAMILY, userId: 'user-1', memberId: 'member-1', role: 'parent', active: true };

let db: ReturnType<typeof createInMemorySupabase>;
let confirmSpy: ReturnType<typeof vi.fn<(question: string) => boolean>>;
let fetchSpy: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<{ ok: boolean; json: () => Promise<unknown> }>>>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 10:30 at Greenwich: the 12th in UTC, Los Angeles and Tokyo — the 13th on Kiritimati.
  vi.setSystemTime(new Date('2026-10-12T10:30:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.app.selfMember = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
  h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'UTC' };
  confirmSpy = vi.fn<(question: string) => boolean>(() => true);
  vi.stubGlobal('confirm', confirmSpy);
  fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<{ ok: boolean; json: () => Promise<unknown> }>>(async (url) => { throw new Error(`unexpected fetch ${url}`); });
  vi.stubGlobal('fetch', fetchSpy);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => { await settle(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(SubscriptionsModule));
const stored = (id: string) => db.table(TABLE).find((row) => row.id === id);
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map((node) => text(node));
const writes = () => h.calls.filter((call) => call.table === TABLE && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const onWrite = (kind: 'insert' | 'update' | 'delete', answer: () => typeof fail | null) => {
  h.fault = (table, calls) => (table === TABLE && calls.includes(kind) ? answer() : null);
};

/** One subscription's row on the list. */
function row(tree: ReactNode, id: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div' && node.key === id);
  if (!found) throw new Error(`no row for ${id}`);
  return found;
}
const markUsedButtons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && node.props.title === t('subscriptions.markUsedToday'));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);

function openForm(tree: ReactNode): Node {
  const forms = nodes(tree).filter((node) => node.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
}
const submitButton = (tree: ReactNode) => {
  const buttons = nodes(openForm(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
};
/** Press the form's submit button: the browser fires the form's own submit. */
async function pressSubmit(tree: ReactNode) {
  expect(submitButton(tree).props.disabled).toBe(false);
  const event = { preventDefault: vi.fn(), currentTarget: {} };
  await (openForm(tree).props.onSubmit as (e: unknown) => unknown)(event);
  await settle();
  // Without it the browser would navigate away with the form.
  expect(event.preventDefault).toHaveBeenCalledTimes(1);
}

async function openAdd(): Promise<ReactNode> {
  await click(byName(screen(), t('subscriptions.addSubscription'), 'button'));
  return screen();
}
/** Type into (or pick from) one labelled field of the open form, and return the screen showing it. */
function fill(tree: ReactNode, label: string, value: string): ReactNode {
  change(field(tree, label), value);
  const next = screen();
  expect(field(next, label).props.value).toBe(value);
  return next;
}
/** Open Add, name the subscription, set one more field, press Add; return the saved row. */
async function addWith(label: string, value: string) {
  let tree: ReactNode = await openAdd();
  tree = fill(tree, t('subscriptions.name'), 'Hulu');
  tree = fill(tree, label, value);
  await pressSubmit(tree);
  expect(h.toasts.error).toEqual([]);
  const saved = db.table(TABLE).filter((r) => r.name === 'Hulu');
  expect(saved).toHaveLength(1);
  return saved[0];
}

// ── recorded expenses, as /api/subscriptions/candidates answers ──────────────
const monthly = (name: string, amount: number, prefix: string): RecordedExpense[] => ['2026-06-15', '2026-07-15', '2026-08-15'].map((date, i) => ({
  id: `${prefix}-${i}`, name, amount, type: 'expense', date, category: null, accountId: 'account-a', memberId: 'member-1', currency: 'USD',
}));
const WINDOW = { from: '2024-07-01', to: '2026-09-06' };
const CANDIDATES = detectSubscriptionCandidates(
  [...monthly('Netflix', 15.99, 'nfx'), ...monthly('Cloud Box', 9.99, 'box'), ...monthly('News Daily', 4.5, 'news')], [], WINDOW,
);
const candidateReply = (over: Partial<SubscriptionCandidateResponse> = {}): SubscriptionCandidateResponse => ({
  familyId: FAMILY, context: CONTEXT, candidates: CANDIDATES, window: WINDOW, recordsRead: 9, limited: false, unsupportedCurrencyRecords: 0, ...over,
});
const answer = (body: unknown, ok = true) => ({ ok, json: async () => body });
const findButton = (tree: ReactNode) => {
  const section = nodes(tree).find((node) => node.type === 'section' && node.props['aria-label'] === t('subscriptions.recurringExpenseCandidates'));
  if (!section) throw new Error('no candidate review section');
  const buttons = nodes(section).filter((node) => node.type === 'button' && /candidates|Reviewing/.test(text(node)));
  expect(buttons).toHaveLength(1);
  return buttons[0];
};
/** The disclosure for one candidate: its <details>, by the name in its <summary>. */
function disclosure(tree: ReactNode, name: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'details'
    && nodes(node).some((child) => child.type === 'summary' && text(child).includes(name)));
  expect(found).toHaveLength(1);
  return found[0];
}
async function reviewed(): Promise<ReactNode> {
  fetchSpy.mockResolvedValueOnce(answer(candidateReply()));
  await click(findButton(screen()));
  return screen();
}

describe('subscription tracking', () => {
  it('the fixtures are what the cases below rely on', () => {
    // Three recurring expenses came back from the server; nothing but the module's own re-read can refresh this list.
    expect(CANDIDATES.map((c) => c.name).sort()).toEqual(['Cloud Box', 'Netflix', 'News Daily']);
    expect(REALTIME_TABLES.has(TABLE)).toBe(false);
  });

  it('CONTROL-B09C9902F495 a failed read shows the error with a retry that re-reads the subscriptions', async () => {
    db.seed(TABLE, [NETFLIX, GYM]);
    h.readErrors = { [TABLE]: 'network down' };
    const broken = screen();
    expect(alerts(broken)).toEqual([`${t('subscriptionsModule.couldNotLoadSubscriptionsRefresh')}Try again`]);
    expect(has(broken, 'Netflix')).toBe(false);
    expect(allByName(broken, t('subscriptions.addSubscription'), 'button')).toHaveLength(0);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual([TABLE]);
    const healed = screen();
    expect(alerts(healed)).toEqual([]);
    expect(has(healed, 'Netflix')).toBe(true);
    expect(has(healed, 'Gym')).toBe(true);
  });

  it('CONTROL-E3A589D01503 the Add subscription button opens a blank Add dialog', async () => {
    db.seed(TABLE, [GYM]);
    const closed = screen();
    expect(dialogs(closed)).toHaveLength(0);

    await click(byName(closed, t('subscriptions.addSubscription'), 'button'));

    const tree = screen();
    expect(dialogs(tree).map((d) => d.props['aria-label'])).toEqual([t('dialogTitle.addSubscription')]);
    expect(dialogs(tree)[0].props['aria-description']).toBeUndefined();
    expect(field(tree, t('subscriptions.name')).props.value).toBe('');
    expect(field(tree, t('subscriptions.cost')).props.value).toBe('');
    expect(field(tree, t('subscriptions.billing')).props.value).toBe('monthly');
    expect(field(tree, t('subscriptions.category')).props.value).toBe('Streaming');
    expect(field(tree, t('subscriptions.status')).props.value).toBe('active');
    expect(field(tree, t('subscriptions.nextCharge')).props.value).toBe('');
    expect(field(tree, t('subscriptions.lastUsed')).props.value).toBe('');
    expect(field(tree, t('subscriptions.note')).props.value).toBe('');
    expect(text(submitButton(tree))).toBe('Add');
    expect(writes()).toHaveLength(0);
  });

  describe('a subscription on the list', () => {
    it('CONTROL-3F9C67C5879A the check button records today, on the family\'s calendar, as the last use', async () => {
      h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'Pacific/Kiritimati' };
      h.timeZone = 'Pacific/Kiritimati';
      db.seed(TABLE, [NETFLIX, GYM, OLD_PAPER]);
      const tree = screen();
      expect(text(row(tree, NETFLIX.id))).toContain(t('subscriptionsModule.usage.unknown'));
      // One per subscription that is still running; a canceled one cannot be "used".
      expect(markUsedButtons(tree)).toHaveLength(2);
      expect(markUsedButtons(row(tree, OLD_PAPER.id))).toHaveLength(0);
      const button = markUsedButtons(row(tree, NETFLIX.id));
      expect(button).toHaveLength(1);

      await click(button[0]);

      // It is already the 13th where this family lives.
      expect(stored(NETFLIX.id)).toMatchObject({ last_used: '2026-10-13', status: 'active', cost_cents: 1599 });
      expect(stored(GYM.id)).toMatchObject({ last_used: '2026-09-30' });
      expect(h.toasts).toEqual({ success: [t('subscriptionsModule.markedUsedToday')], error: [] });
      expect(text(row(screen(), NETFLIX.id))).not.toContain(t('subscriptionsModule.usage.unknown'));
      expect(text(row(screen(), NETFLIX.id))).toContain('Oct 13');
    });

    it('CONTROL-3F9C67C5879A a failed or refused mark-used is reported and not toasted as done', async () => {
      db.seed(TABLE, [NETFLIX]);
      onWrite('update', () => fail);
      await click(markUsedButtons(screen())[0]);
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(stored(NETFLIX.id)).toMatchObject({ last_used: null });

      // A write that matched no row (RLS, or the row is gone) is not "done" either.
      h.fault = null;
      const stale = screen();
      db.replace(TABLE, []);
      await click(markUsedButtons(stale)[0]);
      expect(h.toasts).toEqual({ success: [], error: [failed, notSaved] });
    });

    it('CONTROL-35FA055BF685 Cancel marks a running subscription canceled and Reactivate brings a canceled one back', async () => {
      db.seed(TABLE, [NETFLIX, GYM, OLD_PAPER]);
      const tree = screen();
      expect(allByName(row(tree, NETFLIX.id), 'Cancel', 'button')).toHaveLength(1);
      expect(allByName(row(tree, NETFLIX.id), 'Reactivate', 'button')).toHaveLength(0);
      expect(allByName(row(tree, OLD_PAPER.id), 'Reactivate', 'button')).toHaveLength(1);
      expect(allByName(row(tree, OLD_PAPER.id), 'Cancel', 'button')).toHaveLength(0);

      await click(byName(row(tree, NETFLIX.id), 'Cancel', 'button'));
      expect(stored(NETFLIX.id)).toMatchObject({ status: 'canceled', name: 'Netflix', cost_cents: 1599 });
      expect(stored(GYM.id)).toMatchObject({ status: 'paused' });
      expect(stored(OLD_PAPER.id)).toMatchObject({ status: 'canceled' });
      expect(allByName(row(screen(), NETFLIX.id), 'Reactivate', 'button')).toHaveLength(1);
      expect(markUsedButtons(row(screen(), NETFLIX.id))).toHaveLength(0);

      await click(byName(row(tree, OLD_PAPER.id), 'Reactivate', 'button'));
      expect(stored(OLD_PAPER.id)).toMatchObject({ status: 'active' });
      expect(stored(GYM.id)).toMatchObject({ status: 'paused' });
      expect(allByName(row(screen(), OLD_PAPER.id), 'Cancel', 'button')).toHaveLength(1);
      expect(markUsedButtons(row(screen(), OLD_PAPER.id))).toHaveLength(1);
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-35FA055BF685 a failed or refused cancel is reported', async () => {
      db.seed(TABLE, [NETFLIX]);
      onWrite('update', () => fail);
      await click(byName(screen(), 'Cancel', 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(stored(NETFLIX.id)).toMatchObject({ status: 'active' });

      h.fault = null;
      const stale = screen();
      db.replace(TABLE, []);
      await click(byName(stale, 'Cancel', 'button'));
      expect(h.toasts).toEqual({ success: [], error: [failed, notSaved] });
    });

    it('CONTROL-1A6E873D74C1 Edit opens the Edit dialog holding that subscription\'s own values', async () => {
      db.seed(TABLE, [NETFLIX, GYM]);
      const tree = screen();
      expect(allByName(tree, t('subscriptions.edit'), 'button')).toHaveLength(2);

      await click(byName(row(tree, GYM.id), t('subscriptions.edit'), 'button'));

      const open = screen();
      expect(dialogs(open).map((d) => d.props['aria-label'])).toEqual([t('dialogTitle.editSubscription')]);
      expect(dialogs(open)[0].props['aria-description']).toBeUndefined();
      expect(field(open, t('subscriptions.name')).props.value).toBe('Gym');
      expect(field(open, t('subscriptions.cost')).props.value).toBe('300');
      expect(field(open, t('subscriptions.billing')).props.value).toBe('yearly');
      expect(field(open, t('subscriptions.category')).props.value).toBe('Fitness');
      expect(field(open, t('subscriptions.status')).props.value).toBe('paused');
      expect(field(open, t('subscriptions.nextCharge')).props.value).toBe('2027-01-05');
      expect(field(open, t('subscriptions.lastUsed')).props.value).toBe('2026-09-30');
      expect(field(open, t('subscriptions.note')).props.value).toBe('Family plan');
      expect(text(submitButton(open))).toBe('Save');

      // Saving a change writes to that row and no other.
      await pressSubmit(fill(open, t('subscriptions.cost'), '275.5'));
      expect(stored(GYM.id)).toMatchObject({ name: 'Gym', cost_cents: 27550, cadence: 'yearly', category: 'Fitness', status: 'paused', next_charge: '2027-01-05', last_used: '2026-09-30', note: 'Family plan', family_id: FAMILY });
      expect(stored(NETFLIX.id)).toMatchObject({ cost_cents: 1599 });
      expect(db.table(TABLE)).toHaveLength(2);
      expect(h.toasts).toEqual({ success: ['Updated'], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
      expect(text(row(screen(), GYM.id))).toContain('$275.50');
    });

    it('CONTROL-F994D7B0BFEB the bin asks first, and deletes only that subscription on a yes', async () => {
      db.seed(TABLE, [NETFLIX, GYM]);
      const tree = screen();
      const bins = allByName(tree, t('subscriptions.delete'), 'button');
      expect(bins).toHaveLength(2);
      const bin = byName(row(tree, NETFLIX.id), t('subscriptions.delete'), 'button');

      // No: nothing is asked of the database at all.
      confirmSpy.mockReturnValueOnce(false);
      await click(bin);
      expect(confirmSpy.mock.calls).toEqual([[t('subscriptionsModule.deleteThisSubscription')]]);
      expect(writes()).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(2);
      expect(h.toasts).toEqual({ success: [], error: [] });

      // Yes.
      await click(bin);
      expect(confirmSpy).toHaveBeenCalledTimes(2);
      expect(db.table(TABLE).map((r) => r.id)).toEqual([GYM.id]);
      expect(h.toasts).toEqual({ success: [t('subscriptionsModule.deleted')], error: [] });
      expect(has(screen(), 'Netflix')).toBe(false);
      expect(has(screen(), 'Gym')).toBe(true);
    });

    it('CONTROL-F994D7B0BFEB a failed or refused delete is reported and not toasted as deleted', async () => {
      db.seed(TABLE, [NETFLIX]);
      onWrite('delete', () => fail);
      await click(byName(screen(), t('subscriptions.delete'), 'button'));
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table(TABLE)).toHaveLength(1);

      h.fault = null;
      const stale = screen();
      db.replace(TABLE, []);
      await click(byName(stale, t('subscriptions.delete'), 'button'));
      expect(h.toasts).toEqual({ success: [], error: [failed, notSaved] });
    });

    it('CONTROL-58634276C8C5 a recorded charge picked in the price-history review opens Edit with that cost, and Save re-prices only the cost', async () => {
      db.seed(TABLE, [MEDIA, NETFLIX]);
      const subscription = { id: MEDIA.id, name: MEDIA.name, costCents: MEDIA.cost_cents, cadence: MEDIA.cadence, note: MEDIA.note };
      const charges = monthly('Example Media', 15, 'txn').map((expense, i) => (i === 2 ? { ...expense, amount: 18 } : expense));
      const reply: SubscriptionPriceHistoryResponse = { familyId: FAMILY, context: CONTEXT, history: reviewSubscriptionPriceHistory(charges, subscription, WINDOW, 3) };
      fetchSpy.mockResolvedValueOnce(answer(reply));
      const tree = screen();
      expect(allByName(tree, /^Review recorded charges for /, 'button')).toHaveLength(2);

      await click(byName(tree, t('subscriptions.reviewChargesFor', { name: 'Example Media' }), 'button'));

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe(`/api/subscriptions/price-history?subscriptionId=${MEDIA.id}`);
      const read = screen();
      const picks = nodes(row(read, MEDIA.id)).filter((node) => node.type === 'button' && /^Use USD /.test(text(node)));
      expect(picks.map((node) => text(node))).toEqual(['Use USD 15.00 in Edit form', 'Use USD 15.00 in Edit form', 'Use USD 18.00 in Edit form']);

      await click(picks[2]);

      const open = screen();
      expect(dialogs(open).map((d) => d.props['aria-label'])).toEqual([t('dialogTitle.editSubscription')]);
      expect(dialogs(open)[0].props['aria-description']).toBe(t('subscriptions.prefillNote', { amount: '18.00', date: '2026-08-15', id: 'txn-2' }));
      expect(field(open, t('subscriptions.cost')).props.value).toBe('18');
      expect(field(open, t('subscriptions.name')).props.value).toBe('Example Media');
      expect(field(open, t('subscriptions.note')).props.value).toBe('Keep this note');
      // Nothing is saved until the user chooses Save.
      expect(writes()).toHaveLength(0);
      expect(stored(MEDIA.id)).toMatchObject({ cost_cents: 1500 });

      await pressSubmit(open);
      expect(stored(MEDIA.id)).toMatchObject({ cost_cents: 1800, name: 'Example Media', cadence: 'monthly', category: 'Music', status: 'trial', next_charge: '2026-11-15', last_used: '2026-10-01', note: 'Keep this note' });
      expect(stored(NETFLIX.id)).toMatchObject({ cost_cents: 1599 });
      expect(h.toasts).toEqual({ success: ['Updated'], error: [] });
      expect(text(row(screen(), MEDIA.id))).toContain('$18.00');
    });
  });

  describe('the Add / Edit dialog', () => {
    it('CONTROL-7FCF0B26990B the dialog is titled for what it does and its own close dismisses it without saving', async () => {
      db.seed(TABLE, [GYM]);
      const tree = fill(await openAdd(), t('subscriptions.name'), 'Hulu');
      const dialog = dialogs(tree);
      expect(dialog.map((d) => d.props['aria-label'])).toEqual([t('dialogTitle.addSubscription')]);

      (dialog[0].props.onClose as () => void)();

      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      // Reopened from Edit it is the Edit dialog, and the abandoned draft is gone.
      await click(byName(closed, t('subscriptions.edit'), 'button'));
      const edit = screen();
      expect(dialogs(edit).map((d) => d.props['aria-label'])).toEqual([t('dialogTitle.editSubscription')]);
      expect(field(edit, t('subscriptions.name')).props.value).toBe('Gym');
      (dialogs(edit)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(field(await openAdd(), t('subscriptions.name')).props.value).toBe('');
    });

    it('CONTROL-963029CD5E2C submitting the form adds the subscription to this family, says so, and closes', async () => {
      db.seed(TABLE, [NETFLIX]);
      let tree: ReactNode = await openAdd();
      tree = fill(tree, t('subscriptions.name'), 'Hulu');
      tree = fill(tree, t('subscriptions.cost'), '7.99');

      await pressSubmit(tree);

      const saved = db.table(TABLE).filter((r) => r.name === 'Hulu');
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ name: 'Hulu', cost_cents: 799, cadence: 'monthly', category: 'Streaming', status: 'active', next_charge: null, last_used: null, note: null, family_id: FAMILY, created_by: 'user-1' });
      expect(stored(NETFLIX.id)).toMatchObject({ name: 'Netflix', cost_cents: 1599 });
      expect(h.toasts).toEqual({ success: ['Added'], error: [] });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Hulu')).toBe(true);
      expect(has(after, '$7.99/mo')).toBe(true);
    });

    it('CONTROL-963029CD5E2C a failed or refused save is reported and the dialog keeps the draft', async () => {
      const tree = fill(await openAdd(), t('subscriptions.name'), 'Hulu');
      onWrite('insert', () => fail);
      await pressSubmit(tree);
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table(TABLE)).toHaveLength(0);
      const still = screen();
      expect(dialogs(still)).toHaveLength(1);
      expect(field(still, t('subscriptions.name')).props.value).toBe('Hulu');
      // Not left spinning: the user can try again.
      expect(submitButton(still).props.disabled).toBe(false);

      // An edit whose row is gone (or refused by RLS) matched nothing: not "Updated".
      h.fault = null;
      (dialogs(still)[0].props.onClose as () => void)();
      db.seed(TABLE, [GYM]);
      h.rows = {};
      await click(byName(screen(), t('subscriptions.edit'), 'button'));
      const edit = screen();
      db.replace(TABLE, []);
      await pressSubmit(edit);
      expect(h.toasts).toEqual({ success: [], error: [failed, notSaved] });
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('CONTROL-963029CD5E2C a subscription with no name is not saved', async () => {
      const tree = fill(await openAdd(), t('subscriptions.name'), '   ');
      await pressSubmit(tree);
      expect(writes()).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(0);
      expect(h.toasts.success).toEqual([]);
      expect(h.toasts.error).toEqual([t('actions.nameIsRequired')]);
      const still = screen();
      expect(dialogs(still)).toHaveLength(1);
      expect(submitButton(still).props.disabled).toBe(false);
    });

    it('CONTROL-74763D9DE754 the Name field names the subscription, without stray spaces', async () => {
      const tree = await openAdd();
      const name = field(tree, t('subscriptions.name'));
      expect(name.type).toBe('input');
      expect(name.props.placeholder).toBe(t('subscriptions.netflixSpotify'));

      const typed = fill(tree, t('subscriptions.name'), '  Disney Plus  ');
      await pressSubmit(typed);

      expect(db.table(TABLE).map((r) => r.name)).toEqual(['Disney Plus']);
    });

    it('CONTROL-4F5A62088AE6 the Cost field is a dollars-and-cents number saved as cents', async () => {
      const cost = field(await openAdd(), t('subscriptions.cost'));
      expect(cost.props).toMatchObject({ type: 'number', inputMode: 'decimal', step: '0.01', min: '0' });
      (dialogs(screen())[0].props.onClose as () => void)();

      expect(await addWith(t('subscriptions.cost'), '12.34')).toMatchObject({ cost_cents: 1234 });
    });

    it('CONTROL-93E99AD3FEEB the Billing select offers the four cadences in words and saves the one picked', async () => {
      const billing = field(await openAdd(), t('subscriptions.billing'));
      expect(billing.type).toBe('select');
      expect(options(billing)).toEqual([['weekly', 'Weekly'], ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly']]);
      (dialogs(screen())[0].props.onClose as () => void)();

      expect(await addWith(t('subscriptions.billing'), 'quarterly')).toMatchObject({ cadence: 'quarterly', category: 'Streaming', status: 'active' });
    });

    it('CONTROL-7099A8D2C96A the Category select offers the nine categories and saves the one picked', async () => {
      const category = field(await openAdd(), t('subscriptions.category'));
      expect(category.type).toBe('select');
      expect(options(category).map(([value]) => value)).toEqual(['Streaming', 'Music', 'Software', 'Gaming', 'News', 'Fitness', 'Cloud', 'Membership', 'Other']);
      expect(options(category).map(([, label]) => label)).toEqual(['Streaming', 'Music', 'Software', 'Gaming', 'News', 'Fitness', 'Cloud', 'Membership', 'Other']);
      (dialogs(screen())[0].props.onClose as () => void)();

      expect(await addWith(t('subscriptions.category'), 'Gaming')).toMatchObject({ category: 'Gaming', cadence: 'monthly', status: 'active' });
    });

    it('CONTROL-661C6CC248D8 the Status select offers the four statuses in words and saves the one picked', async () => {
      const status = field(await openAdd(), t('subscriptions.status'));
      expect(status.type).toBe('select');
      expect(options(status)).toEqual([['active', 'Active'], ['trial', 'Trial'], ['paused', 'Paused'], ['canceled', 'Canceled']]);
      (dialogs(screen())[0].props.onClose as () => void)();

      expect(await addWith(t('subscriptions.status'), 'trial')).toMatchObject({ status: 'trial', cadence: 'monthly', category: 'Streaming' });
    });

    it('CONTROL-F440F43A463B the Next charge date is saved as the day picked', async () => {
      expect(field(await openAdd(), t('subscriptions.nextCharge')).props.type).toBe('date');
      (dialogs(screen())[0].props.onClose as () => void)();

      expect(await addWith(t('subscriptions.nextCharge'), '2026-11-20')).toMatchObject({ next_charge: '2026-11-20', last_used: null });
    });

    it('CONTROL-9E4B08A42514 the Last used date is saved as the day picked', async () => {
      expect(field(await openAdd(), t('subscriptions.lastUsed')).props.type).toBe('date');
      (dialogs(screen())[0].props.onClose as () => void)();

      expect(await addWith(t('subscriptions.lastUsed'), '2026-10-01')).toMatchObject({ last_used: '2026-10-01', next_charge: null });
    });

    it('CONTROL-AE230A1FF21C the Note is saved with the subscription, trimmed', async () => {
      expect(field(await openAdd(), t('subscriptions.note')).type).toBe('textarea');
      (dialogs(screen())[0].props.onClose as () => void)();

      expect(await addWith(t('subscriptions.note'), '  shared with grandma \n')).toMatchObject({ note: 'shared with grandma' });
    });

    it('CONTROL-63C45972E510 the dialog\'s Cancel button dismisses the draft without saving and never submits', async () => {
      const tree = fill(await openAdd(), t('subscriptions.name'), 'Hulu');
      const cancel = byName(openForm(tree), t('subscriptions.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-6CAA3D613C32 the submit button is the form\'s own, waits while a save is in flight, and a second Enter does not save twice', async () => {
      const tree = fill(await openAdd(), t('subscriptions.name'), 'Hulu');
      const button = submitButton(tree);
      expect(button.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });
      expect(text(button)).toBe('Add');

      // While the insert is on its way: the screen as the user sees it, and Enter pressed again.
      const during: { disabled: unknown; loading: unknown; prevented: number }[] = [];
      onWrite('insert', () => {
        const midway = screen();
        const again = { preventDefault: vi.fn(), currentTarget: {} };
        void (openForm(midway).props.onSubmit as (e: unknown) => unknown)(again);
        during.push({ disabled: submitButton(midway).props.disabled, loading: submitButton(midway).props['data-loading'], prevented: again.preventDefault.mock.calls.length });
        return null;
      });
      await pressSubmit(tree);

      expect(during).toEqual([{ disabled: true, loading: true, prevented: 1 }]);
      expect(db.table(TABLE).map((r) => r.name)).toEqual(['Hulu']);
      expect(h.toasts).toEqual({ success: ['Added'], error: [] });
      // And it is ready again for the next one.
      h.fault = null;
      expect(submitButton(await openAdd()).props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });
    });
  });

  describe('the recurring-expense review', () => {
    it('CONTROL-950B95617F4C Find candidates reads the recorded expenses, shows it is working, then lists what is not already tracked', async () => {
      db.seed(TABLE, [NETFLIX]);
      const idle = screen();
      expect(text(findButton(idle))).toBe('Find candidates');
      expect(findButton(idle).props).toMatchObject({ type: 'button', disabled: false });
      let land: (value: { ok: boolean; json: () => Promise<unknown> }) => void = () => {};
      fetchSpy.mockReturnValueOnce(new Promise((resolve) => { land = resolve; }));

      await click(findButton(idle));

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/subscriptions/candidates');
      expect(fetchSpy.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
      const working = screen();
      expect(text(findButton(working))).toBe('Reviewing...');
      expect(findButton(working).props.disabled).toBe(true);
      expect(has(working, t('subscriptions.readingAuthorizedRecordedExpenses'))).toBe(true);

      land(answer(candidateReply({ unsupportedCurrencyRecords: 2, limited: true })));
      await settle();

      const done = screen();
      expect(text(findButton(done))).toBe('Refresh candidates');
      expect(findButton(done).props.disabled).toBe(false);
      expect(has(done, t('subscriptions.readingAuthorizedRecordedExpenses'))).toBe(false);
      expect(has(done, `${t('subscriptions.reviewed')} 9 ${t('subscriptions.recordedExpensesFrom')} 2024-07-01 to 2026-09-06.`)).toBe(true);
      expect(has(done, t('subscriptions.historyLimited'))).toBe(true);
      expect(has(done, t('subscriptions.excludedMany', { n: 2 }))).toBe(true);
      // Netflix is already tracked, so only the other two are offered.
      const offered = nodes(done).filter((node) => node.type === 'summary').map((node) => text(node));
      expect(offered).toHaveLength(2);
      expect(offered.some((line) => line.includes('Cloud Box') && line.includes('USD 9.99') && line.includes('monthly'))).toBe(true);
      expect(offered.some((line) => line.includes('News Daily') && line.includes('USD 4.50'))).toBe(true);
      expect(offered.some((line) => line.includes('Netflix'))).toBe(false);
      expect(alerts(done)).toEqual([]);
    });

    it('CONTROL-950B95617F4C a refused review, and an answer for another family, are shown as errors with nothing offered', async () => {
      fetchSpy.mockResolvedValueOnce(answer({ error: 'Family finances are private to the adults.' }, false));
      await click(findButton(screen()));
      const refused = screen();
      expect(alerts(refused)).toEqual(['Family finances are private to the adults.']);
      expect(nodes(refused).filter((node) => node.type === 'details')).toHaveLength(0);
      expect(text(findButton(refused))).toBe('Refresh candidates');

      fetchSpy.mockResolvedValueOnce(answer(candidateReply({ familyId: 'another-family' })));
      await click(findButton(refused));
      const mismatched = screen();
      expect(alerts(mismatched)).toHaveLength(1);
      expect(alerts(mismatched)[0]).not.toBe('Family finances are private to the adults.');
      expect(nodes(mismatched).filter((node) => node.type === 'details')).toHaveLength(0);

      // And a good answer after that clears the error.
      fetchSpy.mockResolvedValueOnce(answer(candidateReply()));
      await click(findButton(mismatched));
      expect(alerts(screen())).toEqual([]);
      expect(nodes(screen()).filter((node) => node.type === 'details')).toHaveLength(3);
    });

    it('CONTROL-950B95617F4C a teen cannot start the review and is told who can', () => {
      h.app.selfMember = { id: 'member-1', display_name: 'Ada', role: 'teen', is_active: true, color: null, birthday: null };
      const tree = screen();
      expect(findButton(tree).props.disabled).toBe(true);
      expect(text(findButton(tree))).toBe('Find candidates');
      expect(has(tree, t('subscriptions.aCurrentParentOrAdultMembership'))).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('CONTROL-C3D91D399D7A Use in Add form opens the Add dialog pre-filled from the candidate it sits under, and a superseded review cannot pre-fill', async () => {
      db.seed(TABLE, [NETFLIX]);
      const tree = await reviewed();
      const cloud = CANDIDATES.find((c) => c.name === 'Cloud Box')!;
      const news = CANDIDATES.find((c) => c.name === 'News Daily')!;
      expect(nodes(tree).filter((node) => node.type === 'details')).toHaveLength(2);
      // The evidence the user is asked to review sits with the button.
      expect(text(disclosure(tree, 'News Daily'))).toContain('transactions/news-0');
      expect(text(disclosure(tree, 'News Daily'))).toContain(news.explanation);
      const useNews = byName(disclosure(tree, 'News Daily'), t('subscriptions.useInAddForm'), 'button');
      const useCloud = byName(disclosure(tree, 'Cloud Box'), t('subscriptions.useInAddForm'), 'button');
      expect(useNews.props.type).toBe('button');

      await click(useNews);

      const open = screen();
      expect(dialogs(open).map((d) => d.props['aria-label'])).toEqual([t('dialogTitle.addSubscription')]);
      expect(field(open, t('subscriptions.name')).props.value).toBe('News Daily');
      expect(field(open, t('subscriptions.cost')).props.value).toBe('4.50');
      expect(field(open, t('subscriptions.note')).props.value).toBe(subscriptionCandidateDraft(news).note);
      expect(writes()).toHaveLength(0);

      // The other candidate's button fills in the other candidate.
      (dialogs(open)[0].props.onClose as () => void)();
      await click(useCloud);
      expect(field(screen(), t('subscriptions.name')).props.value).toBe('Cloud Box');
      expect(field(screen(), t('subscriptions.cost')).props.value).toBe('9.99');
      expect(field(screen(), t('subscriptions.note')).props.value).toBe(subscriptionCandidateDraft(cloud).note);
      (dialogs(screen())[0].props.onClose as () => void)();

      // Once a newer review is under way, evidence from the old one may not be used.
      let land: (value: { ok: boolean; json: () => Promise<unknown> }) => void = () => {};
      fetchSpy.mockReturnValueOnce(new Promise((resolve) => { land = resolve; }));
      await click(findButton(screen()));
      await click(useNews);
      expect(dialogs(screen())).toHaveLength(0);
      land(answer(candidateReply()));
      await settle();
    });

    it('CONTROL-4AEC4CB13854 a candidate handed to the form is a marked draft that saves as a new subscription, and Add subscription starts clean again', async () => {
      db.seed(TABLE, [NETFLIX]);
      const tree = await reviewed();
      const cloud = CANDIDATES.find((c) => c.name === 'Cloud Box')!;

      await click(byName(disclosure(tree, 'Cloud Box'), t('subscriptions.useInAddForm'), 'button'));

      const draft = screen();
      // Said to be a draft from recorded expenses, with its own save wording.
      expect(typeof dialogs(draft)[0].props['aria-description']).toBe('string');
      expect(dialogs(draft)[0].props['aria-description']).toContain('recorded expenses');
      expect(text(submitButton(draft))).toBe('Save subscription');
      expect(field(draft, t('subscriptions.billing')).props.value).toBe('monthly');
      expect(field(draft, t('subscriptions.category')).props.value).toBe('Other');
      expect(field(draft, t('subscriptions.status')).props.value).toBe('active');
      expect(field(draft, t('subscriptions.nextCharge')).props.value).toBe('');
      expect(field(draft, t('subscriptions.lastUsed')).props.value).toBe('');

      await pressSubmit(draft);

      const saved = db.table(TABLE).filter((r) => r.name === 'Cloud Box');
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ cost_cents: 999, cadence: 'monthly', category: 'Other', status: 'active', next_charge: null, last_used: null, note: subscriptionCandidateDraft(cloud).note, family_id: FAMILY, created_by: 'user-1' });
      expect(h.toasts).toEqual({ success: ['Added'], error: [] });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      // Now tracked, it is on the list and no longer offered as a candidate.
      expect(nodes(after).filter((node) => node.type === 'div' && node.key === saved[0].id)).toHaveLength(1);
      expect(nodes(after).filter((node) => node.type === 'summary').map((node) => text(node).includes('Cloud Box'))).toEqual([false]);

      // A hand-started Add after that is not labelled as an expense draft.
      const fresh = await openAdd();
      expect(dialogs(fresh)[0].props['aria-description']).toBeUndefined();
      expect(text(submitButton(fresh))).toBe('Add');
      expect(field(fresh, t('subscriptions.name')).props.value).toBe('');
    });
  });
});
