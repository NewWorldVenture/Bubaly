// components/wallet/money-cards-view.tsx — Wallet → Cards. A parent sets up
// the family's card program, issues each child a virtual or physical card,
// freezes one, reveals its number, and sets its spend limit, reset window and
// blocked categories. A child (or any non-manager) sees the cards and no
// controls.
//
// The REAL MoneyCardsView (with its CardRow, PhysicalCardModal and
// CardControlsEditor) and the REAL CardRevealModal, rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// money server actions, the router, app context, toast, the locale provider and
// the UI primitives (plain host elements). The list is server props, so "the
// screen after a write" is: the view asked the router to re-read, and renders
// what the re-read hands it.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { SPEND_WINDOWS } from '@/lib/wallet/card-controls';
import type { CardChild, IssuedCard } from '@/components/wallet/money-cards-view';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  startConnectOnboardingAction: vi.fn(), issueCardAction: vi.fn(), setCardFrozenAction: vi.fn(),
  updateCardControlsAction: vi.fn(), prepareCardRevealAction: vi.fn(), createCardRevealAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/app/(app)/money/actions', () => actions);
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/wallet/cards' }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);

const { MoneyCardsView } = await import('@/components/wallet/money-cards-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const MIA: CardChild = { id: 'wallet-mia', name: 'Mia', color: null };
const NOAH: CardChild = { id: 'wallet-noah', name: 'Noah', color: '#00f' };
const OLA: CardChild = { id: 'wallet-ola', name: 'Ola', color: null };
const card = (over: Partial<IssuedCard> & { id: string }): IssuedCard => ({
  childWalletId: MIA.id, type: 'virtual', status: 'active', last4: null, brand: null, isFrozen: false,
  spendLimitCents: null, spendWindow: 'per_authorization', blockedCategories: [], ...over,
});
// Mia holds two cards (one active, one frozen) so every per-card control has a
// neighbour it must NOT act on; Noah and Ola hold none.
const MIA_ACTIVE = card({ id: 'card-active', last4: '4242', brand: 'Visa', spendLimitCents: 1000, spendWindow: 'daily', blockedCategories: ['liquor_stores'] });
const MIA_FROZEN = card({ id: 'card-frozen', type: 'physical', last4: '9911', isFrozen: true });

type ViewProps = Parameters<typeof MoneyCardsView>[0];
const LIVE: ViewProps = {
  capabilities: { connectOnboarding: true, issuing: true, physicalCards: true },
  accountReady: true, onboardingStarted: true, justCompletedSetup: false,
  childWallets: [MIA, NOAH, OLA], cards: [MIA_ACTIVE, MIA_FROZEN], canManage: true,
};
const SETUP: ViewProps = { ...LIVE, accountReady: false, onboardingStarted: false, cards: [] };

const screen = (props: ViewProps) => render(h.hooks, createElement(MoneyCardsView, props));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);

/** The control inside the <label> a user reads. */
function labelled(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && text(node).startsWith(label));
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const PHYSICAL_TITLE = (name: string) => t('moneyCards.orderPhysicalCardFor', { name });
const LIMIT_LABEL = t('moneyCards.dailySpendLimitOptionalLeaveBlank');
const EDITOR_LIMIT = t('moneyCards.spendLimitBlankNoLimit');
const EDITOR_RESETS = t('moneyCards.resets');
const SAVE = t('moneyCards.saveControls');
const GENERIC = t('globalError.somethingWentWrong');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  for (const action of Object.values(actions)) action.mockReset();
  actions.startConnectOnboardingAction.mockResolvedValue({ ok: true, data: { url: 'https://connect.invalid/onboard' } });
  actions.issueCardAction.mockResolvedValue({ ok: true, data: { cardId: 'card-new' } });
  actions.setCardFrozenAction.mockResolvedValue({ ok: true });
  actions.updateCardControlsAction.mockResolvedValue({ ok: true });
  actions.prepareCardRevealAction.mockResolvedValue({ ok: false, error: 'Reveal is not available' });
  router.refresh.mockReset();
  vi.stubGlobal('window', { location: { href: 'https://app.invalid/wallet/cards' } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('cards are not configured for the family', () => {
  it('says spending cards are unavailable and offers nothing to press', () => {
    const tree = screen({ ...LIVE, capabilities: { connectOnboarding: false, issuing: false, physicalCards: false } });
    expect(has(tree, t('moneyCards.spendingCardsAreUnavailable'))).toBe(true);
    expect(has(tree, t('moneyCardsView.spendingCardsAreNotEnabled'))).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'button')).toEqual([]);
  });
});

