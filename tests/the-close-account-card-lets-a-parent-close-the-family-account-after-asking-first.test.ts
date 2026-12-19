// components/app/close-account-card.tsx — the danger-zone card at the foot of
// /dashboard/billing?view=manage. It has one control: "Close my account". The
// click asks first, calls closeAccountAction (which decides the role and the
// step-up on the server — tests/closing-the-account-needs-the-code.test.ts
// drives the real action), and then either reloads into the closed-account
// gate or says why the account is still open.
//
// The real CloseAccountCard and the real reportRefusal, rendered with
// tests/helpers/module-harness.tsx. Only the server action, the toast and the
// browser's window are stand-ins.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stepUpPath } from '@/lib/auth/mfa';
import { byName, click, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: true } | { ok: false; error: string; stepUp?: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const mocks = vi.hoisted(() => ({
  closeAccountAction: vi.fn<(...args: unknown[]) => Promise<Result>>(),
  confirm: vi.fn<(message: string) => boolean>(),
  reload: vi.fn(),
  assign: vi.fn<(to: string) => void>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/account/actions', () => ({
  closeAccountAction: (...args: unknown[]) => mocks.closeAccountAction(...args),
}));

const { CloseAccountCard } = await import('@/components/app/close-account-card');

const ASKS = 'Close your account? Nothing is deleted — you can reopen anytime and everything will be exactly where you left it.';
const card = () => render(h.hooks, createElement(CloseAccountCard));
const closeButton = () => {
  const buttons = nodes(card()).filter((node) => node.type === 'button');
  expect(buttons).toHaveLength(1);
  return buttons[0];
};

beforeEach(() => {
  vi.clearAllMocks();
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  mocks.confirm.mockReturnValue(true);
  mocks.closeAccountAction.mockResolvedValue({ ok: true });
  vi.stubGlobal('window', {
    confirm: mocks.confirm,
    location: { assign: mocks.assign, reload: mocks.reload, pathname: '/dashboard/billing', search: '?view=manage' },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the close-account card on the billing page', () => {
  it('says what closing does and offers one enabled button named Close my account', () => {
    const tree = card();
    expect(text(tree)).toContain('Close account');
    expect(text(tree)).toContain('Take a break anytime. Closing locks your account but keeps all your data — reopen whenever you like');
    expect(text(tree)).toContain('Only a parent can close the account.');
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const button = byName(tree, 'Close my account', 'button');
    expect(button).toBe(buttons[0]);
    expect(button.props.disabled).toBe(false);
    expect(button.props['aria-busy']).toBe(false);
  });

  it('CONTROL-7ED9762A6797 the Close my account button asks first, closes the account, says so and reloads into the closed account', async () => {
    await click(closeButton());
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm).toHaveBeenCalledWith(ASKS);
    expect(mocks.closeAccountAction).toHaveBeenCalledTimes(1);
    expect(mocks.closeAccountAction).toHaveBeenCalledWith();
    expect(h.toasts.success).toEqual(['Your account is closed. Your data is safe.']);
    expect(h.toasts.error).toEqual([]);
    expect(mocks.reload).toHaveBeenCalledTimes(1);
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it('the Close my account button leaves the account alone when the parent answers no', async () => {
    mocks.confirm.mockReturnValue(false);
    await click(closeButton());
    expect(mocks.confirm).toHaveBeenCalledWith(ASKS);
    expect(mocks.closeAccountAction).not.toHaveBeenCalled();
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(closeButton().props.disabled).toBe(false);
  });

  it('the Close my account button is disabled, busy and reads Closing… while the close is in flight, and a second click sends nothing', async () => {
    let finish: (result: Result) => void = () => { throw new Error('the action was never called'); };
    mocks.closeAccountAction.mockImplementation(() => new Promise<Result>((resolve) => { finish = resolve; }));
    const inFlight = click(closeButton());
    await settle();

    const busy = closeButton();
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['aria-busy']).toBe(true);
    expect(text(busy)).toBe('Closing…');
    // A second press of the button as it now stands.
    await click(busy);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.closeAccountAction).toHaveBeenCalledTimes(1);
    expect(mocks.reload).not.toHaveBeenCalled();

    finish({ ok: true });
    await inFlight;
    expect(mocks.reload).toHaveBeenCalledTimes(1);
    expect(text(closeButton())).toBe('Close my account');
  });

  it('the Close my account button shows the refusal the server gave, does not reload, and can be pressed again', async () => {
    mocks.closeAccountAction.mockResolvedValue({ ok: false, error: 'Only a parent can close the account.' });
    await click(closeButton());
    expect(h.toasts.error).toEqual(['Only a parent can close the account.']);
    expect(h.toasts.success).toEqual([]);
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(mocks.assign).not.toHaveBeenCalled();
    const again = closeButton();
    expect(again.props.disabled).toBe(false);
    expect(again.props['aria-busy']).toBe(false);
    expect(text(again)).toBe('Close my account');

    mocks.closeAccountAction.mockResolvedValue({ ok: true });
    await click(again);
    expect(mocks.closeAccountAction).toHaveBeenCalledTimes(2);
    expect(mocks.reload).toHaveBeenCalledTimes(1);
  });

  it('the Close my account button takes a parent who owes a code to the step-up page and back to this billing view', async () => {
    mocks.closeAccountAction.mockResolvedValue({ ok: false, error: 'Enter your code again first.', stepUp: stepUpPath('/dashboard/billing') });
    await click(closeButton());
    expect(h.toasts.error).toEqual(['Enter your code again first.']);
    expect(mocks.assign).toHaveBeenCalledTimes(1);
    expect(mocks.assign).toHaveBeenCalledWith(stepUpPath('/dashboard/billing?view=manage'));
    expect(mocks.assign.mock.calls[0][0]).toContain(encodeURIComponent('?view=manage'));
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
  });

  it('the Close my account button says the account could not be closed when the request itself fails, and can be pressed again', async () => {
    mocks.closeAccountAction.mockRejectedValue(new TypeError('Failed to fetch'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await click(closeButton());
    } finally {
      logged.mockRestore();
    }
    expect(h.toasts.error).toEqual(['Could not close the account.']);
    expect(h.toasts.success).toEqual([]);
    expect(mocks.reload).not.toHaveBeenCalled();
    const again = closeButton();
    expect(again.props.disabled).toBe(false);
    expect(again.props['aria-busy']).toBe(false);
    expect(text(again)).toBe('Close my account');
  });
});
