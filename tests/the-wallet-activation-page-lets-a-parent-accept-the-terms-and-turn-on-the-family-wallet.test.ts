// components/wallet/wallet-activation.tsx — what every /wallet page shows a
// family whose wallet is not active yet. A parent or guardian (`canActivate`)
// ticks the terms checkbox, which arms "Activate Family Wallet"; that button
// calls activateFamilyWalletAction() and, on success, refreshes the route so
// the server renders the live wallet. Anyone else sees why they cannot.
//
// The real WalletActivation, rendered with tests/helpers/module-harness.tsx.
// Only the module boundaries are mocked: the server action and the router.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { ReactNode } from 'react';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ activate: vi.fn(), refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: action.refresh, push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/app/(app)/wallet/actions', () => ({ activateFamilyWalletAction: action.activate }));

const { WalletActivation } = await import('@/components/wallet/wallet-activation');

const TERMS = 'I am a parent/guardian and I accept the Family Wallet terms and disclosures above.';
const ACTIVATE = 'Activate Family Wallet';

const page = (canActivate = true) => render(h.hooks, createElement(WalletActivation, { canActivate }));
const checkbox = (tree: ReactNode) => byName(tree, TERMS, 'button');
const activateButton = (tree: ReactNode) => byName(tree, ACTIVATE, 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  action.activate.mockReset();
  action.refresh.mockReset();
});

describe('the wallet activation page', () => {
  it('CONTROL-79D4A615B323 the terms label shows the terms sentence and labels the checkbox it wraps', () => {
    const tree = page();
    const labels = nodes(tree).filter((node) => node.type === 'label');
    expect(labels).toHaveLength(1);
    const label = labels[0];
    // The label's visible sentence is the terms text from the catalogue.
    expect(text(label)).toBe(TERMS);
    // A click on a <label> is forwarded to its first labelable descendant: the
    // checkbox button, which is the only control inside it.
    const inside = nodes(label).filter((node) => ['button', 'input', 'select', 'textarea'].includes(String(node.type)));
    expect(inside).toHaveLength(1);
    expect(inside[0]).toBe(checkbox(tree));
    // The checkbox carries the same sentence as its own name, so assistive
    // technology does not hear an unnamed button.
    expect(inside[0].props['aria-label']).toBe(TERMS);
  });

  it('CONTROL-70EB60980C4A the terms checkbox ticks and unticks and arms the activate button only while ticked', async () => {
    let tree = page();
    let box = checkbox(tree);
    expect(box.props.type).toBe('button');
    expect(box.props.role).toBe('checkbox');
    expect(box.props['aria-checked']).toBe(false);
    expect(activateButton(tree).props.disabled).toBe(true);

    await click(box);
    tree = page();
    box = checkbox(tree);
    expect(box.props['aria-checked']).toBe(true);
    expect(String(box.props.className)).toContain('bg-brand');
    expect(activateButton(tree).props.disabled).toBe(false);

    await click(box);
    tree = page();
    expect(checkbox(tree).props['aria-checked']).toBe(false);
    expect(activateButton(tree).props.disabled).toBe(true);
    expect(action.activate).not.toHaveBeenCalled();
  });

  it('CONTROL-402B633A8E4C the Activate Family Wallet button activates the wallet, says so and refreshes the page', async () => {
    let finish: (value: { ok: true }) => void = () => {};
    action.activate.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    let tree = page();
    expect(allByName(tree, ACTIVATE, 'button')).toHaveLength(1);
    await click(checkbox(tree));
    tree = page();
    const button = activateButton(tree);
    expect(button.props.disabled).toBe(false);

    // Pending: the button is busy and cannot be pressed twice.
    const running = (button.props.onClick as () => Promise<void>)();
    tree = page();
    expect(activateButton(tree).props['data-loading']).toBe(true);
    expect(activateButton(tree).props.disabled).toBe(true);
    expect(action.activate).toHaveBeenCalledTimes(1);
    expect(action.activate).toHaveBeenCalledWith();

    finish({ ok: true });
    await running;
    await settle();
    tree = page();
    expect(activateButton(tree).props['data-loading']).toBe(false);
    expect(h.toasts.success).toEqual(['Family Wallet activated 🎉']);
    expect(h.toasts.error).toEqual([]);
    // The page re-renders on the server, where the wallet is now active.
    expect(action.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-402B633A8E4C the Activate Family Wallet button shows the server refusal and leaves the page as it was', async () => {
    action.activate.mockResolvedValue({ ok: false, error: 'Only a parent or guardian can activate the wallet.' });
    let tree = page();
    await click(checkbox(tree));
    tree = page();
    await click(activateButton(tree));
    tree = page();
    expect(h.toasts.error).toEqual(['Only a parent or guardian can activate the wallet.']);
    expect(h.toasts.success).toEqual([]);
    expect(action.refresh).not.toHaveBeenCalled();
    // Ready to try again: not stuck busy, still ticked.
    expect(activateButton(tree).props.disabled).toBe(false);
    expect(activateButton(tree).props['data-loading']).toBe(false);
    expect(checkbox(tree).props['aria-checked']).toBe(true);
  });

  it('CONTROL-402B633A8E4C the Activate Family Wallet button says it could not activate when the action throws, and can be pressed again', async () => {
    action.activate.mockRejectedValue(new Error('fetch failed'));
    let tree = page();
    await click(checkbox(tree));
    tree = page();
    await click(activateButton(tree));
    tree = page();
    expect(h.toasts.error).toEqual(['Could not activate the Family Wallet.']);
    expect(h.toasts.success).toEqual([]);
    expect(action.refresh).not.toHaveBeenCalled();
    expect(activateButton(tree).props['data-loading']).toBe(false);
    expect(activateButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-402B633A8E4C the Activate Family Wallet button shows the translated fallback when a refusal carries no message', async () => {
    action.activate.mockResolvedValue({ ok: false });
    let tree = page();
    await click(checkbox(tree));
    tree = page();
    await click(activateButton(tree));
    tree = page();
    expect(h.toasts.error).toEqual(['Could not activate the Family Wallet.']);
    expect(action.refresh).not.toHaveBeenCalled();
    expect(activateButton(tree).props.disabled).toBe(false);
  });

  it('shows a member who cannot activate why, with no checkbox and no activate button', () => {
    const tree = page(false);
    expect(text(tree)).toContain('Family Wallet');
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(nodes(tree).filter((node) => node.type === 'label')).toHaveLength(0);
    expect(text(tree)).not.toContain(ACTIVATE);
    expect(text(tree)).toContain('Only a parent or guardian can activate the Family Wallet. Ask a parent to set it up.');
  });
});
