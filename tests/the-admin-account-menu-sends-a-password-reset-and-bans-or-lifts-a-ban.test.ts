// components/admin/user-security-actions.tsx — the "Account actions" menu on
// each row of /admin/security. A super-admin opens it from a "more" button and
// either sends the account a password-reset email or bans the account (or lifts
// an existing ban). The menu closes on a click outside it and on Escape.
//
// The REAL UserSecurityActions, rendered with tests/helpers/module-harness.tsx,
// with its real Escape hook. Only module boundaries are replaced: the two admin
// server actions, the router, the toast, the locale provider, and the browser
// globals the component reaches (`document` for Escape, `window.confirm`).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, click, has, nodes, render, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  adminSetUserBanAction: vi.fn(),
  adminSendPasswordResetAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/admin/actions', () => actions);

const { UserSecurityActions } = await import('@/components/admin/user-security-actions');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const MENU = t('userSecurityActions.accountActions');
const RESET = t('userSecurityActions.sendPasswordReset');
const BAN = t('userSecurityActions.banAccount');
const LIFT = t('userSecurityActions.liftBan');

type Props = { userId: string; email: string | null; banned: boolean };
const ACCOUNT: Props = { userId: 'user-7f3a', email: 'grace.hopper@example.invalid', banned: false };

let doc: EventTarget;
let ask: ReturnType<typeof vi.fn>;

const show = (props: Props = ACCOUNT): ReactNode => render(h.hooks, createElement(UserSecurityActions, props));
const backdrop = (tree: ReactNode): Node | undefined =>
  nodes(tree).find((node) => node.type === 'div' && String(node.props.className).includes('fixed inset-0'));
const menuOpen = (tree: ReactNode) => has(tree, RESET);
const status = (tree: ReactNode) => nodes(tree).find((node) => node.props.role === 'status');