describe('the card program still needs setting up', () => {
  it('CONTROL-EFBC7C0D08CC the setup button starts onboarding and sends the parent to the link it is given', async () => {
    const tree = screen(SETUP);
    const start = byName(tree, 'Get started — 5 mins');
    expect(start.props.disabled).toBe(false);
    await click(start);
    expect(actions.startConnectOnboardingAction).toHaveBeenCalledTimes(1);
    expect(actions.startConnectOnboardingAction).toHaveBeenCalledWith();
    expect(window.location.href).toBe('https://connect.invalid/onboard');
    expect(h.toasts.error).toEqual([]);
  });

  it('the setup button reads Continue setup once onboarding was started, and does the same thing', async () => {
    const tree = screen({ ...SETUP, onboardingStarted: true });
    expect(allByName(tree, 'Get started — 5 mins')).toEqual([]);
    await click(byName(tree, 'Continue setup'));
    expect(actions.startConnectOnboardingAction).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe('https://connect.invalid/onboard');
  });

  it('the setup button is busy while the link is fetched and a second press sends nothing', async () => {
    const gate = deferred<{ ok: true; data: { url: string } }>();
    actions.startConnectOnboardingAction.mockReturnValueOnce(gate.promise);
    const first = click(byName(screen(SETUP), 'Get started — 5 mins'));
    const busy = byName(screen(SETUP), 'Get started — 5 mins');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);
    await click(busy);
    expect(actions.startConnectOnboardingAction).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: true, data: { url: 'https://connect.invalid/second' } });
    await first;
    expect(window.location.href).toBe('https://connect.invalid/second');
    expect(byName(screen(SETUP), 'Get started — 5 mins').props.disabled).toBe(false);
  });

  it('the setup button shows the refusal, or a plain failure when the request throws, and stays on the page', async () => {
    actions.startConnectOnboardingAction.mockResolvedValueOnce({ ok: false, error: 'Only parents can set up payments.' });
    await click(byName(screen(SETUP), 'Get started — 5 mins'));
    expect(h.toasts.error).toEqual(['Only parents can set up payments.']);
    actions.startConnectOnboardingAction.mockRejectedValueOnce(new Error('network down'));
    await click(byName(screen(SETUP), 'Get started — 5 mins'));
    expect(h.toasts.error).toEqual(['Only parents can set up payments.', GENERIC]);
    expect(window.location.href).toBe('https://app.invalid/wallet/cards');
    expect(byName(screen(SETUP), 'Get started — 5 mins').props.disabled).toBe(false);
  });

  it('a member who cannot manage money is told to ask a parent and gets no setup button', () => {
    const tree = screen({ ...SETUP, canManage: false });
    expect(has(tree, t('moneyCards.askAParentToSetThis'))).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'button')).toEqual([]);
  });
});

describe('the verified banner after returning from setup', () => {
  const banner = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'div'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'p' && text(child) === t('moneyCards.accountVerifiedIssueVirtualCardsFor'))
    && nodes(node.props.children as ReactNode).filter((child) => child.type === 'button').length === 1);

  it('CONTROL-11176C96334E the banner close button takes the verified banner away', async () => {
    const props = { ...LIVE, justCompletedSetup: true };
    let tree = screen(props);
    const shown = banner(tree);
    expect(shown).toBeDefined();
    const close = nodes(shown!.props.children as ReactNode).filter((node) => node.type === 'button');
    expect(close).toHaveLength(1);
    expect(close[0].props.type).toBe('button');
    await click(close[0]);
    tree = screen(props);
    expect(has(tree, t('moneyCards.accountVerifiedIssueVirtualCardsFor'))).toBe(false);
    // Closing it wrote nothing.
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
  });

  it('the banner leaves on its own after six seconds, and never shows on an ordinary visit', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    expect(has(screen(LIVE), t('moneyCards.accountVerifiedIssueVirtualCardsFor'))).toBe(false);
    resetHookSlots(h.hooks);
    const props = { ...LIVE, justCompletedSetup: true };
    expect(has(screen(props), t('moneyCards.accountVerifiedIssueVirtualCardsFor'))).toBe(true);
    vi.advanceTimersByTime(5999);
    expect(has(screen(props), t('moneyCards.accountVerifiedIssueVirtualCardsFor'))).toBe(true);
    vi.advanceTimersByTime(1);
    expect(has(screen(props), t('moneyCards.accountVerifiedIssueVirtualCardsFor'))).toBe(false);
  });
});

