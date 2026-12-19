// components/wallet/wallet-settings-view.tsx — the Family Wallet's settings
// page. One card per child wallet: four percentage inputs (Spend / Save / Give
// / Invest, which must total 100%), an "Auto-accept gifts" switch, an approval
// threshold, and a Save button that only a manager sees. Every control is
// driven the way a user would (type, click) and the outcome is read back from
// the server action's arguments, the toasts and the screen.
//
// The REAL WalletSettingsView (and the real WalletSubnav under it), rendered
// with tests/helpers/module-harness.tsx. Only module boundaries are replaced:
// the server action, the router, toast, the locale provider and the UI
// primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { ChildRuleRow } from '@/components/wallet/wallet-settings-view';

type Result = { ok: boolean; error?: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  save: null as unknown as (input: unknown) => Promise<Result>,
  calls: [] as unknown[],
  refreshes: 0,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/app/(app)/wallet/actions', () => ({
  saveWalletRuleAction: (input: unknown) => { server.calls.push(input); return server.save(input); },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => { server.refreshes += 1; } }),
  usePathname: () => '/wallet/settings',
}));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);

const { WalletSettingsView } = await import('@/components/wallet/wallet-settings-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

// Ava: 50/30/10/10, gifts wait for a parent, spends over $50 need an OK.
const AVA: ChildRuleRow = {
  childWalletId: 'wallet-ava', name: 'Ava', color: null,
  split: { spend: 50, save: 30, give: 10, invest: 10 }, autoAcceptGifts: false, requireApprovalOverCents: 5000,
};
// Ben: 70/20/5/5, gifts apply at once, spends over $20 need an OK.
const BEN: ChildRuleRow = {
  childWalletId: 'wallet-ben', name: 'Ben', color: '#f00',
  split: { spend: 70, save: 20, give: 5, invest: 5 }, autoAcceptGifts: true, requireApprovalOverCents: 2000,
};

const CARD_CLASS = 'rounded-2xl border border-border bg-surface/40 p-4';

function page(rows: ChildRuleRow[], canManage = true) {
  return render(h.hooks, createElement(WalletSettingsView, { rows, canManage }));
}

/** The card of one child, found by the name it shows. */
function card(tree: ReactNode, name: string): Node {
  const found = nodes(tree).filter((node) => node.props.className === CARD_CLASS && text(node).includes(name));
  expect(found).toHaveLength(1);
  return found[0];
}

/** A bucket's percentage input, by the visible label its aria-labelledby names. */
function bucket(scope: Node, label: string): Node {
  const labels = nodes(scope).filter((node) => node.type === 'span' && typeof node.props.id === 'string' && text(node) === label);
  expect(labels).toHaveLength(1);
  const id = labels[0].props.id as string;
  const inputs = nodes(scope).filter((node) => node.type === 'input' && node.props['aria-labelledby'] === id);
  expect(inputs).toHaveLength(1);
  expect(inputs[0].props.type).toBe('number');
  return inputs[0];
}

function threshold(scope: Node): Node {
  const inputs = nodes(scope).filter((node) => node.type === 'input' && node.props['aria-label'] === t('walletSettings.approvalThreshold'));
  expect(inputs).toHaveLength(1);
  return inputs[0];
}

function giftSwitch(scope: Node): Node {
  const switches = nodes(scope).filter((node) => node.type === 'button' && node.props.role === 'switch');
  expect(switches).toHaveLength(1);
  expect(text(switches[0])).toContain(t('walletSettings.autoAcceptGifts'));
  return switches[0];
}

/** The card's Save button: the one Button (the harness stub marks data-loading). */
function saveButton(scope: Node): Node {
  const buttons = nodes(scope).filter((node) => node.type === 'button' && 'data-loading' in node.props);
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  server.calls = [];
  server.refreshes = 0;
  server.save = async () => ({ ok: true });
});

