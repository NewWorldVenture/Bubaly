// components/wallet/wallet-dashboard.tsx — the Family Wallet dashboard: the
// family total, each child's balance and buckets, the pending approvals inbox
// with one-tap Approve / Reject, the Money Coach, and three dialogs (Add funds,
// Request to spend, Send money). Every control on the screen and in its
// dialogs is driven here the way a user would: click, type, pick, submit; and
// the outcome is read from the server action's arguments, the screen and the
// toasts.
//
// The REAL WalletDashboard (and the real WalletSubnav under it), rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// wallet server actions, the router, `fetch` (the coach route), toast, the
// locale provider and the UI primitives (plain host elements).
//
// The dashboard takes its figures as props from a server render, so after a
// write the screen changes when the router refreshes; each write here asserts
// that refresh, and that the dialog it was made from is gone.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { formatCents } from '@/lib/wallet/ledger';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const boundary = vi.hoisted(() => ({
  refreshed: 0,
  addFunds: [] as unknown[],
  requestSpend: [] as unknown[],
  sendMoney: [] as unknown[],
  decideSpend: [] as unknown[],
  decideAllowance: [] as unknown[],
  /** What every action answers; a test swaps it for a refusal or a held promise. */
  answer: (() => ({ ok: true })) as () => unknown,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => { boundary.refreshed += 1; }, push: () => {} }),
  usePathname: () => '/wallet',
}));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/wallet/actions', () => ({
  addFundsAction: async (input: unknown) => { boundary.addFunds.push(input); return boundary.answer(); },
  requestSpendAction: async (input: unknown) => { boundary.requestSpend.push(input); return boundary.answer(); },
  sendMoneyAction: async (input: unknown) => { boundary.sendMoney.push(input); return boundary.answer(); },
  decideSpendRequestAction: async (input: unknown) => { boundary.decideSpend.push(input); return boundary.answer(); },
  decideAllowanceRequestAction: async (input: unknown) => { boundary.decideAllowance.push(input); return boundary.answer(); },
}));

const { WalletDashboard } = await import('@/components/wallet/wallet-dashboard');
type DashboardProps = Parameters<typeof WalletDashboard>[0];
type ChildWallet = DashboardProps['childWallets'][number];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const money = (cents: number) => formatCents(cents, undefined, 'en-US');

const ARI: ChildWallet = { id: 'cw-ari', name: 'Ari', color: null, total: 6_100, buckets: { spend: 2_500, save: 3_000, give: 400, invest: 200, goal: 0 } };
const BEN: ChildWallet = { id: 'cw-ben', name: 'Ben', color: '#22c55e', total: 1_950, buckets: { spend: 1_250, save: 500, give: 150, invest: 50, goal: 0 } };
const CAL: ChildWallet = { id: 'cw-cal', name: 'Cal', color: null, total: 900, buckets: { spend: 400, save: 300, give: 100, invest: 100, goal: 0 } };

const SPEND_REQUEST = { id: 'ap-spend', kind: 'card_spend', childName: 'Ben', childWalletId: 'cw-ben', amount_cents: 1_840, note: 'Skate wheels', created_at: '2026-10-10T13:00:00Z' };
const ALLOWANCE_REQUEST = { id: 'ap-allowance', kind: 'allowance_request', childName: 'Ari', childWalletId: 'cw-ari', amount_cents: 700, note: 'Week 41', created_at: '2026-10-10T14:00:00Z' };

const BASE: DashboardProps = {
  familyTotal: 8_950, mode: 'ledger', tier: 'plus', canManage: true,
  childWallets: [ARI, BEN, CAL], recent: [], pendingApprovals: [],
};

let props: DashboardProps;
const screen = () => render(h.hooks, createElement(WalletDashboard, props));
const show = (over: Partial<DashboardProps> = {}) => { props = { ...BASE, ...over }; return screen(); };

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
/** The one open dialog. */
function dialog(tree: ReactNode): Node {
  const open = dialogs(tree);
  expect(open).toHaveLength(1);
  return open[0];
}

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option')
  .map((node) => ({ value: node.props.value, label: text(node) }));

/** A promise the test settles when it chooses, to look at the screen mid-flight. */
function held<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { release = resolve; });
  return { promise, release };
}

/** The Approve and Reject buttons of one row of the approvals inbox, by position. */
const decisionButtons = (tree: ReactNode, row: number) => ({
  approve: allByName(tree, 'Approve', 'button')[row],
  reject: allByName(tree, 'Reject', 'button')[row],
});

