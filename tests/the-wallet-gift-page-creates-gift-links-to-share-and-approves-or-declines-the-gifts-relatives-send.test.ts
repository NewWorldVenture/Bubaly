// components/wallet/gift-view.tsx — the Family Wallet's gifts page. A parent
// creates a shareable gift link per child (occasion, suggested amounts, a
// message), shares it by copying it or showing its QR code, and approves or
// declines the gifts relatives send through it. Every control on the page and
// in its two dialogs is driven here the way a user would: click, pick, type,
// submit; and the outcome is read back from the server action's arguments, the
// screen, the clipboard and the toasts.
//
// The REAL GiftView, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the three server actions, the router, the
// clipboard, toast, confirm, the locale provider, the QR renderer and the UI
// primitives (plain host elements). The lists are a server read handed in as
// props, so after a write the screen changes when the component asks the router
// to refresh.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { ChildOpt, GiftLinkRow, PendingGift } from '@/components/wallet/gift-view';
import { change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: boolean; error?: string };
type ConfirmRequest = { title: string; body?: string; confirmLabel?: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  create: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  approve: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  dismiss: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  refresh: vi.fn<() => void>(),
  writeText: vi.fn<(value: string) => Promise<void>>(),
  asked: [] as ConfirmRequest[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: actions.refresh }) }));