describe('the wallet settings page', () => {
  it('CONTROL-670D6BAFB4B2 typing in a bucket percentage changes that bucket, clamps to 0-100, and saves the new split', async () => {
    let tree = page([AVA, BEN]);
    const ava = card(tree, 'Ava');
    expect(String(text(ava))).toContain('100%');
    const spend = bucket(ava, t('walletDashboard.spend'));
    expect(spend.props.value).toBe(50);
    expect(spend.props.min).toBe(0);
    expect(spend.props.max).toBe(100);
    expect(spend.props.disabled).toBe(false);
    // The Save is disabled while nothing has changed.
    expect(saveButton(ava).props.disabled).toBe(true);

    // Out of range: 150 clamps to 100, so the total is 150% and Save is refused.
    change(spend, '150');
    tree = page([AVA, BEN]);
    expect(bucket(card(tree, 'Ava'), t('walletDashboard.spend')).props.value).toBe(100);
    expect(text(card(tree, 'Ava'))).toContain('150%');
    expect(text(card(tree, 'Ava'))).toContain(t('walletSettings.splitMustTotal100'));
    expect(saveButton(card(tree, 'Ava')).props.disabled).toBe(true);

    // Cleared: an empty field is 0.
    change(bucket(card(tree, 'Ava'), t('walletDashboard.spend')), '');
    tree = page([AVA, BEN]);
    expect(bucket(card(tree, 'Ava'), t('walletDashboard.spend')).props.value).toBe(0);

    // A real re-split: Spend 40, Save 40 — total 100 again.
    change(bucket(card(tree, 'Ava'), t('walletDashboard.spend')), '40');
    tree = page([AVA, BEN]);
    change(bucket(card(tree, 'Ava'), t('walletDashboard.bucket.save')), '40');
    tree = page([AVA, BEN]);
    const after = card(tree, 'Ava');
    expect(text(after)).toContain('100%');
    expect(text(after)).not.toContain(t('walletSettings.splitMustTotal100'));
    expect(bucket(after, t('walletDashboard.bucket.give')).props.value).toBe(10);
    expect(bucket(after, t('walletDashboard.bucket.invest')).props.value).toBe(10);
    // Ben's card is untouched.
    expect(bucket(card(tree, 'Ben'), t('walletDashboard.spend')).props.value).toBe(70);
    expect(saveButton(card(tree, 'Ben')).props.disabled).toBe(true);

    await click(saveButton(after));
    expect(server.calls).toEqual([{
      childWalletId: 'wallet-ava', split: { spend: 40, save: 40, give: 10, invest: 10 },
      autoAcceptGifts: false, requireApprovalOverCents: 5000,
    }]);
  });

  it('CONTROL-32569F087401 the Auto-accept gifts switch flips its checked state and saves the new choice', async () => {
    let tree = page([AVA]);
    const before = giftSwitch(card(tree, 'Ava'));
    expect(before.props.type).toBe('button');
    expect(before.props['aria-checked']).toBe(false);
    expect(before.props.disabled).toBe(false);

    await click(before);
    tree = page([AVA]);
    const on = giftSwitch(card(tree, 'Ava'));
    expect(on.props['aria-checked']).toBe(true);
    expect(saveButton(card(tree, 'Ava')).props.disabled).toBe(false);

    await click(saveButton(card(tree, 'Ava')));
    expect(server.calls).toEqual([{
      childWalletId: 'wallet-ava', split: AVA.split, autoAcceptGifts: true, requireApprovalOverCents: 5000,
    }]);

    // Flipping it back undoes the change: nothing left to save.
    await click(giftSwitch(card(page([AVA]), 'Ava')));
    tree = page([AVA]);
    expect(giftSwitch(card(tree, 'Ava')).props['aria-checked']).toBe(false);
    expect(saveButton(card(tree, 'Ava')).props.disabled).toBe(true);
  });

  it('CONTROL-DBF68F93A1CE the approval threshold input saves the amount in cents and refuses a negative one', async () => {
    let tree = page([AVA]);
    const field = threshold(card(tree, 'Ava'));
    expect(field.props.type).toBe('number');
    expect(field.props.value).toBe('50');
    expect(field.props.min).toBe(0);

    // Negative: the Save is offered (the split totals 100) but the page refuses it.
    change(field, '-5');
    tree = page([AVA]);
    await click(saveButton(card(tree, 'Ava')));
    expect(server.calls).toEqual([]);
    expect(h.toasts.error).toEqual([t('walletSettingsView.enterAValidApprovalThreshold')]);

    change(threshold(card(page([AVA]), 'Ava')), '12.34');
    tree = page([AVA]);
    expect(threshold(card(tree, 'Ava')).props.value).toBe('12.34');
    await click(saveButton(card(tree, 'Ava')));
    expect(server.calls).toEqual([{
      childWalletId: 'wallet-ava', split: AVA.split, autoAcceptGifts: false, requireApprovalOverCents: 1234,
    }]);
  });

  it('CONTROL-510358EAA10D the Save button shows its pending state, toasts success, refreshes, and settles once the page re-reads', async () => {
    const pending = deferred<Result>();
    server.save = () => pending.promise;
    let tree = page([AVA]);
    change(bucket(card(tree, 'Ava'), t('walletDashboard.bucket.give')), '0');
    tree = page([AVA]);
    change(bucket(card(tree, 'Ava'), t('walletDashboard.bucket.invest')), '20');
    tree = page([AVA]);
    const save = saveButton(card(tree, 'Ava'));
    expect(save.props.type).toBe('button');
    expect(save.props.disabled).toBe(false);

    const running = click(save);
    tree = page([AVA]);
    const busy = saveButton(card(tree, 'Ava'));
    expect(busy.props['data-loading']).toBe(true);
    expect(busy.props.disabled).toBe(true);

    pending.resolve({ ok: true });
    await running;
    await settle();
    expect(server.calls).toEqual([{
      childWalletId: 'wallet-ava', split: { spend: 50, save: 30, give: 0, invest: 20 },
      autoAcceptGifts: false, requireApprovalOverCents: 5000,
    }]);
    expect(h.toasts.success).toEqual([t('wallet.settingsSavedFor', { name: 'Ava' })]);
    expect(server.refreshes).toBe(1);

    // The refresh brings the saved rule back as the row: the screen shows it,
    // and there is nothing left to save.
    const saved: ChildRuleRow = { ...AVA, split: { spend: 50, save: 30, give: 0, invest: 20 } };
    tree = page([saved]);
    const shown = card(tree, 'Ava');
    expect(bucket(shown, t('walletDashboard.bucket.invest')).props.value).toBe(20);
    expect(bucket(shown, t('walletDashboard.bucket.give')).props.value).toBe(0);
    expect(saveButton(shown).props['data-loading']).toBe(false);
    expect(saveButton(shown).props.disabled).toBe(true);
  });

  it('CONTROL-510358EAA10D a refused save shows the server error and keeps the edits on screen', async () => {
    server.save = async () => ({ ok: false, error: 'Only a parent or guardian can change wallet settings.' });
    let tree = page([AVA]);
    await click(giftSwitch(card(tree, 'Ava')));
    tree = page([AVA]);
    await click(saveButton(card(tree, 'Ava')));
    expect(server.calls).toHaveLength(1);
    expect(h.toasts.error).toEqual(['Only a parent or guardian can change wallet settings.']);
    expect(h.toasts.success).toEqual([]);
    expect(server.refreshes).toBe(0);
    tree = page([AVA]);
    expect(giftSwitch(card(tree, 'Ava')).props['aria-checked']).toBe(true);
    expect(saveButton(card(tree, 'Ava')).props.disabled).toBe(false);
  });

  it('a reader who cannot manage sees every control disabled and no Save button', () => {
    const tree = page([AVA], false);
    const ava = card(tree, 'Ava');
    for (const label of [t('walletDashboard.spend'), t('walletDashboard.bucket.save'), t('walletDashboard.bucket.give'), t('walletDashboard.bucket.invest')]) {
      expect(bucket(ava, label).props.disabled).toBe(true);
    }
    expect(giftSwitch(ava).props.disabled).toBe(true);
    expect(threshold(ava).props.disabled).toBe(true);
    expect(nodes(ava).filter((node) => node.type === 'button' && 'data-loading' in node.props)).toHaveLength(0);
  });

  it('with no child wallets the page says how to add one', () => {
    const tree = page([]);
    expect(text(tree)).toContain(t('walletSettings.noChildWalletsYetActivateThe'));
    expect(nodes(tree).filter((node) => node.props.className === CARD_CLASS)).toHaveLength(0);
  });
});
