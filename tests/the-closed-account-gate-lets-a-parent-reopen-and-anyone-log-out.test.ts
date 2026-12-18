// The closed-account gate (components/app/account-closed-gate.tsx), rendered
// for real through the module harness: a parent reopens the account from it,
// anyone can log out of it, and a member of another open family can switch
// there. The server actions, the router and the browser's session cookies are
// the module boundaries mocked here; the gate, its SignOutForm and the in-place
// StepUpForm are the real components.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, has, nodes, render, settle, submit, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const state = vi.hoisted(() => ({
  reopen: vi.fn(),
  setActive: vi.fn(),
  assign: vi.fn(),
  reload: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  signOut: vi.fn(),
  signedOut: true,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/account/actions', () => ({ reopenAccountAction: () => state.reopen() }));
vi.mock('@/app/(app)/actions', () => ({ setActiveFamilyAction: (id: string) => state.setActive(id) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: state.replace, refresh: state.refresh, push: state.push }) }));
// The browser's session cookies: what SignOutForm reads and clears.
vi.mock('@/lib/auth/browser-signout', () => ({
  captureSignOutIntent: () => ({ kind: 'session', userId: 'user-parent', sessionId: 'session-1' }),
  isBrowserSignedOut: () => state.signedOut,
  signOutBrowserSession: (intent: unknown) => state.signOut(intent),
}));
// The browser MFA client the in-place step-up form reads its factor from.
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: { mfa: { listFactors: async () => ({ data: { all: [], totp: [{ id: 'f1', factor_type: 'totp', status: 'verified' }], phone: [] }, error: null }) } },
  }),
}));

const { AccountClosedGate } = await import('@/components/app/account-closed-gate');

