// components/wallet/pay-handle-manager.tsx — the Pay-ID card at the top of
// Wallet > Gifts (app/(app)/wallet/gift/page.tsx). It lists the family's
// short gift links (<origin>/pay/<handle>), each with a Copy button and, for a
// parent, a Release button; below the list a parent picks who a new handle
// points at (the whole family or one child), types the handle, sees it
// normalized live, and presses Claim. A successful write toasts and refreshes
// the route, which re-renders the page with the new list from the server.
//
// The REAL PayHandleManager, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, the router,
// the toast, the locale provider, the Button primitive (a plain <button>),
// the browser clipboard and window.confirm. The handle rules in
// lib/wallet/pay-handle.ts are real.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Check, Copy } from 'lucide-react';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ claim: vi.fn(), release: vi.fn(), refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: (...args: unknown[]) => action.refresh(...args) }) }));
vi.mock('@/app/(app)/wallet/actions', () => ({
  claimPayHandleAction: (...args: unknown[]) => action.claim(...args),
  releasePayHandleAction: (...args: unknown[]) => action.release(...args),
}));

const { PayHandleManager } = await import('@/components/wallet/pay-handle-manager');
type Props = Parameters<typeof PayHandleManager>[0];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const BASE = 'https://gifts.example';
const HANDLES: Props['handles'] = [
  { id: 'ph-1', handle: 'sunnyfam', childWalletId: null, childName: null },
  { id: 'ph-2', handle: 'mia_k', childWalletId: 'cw-mia', childName: 'Mia' },
];
const CHILDREN: Props['childOptions'] = [
  { id: 'cw-mia', name: 'Mia' },
  { id: 'cw-leo', name: 'Leo' },
];

const screen = (over: Partial<Props> = {}) =>
  render(h.hooks, createElement(PayHandleManager, { handles: HANDLES, childOptions: CHILDREN, canManage: true, baseUrl: BASE, ...over }));

const recipient = (tree: ReactNode) => byName(tree, t('payHandleManager.recipient'), 'select');
/** The handle box: the only text input, the one after the "@" prefix. */
function handleBox(tree: ReactNode): Node {
  const inputs = nodes(tree).filter((node) => node.type === 'input');
  expect(inputs).toHaveLength(1);
  return inputs[0];
}
const claimButton = (tree: ReactNode) => byName(tree, t('payHandleManager.claim'), 'button');
const copyButtons = (tree: ReactNode) => allByName(tree, t('a11y.copy'), 'button');
const releaseButtons = (tree: ReactNode) => allByName(tree, t('a11y.delete'), 'button');
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');
const icon = (button: Node) => nodes(button.props.children as ReactNode).map((node) => node.type);

