// components/wallet/send-money-view.tsx — the Send Money page a parent or adult
// uses to move money from one child's Spend bucket to another child's wallet.
// Four steps: pick the sender, pick the recipient, enter an amount on a keypad
// (or a quick amount) with an optional note, then review and send.
//
// The REAL SendMoneyView, rendered with tests/helpers/module-harness.tsx. The
// seams are the server action (sendMoneyAction), the router, the toast, the
// locale provider and the Avatar stub; nothing else is mocked.
import { createElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { formatCents } from '@/lib/wallet/ledger';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const sendMoneyAction = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: () => {} }) }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/wallet/actions', () => ({ sendMoneyAction }));

const { SendMoneyView } = await import('@/components/wallet/send-money-view');
type SendChild = Parameters<typeof SendMoneyView>[0]['wallets'][number];

/** $60 to send from Spend, $90 in all. */
const ARI: SendChild = { id: 'cw-ari', name: 'Ari', color: '#f00', spendBalance: 6_000, total: 9_000 };
/** $15 to send, $40 in all. */
const BEN: SendChild = { id: 'cw-ben', name: 'Ben', color: null, spendBalance: 1_500, total: 4_000 };
/** $3 to send, $12.34 in all. */
const CAL: SendChild = { id: 'cw-cal', name: 'Cal', color: null, spendBalance: 300, total: 1_234 };

let element: ReactElement;
let tree: ReactNode;
const draw = () => (tree = render(h.hooks, element));

function open(wallets: SendChild[] = [ARI, BEN, CAL], canManage = true): void {
  resetHookSlots(h.hooks);
  element = createElement(SendMoneyView, { wallets, canManage });
  draw();
}

/** The wallet buttons on the current step, by the name each one shows. */
function walletButtons(): Node[] {
  return nodes(tree).filter((node) => node.type === 'button'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'p' && child.props.className === 'font-semibold'));
}
function walletButton(name: string): Node {
  const found = walletButtons().filter((node) =>
    nodes(node.props.children as ReactNode).some((child) => child.type === 'p' && text(child) === name));
  expect(found, `one button for ${name}`).toHaveLength(1);
  return found[0];
}
const shownNames = () => walletButtons().map((node) =>
  text(nodes(node.props.children as ReactNode).find((child) => child.type === 'p' && child.props.className === 'font-semibold')));

async function press(node: Node): Promise<void> {
  expect(node.props.type).toBe('button');
  await click(node);
  draw();
}
async function enter(amount: string): Promise<void> {
  for (const key of amount) await press(byName(tree, key, 'button'));
}
/** The big amount line on the amount step. */
const amountLine = () => text(nodes(tree).find((node) => node.type === 'p' && String(node.props.className).includes('text-5xl')));
const noteField = () => {
  const found = nodes(tree).filter((node) => node.type === 'input');
  expect(found).toHaveLength(1);
  return found[0];
};
const backButton = () => byName(tree, '← Back', 'button');
const continueButton = () => byName(tree, 'Continue', 'button');

/** Ari → Ben, $12.50, on the review step. */
async function toReview(note = ''): Promise<void> {
  open();
  await press(walletButton('Ari'));
  await press(walletButton('Ben'));
  await enter('12.5');
  if (note) { change(noteField(), note); draw(); }
  await press(continueButton());
  expect(has(tree, 'Review transfer')).toBe(true);
}

beforeEach(() => {
  sendMoneyAction.mockReset();
  push.mockReset();
  h.toasts.success.length = 0;
  h.toasts.error.length = 0;
});

