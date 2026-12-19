// components/wallet/invest-view.tsx — Wallet → Invest, the educational,
// simulated investing page. A parent approves or rejects a child's pending
// order; on a child's card the viewer picks Buy or Sell, an investment and a
// number of shares and requests the trade (parent-approved), or asks the Money
// Mentor to explain the investment; and a compound-growth projector has three
// labelled sliders.
//
// The REAL InvestView (with its real ChildInvest, GrowthProjector, Field and
// WalletSubnav), rendered with tests/helpers/module-harness.tsx. Only module
// boundaries are replaced: the two server actions, the router, the network
// (`fetch`), toast, the locale provider and the UI primitives (plain host
// elements). Money is formatted by the real lib/wallet/ledger formatCents and
// the projection by the real lib/invest/portfolio.
//
// The page's data is the server's: a successful action calls router.refresh(),
// and the server page re-renders InvestView with the new props. The tests
// assert that refresh and then render the props the server would send.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { formatCents } from '@/lib/wallet/ledger';
import { orderAmountCents, projectGrowth } from '@/lib/invest/portfolio';
import { byName, change, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  placeInvestOrderAction: vi.fn<(input: { childWalletId: string; assetId: string; side: 'buy' | 'sell'; shares: number }) => Promise<{ ok: boolean; error?: string }>>(),
  decideInvestOrderAction: vi.fn<(input: { orderId: string; approve: boolean }) => Promise<{ ok: boolean; error?: string }>>(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/wallet/invest' }));
vi.mock('@/app/(app)/wallet/invest/actions', () => actions);

const { InvestView } = await import('@/components/wallet/invest-view');
type Props = Parameters<typeof InvestView>[0];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const usd = (cents: number) => formatCents(cents, 'USD', 'en-US');

const ACORN = { id: 'asset-acorn', symbol: 'ACRN', name: 'Acorn Index', kind: 'index', emoji: '🌰', description: 'A basket of many small companies.', priceCents: 1250, riskLevel: 'low' };
const ROCKET = { id: 'asset-rocket', symbol: 'RCKT', name: 'Rocket Tech', kind: 'stock', emoji: '🚀', description: 'One fast-moving pretend company.', priceCents: 4000, riskLevel: 'high' };
const MIA = { id: 'wallet-mia', name: 'Mia', color: null, investCashCents: 5000, canTrade: true };
const LEO = { id: 'wallet-leo', name: 'Leo', color: null, investCashCents: 800, canTrade: false };
const ORDER_MIA = { id: 'order-mia', childName: 'Mia', assetEmoji: '🌰', assetName: 'Acorn Index', side: 'buy' as const, shares: 3, amountCents: 3750 };
const ORDER_LEO = { id: 'order-leo', childName: 'Leo', assetEmoji: '🚀', assetName: 'Rocket Tech', side: 'sell' as const, shares: 1, amountCents: 4000 };

const BASE: Props = {
  assets: [ACORN, ROCKET],
  childWallets: [MIA, LEO],
  holdings: [{ childWalletId: MIA.id, assetId: ACORN.id, shares: 2, avgCostCents: 1000 }],
  pendingOrders: [ORDER_MIA, ORDER_LEO],
  canManage: true,
};

type FetchReply = { ok: boolean; json: () => Promise<unknown> };
let fetchSpy: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<FetchReply>>>;

const page = (props: Props = BASE) => render(h.hooks, createElement(InvestView, props));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/** The pending-order row for one child. */
function orderRow(tree: ReturnType<typeof page>, childName: string): Node {
  const rows = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className).startsWith('flex items-center justify-between gap-2 rounded-xl')
    && text(node).startsWith(childName));
  expect(rows).toHaveLength(1);
  return rows[0];
}