type GateProps = { canReopen?: boolean; otherFamilies?: { id: string; name: string }[] };
const gate = (props: GateProps = {}) => createElement(AccountClosedGate, props);
const draw = (props: GateProps = {}) => render(h.hooks, gate(props));
const dialog = (tree: ReactNode) => nodes(tree).find((n) => n.props.role === 'dialog')!;
const reopenButton = (tree: ReactNode) => byName(tree, /^(Reopen my account|Reopening…)$/, 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  for (const fn of [state.reopen, state.setActive, state.assign, state.reload, state.replace, state.refresh, state.push, state.signOut]) fn.mockReset();
  state.signedOut = true;
  state.signOut.mockReturnValue({ status: 'signed-out' });
  vi.stubGlobal('window', {
    location: { assign: state.assign, reload: state.reload, pathname: '/home', search: '' },
    addEventListener() {}, removeEventListener() {},
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the closed-account gate', () => {
  it('is a modal dialog titled "Your account is closed"', () => {
    const tree = draw();
    const d = dialog(tree);
    expect(d.props['aria-modal']).toBe('true');
    expect(d.props['aria-labelledby']).toBe('closed-title');
    const title = nodes(tree).find((n) => n.props.id === 'closed-title')!;
    expect(has(title, 'Your account is closed')).toBe(true);
  });

  it('"Reopen my account" reopens the account, welcomes the parent back and reloads into the open app', async () => {
    state.reopen.mockResolvedValue({ ok: true });
    const tree = draw();
    const button = reopenButton(tree);
    expect(has(button, 'Reopen my account')).toBe(true);
    expect(button.props.disabled).toBe(false);
    await click(button);
    expect(state.reopen).toHaveBeenCalledTimes(1);
    expect(h.toasts.success).toEqual(['Welcome back! Your account is open again.']);
    expect(state.reload).toHaveBeenCalledTimes(1);
    expect(state.assign).not.toHaveBeenCalled();
  });

  it('"Reopen my account" shows "Reopening…", busy and disabled while the reopen is in flight, and ignores a second click', async () => {
    let finish!: (value: unknown) => void;
    state.reopen.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const first = draw();
    const pending = (reopenButton(first).props.onClick as () => Promise<void>)();
    const during = draw();
    const busy = reopenButton(during);
    expect(has(busy, 'Reopening…')).toBe(true);
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['aria-busy']).toBe(true);
    // A second press while pending sends nothing new.
    await (busy.props.onClick as () => Promise<void>)();
    expect(state.reopen).toHaveBeenCalledTimes(1);
    finish({ ok: true });
    await pending;
    await settle();
    const after = reopenButton(draw());
    expect(has(after, 'Reopen my account')).toBe(true);
    expect(after.props.disabled).toBe(false);
  });

  it('"Reopen my account" with billing still set to end says so and lands on the billing page', async () => {
    state.reopen.mockResolvedValue({ ok: true, notice: 'Your subscription is still set to end.' });
    await click(reopenButton(draw()));
    expect(h.toasts.success).toEqual(['Welcome back! Your account is open again.', 'Your subscription is still set to end.']);
    expect(state.assign).toHaveBeenCalledWith('/dashboard/billing');
    expect(state.reload).not.toHaveBeenCalled();
  });

  it('"Reopen my account" refused by the server shows why and leaves the gate up', async () => {
    state.reopen.mockResolvedValue({ ok: false, error: 'Only a parent can reopen the account.' });
    await click(reopenButton(draw()));
    expect(h.toasts.error).toEqual(['Only a parent can reopen the account.']);
    expect(h.toasts.success).toEqual([]);
    expect(state.reload).not.toHaveBeenCalled();
    const tree = draw();
    expect(has(tree, 'Your account is closed')).toBe(true);
    expect(reopenButton(tree).props.disabled).toBe(false);
  });

  it('"Reopen my account" refused for want of the two-step code asks for it in place, and "Not now" returns to the gate', async () => {
    state.reopen.mockResolvedValue({ ok: false, error: 'Enter your code first.', stepUp: '/auth/step-up' });
    await click(reopenButton(draw()));
    expect(h.toasts.error).toEqual(['Enter your code first.']);
    expect(state.assign).not.toHaveBeenCalled();
    const asking = draw();
    expect(dialog(asking).props['aria-labelledby']).toBe('closed-step-up-title');
    expect(nodes(asking).some((n) => n.props.id === 'closed-step-up-title')).toBe(true);
    expect(allByName(asking, /^(Reopen my account|Reopening…)$/)).toHaveLength(0);
    await click(byName(asking, 'Not now'));
    const back = draw();
    expect(dialog(back).props['aria-labelledby']).toBe('closed-title');
    expect(allByName(back, 'Reopen my account')).toHaveLength(1);
  });

  it('"Reopen my account" that fails outright says it could not reopen and lets the parent try again', async () => {
    state.reopen.mockRejectedValueOnce(new Error('network down'));
    await click(reopenButton(draw()));
    expect(h.toasts.error).toEqual(['Could not reopen the account.']);
    expect(state.reload).not.toHaveBeenCalled();
    const again = reopenButton(draw());
    expect(has(again, 'Reopen my account')).toBe(true);
    expect(again.props.disabled).toBe(false);
    state.reopen.mockResolvedValueOnce({ ok: true });
    await click(again);
    expect(state.reopen).toHaveBeenCalledTimes(2);
    expect(state.reload).toHaveBeenCalledTimes(1);
  });

  it('a member who may not reopen is told to ask a parent and offered no reopen button', () => {
    const tree = draw({ canReopen: false });
    expect(allByName(tree, /^(Reopen my account|Reopening…)$/)).toHaveLength(0);
    expect(has(tree, 'Only a parent can reopen this account. Ask a parent to reopen it.')).toBe(true);
  });

  it('the sign-out form posts to /auth/signout, and submitting it signs the browser out and goes to the login page', async () => {
    const tree = draw();
    const logOut = byName(tree, 'Log out', 'button');
    const forms = nodes(tree).filter((n) => n.type === 'form' && nodes(n.props.children as ReactNode).includes(logOut));
    expect(forms).toHaveLength(1);
    const signOutForm = forms[0] as Node;
    expect(signOutForm.props.action).toBe('/auth/signout');
    expect(signOutForm.props.method).toBe('post');
    await submit(signOutForm);
    expect(state.signOut).toHaveBeenCalledWith({ kind: 'session', userId: 'user-parent', sessionId: 'session-1' });
    expect(state.replace).toHaveBeenCalledWith('/login');
    expect(state.refresh).toHaveBeenCalledTimes(1);
    expect(state.reopen).not.toHaveBeenCalled();
  });

  it('"Log out" is the sign-out form\'s submit button, and is disabled once the browser is signing out', async () => {
    const tree = draw();
    const logOut = byName(tree, 'Log out', 'button');
    expect(logOut.props.type).toBe('submit');
    expect(logOut.props.disabled).toBe(false);
    const signOutForm = nodes(tree).find((n) => n.type === 'form' && n.props.action === '/auth/signout')!;
    expect(nodes(signOutForm.props.children as ReactNode)).toContain(logOut);
    await submit(signOutForm);
    expect(state.replace).toHaveBeenCalledWith('/login');
    const after = byName(draw(), 'Log out', 'button');
    expect(after.props.disabled).toBe(true);
  });

  it('"Log out" when the browser session changed underneath says so instead of signing out someone else', async () => {
    state.signOut.mockReturnValue({ status: 'session-changed' });
    const tree = draw();
    const signOutForm = nodes(tree).find((n) => n.type === 'form' && n.props.action === '/auth/signout')!;
    await submit(signOutForm);
    expect(state.replace).not.toHaveBeenCalled();
    const after = draw();
    expect(nodes(after).some((n) => n.props.role === 'alert')).toBe(true);
    expect(byName(after, 'Log out', 'button').props.disabled).toBe(false);
  });

  it('"Switch to <family>" moves a member into their other, open family', async () => {
    state.setActive.mockResolvedValue({ ok: true });
    const tree = draw({ canReopen: false, otherFamilies: [{ id: 'fam-open', name: 'Open House' }, { id: 'fam-two', name: 'Second House' }] });
    expect(has(tree, 'Your other families are still open:')).toBe(true);
    await click(byName(tree, 'Switch to Second House', 'button'));
    expect(state.setActive).toHaveBeenCalledWith('fam-two');
    expect(state.assign).toHaveBeenCalledWith('/home');
  });

  it('"Switch to <family>" that fails says so and leaves the member on the gate', async () => {
    state.setActive.mockRejectedValue(new Error('network'));
    await click(byName(draw({ otherFamilies: [{ id: 'fam-open', name: 'Open House' }] }), 'Switch to Open House', 'button'));
    expect(state.assign).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual(["Couldn't switch to that family. Try again."]);
    expect(byName(draw({ otherFamilies: [{ id: 'fam-open', name: 'Open House' }] }), 'Switch to Open House', 'button').props.disabled).toBe(false);
  });
});
