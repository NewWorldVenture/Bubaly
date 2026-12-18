// components/auth/sign-out-button.tsx — the "Sign out" trigger used by the app
// shell, the admin shell and the Profile page. A click opens a confirmation
// sheet; Cancel (or the sheet's own close) leaves the session alone, and the
// sheet's Sign out submits the real SignOutForm, which ends this browser's
// session and sends the member to /login.
//
// The REAL SignOutButton and the REAL SignOutForm, rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// locale provider, the router, the browser-session sign-out (cookies and
// network) and the UI primitives (Button, Modal).
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
const session = vi.hoisted(() => ({ capture: vi.fn(), signOut: vi.fn(), signedOut: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
// The harness Modal, plus the sheet's description, so its text is on screen.
vi.mock('@/components/ui/modal', async () => {
  const { createElement: el } = await import('react');
  return {
    Modal: (props: Record<string, unknown>) => (props.open === false ? null : el('div', {
      role: 'dialog', 'aria-label': props.title, onClose: props.onClose,
    }, el('p', null, props.description as string), props.children as never)),
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('@/lib/auth/browser-signout', () => ({
  captureSignOutIntent: session.capture,
  signOutBrowserSession: session.signOut,
  isBrowserSignedOut: session.signedOut,
}));

const { SignOutButton } = await import('@/components/auth/sign-out-button');

const INTENT = { kind: 'session', userId: 'user-1', sessionId: 'session-1' } as const;

function page(props: { className?: string; children?: ReactNode } = {}): ReactNode {
  return render(h.hooks, createElement(SignOutButton, props));
}

const dialogOf = (tree: ReactNode): Node | undefined => nodes(tree).find((n) => n.props.role === 'dialog');
const formOf = (tree: ReactNode): Node => nodes(dialogOf(tree)!).find((n) => n.type === 'form')!;
const trigger = (tree: ReactNode): Node => {
  const dialog = dialogOf(tree);
  const inDialog = new Set(dialog ? nodes(dialog) : []);
  const found = nodes(tree).filter((n) => n.type === 'button' && !inDialog.has(n));
  expect(found).toHaveLength(1);
  return found[0];
};

async function openSheet(props: { className?: string; children?: ReactNode } = {}): Promise<ReactNode> {
  await click(trigger(page(props)));
  const tree = page(props);
  expect(dialogOf(tree)).toBeDefined();
  return tree;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  nav.replace.mockReset(); nav.refresh.mockReset(); nav.push.mockReset();
  session.capture.mockReset().mockReturnValue(INTENT);
  session.signOut.mockReset().mockReturnValue({ status: 'signed-out' });
  session.signedOut.mockReset().mockReturnValue(true);
});

describe('the sign-out button', () => {
  it('CONTROL-01E465DF5F4A the Sign out trigger is a named plain button that opens the confirmation sheet without signing out', async () => {
    let tree = page({ className: 'menu-row' });
    expect(dialogOf(tree)).toBeUndefined();
    const button = trigger(tree);
    expect(button.props.type).toBe('button');
    expect(button.props.className).toBe('menu-row');
    expect(allByName(tree, 'Sign out', 'button')).toEqual([button]);
    // The session is captured when the sheet opens, not before.
    expect(session.capture).not.toHaveBeenCalled();

    await click(button);
    tree = page({ className: 'menu-row' });
    const dialog = dialogOf(tree)!;
    expect(dialog.props['aria-label']).toBe('Sign out');
    expect(text(dialog)).toContain('You’ll need to sign in again to get back to your family.');
    expect(session.capture).toHaveBeenCalledTimes(1);
    expect(session.signOut).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('CONTROL-01E465DF5F4A the trigger shows the call site’s own label when one is given', async () => {
    const props = { children: 'Log me out' };
    let tree = page(props);
    const button = trigger(tree);
    expect(text(button)).toBe('Log me out');
    expect(byName(tree, 'Log me out', 'button')).toBe(button);
    await click(button);
    tree = page(props);
    expect(dialogOf(tree)!.props['aria-label']).toBe('Sign out');
  });

  it('CONTROL-8497005958E8 the sheet’s own close (Escape, backdrop, X) dismisses it and keeps the session', async () => {
    let tree: ReactNode = await openSheet();
    (dialogOf(tree)!.props.onClose as () => void)();
    tree = page();
    expect(dialogOf(tree)).toBeUndefined();
    expect(session.signOut).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
    // The trigger still reopens it.
    await click(trigger(tree));
    expect(dialogOf(page())).toBeDefined();
  });

  it('CONTROL-B875FDA0F066 Cancel closes the sheet without signing out', async () => {
    let tree: ReactNode = await openSheet();
    const cancel = byName(dialogOf(tree)!, 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    expect(cancel.props.disabled).toBe(false);
    await click(cancel);
    tree = page();
    expect(dialogOf(tree)).toBeUndefined();
    expect(session.signOut).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
    expect(trigger(tree)).toBeDefined();
  });

  it('CONTROL-0BA69F2FF4D0 CONTROL-84BB9724A095 the sheet’s Sign out submits the form, ends this session and goes to the login page', async () => {
    let tree: ReactNode = await openSheet();
    const sheetForm = formOf(tree);
    expect(sheetForm.props.action).toBe('/auth/signout');
    expect(sheetForm.props.method).toBe('post');
    expect(sheetForm.props['aria-busy']).toBe(false);
    const confirm = allByName(sheetForm, 'Sign out', 'button');
    expect(confirm).toHaveLength(1);
    expect(confirm[0].props.type).toBe('submit');
    expect(confirm[0].props.disabled).toBe(false);

    await submit(sheetForm);
    expect(session.signOut).toHaveBeenCalledTimes(1);
    expect(session.signOut).toHaveBeenCalledWith(INTENT);
    expect(nav.replace).toHaveBeenCalledWith('/login');
    expect(nav.refresh).toHaveBeenCalledTimes(1);

    // Pending: the form is busy, Sign out spins and Cancel cannot interrupt.
    tree = page();
    const busy = formOf(tree);
    expect(busy.props['aria-busy']).toBe(true);
    const spinning = allByName(busy, 'Sign out', 'button')[0];
    expect(spinning.props['data-loading']).toBe(true);
    expect(spinning.props.disabled).toBe(true);
    expect(byName(busy, 'Cancel', 'button').props.disabled).toBe(true);

    // A second submit does not sign out twice.
    await submit(busy);
    expect(session.signOut).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-0BA69F2FF4D0 a submit that finds the sign-in changed says so, stays put and offers a review', async () => {
    session.signOut.mockReturnValue({ status: 'session-changed' });
    let tree: ReactNode = await openSheet();
    await submit(formOf(tree));
    tree = page();
    expect(nav.replace).not.toHaveBeenCalled();
    const alert = nodes(dialogOf(tree)!).find((n) => n.props.role === 'alert')!;
    expect(text(alert)).toContain('Your sign-in changed while this control was open.');
    expect(byName(formOf(tree), 'Cancel', 'button').props.disabled).toBe(false);

    // Review re-captures the session, then a second Sign out goes through.
    session.capture.mockReturnValue({ kind: 'session', userId: 'user-2', sessionId: 'session-9' });
    await click(byName(alert, 'Review session', 'button'));
    tree = page();
    const status = nodes(dialogOf(tree)!).find((n) => n.props.role === 'status')!;
    expect(text(status)).toContain('Current session checked. Select sign out again to confirm.');
    session.signOut.mockReturnValue({ status: 'signed-out' });
    await submit(formOf(tree));
    expect(session.signOut).toHaveBeenLastCalledWith({ kind: 'session', userId: 'user-2', sessionId: 'session-9' });
    expect(nav.replace).toHaveBeenCalledWith('/login');
  });

  it('CONTROL-0BA69F2FF4D0 a submit whose session cannot be checked reports it instead of failing silently', async () => {
    session.signOut.mockReturnValue({ status: 'unavailable' });
    let tree: ReactNode = await openSheet();
    await submit(formOf(tree));
    tree = page();
    const alert = nodes(dialogOf(tree)!).find((n) => n.props.role === 'alert')!;
    expect(text(alert)).toContain('Your session could not be checked. Review it and try signing out again.');
    expect(nav.replace).not.toHaveBeenCalled();
    expect(formOf(tree).props['aria-busy']).toBe(false);
  });
});