/** One child's investing card: the card that holds the investment picker. */
function card(tree: ReturnType<typeof page>, childName: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className).startsWith('rounded-2xl border border-border')
    && nodes(node).some((inner) => inner.type === 'select')
    && text(node).includes(childName));
  expect(cards).toHaveLength(1);
  return cards[0];
}

const picker = (scope: Node) => byName(scope, t('fieldName.investment'), 'select');

function sharesField(scope: Node): Node {
  const fields = nodes(scope).filter((node) => node.type === 'input' && node.props.placeholder === t('invest.shares'));
  expect(fields).toHaveLength(1);
  return fields[0];
}

const requestButton = (scope: Node) => byName(scope, t('invest.request'), 'button');

function sideButton(scope: Node, label: 'Buy' | 'Sell'): Node {
  const buttons = nodes(scope).filter((node) => node.type === 'button' && text(node).trim() === label);
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

function explainButton(scope: Node): Node {
  const buttons = nodes(scope).filter((node) => node.type === 'button' && text(node).trim() === t('invest.explain'));
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

/** A projector slider by the start of its label, with the label that wraps it. */
function slider(tree: ReturnType<typeof page>, labelStart: string): { label: Node; input: Node } {
  const labels = nodes(tree).filter((node) => node.type === 'label' && text(node).startsWith(labelStart));
  expect(labels).toHaveLength(1);
  const inputs = nodes(labels[0]).filter((node) => node.type === 'input');
  expect(inputs).toHaveLength(1);
  expect(inputs[0].props.type).toBe('range');
  return { label: labels[0], input: inputs[0] };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  actions.placeInvestOrderAction.mockReset().mockResolvedValue({ ok: true });
  actions.decideInvestOrderAction.mockReset().mockResolvedValue({ ok: true });
  router.refresh.mockReset();
  fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<FetchReply>>();
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the invest page: a parent decides pending orders', () => {
  it('CONTROL-AB9F4556E830 the Approve button fills that one order, shows the busy state, toasts and refreshes the page', async () => {
    let tree = page();
    // Only a manager sees the approvals, each order with its amount.
    expect(text(tree)).toContain(t('invest.approvalsNeeded'));
    expect(text(page({ ...BASE, canManage: false }))).not.toContain(t('invest.approvalsNeeded'));
    tree = page();
    expect(text(orderRow(tree, 'Leo'))).toContain(`(${usd(4000)})`);

    const approve = byName(orderRow(tree, 'Leo'), t('a11y.approve'), 'button');
    expect(approve.props.type).toBe('button');
    expect(approve.props.disabled).toBe(false);

    const answer = deferred<{ ok: boolean; error?: string }>();
    actions.decideInvestOrderAction.mockReturnValueOnce(answer.promise);
    const pending = click(approve);
    tree = page();
    // Busy on Leo's order only: Mia's order can still be decided.
    expect(byName(orderRow(tree, 'Leo'), t('a11y.approve'), 'button').props.disabled).toBe(true);
    expect(byName(orderRow(tree, 'Leo'), t('a11y.reject'), 'button').props.disabled).toBe(true);
    expect(byName(orderRow(tree, 'Mia'), t('a11y.approve'), 'button').props.disabled).toBe(false);
    answer.resolve({ ok: true });
    await pending;

    expect(actions.decideInvestOrderAction).toHaveBeenCalledTimes(1);
    expect(actions.decideInvestOrderAction).toHaveBeenCalledWith({ orderId: 'order-leo', approve: true });
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.error).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // The refreshed server page no longer lists the decided order.
    tree = page({ ...BASE, pendingOrders: [ORDER_MIA] });
    expect(text(tree)).not.toContain('Rocket Tech (');
    expect(byName(orderRow(tree, 'Mia'), t('a11y.approve'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-AB9F4556E830 an Approve the server refuses shows its reason and leaves the order on screen', async () => {
    const refusal = t('actions.thisOrderWasAlreadyDecided');
    actions.decideInvestOrderAction.mockResolvedValueOnce({ ok: false, error: refusal });
    await click(byName(orderRow(page(), 'Mia'), t('a11y.approve'), 'button'));
    expect(actions.decideInvestOrderAction).toHaveBeenCalledWith({ orderId: 'order-mia', approve: true });
    expect(h.toasts.error).toEqual([refusal]);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    const tree = page();
    expect(byName(orderRow(tree, 'Mia'), t('a11y.approve'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-BDC580B81A4F the Reject button rejects that one order, toasts and refreshes the page', async () => {
    let tree = page();
    const reject = byName(orderRow(tree, 'Mia'), t('a11y.reject'), 'button');
    expect(reject.props.type).toBe('button');
    await click(reject);
    expect(actions.decideInvestOrderAction).toHaveBeenCalledTimes(1);
    expect(actions.decideInvestOrderAction).toHaveBeenCalledWith({ orderId: 'order-mia', approve: false });
    expect(h.toasts.success).toHaveLength(1);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    tree = page({ ...BASE, pendingOrders: [ORDER_LEO] });
    expect(nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).startsWith('flex items-center justify-between gap-2 rounded-xl'))).toHaveLength(1);
    expect(text(orderRow(tree, 'Leo'))).toContain('Rocket Tech');
  });

  it('CONTROL-BDC580B81A4F a Reject the server refuses shows its reason', async () => {
    const refusal = t('actions.onlyAParentGuardianCan');
    actions.decideInvestOrderAction.mockResolvedValueOnce({ ok: false, error: refusal });
    await click(byName(orderRow(page(), 'Leo'), t('a11y.reject'), 'button'));
    expect(actions.decideInvestOrderAction).toHaveBeenCalledWith({ orderId: 'order-leo', approve: false });
    expect(h.toasts.error).toEqual([refusal]);
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe('the invest page: a child card requests a trade', () => {
  it('CONTROL-479811C3AF3B a requested trade sends the child wallet, investment, side and shares, then refreshes and clears the shares', async () => {
    let tree = page();
    // The card shows the child's cash and the holding valued at today's price.
    expect(text(card(tree, 'Mia'))).toContain(`${usd(5000)} ${t('invest.readyToInvest')}`);
    expect(text(card(tree, 'Mia'))).toContain(usd(2 * 1250));

    change(picker(card(tree, 'Mia')), ROCKET.id);
    tree = page();
    await click(sideButton(card(tree, 'Mia'), 'Sell'));
    tree = page();
    change(sharesField(card(tree, 'Mia')), '1.5');
    tree = page();
    await click(requestButton(card(tree, 'Mia')));

    expect(actions.placeInvestOrderAction).toHaveBeenCalledTimes(1);
    expect(actions.placeInvestOrderAction).toHaveBeenCalledWith({ childWalletId: MIA.id, assetId: ROCKET.id, side: 'sell', shares: 1.5 });
    expect(h.toasts.success).toHaveLength(1);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // The server's refreshed page lists the new order for a parent to decide.
    const placed = { id: 'order-new', childName: 'Mia', assetEmoji: '🚀', assetName: 'Rocket Tech', side: 'sell' as const, shares: 1.5, amountCents: 6000 };
    tree = page({ ...BASE, pendingOrders: [placed, ORDER_MIA, ORDER_LEO] });
    expect(text(tree)).toContain(`(${usd(6000)})`);
    expect(sharesField(card(tree, 'Mia')).props.value).toBe('');
  });

  it('CONTROL-479811C3AF3B a trade on a sibling card is not offered: no side, no shares, no request', () => {
    const tree = page();
    const leo = card(tree, 'Leo');
    expect(nodes(leo).filter((node) => node.type === 'input')).toHaveLength(0);
    expect(nodes(leo).filter((node) => node.type === 'button' && ['Buy', 'Sell', t('invest.request')].includes(text(node).trim()))).toHaveLength(0);
    // Explain stays offered there.
    expect(explainButton(leo).props.disabled).toBe(false);
  });

  it('CONTROL-7140AE267191 the Buy and Sell buttons switch the side the request is sent with', async () => {
    let tree = page();
    expect(String(sideButton(card(tree, 'Mia'), 'Buy').props.className)).toContain('bg-success/15');
    expect(String(sideButton(card(tree, 'Mia'), 'Sell').props.className)).toContain('text-muted');
    expect(sideButton(card(tree, 'Mia'), 'Sell').props.type).toBe('button');

    await click(sideButton(card(tree, 'Mia'), 'Sell'));
    tree = page();
    expect(String(sideButton(card(tree, 'Mia'), 'Sell').props.className)).toContain('bg-danger/15');
    expect(String(sideButton(card(tree, 'Mia'), 'Buy').props.className)).toContain('text-muted');
    change(sharesField(card(tree, 'Mia')), '1');
    tree = page();
    await click(requestButton(card(tree, 'Mia')));
    expect(actions.placeInvestOrderAction).toHaveBeenLastCalledWith({ childWalletId: MIA.id, assetId: ACORN.id, side: 'sell', shares: 1 });

    tree = page();
    await click(sideButton(card(tree, 'Mia'), 'Buy'));
    tree = page();
    expect(String(sideButton(card(tree, 'Mia'), 'Buy').props.className)).toContain('bg-success/15');
    change(sharesField(card(tree, 'Mia')), '4');
    tree = page();
    await click(requestButton(card(tree, 'Mia')));
    expect(actions.placeInvestOrderAction).toHaveBeenLastCalledWith({ childWalletId: MIA.id, assetId: ACORN.id, side: 'buy', shares: 4 });
    expect(actions.placeInvestOrderAction).toHaveBeenCalledTimes(2);
  });

  it('CONTROL-C080E00093BE the Investment picker chooses the investment: its description, the estimate and the request follow it', async () => {
    let tree = page();
    const select = picker(card(tree, 'Mia'));
    expect(select.props['aria-label']).toBe('Investment');
    expect(select.props.value).toBe(ACORN.id);
    const options = nodes(select).filter((node) => node.type === 'option');
    expect(options.map((option) => option.props.value)).toEqual([ACORN.id, ROCKET.id]);
    expect(text(options[1])).toContain(`Rocket Tech — ${usd(4000)}`);
    expect(text(card(tree, 'Mia'))).toContain(ACORN.description);

    change(sharesField(card(tree, 'Mia')), '2');
    change(select, ROCKET.id);
    tree = page();
    expect(picker(card(tree, 'Mia')).props.value).toBe(ROCKET.id);
    expect(text(card(tree, 'Mia'))).toContain(ROCKET.description);
    expect(text(card(tree, 'Mia'))).not.toContain(ACORN.description);
    expect(text(card(tree, 'Mia'))).toContain(`≈ ${usd(orderAmountCents(2, ROCKET.priceCents))}`);
    // The sibling's card keeps its own pick.
    expect(picker(card(tree, 'Leo')).props.value).toBe(ACORN.id);

    await click(requestButton(card(tree, 'Mia')));
    expect(actions.placeInvestOrderAction).toHaveBeenCalledWith({ childWalletId: MIA.id, assetId: ROCKET.id, side: 'buy', shares: 2 });
  });

  it('CONTROL-C6B03CEC13E7 typing a number of shares shows the estimated cost and enables Request', () => {
    let tree = page();
    const field = sharesField(card(tree, 'Mia'));
    expect(field.props.type).toBe('number');
    expect(field.props.inputMode).toBe('decimal');
    expect(field.props.value).toBe('');
    expect(requestButton(card(tree, 'Mia')).props.disabled).toBe(true);
    expect(text(card(tree, 'Mia'))).not.toContain('≈');

    change(field, '2.5');
    tree = page();
    expect(sharesField(card(tree, 'Mia')).props.value).toBe('2.5');
    expect(text(card(tree, 'Mia'))).toContain(`≈ ${usd(orderAmountCents(2.5, ACORN.priceCents))}`);
    expect(usd(orderAmountCents(2.5, ACORN.priceCents))).toBe('$31.25');
    expect(requestButton(card(tree, 'Mia')).props.disabled).toBe(false);

    change(sharesField(card(tree, 'Mia')), '0');
    tree = page();
    expect(text(card(tree, 'Mia'))).not.toContain('≈');
    expect(requestButton(card(tree, 'Mia')).props.disabled).toBe(true);
  });

  it('CONTROL-BC2C968AA8BB the Request button is disabled with no shares, busy while the order is sent, and shows the refusal', async () => {
    let tree = page();
    const button = requestButton(card(tree, 'Mia'));
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(true);

    change(sharesField(card(tree, 'Mia')), '3');
    tree = page();
    const answer = deferred<{ ok: boolean; error?: string }>();
    actions.placeInvestOrderAction.mockReturnValueOnce(answer.promise);
    const pending = click(requestButton(card(tree, 'Mia')));
    tree = page();
    expect(requestButton(card(tree, 'Mia')).props['data-loading']).toBe(true);
    expect(requestButton(card(tree, 'Mia')).props.disabled).toBe(true);
    const refusal = t('actions.notEnoughMoneyInThe');
    answer.resolve({ ok: false, error: refusal });
    await pending;

    expect(actions.placeInvestOrderAction).toHaveBeenCalledWith({ childWalletId: MIA.id, assetId: ACORN.id, side: 'buy', shares: 3 });
    expect(h.toasts.error).toEqual([refusal]);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    tree = page();
    expect(requestButton(card(tree, 'Mia')).props['data-loading']).toBe(false);
  });
});

describe('the invest page: the Money Mentor explains an investment', () => {
  it('CONTROL-9AFFCFDA016B the Explain button asks the mentor about the picked investment, spins while waiting, and shows the explanation and tips', async () => {
    let tree = page();
    change(picker(card(tree, 'Mia')), ROCKET.id);
    tree = page();
    const reply = deferred<FetchReply>();
    fetchSpy.mockReturnValueOnce(reply.promise);
    const pending = click(explainButton(card(tree, 'Mia')));
    tree = page();
    expect(explainButton(card(tree, 'Mia')).props.disabled).toBe(true);
    reply.resolve({ ok: true, json: async () => ({ coaching: { explainer: 'Rocket Tech is one company, so its value can swing a lot.', tips: ['Spread money across many things.', 'Think in years, not days.'] } }) });
    await pending;

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('/api/ai/invest');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ childWalletId: MIA.id, assetId: ROCKET.id });
    tree = page();
    expect(explainButton(card(tree, 'Mia')).props.disabled).toBe(false);
    expect(text(card(tree, 'Mia'))).toContain('Rocket Tech is one company, so its value can swing a lot.');
    expect(nodes(card(tree, 'Mia')).filter((node) => node.type === 'li').map(text)).toEqual(['Spread money across many things.', 'Think in years, not days.']);
    // Only Mia's card shows it.
    expect(text(card(tree, 'Leo'))).not.toContain('Rocket Tech is one company');
  });

  it('CONTROL-9AFFCFDA016B a refused or failed explanation shows the error and re-enables Explain', async () => {
    const limit = t('invest.mentorDailyLimitReached', { limit: 3 });
    fetchSpy.mockResolvedValueOnce({ ok: false, json: async () => ({ error: limit }) });
    let tree = page();
    await click(explainButton(card(tree, 'Leo')));
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({ childWalletId: LEO.id, assetId: ACORN.id });
    expect(h.toasts.error).toEqual([limit]);

    fetchSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    tree = page();
    await click(explainButton(card(tree, 'Leo')));
    expect(h.toasts.error).toEqual([limit, t('investView.couldNotExplainRightNow')]);
    tree = page();
    expect(explainButton(card(tree, 'Leo')).props.disabled).toBe(false);
    expect(nodes(card(tree, 'Leo')).filter((node) => node.type === 'li')).toHaveLength(0);
  });
});

describe('the invest page: the compound-growth projector', () => {
  const figures = (tree: ReturnType<typeof page>) => {
    const box = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).startsWith('mt-3 flex items-end justify-between'));
    expect(box).toHaveLength(1);
    return text(box[0]);
  };

  it('CONTROL-B022B0D3DA14 the Start slider sets the starting amount, its label and the projection', () => {
    let tree = page();
    const { label, input } = slider(tree, 'Start:');
    expect(text(label)).toBe(t('invest.startAmount', { amount: usd(5000) }));
    expect(input.props).toMatchObject({ min: 0, max: 500, step: 10, value: 50 });
    expect(figures(tree)).toContain(usd((50 + 10 * 12 * 10) * 100));

    change(input, '230');
    tree = page();
    expect(text(slider(tree, 'Start:').label)).toBe('Start: $230');
    expect(slider(tree, 'Start:').input.props.value).toBe(230);
    expect(figures(tree)).toContain(usd((230 + 10 * 12 * 10) * 100));
    expect(figures(tree)).toContain(usd(projectGrowth(23000, 1000, 10, 7)));
  });

  it('CONTROL-7B2727799908 the Each month slider sets the monthly amount, its label and the projection', () => {
    let tree = page();
    const { label, input } = slider(tree, 'Each month:');
    expect(text(label)).toBe('Each month: $10');
    expect(input.props).toMatchObject({ min: 0, max: 100, step: 5, value: 10 });

    change(input, '35');
    tree = page();
    expect(text(slider(tree, 'Each month:').label)).toBe('Each month: $35');
    expect(figures(tree)).toContain(usd((50 + 35 * 12 * 10) * 100));
    expect(figures(tree)).toContain(usd(projectGrowth(5000, 3500, 10, 7)));
  });

  it('CONTROL-FBFCD40E18AF the For slider sets the number of years, its label and the projection', () => {
    let tree = page();
    const { label, input } = slider(tree, 'For:');
    expect(text(label)).toBe('For: 10 years');
    expect(input.props).toMatchObject({ min: 1, max: 18, step: 1, value: 10 });

    change(input, '17');
    tree = page();
    expect(text(slider(tree, 'For:').label)).toBe('For: 17 years');
    expect(figures(tree)).toContain(usd((50 + 10 * 12 * 17) * 100));
    expect(figures(tree)).toContain(usd(projectGrowth(5000, 1000, 17, 7)));
  });

  it('CONTROL-1B5827B47392 each projector slider sits inside a label that names it with its current value', () => {
    const tree = page();
    const labels = nodes(tree).filter((node) => node.type === 'label');
    expect(labels).toHaveLength(3);
    expect(labels.map((label) => text(nodes(label).find((node) => node.type === 'span')))).toEqual(['Start: $50', 'Each month: $10', 'For: 10 years']);
    for (const label of labels) {
      expect(nodes(label).filter((node) => node.type === 'input' && node.props.type === 'range')).toHaveLength(1);
    }
  });
});

describe('the invest page: what a failed or changed request leaves on screen', () => {
  const offline = t('globalError.somethingWentWrong');

  it('CONTROL-AB9F4556E830 an Approve that never gets an answer says so and gives the order its buttons back', async () => {
    actions.decideInvestOrderAction.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(orderRow(page(), 'Leo'), t('a11y.approve'), 'button'));
    expect(actions.decideInvestOrderAction).toHaveBeenCalledWith({ orderId: 'order-leo', approve: true });
    expect(h.toasts.error).toEqual([offline]);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    const tree = page();
    expect(byName(orderRow(tree, 'Leo'), t('a11y.approve'), 'button').props.disabled).toBe(false);
    expect(byName(orderRow(tree, 'Leo'), t('a11y.reject'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-BDC580B81A4F a Reject that never gets an answer says so and gives the order its buttons back', async () => {
    actions.decideInvestOrderAction.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(orderRow(page(), 'Mia'), t('a11y.reject'), 'button'));
    expect(actions.decideInvestOrderAction).toHaveBeenCalledWith({ orderId: 'order-mia', approve: false });
    expect(h.toasts.error).toEqual([offline]);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(byName(orderRow(page(), 'Mia'), t('a11y.reject'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-479811C3AF3B a refused trade keeps the typed shares so the child can correct and resend them', async () => {
    let tree = page();
    change(sharesField(card(tree, 'Mia')), '7.25');
    tree = page();
    actions.placeInvestOrderAction.mockResolvedValueOnce({ ok: false, error: t('actions.notEnoughMoneyInThe') });
    await click(requestButton(card(tree, 'Mia')));
    expect(actions.placeInvestOrderAction).toHaveBeenCalledWith({ childWalletId: MIA.id, assetId: ACORN.id, side: 'buy', shares: 7.25 });
    expect(h.toasts.error).toEqual([t('actions.notEnoughMoneyInThe')]);
    tree = page();
    expect(sharesField(card(tree, 'Mia')).props.value).toBe('7.25');
    expect(requestButton(card(tree, 'Mia')).props.disabled).toBe(false);
  });

  it('CONTROL-479811C3AF3B a trade that never gets an answer says so, keeps the shares and gives Request back', async () => {
    let tree = page();
    change(sharesField(card(tree, 'Mia')), '2');
    tree = page();
    actions.placeInvestOrderAction.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(requestButton(card(tree, 'Mia')));
    expect(h.toasts.error).toEqual([offline]);
    expect(router.refresh).not.toHaveBeenCalled();
    tree = page();
    expect(requestButton(card(tree, 'Mia')).props['data-loading']).toBe(false);
    expect(sharesField(card(tree, 'Mia')).props.value).toBe('2');
  });

  it('CONTROL-C080E00093BE picking another investment takes away the explanation of the previous one', async () => {
    fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ coaching: { explainer: 'Acorn Index spreads money across many companies.', tips: ['Diversify.'] } }) });
    let tree = page();
    await click(explainButton(card(tree, 'Mia')));
    tree = page();
    expect(text(card(tree, 'Mia'))).toContain('Acorn Index spreads money across many companies.');

    change(picker(card(tree, 'Mia')), ROCKET.id);
    tree = page();
    expect(text(card(tree, 'Mia'))).toContain(ROCKET.description);
    expect(text(card(tree, 'Mia'))).not.toContain('Acorn Index spreads money across many companies.');
    expect(nodes(card(tree, 'Mia')).filter((node) => node.type === 'li')).toHaveLength(0);
  });

  it('CONTROL-C6B03CEC13E7 the shares field is named Shares for a screen reader', () => {
    const mia = card(page(), 'Mia');
    const field = byName(mia, t('invest.shares'), 'input');
    expect(field).toBe(sharesField(mia));
    expect(field.props['aria-label']).toBe('Shares');
  });

  it('CONTROL-7140AE267191 the Buy and Sell buttons say which side is picked', async () => {
    let tree = page();
    expect(sideButton(card(tree, 'Mia'), 'Buy').props['aria-pressed']).toBe(true);
    expect(sideButton(card(tree, 'Mia'), 'Sell').props['aria-pressed']).toBe(false);
    await click(sideButton(card(tree, 'Mia'), 'Sell'));
    tree = page();
    expect(sideButton(card(tree, 'Mia'), 'Buy').props['aria-pressed']).toBe(false);
    expect(sideButton(card(tree, 'Mia'), 'Sell').props['aria-pressed']).toBe(true);
  });
});