describe('issuing cards', () => {
  const VIRTUAL = (childWalletId: string) => ({ childWalletId, type: 'virtual', spendLimitCents: null, spendWindow: 'per_authorization' });

  it('CONTROL-83285224B16A Issue all issues a virtual card to each child without one, reports the count and re-reads', async () => {
    const tree = screen(LIVE);
    expect(has(tree, t('moneyCards.childrenNoCards', { n: 2 }))).toBe(true);
    await click(byName(tree, t('moneyCards.issueAll')));
    // Noah and Ola, in order; never Mia, who already holds cards.
    expect(actions.issueCardAction.mock.calls).toEqual([[VIRTUAL(NOAH.id)], [VIRTUAL(OLA.id)]]);
    expect(h.toasts.success).toEqual([t('moneyCards.issuedVirtualCards', { count: 2 })]);
    expect(h.toasts.error).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    // What the re-read hands back: every child holds a card, so the prompt is gone.
    const after = screen({ ...LIVE, cards: [...LIVE.cards, card({ id: 'n1', childWalletId: NOAH.id }), card({ id: 'o1', childWalletId: OLA.id })] });
    expect(allByName(after, t('moneyCards.issueAll'))).toEqual([]);
    expect(has(after, t('moneyCardsView.noCardYetUseThe'))).toBe(false);
  });

  it('Issue all counts only the cards really issued and shows the reason for the one refused', async () => {
    actions.issueCardAction
      .mockResolvedValueOnce({ ok: true, data: { cardId: 'n1' } })
      .mockResolvedValueOnce({ ok: false, error: 'Finish account setup first.' });
    await click(byName(screen(LIVE), t('moneyCards.issueAll')));
    expect(actions.issueCardAction).toHaveBeenCalledTimes(2);
    expect(h.toasts.success).toEqual([t('moneyCards.issuedOneVirtualCard')]);
    expect(h.toasts.error).toEqual(['Finish account setup first.']);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('Issue all names the single child when only one lacks a card, and reports a thrown request', async () => {
    const props = { ...LIVE, childWallets: [MIA, NOAH] };
    expect(has(screen(props), t('moneyCards.childNoCard', { name: 'Noah' }))).toBe(true);
    actions.issueCardAction.mockRejectedValueOnce(new Error('card service timed out'));
    await click(byName(screen(props), t('moneyCards.issueAll')));
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toEqual(['card service timed out']);
    expect(byName(screen(props), t('moneyCards.issueAll')).props.disabled).toBe(false);
  });

  it('Issue all is busy while it runs, and holds the Virtual buttons of the children it is issuing for', async () => {
    const gate = deferred<{ ok: true }>();
    actions.issueCardAction.mockReturnValueOnce(gate.promise);
    const running = click(byName(screen(LIVE), t('moneyCards.issueAll')));
    const tree = screen(LIVE);
    const all = byName(tree, t('moneyCards.issueAll'));
    expect(all.props.disabled).toBe(true);
    expect(all.props['data-loading']).toBe(true);
    expect(allByName(tree, 'Virtual').map((button) => button.props.disabled)).toEqual([false, true, true]);
    await click(all);
    await click(allByName(tree, 'Virtual')[1]);
    expect(actions.issueCardAction).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: true });
    await running;
    expect(actions.issueCardAction).toHaveBeenCalledTimes(2);
    expect(byName(screen(LIVE), t('moneyCards.issueAll')).props.disabled).toBe(false);
  });

  it('CONTROL-6986F11FC04A a child\'s Virtual button issues that child a virtual card, says so and re-reads', async () => {
    const tree = screen(LIVE);
    const virtual = allByName(tree, 'Virtual');
    expect(virtual).toHaveLength(3);
    expect(virtual[1].props.type).toBe('button');
    await click(virtual[1]);
    expect(actions.issueCardAction.mock.calls).toEqual([[VIRTUAL(NOAH.id)]]);
    expect(h.toasts.success).toEqual([t('moneyCardsView.virtualCardCreated')]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    // The re-read shows the new card under Noah, and only Ola still has none.
    const after = screen({ ...LIVE, cards: [...LIVE.cards, card({ id: 'n1', childWalletId: NOAH.id, last4: '7001' })] });
    expect(has(after, '···· 7001')).toBe(true);
    expect(has(after, t('moneyCards.childNoCard', { name: 'Ola' }))).toBe(true);
  });

  it('a child\'s Virtual button is disabled while its card is being issued, then shows a refusal or a failure', async () => {
    const gate = deferred<{ ok: false; error: string }>();
    actions.issueCardAction.mockReturnValueOnce(gate.promise);
    const running = click(allByName(screen(LIVE), 'Virtual')[2]);
    const busy = allByName(screen(LIVE), 'Virtual');
    expect(busy.map((button) => button.props.disabled)).toEqual([false, false, true]);
    await click(busy[2]);
    expect(actions.issueCardAction).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: false, error: 'Household policy blocked this.' });
    await running;
    expect(h.toasts.error).toEqual(['Household policy blocked this.']);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    actions.issueCardAction.mockRejectedValueOnce(new Error('offline'));
    await click(allByName(screen(LIVE), 'Virtual')[2]);
    expect(h.toasts.error).toEqual(['Household policy blocked this.', GENERIC]);
    expect(allByName(screen(LIVE), 'Virtual')[2].props.disabled).toBe(false);
  });

  it('CONTROL-3D7F9C0DB73B a child\'s Physical button opens the order dialog for that child, and is absent without physical cards', async () => {
    let tree = screen(LIVE);
    expect(dialogs(tree)).toEqual([]);
    const physical = allByName(tree, t('moneyCardsView.physical'));
    expect(physical).toHaveLength(3);
    await click(physical[1]);
    tree = screen(LIVE);
    expect(dialogTitles(tree)).toEqual([PHYSICAL_TITLE('Noah')]);
    // Opening the dialog ordered nothing.
    expect(actions.issueCardAction).not.toHaveBeenCalled();

    resetHookSlots(h.hooks);
    const virtualOnly = screen({ ...LIVE, capabilities: { ...LIVE.capabilities, physicalCards: false } });
    expect(allByName(virtualOnly, t('moneyCardsView.physical'))).toEqual([]);
    expect(allByName(virtualOnly, 'Virtual')).toHaveLength(3);
  });
});