vi.mock('@/app/(app)/wallet/actions', () => ({
  createGiftLinkAction: actions.create,
  approveGiftAction: actions.approve,
  dismissGiftAction: actions.dismiss,
}));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness's confirm (it answers h.confirmAnswer), also keeping what was asked.
vi.mock('@/components/ui/confirm', async () => {
  const ask = (await import('./helpers/module-harness')).confirmModule(h).useConfirm();
  return { useConfirm: () => async (request: ConfirmRequest) => { actions.asked.push(request); return ask(); } };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/wallet/wallet-subnav', () => ({ WalletSubnav: () => null }));
// The QR renderer draws an SVG from a library; what matters here is WHAT it encodes.
vi.mock('@/components/ui/qr-code', async () => {
  const { createElement: el } = await import('react');
  return { QrCode: ({ value }: { value: string }) => el('figure', { 'data-qr': value }) };
});

const { GiftView } = await import('@/components/wallet/gift-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const ORIGIN = 'https://family.example';

const MIA: ChildOpt = { id: 'wallet-mia', name: 'Mia' };
const LEO: ChildOpt = { id: 'wallet-leo', name: 'Leo' };
const BIRTHDAY: GiftLinkRow = { id: 'link-1', token: 'gift_aaa111', occasion: 'birthday', isActive: true, childName: 'Mia' };
const RETIRED: GiftLinkRow = { id: 'link-2', token: 'gift_bbb222', occasion: null, isActive: false, childName: null };
const FROM_ROSE: PendingGift = { id: 'gift-1', giverName: 'Grandma Rose', amountCents: 5000, message: 'Happy birthday', occasion: 'birthday', childName: 'Mia' };
const FROM_OMAR: PendingGift = { id: 'gift-2', giverName: 'Uncle Omar', amountCents: 2550, message: null, occasion: null, childName: null };

let props: { links: GiftLinkRow[]; pending: PendingGift[]; childOptions: ChildOpt[]; canManage: boolean };

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  actions.create.mockReset().mockResolvedValue({ ok: true });
  actions.approve.mockReset().mockResolvedValue({ ok: true });
  actions.dismiss.mockReset().mockResolvedValue({ ok: true });
  actions.refresh.mockReset();
  actions.writeText.mockReset().mockResolvedValue(undefined);
  actions.asked.length = 0;
  // The browser the page runs in: an origin for the full link, and a clipboard.
  vi.stubGlobal('window', { location: { origin: ORIGIN } });
  vi.stubGlobal('navigator', { clipboard: { writeText: actions.writeText } });
  props = { links: [BIRTHDAY, RETIRED], pending: [FROM_ROSE, FROM_OMAR], childOptions: [MIA, LEO], canManage: true };
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(GiftView, props));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
/** Buttons by the words on them, in page order. */
const reading = (tree: ReactNode, label: string) => buttons(tree).filter((node) => text(node).trim() === label);
/** Buttons by their accessible name, in page order. */
const labelled = (tree: ReactNode, label: string) => buttons(tree).filter((node) => node.props['aria-label'] === label);

/** The one button reading these words. */
function button(tree: ReactNode, label: string): Node {
  const found = reading(tree, label);
  expect(found, `one button reading "${label}"`).toHaveLength(1);
  return found[0];
}
/** The page header, where the page's own action sits. */
function header(tree: ReactNode): Node {
  const found = nodes(tree).filter((node) => node.type === 'header');
  expect(found).toHaveLength(1);
  return found[0];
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
  .map((node) => [node.props.value, text(node)]);
/** The open form's own submit button. */
function submitButton(tree: ReactNode): Node {
  const found = buttons(form(tree).props.children as ReactNode).filter((node) => node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
}
async function open(node: Node): Promise<ReactNode> {
  await click(node);
  return screen();
}
const openCreate = () => open(button(header(screen()), t('gift.newGiftLink')));
/** The QR dialog of the link at this position in the list. */
async function openQr(index: number): Promise<ReactNode> {
  const found = labelled(screen(), t('gift.showQrCode'));
  expect(found).toHaveLength(props.links.length);
  return open(found[index]);
}
/** A promise the test settles, to look at the screen while a request is in flight. */
function held() {
  let release!: (result: Result) => void;
  const promise = new Promise<Result>((resolve) => { release = resolve; });
  return { promise, release };
}

describe('the wallet gift page', () => {
  it('lists each gift waiting for approval with its amount, giver, child and message, and each link with its child, occasion and path', () => {
    const tree = screen();
    expect(has(tree, t('gift.giftsToApprove'))).toBe(true);
    expect(has(tree, '$50 ')).toBe(true);
    expect(has(tree, 'Grandma Rose')).toBe(true);
    expect(has(tree, '“Happy birthday”')).toBe(true);
    expect(has(tree, '$25.50')).toBe(true);
    expect(has(tree, 'Uncle Omar')).toBe(true);
    expect(has(tree, `Mia · ${t('gift.occasionBirthday')}`)).toBe(true);
    expect(has(tree, '/gift/gift_aaa111')).toBe(true);
    // A link with no child and no occasion still reads as something.
    expect(has(tree, `${t('gift.child')} · ${t('gift.occasionGift')}`)).toBe(true);
    expect(has(tree, '/gift/gift_bbb222')).toBe(true);
  });

  it('shows no approval heading when nothing is waiting', () => {
    props.pending = [];
    const tree = screen();
    expect(has(tree, t('gift.giftsToApprove'))).toBe(false);
    expect(reading(tree, t('giftView.approve'))).toHaveLength(0);
  });

  it('a member who cannot manage the wallet gets no New Gift Link, Approve or Decline', () => {
    props.canManage = false;
    props.links = [];
    const tree = screen();
    expect(reading(tree, t('gift.newGiftLink'))).toHaveLength(0);
    expect(reading(tree, t('giftView.approve'))).toHaveLength(0);
    expect(labelled(tree, t('giftView.decline'))).toHaveLength(0);
    expect(has(tree, t('gift.noGiftLinksYet'))).toBe(true);
  });

  it('CONTROL-7C0036E7B918 the header New Gift Link button opens the New Gift Link dialog', async () => {
    const before = screen();
    expect(dialogs(before)).toHaveLength(0);
    const opener = button(header(before), t('gift.newGiftLink'));
    expect(reading(before, t('gift.newGiftLink'))).toEqual([opener]);
    await click(opener);
    expect(dialogTitles(screen())).toEqual([t('gift.newGiftLink')]);
  });

  it('CONTROL-1D06F0321836 Approve credits that gift, says how much went to whom, and refreshes the page', async () => {
    const approve = reading(screen(), t('giftView.approve'));
    expect(approve).toHaveLength(2);
    await click(approve[0]);
    expect(actions.approve.mock.calls).toEqual([[{ giftPaymentId: 'gift-1' }]]);
    expect(h.toasts.success).toEqual([t('gift.addedAmountToName', { amount: '$50', name: 'Mia' })]);
    expect(actions.refresh).toHaveBeenCalledTimes(1);

    // The second row is the second gift; with no child named, the toast names the wallet.
    await click(reading(screen(), t('giftView.approve'))[1]);
    expect(actions.approve.mock.calls[1]).toEqual([{ giftPaymentId: 'gift-2' }]);
    expect(h.toasts.success[1]).toBe(t('gift.addedAmountToTheWallet', { amount: '$25.50' }));
    expect(actions.refresh).toHaveBeenCalledTimes(2);
    expect(actions.dismiss).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-1D06F0321836 an approval the server refuses shows its reason and neither toasts success nor refreshes', async () => {
    actions.approve.mockResolvedValue({ ok: false, error: 'This gift was already applied.' });
    await click(reading(screen(), t('giftView.approve'))[0]);
    expect(h.toasts.error).toEqual(['This gift was already applied.']);
    expect(h.toasts.success).toEqual([]);
    expect(actions.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-61F917529F2A Decline is named for what it does, cancels that gift, says so, and refreshes the page', async () => {
    const decline = labelled(screen(), t('giftView.decline'));
    expect(decline).toHaveLength(2);
    expect(t('giftView.decline')).toBe('Decline');
    await click(decline[1]);
    expect(actions.asked).toHaveLength(1);
    expect(actions.dismiss.mock.calls).toEqual([[{ giftPaymentId: 'gift-2' }]]);
    expect(h.toasts.success).toEqual([t('giftView.giftDeclined')]);
    expect(actions.refresh).toHaveBeenCalledTimes(1);
    expect(actions.approve).not.toHaveBeenCalled();
  });

  it('CONTROL-61F917529F2A a decline the server refuses shows its reason and neither toasts success nor refreshes', async () => {
    actions.dismiss.mockResolvedValue({ ok: false, error: 'Gift not found.' });
    await click(labelled(screen(), t('giftView.decline'))[0]);
    expect(actions.dismiss.mock.calls).toEqual([[{ giftPaymentId: 'gift-1' }]]);
    expect(h.toasts.error).toEqual(['Gift not found.']);
    expect(h.toasts.success).toEqual([]);
    expect(actions.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-61F917529F2A Decline asks first, naming the amount and the giver, and a No leaves the gift waiting', async () => {
    h.confirmAnswer = false;
    await click(labelled(screen(), t('giftView.decline'))[1]);
    expect(actions.asked).toEqual([{
      title: t('giftView.declineGiftFrom', { amount: '$25.50', name: 'Uncle Omar' }),
      body: t('giftView.aDeclinedGiftIsNotAdded'),
      confirmLabel: t('giftView.decline'),
    }]);
    expect(actions.asked[0].title).toBe('Decline the $25.50 gift from Uncle Omar?');
    expect(actions.dismiss).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(actions.refresh).not.toHaveBeenCalled();
    // Nothing is left locked: the same button asks again, and a Yes declines.
    h.confirmAnswer = true;
    const again = labelled(screen(), t('giftView.decline'))[1];
    expect(again.props.disabled).toBe(false);
    await click(again);
    expect(actions.asked).toHaveLength(2);
    expect(actions.dismiss.mock.calls).toEqual([[{ giftPaymentId: 'gift-2' }]]);
  });

  it('CONTROL-61F917529F2A Decline on a gift with no giver name still asks, about the amount', async () => {
    props.pending = [{ ...FROM_ROSE, giverName: null }];
    h.confirmAnswer = false;
    await click(labelled(screen(), t('giftView.decline'))[0]);
    expect(actions.asked.map((request) => request.title)).toEqual([t('giftView.declineThisGift', { amount: '$50' })]);
    expect(actions.asked[0].title).toBe('Decline this $50 gift?');
    expect(actions.dismiss).not.toHaveBeenCalled();
  });

  it('CONTROL-1D06F0321836 a second tap on Approve while the first is in flight sends nothing more, and the row is locked until the answer', async () => {
    const pending = held();
    actions.approve.mockReturnValue(pending.promise);
    const approve = reading(screen(), t('giftView.approve'))[0];
    expect(approve.props.disabled).toBe(false);
    const first = (approve.props.onClick as () => Promise<void>)();
    const second = (approve.props.onClick as () => Promise<void>)();
    await settle();
    expect(actions.approve).toHaveBeenCalledTimes(1);
    const busy = screen();
    expect(reading(busy, t('giftView.approve')).map((node) => node.props.disabled)).toEqual([true, true]);
    expect(labelled(busy, t('giftView.decline')).map((node) => node.props.disabled)).toEqual([true, true]);

    pending.release({ ok: false, error: 'Blocked by the household policy.' });
    await Promise.all([first, second]);
    expect(actions.approve).toHaveBeenCalledTimes(1);
    expect(h.toasts).toEqual({ success: [], error: ['Blocked by the household policy.'] });
    // Refused, so the gift is still there to act on.
    const after = screen();
    expect(reading(after, t('giftView.approve')).map((node) => node.props.disabled)).toEqual([false, false]);
    expect(labelled(after, t('giftView.decline')).map((node) => node.props.disabled)).toEqual([false, false]);
  });

  it('CONTROL-61F917529F2A a second tap on Decline while the first is in flight asks once and declines once', async () => {
    const pending = held();
    actions.dismiss.mockReturnValue(pending.promise);
    const decline = labelled(screen(), t('giftView.decline'))[0];
    const first = (decline.props.onClick as () => Promise<void>)();
    const second = (decline.props.onClick as () => Promise<void>)();
    await settle();
    expect(actions.asked).toHaveLength(1);
    expect(actions.dismiss).toHaveBeenCalledTimes(1);
    expect(labelled(screen(), t('giftView.decline')).map((node) => node.props.disabled)).toEqual([true, true]);
    pending.release({ ok: true });
    await Promise.all([first, second]);
    expect(actions.dismiss).toHaveBeenCalledTimes(1);
    expect(h.toasts.success).toEqual([t('giftView.giftDeclined')]);
    expect(actions.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-160E18D4AB99 with no links yet, the empty state explains and its own New Gift Link button opens the dialog', async () => {
    props.links = [];
    const before = screen();
    expect(has(before, t('gift.noGiftLinksYet'))).toBe(true);
    expect(has(before, t('giftView.createALinkAndShare'))).toBe(true);
    const inHeader = button(header(before), t('gift.newGiftLink'));
    const both = reading(before, t('gift.newGiftLink'));
    expect(both).toHaveLength(2);
    const inEmptyState = both.filter((node) => node !== inHeader);
    expect(inEmptyState).toHaveLength(1);
    await click(inEmptyState[0]);
    expect(dialogTitles(screen())).toEqual([t('gift.newGiftLink')]);
  });

  it('CONTROL-5CF84CF3FBA0 the New Gift Link dialog closes by its own close and leaves the page as it was', async () => {
    const tree = await openCreate();
    const dialog = dialogs(tree);
    expect(dialog).toHaveLength(1);
    (dialog[0].props.onClose as () => void)();
    const after = screen();
    expect(dialogs(after)).toHaveLength(0);
    expect(actions.create).not.toHaveBeenCalled();
    expect(actions.refresh).not.toHaveBeenCalled();
    // And it opens again afterwards.
    expect(dialogTitles(await openCreate())).toEqual([t('gift.newGiftLink')]);
  });

  it('CONTROL-3B9A5F62FEA3 Show QR code opens that link’s QR, encoding its full address', async () => {
    expect(dialogs(screen())).toHaveLength(0);
    const first = await openQr(0);
    expect(dialogTitles(first)).toEqual([t('gift.scanToGift')]);
    expect(nodes(first).filter((node) => node.type === 'figure').map((node) => node.props['data-qr'])).toEqual([`${ORIGIN}/gift/gift_aaa111`]);
    expect(has(dialogs(first)[0], `${ORIGIN}/gift/gift_aaa111`)).toBe(true);
    expect(has(dialogs(first)[0], `Mia · ${t('gift.occasionBirthday')}${t('gift.pointAPhoneCameraAtThis')}`)).toBe(true);
    (dialogs(first)[0].props.onClose as () => void)();

    // The second link's button shows the second link, not the first.
    const second = await openQr(1);
    expect(nodes(second).filter((node) => node.type === 'figure').map((node) => node.props['data-qr'])).toEqual([`${ORIGIN}/gift/gift_bbb222`]);
  });

  it('CONTROL-7ED40012EE5E Copy puts that link’s full address on the clipboard and says it was copied, then offers Copy again', async () => {
    vi.useFakeTimers();
    const copy = reading(screen(), 'Copy');
    expect(copy).toHaveLength(2);
    await (copy[1].props.onClick as () => Promise<void>)();
    expect(actions.writeText.mock.calls).toEqual([[`${ORIGIN}/gift/gift_bbb222`]]);
    expect(h.toasts.success).toEqual([t('giftView.linkCopied')]);
    const copied = screen();
    expect(reading(copied, 'Copied')).toHaveLength(1);
    expect(reading(copied, 'Copy')).toEqual([expect.objectContaining({ type: 'button' })]);

    await vi.advanceTimersByTimeAsync(1500);
    const later = screen();
    expect(reading(later, 'Copied')).toHaveLength(0);
    expect(reading(later, 'Copy')).toHaveLength(2);
  });

  it('CONTROL-7ED40012EE5E a Copy the browser refuses says it could not copy, and does not claim Copied', async () => {
    actions.writeText.mockRejectedValue(new Error('NotAllowedError'));
    await click(reading(screen(), 'Copy')[0]);
    expect(actions.writeText.mock.calls).toEqual([[`${ORIGIN}/gift/gift_aaa111`]]);
    expect(h.toasts).toEqual({ success: [], error: [t('payHandleManager.couldNotCopy')] });
    expect(t('payHandleManager.couldNotCopy')).toBe('Could not copy');
    const after = screen();
    expect(reading(after, 'Copied')).toHaveLength(0);
    expect(reading(after, 'Copy')).toHaveLength(2);
  });

  it('CONTROL-D37CCC1E7D35 a Copy link the browser refuses, with no clipboard at all, says it could not copy', async () => {
    vi.stubGlobal('navigator', {});
    const tree = await openQr(1);
    await click(button(dialogs(tree)[0], 'Copy link'));
    expect(h.toasts).toEqual({ success: [], error: [t('payHandleManager.couldNotCopy')] });
    const after = screen();
    expect(reading(dialogs(after)[0], 'Copied!')).toHaveLength(0);
    expect(reading(dialogs(after)[0], 'Copy link')).toHaveLength(1);
  });

  it('CONTROL-5D8F97CA39B4 the QR dialog closes by its own close', async () => {
    const tree = await openQr(0);
    const dialog = dialogs(tree);
    expect(dialog.map((node) => node.props['aria-label'])).toEqual([t('gift.scanToGift')]);
    (dialog[0].props.onClose as () => void)();
    const after = screen();
    expect(dialogs(after)).toHaveLength(0);
    expect(nodes(after).filter((node) => node.type === 'figure')).toHaveLength(0);
  });

  it('CONTROL-D37CCC1E7D35 Copy link inside the QR dialog copies the address the code encodes and says it was copied', async () => {
    const tree = await openQr(0);
    const copy = button(dialogs(tree)[0], 'Copy link');
    await click(copy);
    expect(actions.writeText.mock.calls).toEqual([[`${ORIGIN}/gift/gift_aaa111`]]);
    expect(h.toasts.success).toEqual([t('giftView.linkCopied')]);
    const copied = screen();
    expect(reading(dialogs(copied)[0], 'Copied!')).toHaveLength(1);
    expect(reading(dialogs(copied)[0], 'Copy link')).toHaveLength(0);
  });

  it('CONTROL-4C7AD3B5A8DD the New Gift Link dialog is titled, holds the four fields, and closes itself once the link is created', async () => {
    const tree = await openCreate();
    expect(dialogTitles(tree)).toEqual([t('gift.newGiftLink')]);
    const labels = nodes(dialogs(tree)[0]).filter((node) => node.type === 'label').map((node) => (node.props.children as ReactNode[])[0]);
    expect(labels).toEqual([t('gift.forWhichChild'), t('gift.occasion'), t('gift.suggestedAmountsUsdCommaSeparated'), t('gift.messageToShareOptional')]);
    (dialogs(tree)[0].props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);

    await submit(form(await openCreate()));
    expect(actions.create).toHaveBeenCalledTimes(1);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-BF00D40B99CD submitting the form creates the link for the first child with the default amounts, says so, closes and refreshes', async () => {
    const tree = await openCreate();
    await submit(form(tree));
    expect(actions.create.mock.calls).toEqual([[{ childWalletId: 'wallet-mia', occasion: null, message: null, suggestedCents: [2500, 5000, 10000] }]]);
    expect(h.toasts.success).toEqual([t('giftView.giftLinkCreated')]);
    expect(h.toasts.error).toEqual([]);
    expect(actions.refresh).toHaveBeenCalledTimes(1);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-BF00D40B99CD a link the server refuses shows its reason and keeps the dialog open to try again', async () => {
    actions.create.mockResolvedValue({ ok: false, error: 'That wallet was not found.' });
    await submit(form(await openCreate()));
    expect(h.toasts.error).toEqual(['That wallet was not found.']);
    expect(h.toasts.success).toEqual([]);
    expect(actions.refresh).not.toHaveBeenCalled();
    const after = screen();
    expect(dialogTitles(after)).toEqual([t('gift.newGiftLink')]);
    expect(submitButton(after).props.disabled).toBe(false);
  });

  it('CONTROL-DC4E48FB7319 a link request that throws releases Create Link, says something went wrong and keeps the dialog open', async () => {
    actions.create.mockRejectedValue(new Error('network down'));
    await submit(form(await openCreate()));
    await settle();
    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(h.toasts.success).toEqual([]);
    expect(actions.refresh).not.toHaveBeenCalled();
    const after = screen();
    expect(dialogTitles(after)).toEqual([t('gift.newGiftLink')]);
    expect(submitButton(after).props.disabled).toBe(false);
    expect(submitButton(after).props['data-loading']).toBe(false);
  });

  it('CONTROL-2ED740D2E82B For which child? offers every child wallet and the link is created for the one picked', async () => {
    const tree = await openCreate();
    const select = field(tree, t('gift.forWhichChild'));
    expect(select.type).toBe('select');
    expect(options(select)).toEqual([['wallet-mia', 'Mia'], ['wallet-leo', 'Leo']]);
    expect(select.props.value).toBe('wallet-mia');
    change(select, 'wallet-leo');
    const picked = screen();
    expect(field(picked, t('gift.forWhichChild')).props.value).toBe('wallet-leo');
    await submit(form(picked));
    expect(actions.create.mock.calls[0][0]).toMatchObject({ childWalletId: 'wallet-leo' });
  });

  it('CONTROL-1E30F6EF6969 Occasion offers None and the four occasions, and the one picked is saved with the link', async () => {
    const tree = await openCreate();
    const select = field(tree, t('gift.occasion'));
    expect(select.type).toBe('select');
    expect(select.props.name).toBe('occasion');
    expect(options(select)).toEqual([
      ['', t('giftView.none')],
      ['birthday', t('gift.occasionBirthday')],
      ['holiday', t('gift.occasionHoliday')],
      ['graduation', t('gift.occasionGraduation')],
      ['just_because', t('gift.occasionJustBecause')],
    ]);
    await submit(form(tree), { [select.props.name as string]: 'graduation' });
    expect(actions.create.mock.calls[0][0]).toMatchObject({ occasion: 'graduation' });
  });

  it('CONTROL-81251A7FCBA1 Suggested amounts starts at 25, 50, 100 and the dollars typed are saved as sorted cents', async () => {
    const tree = await openCreate();
    const input = field(tree, t('gift.suggestedAmountsUsdCommaSeparated'));
    expect(input.type).toBe('input');
    expect(input.props.name).toBe('suggested');
    expect(input.props.defaultValue).toBe('25, 50, 100');
    await submit(form(tree), { [input.props.name as string]: '40, 5, 12.50' });
    expect(actions.create.mock.calls[0][0]).toMatchObject({ suggestedCents: [500, 1250, 4000] });
  });

  it('CONTROL-B508EC695749 Message to share is optional, and what is typed is saved trimmed', async () => {
    const tree = await openCreate();
    const input = field(tree, t('gift.messageToShareOptional'));
    expect(input.type).toBe('input');
    expect(input.props.name).toBe('message');
    expect(input.props.placeholder).toBe(t('giftView.helpMiaReachHerBike'));
    await submit(form(tree), { [input.props.name as string]: '  Help Leo reach his telescope!  ' });
    expect(actions.create.mock.calls[0][0]).toMatchObject({ message: 'Help Leo reach his telescope!' });
  });

  it('CONTROL-6A390D0A2438 Cancel closes the dialog without creating a link', async () => {
    const tree = await openCreate();
    const cancel = button(dialogs(tree)[0], t('gift.cancel'));
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(actions.create).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-DC4E48FB7319 Create Link is the form’s submit, and is busy while the link is being created', async () => {
    const pending = held();
    actions.create.mockReturnValue(pending.promise);
    const tree = await openCreate();
    const create = submitButton(tree);
    expect(text(create).trim()).toBe(t('gift.createLink'));
    expect(create.props.disabled).toBe(false);

    const submitting = submit(form(tree));
    await settle();
    const busy = submitButton(screen());
    expect(busy.props['data-loading']).toBe(true);
    expect(busy.props.disabled).toBe(true);

    pending.release({ ok: true });
    await submitting;
    expect(dialogs(screen())).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('giftView.giftLinkCreated')]);
  });

  it('CONTROL-DC4E48FB7319 with no child wallets the dialog says to add children first and Create Link is disabled', async () => {
    props.childOptions = [];
    const tree = await openCreate();
    expect(has(dialogs(tree)[0], t('gift.activateTheFamilyWalletAndAdd'))).toBe(true);
    expect(nodes(dialogs(tree)[0]).filter((node) => node.type === 'label')).toHaveLength(0);
    expect(submitButton(tree).props.disabled).toBe(true);
    // Even a forced submit (Enter in a browser that ignores the disabled button) creates nothing.
    await submit(form(tree));
    expect(actions.create).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('giftView.pickAChild')]);
  });
});