describe('Send Money', () => {
  it('CONTROL-AA4D2897AF3D the header link is a named link back to the wallet, its arrow hidden', () => {
    open();
    const back = byName(tree, 'Back to Wallet', 'a');
    expect(back.props.href).toBe('/wallet');
    const icon = nodes(back.props.children as ReactNode)[0];
    expect(icon.props['aria-hidden']).toBe('true');
    expect(text(nodes(tree).find((node) => node.type === 'h1'))).toBe('Send Money');
  });

  it('CONTROL-6AF2031D90B0 tapping a sender wallet picks it and moves on to choosing who receives', async () => {
    open();
    expect(has(tree, 'From which wallet?')).toBe(true);
    expect(shownNames()).toEqual(['Ari', 'Ben', 'Cal']);
    expect(text(walletButton('Ari'))).toContain(`${formatCents(6_000)} available`);

    await press(walletButton('Ari'));

    expect(has(tree, 'From which wallet?')).toBe(false);
    expect(has(tree, 'Send to…')).toBe(true);
    expect(has(tree, `Ari · ${formatCents(6_000)}`)).toBe(true);
  });

  it('with fewer than two wallets there is nothing to pick, only the reason', () => {
    open([ARI]);
    expect(walletButtons()).toHaveLength(0);
    expect(has(tree, 'Need at least 2 child wallets to send money between them.')).toBe(true);
  });

  it('a member who may not move money is told so, and is offered no wallet to send from', () => {
    // The page passes canManage = isManager(role); sendMoneyAction refuses
    // everyone else. Their page reads only their own wallet, so the view used to
    // tell them they "need at least 2 child wallets" instead of the reason.
    open([ARI], false);
    expect(walletButtons()).toHaveLength(0);
    expect(has(tree, 'Only a parent/guardian can move money between wallets.')).toBe(true);
    expect(has(tree, 'Need at least 2 child wallets to send money between them.')).toBe(false);

    open([ARI, BEN, CAL], false);
    expect(walletButtons()).toHaveLength(0);
    expect(has(tree, 'Only a parent/guardian can move money between wallets.')).toBe(true);
    expect(byName(tree, 'Back to Wallet', 'a').props.href).toBe('/wallet');
  });

  it('CONTROL-87265832EBEA Back on the recipient step returns to choosing the sender, and a different sender can be picked', async () => {
    open();
    await press(walletButton('Ari'));
    expect(has(tree, 'Send to…')).toBe(true);

    await press(backButton());

    expect(has(tree, 'Send to…')).toBe(false);
    expect(has(tree, 'From which wallet?')).toBe(true);
    expect(shownNames()).toEqual(['Ari', 'Ben', 'Cal']);
    await press(walletButton('Ben'));
    expect(has(tree, `Ben · ${formatCents(1_500)}`)).toBe(true);
    expect(shownNames()).toEqual(['Ari', 'Cal']);
  });

  it('CONTROL-BF777A058287 the recipient list leaves out the sender, and tapping one moves on to the amount', async () => {
    open();
    await press(walletButton('Ari'));
    expect(shownNames()).toEqual(['Ben', 'Cal']);
    expect(text(walletButton('Cal'))).toContain(`${formatCents(1_234)} balance`);

    await press(walletButton('Cal'));

    expect(has(tree, 'Send to…')).toBe(false);
    expect(amountLine()).toBe('$0');
    // Sender and recipient head the amount step.
    const smallNames = nodes(tree).filter((node) => node.type === 'p' && String(node.props.className).includes('text-[11px]')).map(text);
    expect(smallNames).toEqual(['Ari', 'Cal']);
    expect(has(tree, `${formatCents(6_000)} in Spend bucket`)).toBe(true);
  });

  it('CONTROL-B387F82E6F33 Back on the amount step returns to choosing the recipient', async () => {
    open();
    await press(walletButton('Ari'));
    await press(walletButton('Cal'));
    expect(amountLine()).toBe('$0');

    await press(backButton());

    expect(has(tree, 'Send to…')).toBe(true);
    expect(shownNames()).toEqual(['Ben', 'Cal']);
    await press(walletButton('Ben'));
    const smallNames = nodes(tree).filter((node) => node.type === 'p' && String(node.props.className).includes('text-[11px]')).map(text);
    expect(smallNames).toEqual(['Ari', 'Ben']);
  });

  it('CONTROL-2020D6774266 a quick amount button sets the amount to that figure', async () => {
    open();
    await press(walletButton('Ari'));
    await press(walletButton('Ben'));
    expect(continueButton().props.disabled).toBe(true);

    const quick = byName(tree, formatCents(2_000), 'button');
    await press(quick);
    expect(amountLine()).toBe('$20');
    expect(continueButton().props.disabled).toBe(false);

    await press(byName(tree, formatCents(5_000), 'button'));
    expect(amountLine()).toBe('$50');
  });

  it('CONTROL-774EF764C2DA the keypad types digits and one decimal point, keeps two decimals, and ⌫ deletes', async () => {
    open();
    await press(walletButton('Ari'));
    await press(walletButton('Ben'));

    await enter('12');
    expect(amountLine()).toBe('$12');
    await enter('.');
    await enter('.');
    expect(amountLine()).toBe('$12.');
    await enter('345');
    expect(amountLine()).toBe('$12.34');

    const del = byName(tree, '⌫', 'button');
    await press(del);
    expect(amountLine()).toBe('$12.3');
    await press(byName(tree, '⌫', 'button'));
    await press(byName(tree, '⌫', 'button'));
    await press(byName(tree, '⌫', 'button'));
    expect(amountLine()).toBe('$1');
    await press(byName(tree, '⌫', 'button'));
    expect(amountLine()).toBe('$0');
  });

  it('CONTROL-81FDF65F47C3 the note field takes up to 80 characters and its text rides to the review and the transfer', async () => {
    sendMoneyAction.mockResolvedValue({ ok: true });
    open();
    await press(walletButton('Ari'));
    await press(walletButton('Ben'));
    const field = noteField();
    expect(field.props.type).toBe('text');
    expect(field.props.placeholder).toBe('Add a note (optional)');
    expect(field.props.maxLength).toBe(80);
    expect(field.props.value).toBe('');

    change(field, '  For the zoo trip  ');
    draw();
    expect(noteField().props.value).toBe('  For the zoo trip  ');
    await enter('5');
    await press(continueButton());

    expect(has(tree, '“  For the zoo trip  ”')).toBe(true);
    await click(byName(tree, `Send ${formatCents(500)}`, 'button'));
    expect(sendMoneyAction).toHaveBeenCalledWith({
      fromChildWalletId: 'cw-ari', toChildWalletId: 'cw-ben', amountCents: 500, note: 'For the zoo trip',
    });
  });

  it('CONTROL-2F7D84F5B9E0 Continue stays disabled for zero or more than the sender can send, and opens the review otherwise', async () => {
    open();
    await press(walletButton('Ben'));
    await press(walletButton('Ari'));
    expect(continueButton().props.type).toBe('button');
    expect(continueButton().props.disabled).toBe(true);
    expect(has(tree, 'Insufficient balance')).toBe(false);

    await enter('15.01');
    expect(continueButton().props.disabled).toBe(true);
    expect(has(tree, 'Insufficient balance')).toBe(true);

    await press(byName(tree, '⌫', 'button'));
    await press(byName(tree, '⌫', 'button'));
    expect(amountLine()).toBe('$15.');
    expect(continueButton().props.disabled).toBe(false);
    expect(has(tree, 'Insufficient balance')).toBe(false);

    await press(continueButton());
    expect(has(tree, 'Review transfer')).toBe(true);
    expect(has(tree, 'Debits Ben')).toBe(true);
    expect(byName(tree, `Send ${formatCents(1_500)}`, 'button')).toBeTruthy();
  });

  it('CONTROL-59718E16D462 Back on the review returns to the amount step with the amount and note kept', async () => {
    await toReview('Lunch');
    expect(has(tree, '“Lunch”')).toBe(true);

    await press(backButton());

    expect(has(tree, 'Review transfer')).toBe(false);
    expect(amountLine()).toBe('$12.5');
    expect(noteField().props.value).toBe('Lunch');
    expect(continueButton().props.disabled).toBe(false);
  });

  it('CONTROL-9CB75041D0EC Send transfers the amount, shows it pending, then confirms and returns to the wallet', async () => {
    let finish!: (value: { ok: boolean }) => void;
    sendMoneyAction.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await toReview();
    expect(has(tree, formatCents(1_250))).toBe(true);
    const send = byName(tree, `Send ${formatCents(1_250)}`, 'button');
    expect(send.props.type).toBe('button');
    expect(send.props.disabled).toBe(false);

    const running = (send.props.onClick as () => Promise<void>)();
    draw();
    const pending = byName(tree, 'Sending…', 'button');
    expect(pending.props.disabled).toBe(true);
    expect(sendMoneyAction).toHaveBeenCalledTimes(1);
    expect(sendMoneyAction).toHaveBeenCalledWith({
      fromChildWalletId: 'cw-ari', toChildWalletId: 'cw-ben', amountCents: 1_250, note: undefined,
    });
    expect(push).not.toHaveBeenCalled();

    finish({ ok: true });
    await running;
    await settle();
    draw();

    expect(h.toasts.success).toEqual([`Sent ${formatCents(1_250)} to Ben`]);
    expect(h.toasts.error).toEqual([]);
    expect(push).toHaveBeenCalledWith('/wallet');
  });

  it('a refused send shows the reason, stays on the review and can be sent again', async () => {
    sendMoneyAction.mockResolvedValueOnce({ ok: false, error: 'Only 0.00 is available.' });
    await toReview();

    await click(byName(tree, `Send ${formatCents(1_250)}`, 'button'));
    draw();

    expect(h.toasts.error).toEqual(['Only 0.00 is available.']);
    expect(h.toasts.success).toEqual([]);
    expect(push).not.toHaveBeenCalled();
    expect(has(tree, 'Review transfer')).toBe(true);
    const again = byName(tree, `Send ${formatCents(1_250)}`, 'button');
    expect(again.props.disabled).toBe(false);
  });

  it('CONTROL-22D8D0D4ED06 Cancel on the review leaves for the wallet without sending', async () => {
    await toReview();
    const cancel = byName(tree, 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');

    await press(cancel);

    expect(push).toHaveBeenCalledWith('/wallet');
    expect(sendMoneyAction).not.toHaveBeenCalled();
  });
});