const coachReply = (ok: boolean, body: unknown) => ({ ok, json: async () => body });
const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.timeZone = 'UTC';
  boundary.refreshed = 0;
  boundary.addFunds = []; boundary.requestSpend = []; boundary.sendMoney = []; boundary.decideSpend = []; boundary.decideAllowance = [];
  boundary.answer = () => ({ ok: true });
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  props = BASE;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the family wallet dashboard', () => {
  it('shows the family total, each child with their four buckets, and the recent activity', () => {
    const tree = show({
      recent: [
        { id: 'tx-1', childName: 'Ben', type: 'parent_top_up', status: 'completed', direction: 'credit', amount_cents: 1_200, description: 'Parent top-up', created_at: '2026-10-10T13:00:00Z' },
        { id: 'tx-2', childName: 'Ari', type: 'card_spend', status: 'requires_parent_approval', direction: 'debit', amount_cents: 345, description: null, created_at: '2026-10-10T14:00:00Z' },
      ],
    });
    expect(has(tree, 'Family Wallet')).toBe(true);
    expect(has(tree, `Total family balance${money(8_950)}`)).toBe(true);
    expect(has(tree, `Ari${money(6_100)}`)).toBe(true);
    expect(has(tree, `${money(2_500)}Spend${money(3_000)}Save${money(400)}Give${money(200)}Invest`)).toBe(true);
    expect(has(tree, `+${money(1_200)}`)).toBe(true);
    expect(has(tree, 'card spend')).toBe(true);
    expect(has(tree, 'requires parent approval')).toBe(true);
    expect(has(tree, `−${money(345)}`)).toBe(true);
    expect(dialogs(tree)).toHaveLength(0);
  });

  // ── Money Coach ────────────────────────────────────────────────────────────

  it('CONTROL-2CD7E70ED422 Money Coach asks the coach route, is busy while it answers, and shows the coaching it gets', async () => {
    const reply = held<ReturnType<typeof coachReply>>();
    fetchMock.mockReturnValue(reply.promise);
    const coachButton = byName(show(), 'Money Coach', 'button');
    expect(coachButton.props.disabled).toBe(false);

    const asking = click(coachButton);
    await settle();
    expect(fetchMock.mock.calls).toEqual([['/api/ai/wallet', { method: 'POST' }]]);
    expect(byName(screen(), 'Money Coach', 'button').props.disabled).toBe(true);
    expect(byName(screen(), 'Money Coach', 'button').props['data-loading']).toBe(true);

    reply.release(coachReply(true, { coaching: { headline: 'Ben saved a quarter of his allowance.', insights: ['Giving is up this month.'], suggestion: 'Set a goal for the bike.' } }));
    await asking;
    const tree = screen();
    expect(byName(tree, 'Money Coach', 'button').props.disabled).toBe(false);
    expect(has(tree, 'Ben saved a quarter of his allowance.')).toBe(true);
    expect(has(tree, 'Giving is up this month.')).toBe(true);
    expect(has(tree, 'Try this: Set a goal for the bike.')).toBe(true);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-2CD7E70ED422 Money Coach says why when the coach route refuses, and is offered only on a plan that has a coach', async () => {
    fetchMock.mockResolvedValue(coachReply(false, { error: 'Daily coach limit reached.' }));
    await click(byName(show(), 'Money Coach', 'button'));
    expect(h.toasts.error).toEqual(['Daily coach limit reached.']);
    const tree = screen();
    expect(has(tree, 'Try this:')).toBe(false);
    expect(byName(tree, 'Money Coach', 'button').props.disabled).toBe(false);

    resetHookSlots(h.hooks);
    expect(allByName(show({ tier: 'free' }), 'Money Coach', 'button')).toHaveLength(0);
  });

  it('CONTROL-8D231D95F2ED the Close button on the coaching card puts the card away', async () => {
    fetchMock.mockResolvedValue(coachReply(true, { coaching: { headline: 'Three weeks of saving in a row.', insights: [], suggestion: '' } }));
    await click(byName(show(), 'Money Coach', 'button'));
    const withCard = screen();
    expect(has(withCard, 'Three weeks of saving in a row.')).toBe(true);
    const close = byName(withCard, 'Close', 'button');
    expect(close.props['aria-label']).toBe(t('a11y.close'));

    await click(close);
    const after = screen();
    expect(has(after, 'Three weeks of saving in a row.')).toBe(false);
    expect(allByName(after, 'Close', 'button')).toHaveLength(0);
  });

  // ── quick actions ──────────────────────────────────────────────────────────

  it('CONTROL-FEFF6AE0E46B Send money opens the Send money dialog, and is offered only to a manager with two wallets to move between', async () => {
    const tree = show();
    expect(dialogs(tree)).toHaveLength(0);
    await click(byName(tree, 'Send money', 'button'));
    expect(dialogTitles(screen())).toEqual(['Send money']);

    resetHookSlots(h.hooks);
    expect(allByName(show({ canManage: false }), 'Send money', 'button')).toHaveLength(0);
    resetHookSlots(h.hooks);
    expect(allByName(show({ childWallets: [ARI] }), 'Send money', 'button')).toHaveLength(0);
  });

  it('CONTROL-8D006A398515 Request to spend opens the request dialog for the first child, for a member who is not a manager too', async () => {
    const tree = show({ canManage: false });
    const request = byName(tree, 'Request to spend', 'button');
    expect(request.props.disabled).toBe(false);
    await click(request);
    const open = screen();
    expect(dialogTitles(open)).toEqual(['Request to spend — Ari']);
    expect(has(dialog(open), `${money(2_500)} available in Spend. Larger amounts need a parent's OK.`)).toBe(true);
  });

  it('CONTROL-8D006A398515 CONTROL-EC20109295F8 with no child wallets, Request to spend and Add funds are disabled and the empty state says why', () => {
    const tree = show({ childWallets: [], familyTotal: 0 });
    expect(byName(tree, 'Request to spend', 'button').props.disabled).toBe(true);
    expect(byName(tree, 'Add funds', 'button').props.disabled).toBe(true);
    expect(has(tree, 'No child wallets yet')).toBe(true);
    expect(allByName(tree, 'Spend', 'button')).toHaveLength(0);
  });

  it('CONTROL-EC20109295F8 Add funds opens the Add funds dialog for the first child, and only a manager is offered it', async () => {
    const tree = show();
    const add = byName(tree, 'Add funds', 'button');
    expect(add.props.disabled).toBe(false);
    await click(add);
    const open = screen();
    expect(dialogTitles(open)).toEqual(['Add funds — Ari']);
    expect(has(dialog(open), "Funds are split across Ari's buckets using your allocation rule.")).toBe(true);

    resetHookSlots(h.hooks);
    expect(allByName(show({ canManage: false }), 'Add funds', 'button')).toHaveLength(0);
  });

  // ── a child's card ─────────────────────────────────────────────────────────

  it("CONTROL-09F76C0B8304 Spend on a child's card opens the request dialog for THAT child", async () => {
    const spend = allByName(show(), 'Spend', 'button');
    expect(spend).toHaveLength(3);
    await click(spend[1]);
    const open = screen();
    expect(dialogTitles(open)).toEqual(['Request to spend — Ben']);
    expect(has(dialog(open), `${money(1_250)} available in Spend.`)).toBe(true);
  });

  it("CONTROL-FBBC8ADD8F0C Add on a child's card opens Add funds for THAT child, and only a manager is offered it", async () => {
    const add = allByName(show(), 'Add', 'button');
    expect(add).toHaveLength(3);
    await click(add[2]);
    expect(dialogTitles(screen())).toEqual(['Add funds — Cal']);

    resetHookSlots(h.hooks);
    const forChild = show({ canManage: false });
    expect(allByName(forChild, 'Add', 'button')).toHaveLength(0);
    expect(allByName(forChild, 'Spend', 'button')).toHaveLength(3);
  });

  it("CONTROL-FF04EC8C57B9 each child's card links to that child's details and history", () => {
    const links = allByName(show(), /^View details & history/, 'a');
    expect(links.map((link) => link.props.href)).toEqual(['/wallet/children/cw-ari', '/wallet/children/cw-ben', '/wallet/children/cw-cal']);
  });

  // ── pending approvals ──────────────────────────────────────────────────────

  it('CONTROL-F0C07856C556 Approve on a spend request approves that request, is busy meanwhile, and says so', async () => {
    const answer = held<{ ok: true }>();
    boundary.answer = () => answer.promise;
    const tree = show({ pendingApprovals: [SPEND_REQUEST, ALLOWANCE_REQUEST] });
    expect(has(tree, 'Pending approvals (2)')).toBe(true);
    expect(has(tree, 'Skate wheels')).toBe(true);
    expect(has(tree, money(1_840))).toBe(true);
    const { approve } = decisionButtons(tree, 0);
    expect(approve.props['aria-label']).toBe('Approve');
    expect(approve.props.disabled).toBe(false);

    const deciding = click(approve);
    await settle();
    expect(boundary.decideSpend).toEqual([{ approvalId: 'ap-spend', decision: 'approved' }]);
    const busy = screen();
    expect(decisionButtons(busy, 0).approve.props.disabled).toBe(true);
    expect(decisionButtons(busy, 0).reject.props.disabled).toBe(true);
    expect(decisionButtons(busy, 1).approve.props.disabled).toBe(false);

    answer.release({ ok: true });
    await deciding;
    expect(boundary.decideAllowance).toEqual([]);
    expect(h.toasts.success).toEqual(['Approved']);
    expect(boundary.refreshed).toBe(1);
    expect(decisionButtons(screen(), 0).approve.props.disabled).toBe(false);
  });

  it('CONTROL-F0C07856C556 Approve on an allowance request goes through the allowance action and says the funds were added', async () => {
    const tree = show({ pendingApprovals: [SPEND_REQUEST, ALLOWANCE_REQUEST] });
    expect(has(tree, 'Allowance request')).toBe(true);
    await click(decisionButtons(tree, 1).approve);
    expect(boundary.decideAllowance).toEqual([{ approvalId: 'ap-allowance', decision: 'approved' }]);
    expect(boundary.decideSpend).toEqual([]);
    expect(h.toasts.success).toEqual(['Funds added']);
    expect(boundary.refreshed).toBe(1);
  });

  it('CONTROL-6BA7D6F2201F Reject declines that request through the action for its kind', async () => {
    const tree = show({ pendingApprovals: [SPEND_REQUEST, ALLOWANCE_REQUEST] });
    const { reject } = decisionButtons(tree, 0);
    expect(reject.props['aria-label']).toBe('Reject');
    await click(reject);
    expect(boundary.decideSpend).toEqual([{ approvalId: 'ap-spend', decision: 'rejected' }]);
    expect(h.toasts.success).toEqual(['Declined']);

    await click(decisionButtons(screen(), 1).reject);
    expect(boundary.decideAllowance).toEqual([{ approvalId: 'ap-allowance', decision: 'rejected' }]);
    expect(h.toasts.success).toEqual(['Declined', 'Declined']);
    expect(boundary.refreshed).toBe(2);
  });

  it('CONTROL-F0C07856C556 CONTROL-6BA7D6F2201F a refusal from the server is said, nothing is refreshed, and the buttons stay for another try', async () => {
    boundary.answer = () => ({ ok: false, error: 'This request was already decided.' });
    await click(decisionButtons(show({ pendingApprovals: [SPEND_REQUEST] }), 0).approve);
    await click(decisionButtons(screen(), 0).reject);
    expect(h.toasts.error).toEqual(['This request was already decided.', 'This request was already decided.']);
    expect(h.toasts.success).toEqual([]);
    expect(boundary.refreshed).toBe(0);
    const after = decisionButtons(screen(), 0);
    expect(after.approve.props.disabled).toBe(false);
    expect(after.reject.props.disabled).toBe(false);
  });

  it('CONTROL-F0C07856C556 CONTROL-6BA7D6F2201F a member who cannot manage reads the request and is offered neither button', () => {
    const tree = show({ canManage: false, pendingApprovals: [SPEND_REQUEST] });
    expect(has(tree, 'Pending approvals (1)')).toBe(true);
    expect(has(tree, 'Skate wheels')).toBe(true);
    expect(allByName(tree, 'Approve')).toHaveLength(0);
    expect(allByName(tree, 'Reject')).toHaveLength(0);
  });

  // ── Request to spend ───────────────────────────────────────────────────────

  it('CONTROL-66204E6F6556 CONTROL-BB0E606D8FF9 the Request to spend dialog is named for the child and closes from its own close', async () => {
    await click(allByName(show(), 'Spend', 'button')[1]);
    const open = dialog(screen());
    expect(open.props['aria-label']).toBe('Request to spend — Ben');
    (open.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(boundary.requestSpend).toEqual([]);
  });

  it('CONTROL-3F09ABED64F7 Cancel in the Request to spend dialog closes it without asking for anything', async () => {
    await click(allByName(show(), 'Spend', 'button')[1]);
    const cancel = byName(dialog(screen()), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(boundary.requestSpend).toEqual([]);
    expect(boundary.refreshed).toBe(0);
  });

  it('CONTROL-6EE85B515D93 "What for?" takes what the child types, and a request without it is refused before the server', async () => {
    await click(allByName(show(), 'Spend', 'button')[1]);
    const what = field(dialog(screen()), 'What for?');
    expect(what.props.type).toBeUndefined();
    expect(what.props.maxLength).toBe(120);
    expect(what.props.value).toBe('');

    change(field(dialog(screen()), 'Amount (USD)'), '18.40');
    await submit(form(screen()));
    expect(h.toasts.error).toEqual(['What is it for?']);
    change(field(dialog(screen()), 'What for?'), '   ');
    await submit(form(screen()));
    expect(h.toasts.error).toEqual(['What is it for?', 'What is it for?']);
    expect(boundary.requestSpend).toEqual([]);

    change(field(dialog(screen()), 'What for?'), '  Skate wheels ');
    expect(field(dialog(screen()), 'What for?').props.value).toBe('  Skate wheels ');
    await submit(form(screen()));
    expect(boundary.requestSpend).toEqual([{ childWalletId: 'cw-ben', amountCents: 1_840, description: 'Skate wheels' }]);
  });

  it('CONTROL-364532BA2C71 the amount takes dollars and cents, and nothing or zero is refused before the server', async () => {
    await click(allByName(show(), 'Spend', 'button')[2]);
    const amount = field(dialog(screen()), 'Amount (USD)');
    expect(amount.props.type).toBe('number');
    expect(amount.props.min).toBe('0');
    expect(amount.props.step).toBe('0.01');
    expect(amount.props.value).toBe('');
    change(field(dialog(screen()), 'What for?'), 'Comic');

    await submit(form(screen()));
    change(field(dialog(screen()), 'Amount (USD)'), '0');
    await submit(form(screen()));
    change(field(dialog(screen()), 'Amount (USD)'), '-3');
    await submit(form(screen()));
    expect(h.toasts.error).toEqual(Array(3).fill('Enter an amount greater than $0.'));
    expect(boundary.requestSpend).toEqual([]);

    change(field(dialog(screen()), 'Amount (USD)'), '3.99');
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('3.99');
    await submit(form(screen()));
    expect(boundary.requestSpend).toEqual([{ childWalletId: 'cw-cal', amountCents: 399, description: 'Comic' }]);
  });

  it('CONTROL-3425D74508E6 submitting the request sends it for that child; one a parent must approve is said to be waiting, and the dialog closes', async () => {
    boundary.answer = () => ({ ok: true, pendingApproval: true });
    await click(allByName(show(), 'Spend', 'button')[1]);
    change(field(dialog(screen()), 'What for?'), 'Football boots');
    change(field(dialog(screen()), 'Amount (USD)'), '61.5');
    await submit(form(dialog(screen())));

    expect(boundary.requestSpend).toEqual([{ childWalletId: 'cw-ben', amountCents: 6_150, description: 'Football boots' }]);
    expect(h.toasts.success).toEqual(['Sent to a parent for approval']);
    expect(h.toasts.error).toEqual([]);
    expect(dialogs(screen())).toHaveLength(0);
    expect(boundary.refreshed).toBe(1);
  });

  it('CONTROL-3425D74508E6 a request the server refuses is said, and the dialog stays open with what was typed', async () => {
    boundary.answer = () => ({ ok: false, error: 'Only 12.50 is available in Spend.' });
    await click(allByName(show(), 'Spend', 'button')[1]);
    change(field(dialog(screen()), 'What for?'), 'Football boots');
    change(field(dialog(screen()), 'Amount (USD)'), '61.5');
    await submit(form(dialog(screen())));

    expect(h.toasts.error).toEqual(['Only 12.50 is available in Spend.']);
    expect(h.toasts.success).toEqual([]);
    expect(boundary.refreshed).toBe(0);
    const still = dialog(screen());
    expect(field(still, 'What for?').props.value).toBe('Football boots');
    expect(field(still, 'Amount (USD)').props.value).toBe('61.5');
  });

  it('CONTROL-7AF2CE706DD3 Request is the form\'s submit button, is busy while the request is sent, and one under the limit is approved on the spot', async () => {
    const answer = held<{ ok: true }>();
    boundary.answer = () => answer.promise;
    await click(allByName(show(), 'Spend', 'button')[0]);
    const openForm = form(dialog(screen()));
    const request = byName(openForm, 'Request', 'button');
    expect(request.props.type).toBe('submit');
    expect(request.props.disabled).toBe(false);
    change(field(dialog(screen()), 'What for?'), 'Stickers');
    change(field(dialog(screen()), 'Amount (USD)'), '2.25');

    const sending = submit(form(dialog(screen())));
    await settle();
    expect(byName(dialog(screen()), 'Request', 'button').props.disabled).toBe(true);
    answer.release({ ok: true });
    await sending;

    expect(boundary.requestSpend).toEqual([{ childWalletId: 'cw-ari', amountCents: 225, description: 'Stickers' }]);
    expect(h.toasts.success).toEqual(['Approved — enjoy!']);
    expect(dialogs(screen())).toHaveLength(0);
  });

  // ── Send money ─────────────────────────────────────────────────────────────

  it('CONTROL-9C3A8B54741B CONTROL-39A7E42A7BD9 the Send money dialog lists the family\'s wallets and closes from its own close', async () => {
    await click(byName(show(), 'Send money', 'button'));
    const open = dialog(screen());
    expect(open.props['aria-label']).toBe('Send money');
    expect(options(field(open, 'To'))).toEqual([{ value: 'cw-ari', label: 'Ari' }, { value: 'cw-ben', label: 'Ben' }, { value: 'cw-cal', label: 'Cal' }]);
    (open.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(boundary.sendMoney).toEqual([]);
  });

  it('CONTROL-AD15E8A064D8 From starts on the first wallet, names what each has in Spend, and picking another changes what is said to be available', async () => {
    await click(byName(show(), 'Send money', 'button'));
    const from = field(dialog(screen()), 'From');
    expect(from.type).toBe('select');
    expect(from.props.value).toBe('cw-ari');
    expect(options(from)).toEqual([
      { value: 'cw-ari', label: `Ari — ${money(2_500)} in Spend` },
      { value: 'cw-ben', label: `Ben — ${money(1_250)} in Spend` },
      { value: 'cw-cal', label: `Cal — ${money(400)} in Spend` },
    ]);
    expect(has(dialog(screen()), `${money(2_500)} available in Ari's Spend bucket.`)).toBe(true);

    change(from, 'cw-cal');
    const after = dialog(screen());
    expect(field(after, 'From').props.value).toBe('cw-cal');
    expect(has(after, `${money(400)} available in Cal's Spend bucket.`)).toBe(true);
    change(field(after, 'Amount (USD)'), '1.10');
    await submit(form(dialog(screen())));
    expect(boundary.sendMoney).toEqual([{ fromChildWalletId: 'cw-cal', toChildWalletId: 'cw-ben', amountCents: 110, note: undefined }]);
  });

  it('CONTROL-34552350AA19 To starts on the second wallet, takes another, and the same wallet on both sides is refused before the server', async () => {
    await click(byName(show(), 'Send money', 'button'));
    const to = field(dialog(screen()), 'To');
    expect(to.type).toBe('select');
    expect(to.props.value).toBe('cw-ben');
    change(field(dialog(screen()), 'Amount (USD)'), '4');

    change(to, 'cw-ari');
    expect(field(dialog(screen()), 'To').props.value).toBe('cw-ari');
    await submit(form(dialog(screen())));
    expect(h.toasts.error).toEqual(['Pick two different wallets.']);
    expect(boundary.sendMoney).toEqual([]);

    change(field(dialog(screen()), 'To'), 'cw-cal');
    await submit(form(dialog(screen())));
    expect(boundary.sendMoney).toEqual([{ fromChildWalletId: 'cw-ari', toChildWalletId: 'cw-cal', amountCents: 400, note: undefined }]);
  });

  it('CONTROL-60FDF28A42CE the amount to send takes dollars and cents, and nothing or zero is refused before the server', async () => {
    await click(byName(show(), 'Send money', 'button'));
    const amount = field(dialog(screen()), 'Amount (USD)');
    expect(amount.props.type).toBe('number');
    expect(amount.props.min).toBe('0');
    expect(amount.props.value).toBe('');

    await submit(form(dialog(screen())));
    change(field(dialog(screen()), 'Amount (USD)'), '0');
    await submit(form(dialog(screen())));
    expect(h.toasts.error).toEqual(Array(2).fill('Enter an amount greater than $0.'));
    expect(boundary.sendMoney).toEqual([]);

    change(field(dialog(screen()), 'Amount (USD)'), '7.55');
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('7.55');
    await submit(form(dialog(screen())));
    expect(boundary.sendMoney).toEqual([{ fromChildWalletId: 'cw-ari', toChildWalletId: 'cw-ben', amountCents: 755, note: undefined }]);
  });

  it('CONTROL-C7E6BF00C9BA the optional note is sent trimmed with the transfer', async () => {
    await click(byName(show(), 'Send money', 'button'));
    const note = field(dialog(screen()), 'Note (optional)');
    expect(note.props.maxLength).toBe(120);
    expect(note.props.value).toBe('');
    change(note, '  For the school trip ');
    expect(field(dialog(screen()), 'Note (optional)').props.value).toBe('  For the school trip ');
    change(field(dialog(screen()), 'Amount (USD)'), '12');
    await submit(form(dialog(screen())));
    expect(boundary.sendMoney).toEqual([{ fromChildWalletId: 'cw-ari', toChildWalletId: 'cw-ben', amountCents: 1_200, note: 'For the school trip' }]);
  });

  it('CONTROL-0B0F4DD33234 submitting Send money moves the amount between the two picked wallets, says so, and closes the dialog', async () => {
    await click(byName(show(), 'Send money', 'button'));
    change(field(dialog(screen()), 'From'), 'cw-cal');
    change(field(dialog(screen()), 'To'), 'cw-ari');
    change(field(dialog(screen()), 'Amount (USD)'), '3.05');
    change(field(dialog(screen()), 'Note (optional)'), 'Pizza share');
    await submit(form(dialog(screen())));

    expect(boundary.sendMoney).toEqual([{ fromChildWalletId: 'cw-cal', toChildWalletId: 'cw-ari', amountCents: 305, note: 'Pizza share' }]);
    expect(h.toasts.success).toEqual(['Money sent']);
    expect(dialogs(screen())).toHaveLength(0);
    expect(boundary.refreshed).toBe(1);
  });

  it('CONTROL-0B0F4DD33234 a transfer the server refuses is said, and the dialog stays open with what was picked', async () => {
    boundary.answer = () => ({ ok: false, error: 'Only 4.00 is available.' });
    await click(byName(show(), 'Send money', 'button'));
    change(field(dialog(screen()), 'From'), 'cw-cal');
    change(field(dialog(screen()), 'Amount (USD)'), '9');
    await submit(form(dialog(screen())));

    expect(h.toasts.error).toEqual(['Only 4.00 is available.']);
    expect(h.toasts.success).toEqual([]);
    expect(boundary.refreshed).toBe(0);
    const still = dialog(screen());
    expect(field(still, 'From').props.value).toBe('cw-cal');
    expect(field(still, 'Amount (USD)').props.value).toBe('9');
  });

  it('CONTROL-CC12FA6D5992 Cancel in the Send money dialog closes it without moving anything', async () => {
    await click(byName(show(), 'Send money', 'button'));
    change(field(dialog(screen()), 'Amount (USD)'), '5');
    const cancel = byName(dialog(screen()), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(boundary.sendMoney).toEqual([]);
    expect(boundary.refreshed).toBe(0);
  });

  it("CONTROL-8EB4C1B937AE Send is the form's submit button and is busy while the transfer is made", async () => {
    const answer = held<{ ok: true }>();
    boundary.answer = () => answer.promise;
    await click(byName(show(), 'Send money', 'button'));
    const send = byName(form(dialog(screen())), 'Send', 'button');
    expect(send.props.type).toBe('submit');
    expect(send.props.disabled).toBe(false);
    change(field(dialog(screen()), 'Amount (USD)'), '2');

    const sending = submit(form(dialog(screen())));
    await settle();
    expect(byName(dialog(screen()), 'Send', 'button').props.disabled).toBe(true);
    answer.release({ ok: true });
    await sending;
    expect(boundary.sendMoney).toHaveLength(1);
    expect(dialogs(screen())).toHaveLength(0);
  });

  // ── Add funds ──────────────────────────────────────────────────────────────

  it('CONTROL-4B546ABBB599 CONTROL-E19BFF4006C4 the Add funds dialog is named for the child and closes from its own close', async () => {
    await click(allByName(show(), 'Add', 'button')[1]);
    const open = dialog(screen());
    expect(open.props['aria-label']).toBe('Add funds — Ben');
    expect(has(open, "Funds are split across Ben's buckets using your allocation rule.")).toBe(true);
    (open.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(boundary.addFunds).toEqual([]);
  });

  it('CONTROL-7CE05618D8CD the amount to add takes dollars and cents, and nothing or zero is refused before the server', async () => {
    await click(allByName(show(), 'Add', 'button')[1]);
    const amount = field(dialog(screen()), 'Amount (USD)');
    expect(amount.props.type).toBe('number');
    expect(amount.props.min).toBe('0');
    expect(amount.props.value).toBe('');

    await submit(form(dialog(screen())));
    change(field(dialog(screen()), 'Amount (USD)'), '0');
    await submit(form(dialog(screen())));
    expect(h.toasts.error).toEqual(Array(2).fill('Enter an amount greater than $0.'));
    expect(boundary.addFunds).toEqual([]);

    change(field(dialog(screen()), 'Amount (USD)'), '37.25');
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('37.25');
    await submit(form(dialog(screen())));
    expect(boundary.addFunds).toEqual([{ childWalletId: 'cw-ben', amountCents: 3_725, description: 'Parent top-up' }]);
  });

  it('CONTROL-7ED7C8CB0EFC each quick amount fills the amount with that many dollars, and the last one picked is what is added', async () => {
    await click(allByName(show(), 'Add', 'button')[2]);
    for (const dollars of [5, 10, 20, 50] as const) {
      const quick = byName(dialog(screen()), money(dollars * 100), 'button');
      expect(quick.props.type).toBe('button');
      await click(quick);
      expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe(String(dollars));
    }
    expect(boundary.addFunds).toEqual([]);
    await click(byName(dialog(screen()), money(1_000), 'button'));
    await submit(form(dialog(screen())));
    expect(boundary.addFunds).toEqual([{ childWalletId: 'cw-cal', amountCents: 1_000, description: 'Parent top-up' }]);
  });

  it('CONTROL-28F6D79E72C6 submitting Add funds tops up that child, says how much went to whom, and closes the dialog', async () => {
    await click(allByName(show(), 'Add', 'button')[1]);
    change(field(dialog(screen()), 'Amount (USD)'), '12.34');
    await submit(form(dialog(screen())));

    expect(boundary.addFunds).toEqual([{ childWalletId: 'cw-ben', amountCents: 1_234, description: 'Parent top-up' }]);
    expect(h.toasts.success).toEqual([`Added ${money(1_234)} to Ben`]);
    expect(h.toasts.error).toEqual([]);
    expect(dialogs(screen())).toHaveLength(0);
    expect(boundary.refreshed).toBe(1);
  });

  it('CONTROL-28F6D79E72C6 a top-up the server refuses is said, and the dialog stays open with the amount', async () => {
    boundary.answer = () => ({ ok: false, error: 'Only a parent or guardian can add funds.' });
    await click(allByName(show(), 'Add', 'button')[1]);
    change(field(dialog(screen()), 'Amount (USD)'), '12.34');
    await submit(form(dialog(screen())));

    expect(h.toasts.error).toEqual(['Only a parent or guardian can add funds.']);
    expect(h.toasts.success).toEqual([]);
    expect(boundary.refreshed).toBe(0);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('12.34');
  });

  it('CONTROL-EE34665929EB Cancel in the Add funds dialog closes it without adding anything', async () => {
    await click(allByName(show(), 'Add', 'button')[1]);
    change(field(dialog(screen()), 'Amount (USD)'), '50');
    const cancel = byName(dialog(screen()), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(boundary.addFunds).toEqual([]);
    expect(boundary.refreshed).toBe(0);
  });

  it("CONTROL-5A8D4F37638F Add funds is the form's submit button and is busy while the top-up is made", async () => {
    const answer = held<{ ok: true }>();
    boundary.answer = () => answer.promise;
    await click(allByName(show(), 'Add', 'button')[0]);
    const add = byName(form(dialog(screen())), 'Add funds', 'button');
    expect(add.props.type).toBe('submit');
    expect(add.props.disabled).toBe(false);
    change(field(dialog(screen()), 'Amount (USD)'), '8');

    const adding = submit(form(dialog(screen())));
    await settle();
    expect(byName(dialog(screen()), 'Add funds', 'button').props.disabled).toBe(true);
    answer.release({ ok: true });
    await adding;
    expect(boundary.addFunds).toEqual([{ childWalletId: 'cw-ari', amountCents: 800, description: 'Parent top-up' }]);
    expect(dialogs(screen())).toHaveLength(0);
  });
});
