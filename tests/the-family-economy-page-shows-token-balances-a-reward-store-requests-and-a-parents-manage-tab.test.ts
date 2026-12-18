// components/economy/economy-view.tsx — the Family Economy page. Parents define
// token currencies, award tokens to the children and list rewards; children
// (or a parent on a child's behalf) ask to redeem a reward, and a parent
// approves or rejects each request. Four tabs: Balances, Store, Requests and
// Manage — the last two for a parent or guardian only.
//
// The REAL EconomyView (with its RewardCard and ManagePanel), rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// five server actions, the router, toast, the locale provider (the real en-US
// catalogue) and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

type Result = { ok: boolean; error?: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  createCurrency: vi.fn<(input: { name: string; emoji: string; unitLabel?: string }) => Promise<Result>>(),
  awardTokens: vi.fn<(input: { currencyId: string; memberId: string; amount: number; reason?: string }) => Promise<Result>>(),
  createReward: vi.fn<(input: { currencyId: string; title: string; emoji: string; cost: number }) => Promise<Result>>(),
  requestRedemption: vi.fn<(input: { rewardId: string; memberId: string }) => Promise<Result>>(),
  decideRedemption: vi.fn<(input: { redemptionId: string; approve: boolean }) => Promise<Result>>(),
  refresh: vi.fn<() => void>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: actions.refresh, push: () => {} }) }));
vi.mock('@/app/(app)/economy/actions', () => ({
  createCurrencyAction: actions.createCurrency,
  awardTokensAction: actions.awardTokens,
  createRewardAction: actions.createReward,
  requestRedemptionAction: actions.requestRedemption,
  decideRedemptionAction: actions.decideRedemption,
}));

const { EconomyView } = await import('@/components/economy/economy-view');
type ViewProps = Parameters<typeof EconomyView>[0];

const STARS = { id: 'cur-stars', name: 'Stars', emoji: '⭐', unitLabel: null };
const GEMS = { id: 'cur-gems', name: 'Gems', emoji: '💎', unitLabel: 'gems' };
const MUM = { id: 'mem-mum', name: 'Mum', color: null, isManager: true };
const ADA = { id: 'kid-ada', name: 'Ada', color: null, isManager: false };
const BEN = { id: 'kid-ben', name: 'Ben', color: '#00f', isManager: false };
const MOVIE = { id: 'rew-movie', currencyId: 'cur-stars', title: 'Movie night pick', emoji: '🎬', cost: 10, stock: 2 };
const ICE = { id: 'rew-ice', currencyId: 'cur-gems', title: 'Ice cream trip', emoji: '🍦', cost: 30, stock: null };
const WANTS_ICE = { id: 'red-1', currencyId: 'cur-gems', memberId: 'kid-ben', memberName: 'Ben', title: 'Ice cream trip', cost: 30, status: 'pending' };
const WANTS_MOVIE = { id: 'red-2', currencyId: 'cur-stars', memberId: 'kid-ada', memberName: 'Ada', title: 'Movie night pick', cost: 10, status: 'pending' };
const HAD_MOVIE = { id: 'red-3', currencyId: 'cur-stars', memberId: 'kid-ben', memberName: 'Ben', title: 'Old approved treat', cost: 5, status: 'approved' };

const PARENT: ViewProps = {
  currencies: [STARS, GEMS],
  members: [MUM, ADA, BEN],
  balances: [
    { currencyId: 'cur-stars', memberId: 'kid-ada', balance: 12 },
    { currencyId: 'cur-stars', memberId: 'kid-ben', balance: 3 },
    { currencyId: 'cur-gems', memberId: 'kid-ada', balance: 0 },
    { currencyId: 'cur-gems', memberId: 'kid-ben', balance: 40 },
  ],
  rewards: [MOVIE, ICE],
  redemptions: [WANTS_ICE, WANTS_MOVIE, HAD_MOVIE],
  canManage: true,
  selfMemberId: 'mem-mum',
};
const CHILD: ViewProps = { ...PARENT, canManage: false, selfMemberId: 'kid-ben' };

let props: ViewProps;
/** Render (or re-render, keeping state) the page with the current props. */
const view = () => render(h.hooks, createElement(EconomyView, props));

const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const tabNames = (tree: ReactNode) => buttons(tree).map((node) => text(node).trim())
  .filter((name) => /^(Balances|Store|Requests|Manage)/.test(name));

/** Click a tab and return the page as it then shows. */
async function openTab(name: RegExp): Promise<ReactNode> {
  await click(byName(view(), name, 'button'));
  return view();
}

/** One of the Manage tab's boxes, by its heading. */
function section(tree: ReactNode, heading: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'section'
    && nodes(node).some((child) => child.type === 'h3' && text(child) === heading));
  expect(found, `a section headed ${heading}`).toHaveLength(1);
  return found[0];
}

/** A field with no label of its own, by its placeholder. */
function byPlaceholder(tree: ReactNode, placeholder: string): Node {
  const found = nodes(tree).filter((node) => node.props.placeholder === placeholder);
  expect(found, `a field with placeholder ${placeholder}`).toHaveLength(1);
  return found[0];
}

/** The card of one reward in the Store. */
function card(tree: ReactNode, title: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className).startsWith('rounded-2xl')
    && nodes(node).some((child) => child.type === 'p' && text(child) === title));
  expect(found, `a reward card for ${title}`).toHaveLength(1);
  return found[0];
}

/** The row of one pending request. */
function requestRow(tree: ReactNode, sentence: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className).includes('justify-between')
    && nodes(node).some((child) => child.type === 'p' && text(child) === sentence));
  expect(found, `a request row reading ${sentence}`).toHaveLength(1);
  return found[0];
}

const optionsOf = (select: Node) => nodes(select).filter((node) => node.type === 'option')
  .map((node) => ({ value: node.props.value, label: text(node) }));

/** An action reply the test releases itself, to look at the screen meanwhile. */
function held() {
  let release!: (result: Result) => void;
  const promise = new Promise<Result>((resolve) => { release = resolve; });
  return { promise, release };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  props = PARENT;
  for (const mock of Object.values(actions)) mock.mockReset();
  actions.createCurrency.mockResolvedValue({ ok: true });
  actions.awardTokens.mockResolvedValue({ ok: true });
  actions.createReward.mockResolvedValue({ ok: true });
  actions.requestRedemption.mockResolvedValue({ ok: true });
  actions.decideRedemption.mockResolvedValue({ ok: true });
});

