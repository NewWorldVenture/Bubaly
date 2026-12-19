// components/admin/invite-row-actions.tsx — the two icon buttons on a pending
// invite's row of the super-admin users page (app/(app)/admin/users/page.tsx,
// which mounts it only for status === 'pending'). "Resend invite" mails the
// invitee again; "Revoke invite" asks first and then kills the link. Both go
// through server actions that check the super-admin role themselves and
// revalidate /admin/users, so the row's status on the page comes from that
// server re-render; this component's own screen is its buttons and toasts.
//
// The REAL InviteRowActions, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, toast, the
// locale provider (the real en-US catalogue) and the browser's confirm().
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, settle, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  adminResendInviteAction: vi.fn(),
  adminRevokeInviteAction: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/admin/actions', () => actions);

const { InviteRowActions } = await import('@/components/admin/invite-row-actions');

const INVITE = 'invite-7f3a';
const confirmSpy = vi.fn<(message?: string) => boolean>();

const row = (): ReactNode => render(h.hooks, createElement(InviteRowActions, { inviteId: INVITE }));
const buttons = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.type === 'button');

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  actions.adminResendInviteAction.mockReset();
  actions.adminRevokeInviteAction.mockReset();
  confirmSpy.mockReset().mockReturnValue(true);
  vi.stubGlobal('confirm', confirmSpy);
});

describe('the invite row actions', () => {
  it('CONTROL-189FCB2E5F0E the Resend invite button re-sends this invite, disables both buttons while it runs, and says so', async () => {
    const tree = row();
    expect(buttons(tree)).toHaveLength(2);
    const resend = byName(tree, 'Resend invite', 'button');
    expect(resend).toBe(buttons(tree)[0]);
    expect(resend.props.title).toBe('Resend');
    expect(resend.props.disabled).toBe(false);

    const reply = deferred<{ ok: true }>();
    actions.adminResendInviteAction.mockReturnValue(reply.promise);
    const running = (resend.props.onClick as () => Promise<unknown>)();

    // While the mail goes out, neither button can start a second request.
    const pending = row();
    expect(byName(pending, 'Resend invite', 'button').props.disabled).toBe(true);
    expect(byName(pending, 'Revoke invite', 'button').props.disabled).toBe(true);
    expect(actions.adminResendInviteAction).toHaveBeenCalledTimes(1);
    expect(actions.adminResendInviteAction).toHaveBeenCalledWith(INVITE);
    // Resend does not destroy anything, so it does not ask.
    expect(confirmSpy).not.toHaveBeenCalled();

    reply.resolve({ ok: true });
    await running;
    await settle();

    const after = row();
    expect(h.toasts.success).toEqual(['Invite re-sent']);
    expect(h.toasts.error).toEqual([]);
    expect(byName(after, 'Resend invite', 'button').props.disabled).toBe(false);
    expect(byName(after, 'Revoke invite', 'button').props.disabled).toBe(false);
    expect(actions.adminRevokeInviteAction).not.toHaveBeenCalled();
  });

  it('CONTROL-189FCB2E5F0E the Resend invite button shows the server refusal and frees the row again', async () => {
    actions.adminResendInviteAction.mockResolvedValue({ ok: false, error: 'This invite is no longer pending.' });
    await click(byName(row(), 'Resend invite', 'button'));

    expect(actions.adminResendInviteAction).toHaveBeenCalledWith(INVITE);
    expect(h.toasts.error).toEqual(['This invite is no longer pending.']);
    expect(h.toasts.success).toEqual([]);
    const after = row();
    expect(byName(after, 'Resend invite', 'button').props.disabled).toBe(false);
    expect(byName(after, 'Revoke invite', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-1425D26CE693 the Revoke invite button asks in the reader\'s language, then revokes this invite and says so', async () => {
    const tree = row();
    const revoke = byName(tree, 'Revoke invite', 'button');
    expect(revoke).toBe(buttons(tree)[1]);
    expect(revoke.props.title).toBe('Revoke');
    expect(revoke.props.disabled).toBe(false);

    const reply = deferred<{ ok: true }>();
    actions.adminRevokeInviteAction.mockReturnValue(reply.promise);
    const running = (revoke.props.onClick as () => Promise<unknown>)();

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith('Revoke this invite? The link will stop working.');
    const pending = row();
    expect(byName(pending, 'Revoke invite', 'button').props.disabled).toBe(true);
    expect(byName(pending, 'Resend invite', 'button').props.disabled).toBe(true);
    expect(actions.adminRevokeInviteAction).toHaveBeenCalledTimes(1);
    expect(actions.adminRevokeInviteAction).toHaveBeenCalledWith(INVITE);

    reply.resolve({ ok: true });
    await running;
    await settle();

    expect(h.toasts.success).toEqual(['Invite revoked']);
    expect(h.toasts.error).toEqual([]);
    expect(actions.adminResendInviteAction).not.toHaveBeenCalled();
    expect(byName(row(), 'Revoke invite', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-1425D26CE693 the Revoke invite button does nothing when the admin cancels the question', async () => {
    confirmSpy.mockReturnValue(false);
    await click(byName(row(), 'Revoke invite', 'button'));

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(actions.adminRevokeInviteAction).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toEqual([]);
    expect(byName(row(), 'Revoke invite', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-1425D26CE693 the Revoke invite button shows the server refusal and frees the row again', async () => {
    actions.adminRevokeInviteAction.mockResolvedValue({ ok: false, error: 'The database refused that change.' });
    await click(byName(row(), 'Revoke invite', 'button'));

    expect(actions.adminRevokeInviteAction).toHaveBeenCalledWith(INVITE);
    expect(h.toasts.error).toEqual(['The database refused that change.']);
    expect(h.toasts.success).toEqual([]);
    const after = row();
    expect(byName(after, 'Revoke invite', 'button').props.disabled).toBe(false);
    expect(byName(after, 'Resend invite', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-189FCB2E5F0E the Resend invite button says the invite was not sent and frees the row when the call never reaches the server', async () => {
    actions.adminResendInviteAction.mockRejectedValue(new TypeError('Failed to fetch'));
    await click(byName(row(), 'Resend invite', 'button'));

    expect(actions.adminResendInviteAction).toHaveBeenCalledWith(INVITE);
    expect(h.toasts.error).toEqual(['Could not send the invite email']);
    expect(h.toasts.success).toEqual([]);
    const after = row();
    expect(byName(after, 'Resend invite', 'button').props.disabled).toBe(false);
    expect(byName(after, 'Revoke invite', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-1425D26CE693 the Revoke invite button says the invite was not revoked and frees the row when the call never reaches the server', async () => {
    actions.adminRevokeInviteAction.mockRejectedValue(new TypeError('Failed to fetch'));
    await click(byName(row(), 'Revoke invite', 'button'));

    expect(actions.adminRevokeInviteAction).toHaveBeenCalledWith(INVITE);
    expect(h.toasts.error).toEqual(['Could not revoke that invite.']);
    expect(h.toasts.success).toEqual([]);
    const after = row();
    expect(byName(after, 'Revoke invite', 'button').props.disabled).toBe(false);
    expect(byName(after, 'Resend invite', 'button').props.disabled).toBe(false);
  });
});