describe('ordering a physical card', () => {
  async function openFor(index: number) {
    await click(allByName(screen(LIVE), t('moneyCardsView.physical'))[index]);
    return screen(LIVE);
  }

  it('CONTROL-D553426D199D the order dialog closes when dismissed, ordering nothing', async () => {
    let tree: ReactNode = await openFor(2);
    expect(dialogTitles(tree)).toEqual([PHYSICAL_TITLE('Ola')]);
    await click(byName(tree, t('moneyCards.cancel')));
    tree = screen(LIVE);
    expect(dialogs(tree)).toEqual([]);
    expect(actions.issueCardAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-0D928214D820 the order dialog is titled with the child and its own close handler removes it', async () => {
    let tree: ReactNode = await openFor(0);
    const [dialog] = dialogs(tree);
    expect(dialog.props['aria-label']).toBe('Order physical card — Mia');
    (dialog.props.onClose as () => void)();
    tree = screen(LIVE);
    expect(dialogs(tree)).toEqual([]);
    expect(actions.issueCardAction).not.toHaveBeenCalled();
  });

  it('CONTROL-B0676424F9F8 submitting the order form orders a physical card for that child, says so, closes and re-reads', async () => {
    let tree: ReactNode = await openFor(1);
    change(labelled(tree, LIMIT_LABEL), '15');
    tree = screen(LIVE);
    await submit(form(tree));
    expect(actions.issueCardAction.mock.calls).toEqual([[{ childWalletId: NOAH.id, type: 'physical', spendLimitCents: 1500, spendWindow: 'daily' }]]);
    expect(h.toasts.success).toEqual([t('wallet.physicalCardOrdered', { name: 'Noah' })]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    tree = screen(LIVE);
    expect(dialogs(tree)).toEqual([]);
    // The re-read shows the physical card under Noah with its daily limit.
    const after = screen({ ...LIVE, cards: [...LIVE.cards, card({ id: 'n-phys', childWalletId: NOAH.id, type: 'physical', spendLimitCents: 1500, spendWindow: 'daily' })] });
    expect(has(after, '· $15 / day')).toBe(true);
  });

  it('CONTROL-C06C74B88941 the daily limit field takes what is typed and sends it in cents; blank orders with no limit', async () => {
    let tree: ReactNode = await openFor(1);
    const limit = labelled(tree, LIMIT_LABEL);
    expect(limit.props.type).toBe('number');
    expect(limit.props.value).toBe('');
    expect(limit.props.placeholder).toBe(t('moneyCardsView.noLimit'));
    change(limit, '42.5');
    tree = screen(LIVE);
    expect(labelled(tree, LIMIT_LABEL).props.value).toBe('42.5');
    await submit(form(tree));
    expect(actions.issueCardAction).toHaveBeenLastCalledWith({ childWalletId: NOAH.id, type: 'physical', spendLimitCents: 4250, spendWindow: 'daily' });

    tree = await openFor(2);
    expect(labelled(tree, LIMIT_LABEL).props.value).toBe('');
    await submit(form(tree));
    expect(actions.issueCardAction).toHaveBeenLastCalledWith({ childWalletId: OLA.id, type: 'physical', spendLimitCents: null, spendWindow: 'daily' });
  });

  it('CONTROL-C32D81A55364 Cancel is a plain button that closes the order dialog without submitting', async () => {
    let tree: ReactNode = await openFor(1);
    change(labelled(tree, LIMIT_LABEL), '15');
    tree = screen(LIVE);
    const cancel = byName(tree, t('moneyCards.cancel'));
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    tree = screen(LIVE);
    expect(dialogs(tree)).toEqual([]);
    expect(actions.issueCardAction).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-895D6E373D0A Order card is the form\'s submit, busy while the order is in flight, and a second submit sends nothing', async () => {
    let tree: ReactNode = await openFor(1);
    const order = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
    expect(order).toHaveLength(1);
    expect(text(order[0]).trim()).toBe(t('moneyCards.orderCard'));
    expect(order[0].props.disabled).toBe(false);

    const gate = deferred<{ ok: true }>();
    actions.issueCardAction.mockReturnValueOnce(gate.promise);
    const running = submit(form(tree));
    tree = screen(LIVE);
    const busy = byName(tree, t('moneyCards.orderCard'));
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);
    await submit(form(tree));
    expect(actions.issueCardAction).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: true });
    await running;
    expect(h.toasts.success).toEqual([t('wallet.physicalCardOrdered', { name: 'Noah' })]);
    expect(dialogs(screen(LIVE))).toEqual([]);
  });

  it('a physical card is not ordered with a daily limit above the $10,000 the card program allows', async () => {
    let tree: ReactNode = await openFor(1);
    change(labelled(tree, LIMIT_LABEL), '10000.01');
    await submit(form(screen(LIVE)));
    expect(actions.issueCardAction).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual(['The limit can’t be more than $10,000.']);
    tree = screen(LIVE);
    expect(dialogTitles(tree)).toEqual([PHYSICAL_TITLE('Noah')]);
    expect(byName(tree, t('moneyCards.orderCard')).props.disabled).toBe(false);
    change(labelled(tree, LIMIT_LABEL), '10000');
    await submit(form(screen(LIVE)));
    expect(actions.issueCardAction.mock.calls).toEqual([[{ childWalletId: NOAH.id, type: 'physical', spendLimitCents: 1_000_000, spendWindow: 'daily' }]]);
  });

  it('a refused or failed order shows why and leaves the dialog open with what was typed', async () => {
    let tree: ReactNode = await openFor(1);
    change(labelled(tree, LIMIT_LABEL), '15');
    actions.issueCardAction.mockResolvedValueOnce({ ok: false, error: 'Physical cards are not available.' });
    await submit(form(screen(LIVE)));
    actions.issueCardAction.mockRejectedValueOnce(new Error('offline'));
    await submit(form(screen(LIVE)));
    expect(h.toasts.error).toEqual(['Physical cards are not available.', GENERIC]);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    tree = screen(LIVE);
    expect(dialogTitles(tree)).toEqual([PHYSICAL_TITLE('Noah')]);
    expect(labelled(tree, LIMIT_LABEL).props.value).toBe('15');
    expect(byName(tree, t('moneyCards.orderCard')).props.disabled).toBe(false);
  });
});