describe('the Family Economy page', () => {
  describe('tabs', () => {
    it('CONTROL-5E8C63DE2516 each tab button shows its own panel, and a child is offered only Balances and Store', async () => {
      let tree = view();
      expect(text(tree)).toContain('Family Economy');
      expect(tabNames(tree)).toEqual(['Balances', 'Store', 'Requests2', 'Manage']);
      // Balances is open first: every child with every currency, no parent.
      expect(text(tree)).toContain('12 ⭐ Stars');
      expect(text(tree)).toContain('40 💎 Gems');
      expect(at(text(tree), 'Ada')).toBeLessThan(at(text(tree), 'Ben'));
      expect(text(tree)).not.toContain('Mum');
      expect(text(tree)).not.toContain('Movie night pick');

      tree = await openTab(/^Store$/);
      expect(text(tree)).toContain('Movie night pick');
      expect(text(tree)).toContain('10 ⭐ · 2 left');
      expect(text(tree)).toContain('Ice cream trip');
      expect(text(tree)).not.toContain('12 ⭐ Stars');

      tree = await openTab(/^Requests/);
      expect(text(tree)).toContain('Ben wants Ice cream trip');
      expect(text(tree)).toContain('30 💎');
      expect(text(tree)).toContain('Ada wants Movie night pick');
      // Only requests still waiting are listed, and the tab counts them.
      expect(text(tree)).not.toContain('Old approved treat');
      expect(text(byName(tree, /^Requests/, 'button'))).toContain('2');

      tree = await openTab(/^Manage$/);
      expect(text(tree)).toContain('New currency');
      expect(text(tree)).not.toContain('Ben wants Ice cream trip');

      tree = await openTab(/^Balances$/);
      expect(text(tree)).toContain('12 ⭐ Stars');
      expect(text(tree)).not.toContain('New currency');

      // A child: the two parent-only tabs are not on the page at all.
      resetHookSlots(h.hooks);
      props = CHILD;
      tree = view();
      expect(tabNames(tree)).toEqual(['Balances', 'Store']);
      expect(allByName(tree, /^Requests/, 'button')).toHaveLength(0);
      expect(allByName(tree, /^Manage/, 'button')).toHaveLength(0);
      tree = await openTab(/^Store$/);
      expect(text(tree)).toContain('Ice cream trip');
    });

    it('a child in a family with no currencies is told to ask a parent, and a parent with no pending requests sees an empty Requests tab', async () => {
      props = { ...CHILD, currencies: [], balances: [], rewards: [], redemptions: [] };
      let tree = view();
      expect(text(tree)).toContain('No currencies yet');
      expect(text(tree)).toContain("Ask a parent to set up your family's tokens.");
      expect(buttons(tree)).toHaveLength(0);

      resetHookSlots(h.hooks);
      props = { ...PARENT, redemptions: [HAD_MOVIE], rewards: [] };
      tree = view();
      expect(tabNames(tree)).toEqual(['Balances', 'Store', 'Requests', 'Manage']);
      tree = await openTab(/^Requests$/);
      expect(text(tree)).toContain('No pending requests');
      tree = await openTab(/^Store$/);
      expect(text(tree)).toContain('No rewards yet');
      expect(text(tree)).toContain('Add rewards in the Manage tab');
    });
  });

  describe('the Store', () => {
    it('CONTROL-5ACDD3E8519F the Family member picker on a reward lists each child with their balance, and picking one decides whether they can afford it', async () => {
      let tree: ReactNode = await openTab(/^Store$/);
      let who = byName(card(tree, 'Movie night pick'), 'Family member', 'select');
      expect(optionsOf(who)).toEqual([
        { value: 'kid-ada', label: 'Ada (12 ⭐)' },
        { value: 'kid-ben', label: 'Ben (3 ⭐)' },
      ]);
      // Ada (12 stars) can afford the 10-star reward.
      expect(who.props.value).toBe('kid-ada');
      expect(byName(card(tree, 'Movie night pick'), 'Redeem', 'button').props.disabled).toBe(false);

      // Ben (3 stars) cannot.
      change(who, 'kid-ben');
      tree = view();
      who = byName(card(tree, 'Movie night pick'), 'Family member', 'select');
      expect(who.props.value).toBe('kid-ben');
      expect(byName(card(tree, 'Movie night pick'), 'Not enough', 'button').props.disabled).toBe(true);
      expect(allByName(card(tree, 'Movie night pick'), 'Redeem', 'button')).toHaveLength(0);
      // The other card keeps its own choice.
      expect(byName(card(tree, 'Ice cream trip'), 'Family member', 'select').props.value).toBe('kid-ada');

      // A child may only spend their own tokens: nobody else is offered.
      resetHookSlots(h.hooks);
      props = CHILD;
      tree = await openTab(/^Store$/);
      expect(optionsOf(byName(card(tree, 'Ice cream trip'), 'Family member', 'select')))
        .toEqual([{ value: 'kid-ben', label: 'Ben (40 💎)' }]);
    });

    it('CONTROL-73D5D2429EBB the Redeem button sends the request for the chosen child, shows it is working, and reports the outcome', async () => {
      let tree: ReactNode = await openTab(/^Store$/);
      // Ada has no gems, Ben has 40: pick Ben, who is not the default.
      change(byName(card(tree, 'Ice cream trip'), 'Family member', 'select'), 'kid-ben');
      tree = view();
      const reply = held();
      actions.requestRedemption.mockReturnValueOnce(reply.promise);
      const redeem = byName(card(tree, 'Ice cream trip'), 'Redeem', 'button');
      expect(redeem.props.disabled).toBe(false);
      const clicked = click(redeem);
      await settle();
      expect(actions.requestRedemption).toHaveBeenCalledTimes(1);
      expect(actions.requestRedemption).toHaveBeenCalledWith({ rewardId: 'rew-ice', memberId: 'kid-ben' });
      // While the request is in flight this button is busy; the other card is not.
      tree = view();
      const busy = byName(card(tree, 'Ice cream trip'), 'Redeem', 'button');
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);
      expect(byName(card(tree, 'Movie night pick'), 'Redeem', 'button').props['data-loading']).toBe(false);
      expect(h.toasts.success).toEqual([]);
      reply.release({ ok: true });
      await clicked;
      tree = view();
      expect(byName(card(tree, 'Ice cream trip'), 'Redeem', 'button').props.disabled).toBe(false);
      expect(h.toasts).toEqual({ success: ['Request sent for approval'], error: [] });
      expect(actions.refresh).toHaveBeenCalledTimes(1);

      // Refused by the server: its sentence is shown and the page is not re-read.
      actions.requestRedemption.mockResolvedValueOnce({ ok: false, error: 'Not enough tokens yet.' });
      await click(byName(card(tree, 'Ice cream trip'), 'Redeem', 'button'));
      expect(h.toasts.error).toEqual(['Not enough tokens yet.']);
      expect(h.toasts.success).toEqual(['Request sent for approval']);
      expect(actions.refresh).toHaveBeenCalledTimes(1);
      expect(byName(card(view(), 'Ice cream trip'), 'Redeem', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-CC723825C084 each reward card redeems its own reward, and a child redeems for themselves', async () => {
      let tree: ReactNode = await openTab(/^Store$/);
      await click(byName(card(tree, 'Movie night pick'), 'Redeem', 'button'));
      expect(actions.requestRedemption.mock.calls).toEqual([[{ rewardId: 'rew-movie', memberId: 'kid-ada' }]]);

      resetHookSlots(h.hooks);
      props = CHILD;
      tree = await openTab(/^Store$/);
      // Ben has 3 stars: the movie is out of reach, the ice cream is not.
      expect(byName(card(tree, 'Movie night pick'), 'Not enough', 'button').props.disabled).toBe(true);
      await click(byName(card(tree, 'Ice cream trip'), 'Redeem', 'button'));
      expect(actions.requestRedemption.mock.calls[1]).toEqual([{ rewardId: 'rew-ice', memberId: 'kid-ben' }]);
      expect(h.toasts.success).toEqual(['Request sent for approval', 'Request sent for approval']);
    });
  });

  describe('Requests', () => {
    it('CONTROL-2FA02176ED19 Approve approves that request, holds both of its buttons while it is sent, and reports the outcome', async () => {
      let tree: ReactNode = await openTab(/^Requests/);
      const reply = held();
      actions.decideRedemption.mockReturnValueOnce(reply.promise);
      const approve = byName(requestRow(tree, 'Ada wants Movie night pick'), 'Approve', 'button');
      expect(approve.props.type).toBe('button');
      expect(approve.props.disabled).toBe(false);
      const clicked = click(approve);
      await settle();
      expect(actions.decideRedemption).toHaveBeenCalledTimes(1);
      expect(actions.decideRedemption).toHaveBeenCalledWith({ redemptionId: 'red-2', approve: true });
      tree = view();
      expect(byName(requestRow(tree, 'Ada wants Movie night pick'), 'Approve', 'button').props.disabled).toBe(true);
      expect(byName(requestRow(tree, 'Ada wants Movie night pick'), 'Reject', 'button').props.disabled).toBe(true);
      expect(byName(requestRow(tree, 'Ben wants Ice cream trip'), 'Approve', 'button').props.disabled).toBe(false);
      reply.release({ ok: true });
      await clicked;
      expect(h.toasts).toEqual({ success: ['Approved'], error: [] });
      expect(actions.refresh).toHaveBeenCalledTimes(1);
      // The server's re-read drops the decided request; the other stays.
      props = { ...PARENT, redemptions: [WANTS_ICE, { ...WANTS_MOVIE, status: 'approved' }, HAD_MOVIE] };
      tree = view();
      expect(text(tree)).not.toContain('Ada wants Movie night pick');
      expect(text(tree)).toContain('Ben wants Ice cream trip');
      expect(tabNames(tree)).toContain('Requests1');

      // Refused: the reason is shown, the buttons come back, nothing is re-read.
      actions.decideRedemption.mockResolvedValueOnce({ ok: false, error: 'They no longer have enough tokens.' });
      await click(byName(requestRow(tree, 'Ben wants Ice cream trip'), 'Approve', 'button'));
      expect(actions.decideRedemption).toHaveBeenLastCalledWith({ redemptionId: 'red-1', approve: true });
      expect(h.toasts.error).toEqual(['They no longer have enough tokens.']);
      expect(actions.refresh).toHaveBeenCalledTimes(1);
      expect(byName(requestRow(view(), 'Ben wants Ice cream trip'), 'Approve', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-3F0483D7E2F5 Reject rejects that request, holds both of its buttons while it is sent, and reports the outcome', async () => {
      let tree: ReactNode = await openTab(/^Requests/);
      const reply = held();
      actions.decideRedemption.mockReturnValueOnce(reply.promise);
      const reject = byName(requestRow(tree, 'Ada wants Movie night pick'), 'Reject', 'button');
      expect(reject.props.type).toBe('button');
      expect(reject.props.disabled).toBe(false);
      const clicked = click(reject);
      await settle();
      expect(actions.decideRedemption).toHaveBeenCalledTimes(1);
      expect(actions.decideRedemption).toHaveBeenCalledWith({ redemptionId: 'red-2', approve: false });
      tree = view();
      expect(byName(requestRow(tree, 'Ada wants Movie night pick'), 'Reject', 'button').props.disabled).toBe(true);
      expect(byName(requestRow(tree, 'Ada wants Movie night pick'), 'Approve', 'button').props.disabled).toBe(true);
      expect(byName(requestRow(tree, 'Ben wants Ice cream trip'), 'Reject', 'button').props.disabled).toBe(false);
      reply.release({ ok: true });
      await clicked;
      expect(h.toasts).toEqual({ success: ['Rejected'], error: [] });
      expect(actions.refresh).toHaveBeenCalledTimes(1);

      tree = view();
      actions.decideRedemption.mockResolvedValueOnce({ ok: false, error: 'This request was already decided.' });
      await click(byName(requestRow(tree, 'Ben wants Ice cream trip'), 'Reject', 'button'));
      expect(actions.decideRedemption).toHaveBeenLastCalledWith({ redemptionId: 'red-1', approve: false });
      expect(h.toasts.error).toEqual(['This request was already decided.']);
      expect(actions.refresh).toHaveBeenCalledTimes(1);
      expect(byName(requestRow(view(), 'Ben wants Ice cream trip'), 'Reject', 'button').props.disabled).toBe(false);
    });
  });

  describe('Manage', () => {
    it('CONTROL-673DBC6DD2A5 the Manage tab offers a new currency, an award and a new reward, and only what the family can use yet', async () => {
      let tree: ReactNode = await openTab(/^Manage$/);
      const headings = nodes(tree).filter((node) => node.type === 'h3').map((node) => text(node));
      expect(headings).toEqual(['New currency', 'Award tokens', 'New reward']);
      // Each box sends to its own action.
      change(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)'), 'Coins');
      change(byPlaceholder(section(tree, 'Award tokens'), 'Amount'), '4');
      change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), 'Late bedtime');
      change(byPlaceholder(section(tree, 'New reward'), 'Cost'), '15');
      tree = view();
      await click(byName(section(tree, 'New currency'), 'Add', 'button'));
      await click(byName(section(view(), 'Award tokens'), 'Award', 'button'));
      await click(byName(section(view(), 'New reward'), 'Add', 'button'));
      expect(actions.createCurrency.mock.calls).toEqual([[{ name: 'Coins', emoji: '⭐', unitLabel: '' }]]);
      expect(actions.awardTokens.mock.calls).toEqual([[{ currencyId: 'cur-stars', memberId: 'kid-ada', amount: 4, reason: '' }]]);
      expect(actions.createReward.mock.calls).toEqual([[{ currencyId: 'cur-stars', title: 'Late bedtime', emoji: '🎁', cost: 15 }]]);
      expect(h.toasts).toEqual({ success: ['Currency created', 'Tokens awarded', 'Reward created'], error: [] });
      expect(actions.refresh).toHaveBeenCalledTimes(3);

      // No children yet: nobody to award to.
      resetHookSlots(h.hooks);
      props = { ...PARENT, members: [MUM], balances: [] };
      tree = await openTab(/^Manage$/);
      expect(nodes(tree).filter((node) => node.type === 'h3').map((node) => text(node))).toEqual(['New currency', 'New reward']);

      // No currency yet: only a currency can be made.
      resetHookSlots(h.hooks);
      props = { ...PARENT, currencies: [], balances: [], rewards: [], redemptions: [] };
      tree = await openTab(/^Manage$/);
      expect(nodes(tree).filter((node) => node.type === 'h3').map((node) => text(node))).toEqual(['New currency']);
    });

    describe('New currency', () => {
      it('CONTROL-2467CF1824EC the Emoji field sets the new currency’s emoji', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const emoji = byName(section(tree, 'New currency'), 'Emoji', 'input');
        expect(emoji.props.value).toBe('⭐');
        change(emoji, '🪙');
        change(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)'), 'Coins');
        tree = view();
        expect(byName(section(tree, 'New currency'), 'Emoji', 'input').props.value).toBe('🪙');
        await click(byName(section(tree, 'New currency'), 'Add', 'button'));
        expect(actions.createCurrency.mock.calls).toEqual([[{ name: 'Coins', emoji: '🪙', unitLabel: '' }]]);
      });

      it('CONTROL-0A29A2AE57BD the Name field names the new currency, and Add waits for it', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const name = byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)');
        expect(name.type).toBe('input');
        expect(name.props.value).toBe('');
        expect(byName(section(tree, 'New currency'), 'Add', 'button').props.disabled).toBe(true);
        // Spaces are not a name.
        change(name, '   ');
        tree = view();
        expect(byName(section(tree, 'New currency'), 'Add', 'button').props.disabled).toBe(true);
        change(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)'), 'Sparkles');
        tree = view();
        expect(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)').props.value).toBe('Sparkles');
        await click(byName(section(tree, 'New currency'), 'Add', 'button'));
        expect(actions.createCurrency.mock.calls).toEqual([[{ name: 'Sparkles', emoji: '⭐', unitLabel: '' }]]);
      });

      it('CONTROL-318B29851546 the Unit field sends the new currency’s unit label', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const unit = byPlaceholder(section(tree, 'New currency'), 'Unit (optional)');
        expect(unit.type).toBe('input');
        expect(unit.props.value).toBe('');
        change(unit, 'sparks');
        change(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)'), 'Sparkles');
        tree = view();
        expect(byPlaceholder(section(tree, 'New currency'), 'Unit (optional)').props.value).toBe('sparks');
        await click(byName(section(tree, 'New currency'), 'Add', 'button'));
        expect(actions.createCurrency.mock.calls).toEqual([[{ name: 'Sparkles', emoji: '⭐', unitLabel: 'sparks' }]]);
      });

      it('CONTROL-AE74CBFC6276 the Add button creates the currency, shows it is working, and reports the outcome', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        change(byName(section(tree, 'New currency'), 'Emoji', 'input'), '🪙');
        change(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)'), 'Coins');
        change(byPlaceholder(section(tree, 'New currency'), 'Unit (optional)'), 'coins');
        tree = view();
        const reply = held();
        actions.createCurrency.mockReturnValueOnce(reply.promise);
        const add = byName(section(tree, 'New currency'), 'Add', 'button');
        expect(add.props.disabled).toBe(false);
        const clicked = click(add);
        await settle();
        expect(actions.createCurrency.mock.calls).toEqual([[{ name: 'Coins', emoji: '🪙', unitLabel: 'coins' }]]);
        tree = view();
        const busy = byName(section(tree, 'New currency'), 'Add', 'button');
        expect(busy.props.disabled).toBe(true);
        expect(busy.props['data-loading']).toBe(true);
        expect(byName(section(tree, 'New reward'), 'Add', 'button').props['data-loading']).toBe(false);
        reply.release({ ok: true });
        await clicked;
        expect(h.toasts).toEqual({ success: ['Currency created'], error: [] });
        expect(actions.refresh).toHaveBeenCalledTimes(1);
        // The server's re-read brings the new currency onto the page.
        props = { ...PARENT, currencies: [STARS, GEMS, { id: 'cur-coins', name: 'Coins', emoji: '🪙', unitLabel: 'coins' }] };
        tree = view();
        expect(byName(section(tree, 'New currency'), 'Add', 'button').props['data-loading']).toBe(false);
        expect(optionsOf(byName(section(tree, 'Award tokens'), 'Currency', 'select')).map((option) => option.label))
          .toEqual(['⭐ Stars', '💎 Gems', '🪙 Coins']);
      });

      it('a currency the server refuses shows the reason, keeps what was typed and re-reads nothing', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        change(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)'), 'Coins');
        tree = view();
        actions.createCurrency.mockResolvedValueOnce({ ok: false, error: 'Could not create the currency.' });
        await click(byName(section(tree, 'New currency'), 'Add', 'button'));
        expect(h.toasts).toEqual({ success: [], error: ['Could not create the currency.'] });
        expect(actions.refresh).not.toHaveBeenCalled();
        tree = view();
        expect(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)').props.value).toBe('Coins');
        expect(byName(section(tree, 'New currency'), 'Add', 'button').props.disabled).toBe(false);

        // A refusal with no sentence of its own still says something.
        actions.createCurrency.mockResolvedValueOnce({ ok: false });
        await click(byName(section(tree, 'New currency'), 'Add', 'button'));
        expect(h.toasts.error).toEqual(['Could not create the currency.', 'Something went wrong']);
      });
    });

    describe('Award tokens', () => {
      it('CONTROL-9DE03851F864 the Family member picker chooses which child is awarded', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const who = byName(section(tree, 'Award tokens'), 'Family member', 'select');
        // Children only: a parent holds no tokens.
        expect(optionsOf(who)).toEqual([{ value: 'kid-ada', label: 'Ada' }, { value: 'kid-ben', label: 'Ben' }]);
        expect(who.props.value).toBe('kid-ada');
        change(who, 'kid-ben');
        change(byPlaceholder(section(tree, 'Award tokens'), 'Amount'), '5');
        tree = view();
        expect(byName(section(tree, 'Award tokens'), 'Family member', 'select').props.value).toBe('kid-ben');
        await click(byName(section(tree, 'Award tokens'), 'Award', 'button'));
        expect(actions.awardTokens.mock.calls).toEqual([[{ currencyId: 'cur-stars', memberId: 'kid-ben', amount: 5, reason: '' }]]);
      });

      it('CONTROL-C15A5746B9CA the Amount field sets how many tokens are awarded, as a number, and Award waits for it', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const amount = byPlaceholder(section(tree, 'Award tokens'), 'Amount');
        expect(amount.type).toBe('input');
        expect(amount.props.type).toBe('number');
        expect(amount.props.min).toBe('1');
        expect(amount.props.value).toBe('');
        expect(byName(section(tree, 'Award tokens'), 'Award', 'button').props.disabled).toBe(true);
        change(amount, '7');
        tree = view();
        expect(byPlaceholder(section(tree, 'Award tokens'), 'Amount').props.value).toBe('7');
        const award = byName(section(tree, 'Award tokens'), 'Award', 'button');
        expect(award.props.disabled).toBe(false);
        await click(award);
        expect(actions.awardTokens.mock.calls).toEqual([[{ currencyId: 'cur-stars', memberId: 'kid-ada', amount: 7, reason: '' }]]);
      });

      it('CONTROL-7A1344FC6B09 the Currency picker chooses which currency is awarded', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const currency = byName(section(tree, 'Award tokens'), 'Currency', 'select');
        expect(optionsOf(currency)).toEqual([{ value: 'cur-stars', label: '⭐ Stars' }, { value: 'cur-gems', label: '💎 Gems' }]);
        expect(currency.props.value).toBe('cur-stars');
        change(currency, 'cur-gems');
        change(byPlaceholder(section(tree, 'Award tokens'), 'Amount'), '2');
        tree = view();
        expect(byName(section(tree, 'Award tokens'), 'Currency', 'select').props.value).toBe('cur-gems');
        // The reward box keeps its own currency.
        expect(byName(section(tree, 'New reward'), 'Currency', 'select').props.value).toBe('cur-stars');
        await click(byName(section(tree, 'Award tokens'), 'Award', 'button'));
        expect(actions.awardTokens.mock.calls).toEqual([[{ currencyId: 'cur-gems', memberId: 'kid-ada', amount: 2, reason: '' }]]);
      });

      it('CONTROL-141EE8076F9C the Reason field sends why the tokens were awarded', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const reason = byPlaceholder(section(tree, 'Award tokens'), 'Reason (optional)');
        expect(reason.type).toBe('input');
        expect(reason.props.value).toBe('');
        change(reason, 'Tidied the garage');
        change(byPlaceholder(section(tree, 'Award tokens'), 'Amount'), '3');
        tree = view();
        expect(byPlaceholder(section(tree, 'Award tokens'), 'Reason (optional)').props.value).toBe('Tidied the garage');
        await click(byName(section(tree, 'Award tokens'), 'Award', 'button'));
        expect(actions.awardTokens.mock.calls).toEqual([[{ currencyId: 'cur-stars', memberId: 'kid-ada', amount: 3, reason: 'Tidied the garage' }]]);
      });

      it('CONTROL-F50D730427F6 the Award button awards the tokens, shows it is working, and reports the outcome', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        change(byName(section(tree, 'Award tokens'), 'Family member', 'select'), 'kid-ben');
        change(byName(section(tree, 'Award tokens'), 'Currency', 'select'), 'cur-gems');
        change(byPlaceholder(section(tree, 'Award tokens'), 'Amount'), '9');
        change(byPlaceholder(section(tree, 'Award tokens'), 'Reason (optional)'), 'Homework streak');
        tree = view();
        const reply = held();
        actions.awardTokens.mockReturnValueOnce(reply.promise);
        const clicked = click(byName(section(tree, 'Award tokens'), 'Award', 'button'));
        await settle();
        expect(actions.awardTokens.mock.calls).toEqual([[{ currencyId: 'cur-gems', memberId: 'kid-ben', amount: 9, reason: 'Homework streak' }]]);
        tree = view();
        const busy = byName(section(tree, 'Award tokens'), 'Award', 'button');
        expect(busy.props.disabled).toBe(true);
        expect(busy.props['data-loading']).toBe(true);
        reply.release({ ok: true });
        await clicked;
        expect(h.toasts).toEqual({ success: ['Tokens awarded'], error: [] });
        expect(actions.refresh).toHaveBeenCalledTimes(1);
        // The server's re-read shows the new balance on the Balances tab.
        props = { ...PARENT, balances: PARENT.balances.map((cell) => (cell.currencyId === 'cur-gems' && cell.memberId === 'kid-ben' ? { ...cell, balance: 49 } : cell)) };
        tree = await openTab(/^Balances$/);
        expect(text(tree)).toContain('49 💎 Gems');

        // Refused: the server's sentence, and nothing re-read.
        tree = await openTab(/^Manage$/);
        change(byPlaceholder(section(tree, 'Award tokens'), 'Amount'), '0');
        tree = view();
        actions.awardTokens.mockResolvedValueOnce({ ok: false, error: 'Enter a whole number greater than zero.' });
        await click(byName(section(tree, 'Award tokens'), 'Award', 'button'));
        expect(actions.awardTokens.mock.calls[1][0].amount).toBe(0);
        expect(h.toasts.error).toEqual(['Enter a whole number greater than zero.']);
        expect(actions.refresh).toHaveBeenCalledTimes(1);
        expect(byName(section(view(), 'Award tokens'), 'Award', 'button').props.disabled).toBe(false);
      });
    });

    describe('New reward', () => {
      it('CONTROL-F4204E2D4513 the Emoji field sets the new reward’s emoji', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const emoji = byName(section(tree, 'New reward'), 'Emoji', 'input');
        expect(emoji.props.value).toBe('🎁');
        change(emoji, '🛹');
        change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), 'Skate park trip');
        change(byPlaceholder(section(tree, 'New reward'), 'Cost'), '20');
        tree = view();
        expect(byName(section(tree, 'New reward'), 'Emoji', 'input').props.value).toBe('🛹');
        // The currency box keeps its own emoji.
        expect(byName(section(tree, 'New currency'), 'Emoji', 'input').props.value).toBe('⭐');
        await click(byName(section(tree, 'New reward'), 'Add', 'button'));
        expect(actions.createReward.mock.calls).toEqual([[{ currencyId: 'cur-stars', title: 'Skate park trip', emoji: '🛹', cost: 20 }]]);
      });

      it('CONTROL-401B81533DE2 the Reward field titles the new reward, and Add waits for it', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const title = byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)');
        expect(title.type).toBe('input');
        expect(title.props.value).toBe('');
        change(byPlaceholder(section(tree, 'New reward'), 'Cost'), '20');
        tree = view();
        expect(byName(section(tree, 'New reward'), 'Add', 'button').props.disabled).toBe(true);
        change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), '  ');
        tree = view();
        expect(byName(section(tree, 'New reward'), 'Add', 'button').props.disabled).toBe(true);
        change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), 'Stay up late');
        tree = view();
        expect(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)').props.value).toBe('Stay up late');
        await click(byName(section(tree, 'New reward'), 'Add', 'button'));
        expect(actions.createReward.mock.calls).toEqual([[{ currencyId: 'cur-stars', title: 'Stay up late', emoji: '🎁', cost: 20 }]]);
      });

      it('CONTROL-370244CE0CDA the Cost field prices the new reward, as a number, and Add waits for it', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const cost = byPlaceholder(section(tree, 'New reward'), 'Cost');
        expect(cost.type).toBe('input');
        expect(cost.props.type).toBe('number');
        expect(cost.props.min).toBe('1');
        expect(cost.props.value).toBe('');
        change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), 'Stay up late');
        tree = view();
        expect(byName(section(tree, 'New reward'), 'Add', 'button').props.disabled).toBe(true);
        change(byPlaceholder(section(tree, 'New reward'), 'Cost'), '35');
        tree = view();
        expect(byPlaceholder(section(tree, 'New reward'), 'Cost').props.value).toBe('35');
        await click(byName(section(tree, 'New reward'), 'Add', 'button'));
        expect(actions.createReward.mock.calls).toEqual([[{ currencyId: 'cur-stars', title: 'Stay up late', emoji: '🎁', cost: 35 }]]);
      });

      it('CONTROL-FB0AE2A684EA the Currency picker chooses which currency the new reward costs', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        const currency = byName(section(tree, 'New reward'), 'Currency', 'select');
        expect(optionsOf(currency)).toEqual([{ value: 'cur-stars', label: '⭐ Stars' }, { value: 'cur-gems', label: '💎 Gems' }]);
        expect(currency.props.value).toBe('cur-stars');
        change(currency, 'cur-gems');
        change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), 'Stay up late');
        change(byPlaceholder(section(tree, 'New reward'), 'Cost'), '35');
        tree = view();
        expect(byName(section(tree, 'New reward'), 'Currency', 'select').props.value).toBe('cur-gems');
        // The award box keeps its own currency.
        expect(byName(section(tree, 'Award tokens'), 'Currency', 'select').props.value).toBe('cur-stars');
        await click(byName(section(tree, 'New reward'), 'Add', 'button'));
        expect(actions.createReward.mock.calls).toEqual([[{ currencyId: 'cur-gems', title: 'Stay up late', emoji: '🎁', cost: 35 }]]);
      });

      it('CONTROL-1354EE23D1C0 the Add button creates the reward, shows it is working, and reports the outcome', async () => {
        let tree: ReactNode = await openTab(/^Manage$/);
        change(byName(section(tree, 'New reward'), 'Emoji', 'input'), '🛹');
        change(byName(section(tree, 'New reward'), 'Currency', 'select'), 'cur-gems');
        change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), 'Skate park trip');
        change(byPlaceholder(section(tree, 'New reward'), 'Cost'), '45');
        tree = view();
        const reply = held();
        actions.createReward.mockReturnValueOnce(reply.promise);
        const clicked = click(byName(section(tree, 'New reward'), 'Add', 'button'));
        await settle();
        expect(actions.createReward.mock.calls).toEqual([[{ currencyId: 'cur-gems', title: 'Skate park trip', emoji: '🛹', cost: 45 }]]);
        tree = view();
        const busy = byName(section(tree, 'New reward'), 'Add', 'button');
        expect(busy.props.disabled).toBe(true);
        expect(busy.props['data-loading']).toBe(true);
        expect(byName(section(tree, 'New currency'), 'Add', 'button').props['data-loading']).toBe(false);
        reply.release({ ok: true });
        await clicked;
        expect(h.toasts).toEqual({ success: ['Reward created'], error: [] });
        expect(actions.refresh).toHaveBeenCalledTimes(1);
        // The server's re-read puts the new reward in the Store.
        props = { ...PARENT, rewards: [MOVIE, ICE, { id: 'rew-skate', currencyId: 'cur-gems', title: 'Skate park trip', emoji: '🛹', cost: 45, stock: null }] };
        tree = await openTab(/^Store$/);
        expect(text(card(tree, 'Skate park trip'))).toContain('45 💎');

        // Refused: the server's sentence, and nothing re-read.
        tree = await openTab(/^Manage$/);
        actions.createReward.mockResolvedValueOnce({ ok: false, error: 'Currency not found.' });
        change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), 'Another treat');
        change(byPlaceholder(section(tree, 'New reward'), 'Cost'), '5');
        tree = view();
        await click(byName(section(tree, 'New reward'), 'Add', 'button'));
        expect(h.toasts.error).toEqual(['Currency not found.']);
        expect(actions.refresh).toHaveBeenCalledTimes(1);
        expect(byName(section(view(), 'New reward'), 'Add', 'button').props.disabled).toBe(false);
      });
    });
  });

  describe('a request that never gets an answer', () => {
    const dropped = () => Promise.reject<Result>(new TypeError('Failed to fetch'));
    const NETWORK = 'Network problem — check your connection and try again.';

    it('a redemption request the connection drops says so and gives the Redeem button back', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      let tree: ReactNode = await openTab(/^Store$/);
      actions.requestRedemption.mockImplementationOnce(dropped);
      await click(byName(card(tree, 'Movie night pick'), 'Redeem', 'button'));
      expect(actions.requestRedemption).toHaveBeenCalledWith({ rewardId: 'rew-movie', memberId: 'kid-ada' });
      expect(h.toasts).toEqual({ success: [], error: [NETWORK] });
      expect(actions.refresh).not.toHaveBeenCalled();
      tree = view();
      const redeem = byName(card(tree, 'Movie night pick'), 'Redeem', 'button');
      expect(redeem.props['data-loading']).toBe(false);
      expect(redeem.props.disabled).toBe(false);
      // And it works on the next try.
      await click(redeem);
      expect(h.toasts.success).toEqual(['Request sent for approval']);
      expect(logged).toHaveBeenCalledTimes(1);
      logged.mockRestore();
    });

    it('a decision the connection drops says so and gives Approve and Reject back', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      let tree: ReactNode = await openTab(/^Requests/);
      actions.decideRedemption.mockImplementationOnce(dropped);
      await click(byName(requestRow(tree, 'Ben wants Ice cream trip'), 'Approve', 'button'));
      expect(h.toasts).toEqual({ success: [], error: [NETWORK] });
      expect(actions.refresh).not.toHaveBeenCalled();
      tree = view();
      expect(byName(requestRow(tree, 'Ben wants Ice cream trip'), 'Approve', 'button').props.disabled).toBe(false);
      expect(byName(requestRow(tree, 'Ben wants Ice cream trip'), 'Reject', 'button').props.disabled).toBe(false);
      actions.decideRedemption.mockImplementationOnce(dropped);
      await click(byName(requestRow(tree, 'Ben wants Ice cream trip'), 'Reject', 'button'));
      expect(h.toasts).toEqual({ success: [], error: [NETWORK, NETWORK] });
      expect(byName(requestRow(view(), 'Ben wants Ice cream trip'), 'Reject', 'button').props.disabled).toBe(false);
      logged.mockRestore();
    });

    it('a currency, an award or a reward the connection drops says so, keeps what was typed and gives its button back', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      let tree: ReactNode = await openTab(/^Manage$/);
      change(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)'), 'Coins');
      change(byPlaceholder(section(tree, 'Award tokens'), 'Amount'), '4');
      change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), 'Late bedtime');
      change(byPlaceholder(section(tree, 'New reward'), 'Cost'), '15');
      tree = view();
      actions.createCurrency.mockImplementationOnce(dropped);
      actions.awardTokens.mockImplementationOnce(dropped);
      actions.createReward.mockImplementationOnce(dropped);
      await click(byName(section(tree, 'New currency'), 'Add', 'button'));
      await click(byName(section(view(), 'Award tokens'), 'Award', 'button'));
      await click(byName(section(view(), 'New reward'), 'Add', 'button'));
      expect(h.toasts).toEqual({ success: [], error: [NETWORK, NETWORK, NETWORK] });
      expect(actions.refresh).not.toHaveBeenCalled();
      tree = view();
      expect(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)').props.value).toBe('Coins');
      expect(byPlaceholder(section(tree, 'Award tokens'), 'Amount').props.value).toBe('4');
      expect(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)').props.value).toBe('Late bedtime');
      expect(byPlaceholder(section(tree, 'New reward'), 'Cost').props.value).toBe('15');
      const add = byName(section(tree, 'New currency'), 'Add', 'button');
      expect(add.props['data-loading']).toBe(false);
      expect(add.props.disabled).toBe(false);
      expect(byName(section(tree, 'Award tokens'), 'Award', 'button').props.disabled).toBe(false);
      expect(byName(section(tree, 'New reward'), 'Add', 'button').props.disabled).toBe(false);
      logged.mockRestore();
    });
  });

  describe('after a save', () => {
    it('a saved currency, award or reward empties its box, so a second tap cannot repeat it', async () => {
      let tree: ReactNode = await openTab(/^Manage$/);
      change(byName(section(tree, 'New currency'), 'Emoji', 'input'), '🪙');
      change(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)'), 'Coins');
      change(byPlaceholder(section(tree, 'New currency'), 'Unit (optional)'), 'coins');
      tree = view();
      await click(byName(section(tree, 'New currency'), 'Add', 'button'));
      tree = view();
      expect(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)').props.value).toBe('');
      expect(byPlaceholder(section(tree, 'New currency'), 'Unit (optional)').props.value).toBe('');
      expect(byName(section(tree, 'New currency'), 'Emoji', 'input').props.value).toBe('⭐');
      expect(byName(section(tree, 'New currency'), 'Add', 'button').props.disabled).toBe(true);

      // An award keeps who and which currency (the next award is often the
      // same child) and drops the amount and the reason.
      change(byName(section(tree, 'Award tokens'), 'Family member', 'select'), 'kid-ben');
      change(byName(section(tree, 'Award tokens'), 'Currency', 'select'), 'cur-gems');
      change(byPlaceholder(section(tree, 'Award tokens'), 'Amount'), '9');
      change(byPlaceholder(section(tree, 'Award tokens'), 'Reason (optional)'), 'Homework streak');
      tree = view();
      await click(byName(section(tree, 'Award tokens'), 'Award', 'button'));
      tree = view();
      expect(byPlaceholder(section(tree, 'Award tokens'), 'Amount').props.value).toBe('');
      expect(byPlaceholder(section(tree, 'Award tokens'), 'Reason (optional)').props.value).toBe('');
      expect(byName(section(tree, 'Award tokens'), 'Family member', 'select').props.value).toBe('kid-ben');
      expect(byName(section(tree, 'Award tokens'), 'Currency', 'select').props.value).toBe('cur-gems');
      expect(byName(section(tree, 'Award tokens'), 'Award', 'button').props.disabled).toBe(true);

      change(byName(section(tree, 'New reward'), 'Emoji', 'input'), '🛹');
      change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), 'Skate park trip');
      change(byPlaceholder(section(tree, 'New reward'), 'Cost'), '45');
      tree = view();
      await click(byName(section(tree, 'New reward'), 'Add', 'button'));
      tree = view();
      expect(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)').props.value).toBe('');
      expect(byPlaceholder(section(tree, 'New reward'), 'Cost').props.value).toBe('');
      expect(byName(section(tree, 'New reward'), 'Emoji', 'input').props.value).toBe('🎁');
      expect(byName(section(tree, 'New reward'), 'Add', 'button').props.disabled).toBe(true);
      expect(h.toasts).toEqual({ success: ['Currency created', 'Tokens awarded', 'Reward created'], error: [] });
    });

    it('the first currency a parent creates can be awarded and priced straight away, without leaving the tab', async () => {
      props = { ...PARENT, currencies: [], balances: [], rewards: [], redemptions: [] };
      let tree: ReactNode = await openTab(/^Manage$/);
      change(byPlaceholder(section(tree, 'New currency'), 'Name (e.g. Stars)'), 'Stars');
      tree = view();
      await click(byName(section(tree, 'New currency'), 'Add', 'button'));
      expect(actions.refresh).toHaveBeenCalledTimes(1);
      // The server's re-read: the page now has one currency.
      props = { ...PARENT, currencies: [STARS], balances: [], rewards: [], redemptions: [] };
      tree = view();
      const awardCurrency = byName(section(tree, 'Award tokens'), 'Currency', 'select');
      expect(optionsOf(awardCurrency)).toEqual([{ value: 'cur-stars', label: '⭐ Stars' }]);
      // The picker shows the one currency there is, and that is what is sent.
      expect(awardCurrency.props.value).toBe('cur-stars');
      expect(byName(section(tree, 'New reward'), 'Currency', 'select').props.value).toBe('cur-stars');
      change(byPlaceholder(section(tree, 'Award tokens'), 'Amount'), '6');
      change(byPlaceholder(section(tree, 'New reward'), 'Reward (e.g. Movie night pick)'), 'Stay up late');
      change(byPlaceholder(section(tree, 'New reward'), 'Cost'), '8');
      tree = view();
      const award = byName(section(tree, 'Award tokens'), 'Award', 'button');
      expect(award.props.disabled).toBe(false);
      await click(award);
      expect(actions.awardTokens.mock.calls).toEqual([[{ currencyId: 'cur-stars', memberId: 'kid-ada', amount: 6, reason: '' }]]);
      const add = byName(section(view(), 'New reward'), 'Add', 'button');
      expect(add.props.disabled).toBe(false);
      await click(add);
      expect(actions.createReward.mock.calls).toEqual([[{ currencyId: 'cur-stars', title: 'Stay up late', emoji: '🎁', cost: 8 }]]);
    });

    it('a child who has left the family is no longer the one a reward is redeemed for', async () => {
      let tree: ReactNode = await openTab(/^Store$/);
      expect(byName(card(tree, 'Ice cream trip'), 'Family member', 'select').props.value).toBe('kid-ada');
      // The server's re-read: Ada is gone, Ben (40 gems) is the only child.
      props = { ...PARENT, members: [MUM, BEN] };
      tree = view();
      const who = byName(card(tree, 'Ice cream trip'), 'Family member', 'select');
      expect(optionsOf(who)).toEqual([{ value: 'kid-ben', label: 'Ben (40 💎)' }]);
      expect(who.props.value).toBe('kid-ben');
      await click(byName(card(tree, 'Ice cream trip'), 'Redeem', 'button'));
      expect(actions.requestRedemption.mock.calls).toEqual([[{ rewardId: 'rew-ice', memberId: 'kid-ben' }]]);
    });
  });

  describe('a reward with none left', () => {
    it('cannot be redeemed, and its button says it is out of stock rather than offering it', async () => {
      props = { ...PARENT, rewards: [{ ...MOVIE, stock: 0 }, ICE] };
      const tree = await openTab(/^Store$/);
      // Ada has 12 stars and the reward costs 10: only the stock stops her.
      expect(text(card(tree, 'Movie night pick'))).toContain('10 ⭐ · 0 left');
      expect(allByName(card(tree, 'Movie night pick'), 'Redeem', 'button')).toHaveLength(0);
      const soldOut = byName(card(tree, 'Movie night pick'), 'Out of stock', 'button');
      expect(soldOut.props.disabled).toBe(true);
      // A reward with no stock limit is untouched.
      change(byName(card(tree, 'Ice cream trip'), 'Family member', 'select'), 'kid-ben');
      expect(byName(card(view(), 'Ice cream trip'), 'Redeem', 'button').props.disabled).toBe(false);
    });
  });
});