const confirmSpy = vi.fn();
const writeText = vi.fn();

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success.length = 0;
  h.toasts.error.length = 0;
  action.claim.mockReset().mockImplementation(async () => ({ ok: true }));
  action.release.mockReset().mockImplementation(async () => ({ ok: true }));
  action.refresh.mockReset();
  confirmSpy.mockReset().mockReturnValue(true);
  writeText.mockReset().mockImplementation(async () => undefined);
  vi.stubGlobal('window', { confirm: (...args: unknown[]) => confirmSpy(...args) });
  vi.stubGlobal('navigator', { clipboard: { writeText: (...args: unknown[]) => writeText(...args) } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the Pay-ID manager', () => {
  it('lists each Pay-ID as its public link and who it points at', () => {
    const tree = screen();
    expect(has(tree, 'gifts.example/pay/sunnyfam')).toBe(true);
    expect(has(tree, 'gifts.example/pay/mia_k')).toBe(true);
    expect(has(tree, '→ Mia')).toBe(true);
    expect(copyButtons(tree)).toHaveLength(2);
    expect(releaseButtons(tree)).toHaveLength(2);
  });

  it('CONTROL-CABB7EBC9C5E the Copy button copies that row\'s full Pay-ID link and briefly shows a tick on that row only', async () => {
    vi.useFakeTimers();
    let tree = screen();
    const buttons = copyButtons(tree);
    expect(buttons[1].props.type).toBe('button');
    expect(icon(buttons[0])).toEqual([Copy]);
    expect(icon(buttons[1])).toEqual([Copy]);

    const pending = (buttons[1].props.onClick as () => Promise<void>)();
    await vi.advanceTimersByTimeAsync(0);
    await pending;

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith('https://gifts.example/pay/mia_k');
    tree = screen();
    expect(icon(copyButtons(tree)[0])).toEqual([Copy]);
    expect(icon(copyButtons(tree)[1])).toEqual([Check]);
    expect(h.toasts.error).toEqual([]);

    await vi.advanceTimersByTimeAsync(1500);
    tree = screen();
    expect(icon(copyButtons(tree)[1])).toEqual([Copy]);

    // The other row copies its own, different link.
    const second = (copyButtons(tree)[0].props.onClick as () => Promise<void>)();
    await vi.advanceTimersByTimeAsync(0);
    await second;
    expect(writeText).toHaveBeenLastCalledWith('https://gifts.example/pay/sunnyfam');
  });

  it('CONTROL-CABB7EBC9C5E the Copy button says it could not copy when the clipboard refuses, and shows no tick', async () => {
    writeText.mockImplementation(async () => { throw new Error('denied'); });
    let tree = screen();
    await click(copyButtons(tree)[0]);
    expect(h.toasts.error).toEqual([t('payHandleManager.couldNotCopy')]);
    expect(t('payHandleManager.couldNotCopy')).not.toBe('payHandleManager.couldNotCopy');
    tree = screen();
    expect(icon(copyButtons(tree)[0])).toEqual([Copy]);
  });

  it('CONTROL-EB92C4862C0A the Release button asks first, then releases that row\'s Pay-ID, says so and refreshes the list', async () => {
    const tree = screen();
    const release = releaseButtons(tree)[1];
    expect(release.props.type).toBe('button');

    await click(release);

    expect(confirmSpy).toHaveBeenCalledWith(t('payHandleManager.releaseThisPayIdThe'));
    expect(action.release).toHaveBeenCalledTimes(1);
    expect(action.release).toHaveBeenCalledWith({ id: 'ph-2' });
    expect(h.toasts.success).toEqual([t('payHandleManager.payIdReleased')]);
    expect(action.refresh).toHaveBeenCalledTimes(1);

    await click(releaseButtons(screen())[0]);
    expect(action.release).toHaveBeenLastCalledWith({ id: 'ph-1' });
  });

  it('CONTROL-EB92C4862C0A the Release button does nothing when the parent cancels the question', async () => {
    confirmSpy.mockReturnValue(false);
    await click(releaseButtons(screen())[0]);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(action.release).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    expect(action.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-EB92C4862C0A the Release button shows the server reason when the release is refused and keeps the list', async () => {
    const reason = t('actions.couldNotReleaseThatPay');
    action.release.mockImplementation(async () => ({ ok: false, error: reason }));
    await click(releaseButtons(screen())[0]);
    expect(h.toasts.error).toEqual([reason]);
    expect(h.toasts.success).toEqual([]);
    expect(action.refresh).not.toHaveBeenCalled();
    expect(has(screen(), 'gifts.example/pay/sunnyfam')).toBe(true);
  });

  it('CONTROL-EB92C4862C0A the Release button reports a release that throws and keeps the list', async () => {
    action.release.mockImplementation(async () => { throw new Error('Failed to fetch'); });
    await click(releaseButtons(screen())[1]);
    expect(action.release).toHaveBeenCalledWith({ id: 'ph-2' });
    expect(h.toasts.error).toEqual(['Failed to fetch']);
    expect(h.toasts.success).toEqual([]);
    expect(action.refresh).not.toHaveBeenCalled();
    expect(has(screen(), 'gifts.example/pay/mia_k')).toBe(true);
  });

  it('CONTROL-EB92C4862C0A a release that throws without a message falls back to the translated generic error', async () => {
    action.release.mockImplementation(async () => { throw new Error(''); });
    await click(releaseButtons(screen())[0]);
    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(t('globalError.somethingWentWrong')).not.toBe('globalError.somethingWentWrong');
  });

  it('CONTROL-EB92C4862C0A the Release button and the claim form are not offered to someone who cannot manage', () => {
    const tree = screen({ canManage: false });
    expect(releaseButtons(tree)).toEqual([]);
    expect(copyButtons(tree)).toHaveLength(2);
    expect(nodes(tree).filter((node) => node.type === 'select' || node.type === 'input')).toEqual([]);
    expect(allByName(tree, t('payHandleManager.claim'), 'button')).toEqual([]);
  });

  it('CONTROL-C887D1136BF5 the Recipient picker offers the whole family and each child, and the claim goes to the chosen child', async () => {
    let tree = screen();
    const select = recipient(tree);
    expect(select.props['aria-label']).toBe('Recipient');
    expect(select.props.value).toBe('');
    expect(options(select).map((o) => o.props.value)).toEqual(['', 'cw-mia', 'cw-leo']);
    expect(options(select).map((o) => text(o))).toEqual([t('payHandleManager.wholeFamily'), 'Mia', 'Leo']);

    change(select, 'cw-leo');
    tree = screen();
    expect(recipient(tree).props.value).toBe('cw-leo');
    change(handleBox(tree), 'leo_gifts');
    tree = screen();

    await click(claimButton(tree));
    expect(action.claim).toHaveBeenCalledWith({ childWalletId: 'cw-leo', handle: 'leo_gifts' });
    // Back to the whole family for the next claim.
    expect(recipient(screen()).props.value).toBe('');
  });

  it('CONTROL-C887D1136BF5 the Recipient picker left on the whole family claims a family-level Pay-ID', async () => {
    let tree = screen();
    change(handleBox(tree), 'ourfamily');
    tree = screen();
    await click(claimButton(tree));
    expect(action.claim).toHaveBeenCalledWith({ childWalletId: null, handle: 'ourfamily' });
  });

  it('CONTROL-2A5671499A27 the handle box normalizes what is typed, previews the link, and sends the normalized handle', async () => {
    let tree = screen();
    const box = handleBox(tree);
    expect(box.props.placeholder).toBe('mia');
    expect(box.props.maxLength).toBe(20);
    expect(box.props.value).toBe('');

    change(box, '@Ruby-Rose_7');
    tree = screen();
    expect(handleBox(tree).props.value).toBe('@Ruby-Rose_7');
    expect(text(tree)).toContain('gifts.example/pay/rubyrose_7');
    expect(claimButton(tree).props.disabled).toBe(false);

    await click(claimButton(tree));
    expect(action.claim).toHaveBeenCalledWith({ childWalletId: null, handle: 'rubyrose_7' });
  });

  it('CONTROL-2A5671499A27 the handle box shows why a too-short or reserved handle cannot be claimed and keeps Claim off', async () => {
    let tree = screen();
    change(handleBox(tree), 'ab');
    tree = screen();
    expect(has(tree, 'Use at least 3 characters')).toBe(true);
    expect(claimButton(tree).props.disabled).toBe(true);

    change(handleBox(tree), 'Admin');
    tree = screen();
    expect(has(tree, 'That handle is reserved')).toBe(true);
    expect(claimButton(tree).props.disabled).toBe(true);
    await click(claimButton(tree));
    expect(action.claim).not.toHaveBeenCalled();
  });

  it('CONTROL-6D891420DF16 the Claim button is off until a handle is typed, shows progress while saving, then says so, clears the form and refreshes', async () => {
    let tree = screen();
    let claim = claimButton(tree);
    expect(claim.props.type).toBe('button');
    expect(claim.props.disabled).toBe(true);

    change(recipient(tree), 'cw-mia');
    tree = screen();
    change(handleBox(tree), 'MiaBear');
    tree = screen();
    claim = claimButton(tree);
    expect(claim.props.disabled).toBe(false);

    let finish!: (value: { ok: boolean }) => void;
    action.claim.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const running = (claim.props.onClick as () => Promise<void>)();
    tree = screen();
    expect(claimButton(tree).props['data-loading']).toBe(true);
    expect(claimButton(tree).props.disabled).toBe(true);

    finish({ ok: true });
    await running;
    await settle();

    expect(action.claim).toHaveBeenCalledTimes(1);
    expect(action.claim).toHaveBeenCalledWith({ childWalletId: 'cw-mia', handle: 'miabear' });
    expect(h.toasts.success).toEqual(['Pay-ID @miabear is yours']);
    expect(action.refresh).toHaveBeenCalledTimes(1);
    tree = screen();
    expect(handleBox(tree).props.value).toBe('');
    expect(recipient(tree).props.value).toBe('');
    expect(claimButton(tree).props['data-loading']).toBe(false);
    expect(claimButton(tree).props.disabled).toBe(true);
  });

  it('CONTROL-6D891420DF16 the Claim button shows the server reason when the handle is taken and keeps what was typed', async () => {
    const reason = t('actions.thatPayIdIsAlready');
    action.claim.mockImplementation(async () => ({ ok: false, error: reason }));
    let tree = screen();
    change(recipient(tree), 'cw-leo');
    tree = screen();
    change(handleBox(tree), 'taken_one');
    tree = screen();

    await click(claimButton(tree));

    expect(h.toasts.error).toEqual([reason]);
    expect(h.toasts.success).toEqual([]);
    expect(action.refresh).not.toHaveBeenCalled();
    tree = screen();
    expect(handleBox(tree).props.value).toBe('taken_one');
    expect(recipient(tree).props.value).toBe('cw-leo');
    expect(claimButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-6D891420DF16 a claim that throws is reported, keeps what was typed and leaves the Claim button usable', async () => {
    action.claim.mockImplementation(async () => { throw new Error('Failed to fetch'); });
    let tree = screen();
    change(recipient(tree), 'cw-mia');
    tree = screen();
    change(handleBox(tree), 'mia_gifts');
    tree = screen();

    await click(claimButton(tree));

    expect(action.claim).toHaveBeenCalledWith({ childWalletId: 'cw-mia', handle: 'mia_gifts' });
    expect(h.toasts.error).toEqual(['Failed to fetch']);
    expect(h.toasts.success).toEqual([]);
    expect(action.refresh).not.toHaveBeenCalled();
    tree = screen();
    expect(handleBox(tree).props.value).toBe('mia_gifts');
    expect(recipient(tree).props.value).toBe('cw-mia');
    expect(claimButton(tree).props['data-loading']).toBe(false);
    expect(claimButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-6D891420DF16 a claim that throws without a message falls back to the translated generic error', async () => {
    action.claim.mockImplementation(async () => { throw new Error(''); });
    let tree = screen();
    change(handleBox(tree), 'ourfamily');
    tree = screen();
    await click(claimButton(tree));
    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(claimButton(screen()).props.disabled).toBe(false);
  });
});