describe('a child\'s cards', () => {
  it('CONTROL-7F8894EA3344 each card is a row under its child showing its number ending, state, limit and blocks', () => {
    const tree = screen(LIVE);
    const all = text(tree);
    expect(all).toContain('Visa card ···· 4242');
    expect(all).toContain(`${t('moneyCardsView.physical')} card ···· 9911`);
    expect(all).toContain('· $10 / day');
    expect(all).toContain('· 1 blocked');
    expect(all).toContain('2 cards');
    expect(all.split(t('moneyCards.active'))).toHaveLength(2);
    expect(all.split(t('moneyCards.frozen'))).toHaveLength(2);
    // One row of controls per card, and none for the children with no card.
    expect(allByName(tree, t('moneyCards.reveal'))).toHaveLength(2);
    expect(allByName(tree, t('moneyCards.controls'))).toHaveLength(2);
    expect([...allByName(tree, 'Freeze'), ...allByName(tree, 'Unfreeze')]).toHaveLength(2);
    expect(all.split(t('moneyCardsView.noCardYetUseThe'))).toHaveLength(3);
  });

  it('a member who cannot manage money sees the cards and no control at all', () => {
    const tree = screen({ ...LIVE, canManage: false, justCompletedSetup: false });
    expect(text(tree)).toContain('Visa card ···· 4242');
    expect(nodes(tree).filter((node) => node.type === 'button')).toEqual([]);
  });

  it('a family with no child wallets is told to add children', () => {
    const tree = screen({ ...LIVE, childWallets: [], cards: [] });
    expect(has(tree, t('moneyCards.noChildWallets'))).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'button')).toEqual([]);
  });

  it('CONTROL-60F834DC94FD Reveal opens the secure card-details dialog for that card and child', async () => {
    let tree = screen(LIVE);
    await click(allByName(tree, t('moneyCards.reveal'))[1]);
    tree = screen(LIVE);
    await settle();
    tree = screen(LIVE);
    expect(dialogTitles(tree)).toEqual([t('cardReveal.cardDetailsFor', { name: 'Mia' })]);
    expect(actions.prepareCardRevealAction).toHaveBeenCalledTimes(1);
    expect(actions.prepareCardRevealAction).toHaveBeenCalledWith(MIA_FROZEN.id);
    // The reveal could not start here; the dialog says why instead of staying blank.
    expect(has(tree, 'Reveal is not available')).toBe(true);
  });

  it('CONTROL-F68A58B18026 the card-details dialog goes away through its own close handler', async () => {
    let tree = screen(LIVE);
    await click(allByName(tree, t('moneyCards.reveal'))[0]);
    tree = screen(LIVE);
    await settle();
    const [dialog] = dialogs(tree);
    expect(dialog.props['aria-label']).toBe("Mia's card details");
    expect(actions.prepareCardRevealAction).toHaveBeenCalledWith(MIA_ACTIVE.id);
    (dialog.props.onClose as () => void)();
    tree = screen(LIVE);
    expect(dialogs(tree)).toEqual([]);
  });

  it('CONTROL-2B229EBE8FD2 Controls opens that card\'s editor, opens the other card\'s instead, and closes it again', async () => {
    let tree = screen(LIVE);
    expect(allByName(tree, SAVE)).toEqual([]);
    await click(allByName(tree, t('moneyCards.controls'))[0]);
    tree = screen(LIVE);
    expect(allByName(tree, SAVE)).toHaveLength(1);
    expect(labelled(tree, EDITOR_LIMIT).props.value).toBe('10');
    await click(allByName(tree, t('moneyCards.controls'))[1]);
    tree = screen(LIVE);
    expect(allByName(tree, SAVE)).toHaveLength(1);
    expect(labelled(tree, EDITOR_LIMIT).props.value).toBe('');
    await click(allByName(tree, t('moneyCards.controls'))[1]);
    tree = screen(LIVE);
    expect(allByName(tree, SAVE)).toEqual([]);
    expect(actions.updateCardControlsAction).not.toHaveBeenCalled();
  });

  it('CONTROL-2CDC86576E6C Freeze freezes that card and Unfreeze unfreezes the other, each saying so and re-reading', async () => {
    let tree = screen(LIVE);
    await click(byName(tree, 'Freeze'));
    expect(actions.setCardFrozenAction.mock.calls).toEqual([[{ cardId: MIA_ACTIVE.id, frozen: true }]]);
    expect(h.toasts.success).toEqual(['Card frozen']);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    // The re-read shows both cards frozen, each now offering Unfreeze.
    const bothFrozen = { ...LIVE, cards: [{ ...MIA_ACTIVE, isFrozen: true }, MIA_FROZEN] };
    tree = screen(bothFrozen);
    expect(allByName(tree, 'Freeze')).toEqual([]);
    expect(allByName(tree, 'Unfreeze')).toHaveLength(2);
    expect(text(tree).split(t('moneyCards.frozen'))).toHaveLength(3);

    await click(allByName(tree, 'Unfreeze')[1]);
    expect(actions.setCardFrozenAction).toHaveBeenLastCalledWith({ cardId: MIA_FROZEN.id, frozen: false });
    expect(h.toasts.success).toEqual(['Card frozen', 'Card unfrozen']);
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it('Freeze is disabled while the request runs, a second press sends nothing, and a refusal or failure is shown', async () => {
    const gate = deferred<{ ok: false; error: string }>();
    actions.setCardFrozenAction.mockReturnValueOnce(gate.promise);
    const running = click(byName(screen(LIVE), 'Freeze'));
    const tree = screen(LIVE);
    expect(byName(tree, 'Freeze').props.disabled).toBe(true);
    expect(byName(tree, 'Unfreeze').props.disabled).toBe(false);
    await click(byName(tree, 'Freeze'));
    expect(actions.setCardFrozenAction).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: false, error: 'Card not found.' });
    await running;
    expect(h.toasts.error).toEqual(['Card not found.']);
    expect(router.refresh).not.toHaveBeenCalled();
    actions.setCardFrozenAction.mockRejectedValueOnce(new Error('offline'));
    await click(byName(screen(LIVE), 'Freeze'));
    expect(h.toasts.error).toEqual(['Card not found.', GENERIC]);
    expect(h.toasts.success).toEqual([]);
    expect(byName(screen(LIVE), 'Freeze').props.disabled).toBe(false);
  });
});