async function openMenu(props: Props = ACCOUNT): Promise<ReactNode> {
  await click(byName(show(props), MENU, 'button'));
  const tree = show(props);
  expect(menuOpen(tree)).toBe(true);
  return tree;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  actions.adminSetUserBanAction.mockReset().mockResolvedValue({ ok: true });
  actions.adminSendPasswordResetAction.mockReset().mockResolvedValue({ ok: true, outcome: 'accepted', audit: 'recorded' });
  router.refresh.mockReset();
  doc = new EventTarget();
  ask = vi.fn(() => true);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('confirm', ask);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the admin account actions menu', () => {
  it('CONTROL-E371EF15DAB4 the "Account actions" button opens the menu, closes it again, and Escape closes it too', async () => {
    let tree = show();
    const trigger = byName(tree, MENU, 'button');
    expect(trigger.props['aria-label']).toBe('Account actions');
    expect(menuOpen(tree)).toBe(false);
    expect(backdrop(tree)).toBeUndefined();

    await click(trigger);
    tree = show();
    expect(menuOpen(tree)).toBe(true);
    expect(byName(tree, BAN, 'button').props.disabled).toBe(false);

    // A second press of the same button toggles it shut.
    await click(byName(tree, MENU, 'button'));
    tree = show();
    expect(menuOpen(tree)).toBe(false);

    // Reopen, then Escape (the keyboard way out) closes it.
    await click(byName(tree, MENU, 'button'));
    expect(menuOpen(show())).toBe(true);
    doc.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    expect(menuOpen(show())).toBe(false);
    expect(actions.adminSendPasswordResetAction).not.toHaveBeenCalled();
    expect(actions.adminSetUserBanAction).not.toHaveBeenCalled();
  });

  it('CONTROL-C5AD7C8E20C1 a click on the backdrop outside the menu closes it without acting', async () => {
    const tree = await openMenu();
    const outside = backdrop(tree);
    expect(outside).toBeDefined();
    expect(outside!.props['aria-hidden']).toBe('true');

    await click(outside!);
    const after = show();
    expect(menuOpen(after)).toBe(false);
    expect(backdrop(after)).toBeUndefined();
    expect(actions.adminSendPasswordResetAction).not.toHaveBeenCalled();
    expect(actions.adminSetUserBanAction).not.toHaveBeenCalled();
  });

  it('CONTROL-53FEF886BC16 "Send password reset" sends the reset to the account email, holds the button while pending, then reports acceptance and stays disabled', async () => {
    const reply = deferred<unknown>();
    actions.adminSendPasswordResetAction.mockReturnValueOnce(reply.promise);
    const tree = await openMenu();
    const reset = byName(tree, RESET, 'button');
    expect(reset.props.disabled).toBe(false);

    const pressing = reset.props.onClick as () => Promise<void>;
    const running = pressing();
    expect(actions.adminSendPasswordResetAction).toHaveBeenCalledExactlyOnceWith('grace.hopper@example.invalid');
    // While the request is out, both menu actions are held.
    const pending = show();
    expect(byName(pending, RESET, 'button').props.disabled).toBe(true);
    expect(byName(pending, BAN, 'button').props.disabled).toBe(true);

    reply.resolve({ ok: true, outcome: 'accepted', audit: 'recorded' });
    await running;
    const done = show();
    expect(h.toasts.success).toEqual([t('userSecurityActions.resetAccepted')]);
    expect(status(done)).toBeDefined();
    expect(has(done, t('userSecurityActions.resetAccepted'))).toBe(true);
    // No blind second reset: the button stays disabled once one was accepted.
    expect(byName(done, RESET, 'button').props.disabled).toBe(true);
    expect(byName(done, BAN, 'button').props.disabled).toBe(false);
  });

  it('CONTROL-53FEF886BC16 "Send password reset" shows the refusal and offers the button again when the reset fails', async () => {
    actions.adminSendPasswordResetAction.mockResolvedValueOnce({ ok: false, outcome: 'failed', error: 'Enter a valid email address.' });
    const tree = await openMenu();
    await click(byName(tree, RESET, 'button'));
    const after = show();
    expect(h.toasts.error).toEqual(['Enter a valid email address.']);
    expect(h.toasts.success).toEqual([]);
    expect(status(after)).toBeUndefined();
    expect(byName(after, RESET, 'button').props.disabled).toBe(false);
  });

  it('CONTROL-53FEF886BC16 "Send password reset" marks an unconfirmed outcome for review instead of allowing a resend', async () => {
    actions.adminSendPasswordResetAction.mockRejectedValueOnce(new Error('network lost'));
    const tree = await openMenu();
    await click(byName(tree, RESET, 'button'));
    const after = show();
    expect(h.toasts.error).toEqual([t('userSecurityActions.resetUncertain')]);
    const review = status(after);
    expect(review?.props['aria-label']).toBe(t('userSecurityActions.resetReview'));
    expect(has(after, t('userSecurityActions.resetUncertain'))).toBe(true);
    expect(byName(after, RESET, 'button').props.disabled).toBe(true);
    expect(byName(after, BAN, 'button').props.disabled).toBe(false);
  });

  it('CONTROL-53FEF886BC16 "Send password reset" for an account with no email says so and sends nothing', async () => {
    const noEmail = { ...ACCOUNT, email: null };
    const tree = await openMenu(noEmail);
    await click(byName(tree, RESET, 'button'));
    expect(actions.adminSendPasswordResetAction).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('userSecurityActions.noEmailOnFile')]);
    expect(byName(show(noEmail), RESET, 'button').props.disabled).toBe(false);
  });

  it('CONTROL-78AD273474FC "Ban account" asks first, bans this user, closes the menu and refreshes the list; a declined ask does nothing', async () => {
    let tree: ReactNode = await openMenu();
    const ban = byName(tree, BAN, 'button');
    expect(String(ban.props.className)).toContain('text-danger');

    ask.mockReturnValueOnce(false);
    await click(ban);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(actions.adminSetUserBanAction).not.toHaveBeenCalled();
    tree = show();
    expect(menuOpen(tree)).toBe(true);

    const reply = deferred<unknown>();
    actions.adminSetUserBanAction.mockReturnValueOnce(reply.promise);
    const running = (byName(tree, BAN, 'button').props.onClick as () => Promise<void>)();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(actions.adminSetUserBanAction).toHaveBeenCalledExactlyOnceWith('user-7f3a', true);
    const pending = show();
    expect(byName(pending, BAN, 'button').props.disabled).toBe(true);
    expect(byName(pending, RESET, 'button').props.disabled).toBe(true);

    reply.resolve({ ok: true });
    await running;
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.error).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(menuOpen(show())).toBe(false);

    // The refreshed page hands the row banned=true: the menu now offers "Lift ban".
    const banned = { ...ACCOUNT, banned: true };
    const reopened = await openMenu(banned);
    expect(has(reopened, BAN)).toBe(false);
    expect(String(byName(reopened, LIFT, 'button').props.className)).toContain('text-success');
  });

  it('CONTROL-78AD273474FC "Lift ban" on a banned account lifts it after asking', async () => {
    const banned = { ...ACCOUNT, banned: true };
    const tree = await openMenu(banned);
    await click(byName(tree, LIFT, 'button'));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(actions.adminSetUserBanAction).toHaveBeenCalledExactlyOnceWith('user-7f3a', false);
    expect(h.toasts.success).toHaveLength(1);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-78AD273474FC "Ban account" shows the server refusal, does not refresh, and frees the menu', async () => {
    actions.adminSetUserBanAction.mockResolvedValueOnce({ ok: false, error: 'You can’t ban your own account.' });
    const tree = await openMenu();
    await click(byName(tree, BAN, 'button'));
    expect(h.toasts.error).toEqual(['You can’t ban your own account.']);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    const reopened = await openMenu();
    expect(byName(reopened, BAN, 'button').props.disabled).toBe(false);
  });

  it('CONTROL-78AD273474FC "Ban account" whose request is lost says the account was not updated and frees the menu', async () => {
    actions.adminSetUserBanAction.mockRejectedValueOnce(new Error('network lost'));
    const tree = await openMenu();
    await click(byName(tree, BAN, 'button'));
    expect(actions.adminSetUserBanAction).toHaveBeenCalledExactlyOnceWith('user-7f3a', true);
    expect(h.toasts.error).toEqual([t('actions.couldNotUpdateThatUser')]);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(menuOpen(show())).toBe(false);
    const reopened = await openMenu();
    expect(byName(reopened, BAN, 'button').props.disabled).toBe(false);
    expect(byName(reopened, RESET, 'button').props.disabled).toBe(false);
  });
});