describe('a card\'s spending controls', () => {
  async function openEditor(index = 0) {
    await click(allByName(screen(LIVE), t('moneyCards.controls'))[index]);
    return screen(LIVE);
  }
  const save = async () => { await click(byName(screen(LIVE), SAVE)); };

  it('CONTROL-03D456758BF8 the editor opens with the card\'s saved limit, window and blocked categories, and saves them unchanged', async () => {
    const tree = await openEditor();
    expect(labelled(tree, EDITOR_LIMIT).props.value).toBe('10');
    expect(labelled(tree, EDITOR_RESETS).props.value).toBe('daily');
    await save();
    expect(actions.updateCardControlsAction.mock.calls).toEqual([[{ cardId: MIA_ACTIVE.id, spendLimitCents: 1000, spendWindow: 'daily', blockedCategories: ['liquor_stores'] }]]);
  });

  it('CONTROL-31848F5C75B1 the spend limit label names a number field showing the card\'s limit in dollars', async () => {
    const tree = await openEditor();
    const limit = labelled(tree, EDITOR_LIMIT);
    expect(limit.type).toBe('input');
    expect(limit.props.type).toBe('number');
    expect(limit.props.placeholder).toBe(t('moneyCards.noLimit'));
    change(limit, '3');
    await save();
    expect(actions.updateCardControlsAction).toHaveBeenLastCalledWith(expect.objectContaining({ cardId: MIA_ACTIVE.id, spendLimitCents: 300 }));
  });

  it('CONTROL-343FEBD0DE20 the spend limit field saves what is typed in cents, blank as no limit, and refuses zero or less', async () => {
    let tree: ReactNode = await openEditor();
    change(labelled(tree, EDITOR_LIMIT), '25.5');
    tree = screen(LIVE);
    expect(labelled(tree, EDITOR_LIMIT).props.value).toBe('25.5');
    await save();
    expect(actions.updateCardControlsAction).toHaveBeenLastCalledWith({ cardId: MIA_ACTIVE.id, spendLimitCents: 2550, spendWindow: 'daily', blockedCategories: ['liquor_stores'] });

    tree = await openEditor();
    change(labelled(tree, EDITOR_LIMIT), '  ');
    await save();
    expect(actions.updateCardControlsAction).toHaveBeenLastCalledWith(expect.objectContaining({ spendLimitCents: null }));
    expect(actions.updateCardControlsAction).toHaveBeenCalledTimes(2);

    tree = await openEditor();
    change(labelled(tree, EDITOR_LIMIT), '0');
    await save();
    change(labelled(screen(LIVE), EDITOR_LIMIT), '-5');
    await save();
    expect(h.toasts.error).toEqual([t('moneyCardsView.enterAValidLimitOr'), t('moneyCardsView.enterAValidLimitOr')]);
    expect(actions.updateCardControlsAction).toHaveBeenCalledTimes(2);
    // Refused, so the editor is still open with what was typed.
    expect(labelled(screen(LIVE), EDITOR_LIMIT).props.value).toBe('-5');
  });

  it('a spend limit above the $10,000 the card program allows is refused with the cap named, never saved as a different number', async () => {
    let tree: ReactNode = await openEditor();
    change(labelled(tree, EDITOR_LIMIT), '20000');
    await save();
    // The server lowers anything above the cap to the cap; the editor must not
    // send it and then say "Controls saved" for a number nobody typed.
    expect(actions.updateCardControlsAction).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual(['The limit can’t be more than $10,000.']);
    expect(h.toasts.success).toEqual([]);
    tree = screen(LIVE);
    expect(labelled(tree, EDITOR_LIMIT).props.value).toBe('20000');
    // Exactly the cap is a limit a parent may set.
    change(labelled(tree, EDITOR_LIMIT), '10000');
    await save();
    expect(actions.updateCardControlsAction.mock.calls).toEqual([[{ cardId: MIA_ACTIVE.id, spendLimitCents: 1_000_000, spendWindow: 'daily', blockedCategories: ['liquor_stores'] }]]);
    expect(h.toasts.success).toEqual([t('moneyCardsView.controlsSaved')]);
  });

  it('CONTROL-EAFF9C723A46 the Resets label names a select offering every reset window', async () => {
    const tree = await openEditor();
    const resets = labelled(tree, EDITOR_RESETS);
    expect(resets.type).toBe('select');
    const options = nodes(resets.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((option) => [option.props.value, text(option)])).toEqual(SPEND_WINDOWS.map((w) => [w.value, w.label]));
    expect(options).toHaveLength(5);
    change(resets, 'monthly');
    await save();
    expect(actions.updateCardControlsAction).toHaveBeenLastCalledWith(expect.objectContaining({ spendWindow: 'monthly' }));
  });

  it('CONTROL-49E1DD77102E picking a reset window shows it selected and saves it', async () => {
    let tree: ReactNode = await openEditor();
    change(labelled(tree, EDITOR_RESETS), 'weekly');
    tree = screen(LIVE);
    expect(labelled(tree, EDITOR_RESETS).props.value).toBe('weekly');
    await save();
    expect(actions.updateCardControlsAction.mock.calls).toEqual([[{ cardId: MIA_ACTIVE.id, spendLimitCents: 1000, spendWindow: 'weekly', blockedCategories: ['liquor_stores'] }]]);
  });

  it('CONTROL-E70CF6B93DAA a category chip blocks that category, a blocked one unblocks, and the choice is saved', async () => {
    let tree: ReactNode = await openEditor();
    const chip = (in_: ReactNode, name: string) => byName(in_, name);
    expect(chip(tree, '🍷 Liquor stores').props.className).toContain('text-danger');
    expect(chip(tree, '🍔 Fast food').props.className).not.toContain('text-danger');
    expect(chip(tree, '🍔 Fast food').props.type).toBe('button');
    await click(chip(tree, '🍔 Fast food'));
    tree = screen(LIVE);
    expect(chip(tree, '🍔 Fast food').props.className).toContain('text-danger');
    await click(chip(tree, '🍷 Liquor stores'));
    await click(chip(screen(LIVE), '🎰 Gambling & casinos'));
    tree = screen(LIVE);
    expect(chip(tree, '🍷 Liquor stores').props.className).not.toContain('text-danger');
    await save();
    expect(actions.updateCardControlsAction.mock.calls).toEqual([[{
      cardId: MIA_ACTIVE.id, spendLimitCents: 1000, spendWindow: 'daily',
      blockedCategories: ['fast_food_restaurants', 'betting_casino_gambling'],
    }]]);
  });

  it('CONTROL-726ECFCF69E3 Save controls saves the card, says so, closes the editor and re-reads', async () => {
    let tree: ReactNode = await openEditor();
    change(labelled(tree, EDITOR_LIMIT), '40');
    change(labelled(tree, EDITOR_RESETS), 'weekly');
    await click(byName(tree, '🍔 Fast food'));
    tree = screen(LIVE);
    const button = byName(tree, SAVE);
    expect(button.props.disabled).toBe(false);
    await click(button);
    expect(actions.updateCardControlsAction.mock.calls).toEqual([[{
      cardId: MIA_ACTIVE.id, spendLimitCents: 4000, spendWindow: 'weekly', blockedCategories: ['liquor_stores', 'fast_food_restaurants'],
    }]]);
    expect(h.toasts.success).toEqual([t('moneyCardsView.controlsSaved')]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(allByName(screen(LIVE), SAVE)).toEqual([]);
    // The re-read shows the new limit, window and block count on the card's row.
    const after = screen({ ...LIVE, cards: [{ ...MIA_ACTIVE, spendLimitCents: 4000, spendWindow: 'weekly', blockedCategories: ['liquor_stores', 'fast_food_restaurants'] }, MIA_FROZEN] });
    expect(text(after)).toContain('· $40 / week');
    expect(text(after)).toContain('· 2 blocked');
  });

  it('Save controls is busy while saving, a second press sends nothing, and a refusal or failure keeps the editor open', async () => {
    let tree: ReactNode = await openEditor(1);
    change(labelled(tree, EDITOR_LIMIT), '7');
    const gate = deferred<{ ok: false; error: string }>();
    actions.updateCardControlsAction.mockReturnValueOnce(gate.promise);
    const running = click(byName(screen(LIVE), SAVE));
    tree = screen(LIVE);
    expect(byName(tree, SAVE).props.disabled).toBe(true);
    expect(byName(tree, SAVE).props['data-loading']).toBe(true);
    await click(byName(tree, SAVE));
    expect(actions.updateCardControlsAction).toHaveBeenCalledTimes(1);
    expect(actions.updateCardControlsAction).toHaveBeenCalledWith({ cardId: MIA_FROZEN.id, spendLimitCents: 700, spendWindow: 'per_authorization', blockedCategories: [] });
    gate.resolve({ ok: false, error: 'Only parents can set spending controls.' });
    await running;
    actions.updateCardControlsAction.mockRejectedValueOnce(new Error('offline'));
    await save();
    expect(h.toasts.error).toEqual(['Only parents can set spending controls.', GENERIC]);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    tree = screen(LIVE);
    expect(labelled(tree, EDITOR_LIMIT).props.value).toBe('7');
    expect(byName(tree, SAVE).props.disabled).toBe(false);
  });
});
