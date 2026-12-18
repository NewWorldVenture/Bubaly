// components/family/child-access-manager.tsx — the list on /dashboard/family-access
// (a manager-only page: it redirects anyone else to /home). Each child with no
// login gets a "Create login" button that opens a username + PIN row; each child
// with a login gets "Reset PIN" (which opens a new-PIN row) and "Remove login".
//
// The real ChildAccessManager, rendered with tests/helpers/module-harness.tsx.
// Only the module boundaries are mocked: the three server actions, the router,
// the toast, and the UI Button/Avatar stubs.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, allByName, change, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  createChildLoginAction: vi.fn(),
  resetChildPinAction: vi.fn(),
  removeChildLoginAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/family/child-login-actions', () => actions);

const { ChildAccessManager } = await import('@/components/family/child-access-manager');

type Member = { id: string; display_name: string; role: string; color: string | null; username: string | null };
const MILO: Member = { id: 'member-milo', display_name: 'Milo', role: 'child', color: null, username: null };
const ZOE: Member = { id: 'member-zoe', display_name: 'Zoe', role: 'teen', color: '#f0a', username: 'zoe.k' };

function screen(members: Member[] = [MILO, ZOE], configured = true) {
  return render(h.hooks, createElement(ChildAccessManager, { members, configured }));
}

/** An input by its accessible name. */
function field(tree: ReturnType<typeof screen>, name: string): Node {
  const found = nodes(tree).filter((n) => n.type === 'input' && n.props['aria-label'] === name);
  expect(found).toHaveLength(1);
  return found[0];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const confirmSpy = vi.fn<(message?: string) => boolean>();

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success.length = 0;
  h.toasts.error.length = 0;
  actions.createChildLoginAction.mockReset();
  actions.resetChildPinAction.mockReset();
  actions.removeChildLoginAction.mockReset();
  router.refresh.mockReset();
  confirmSpy.mockReset();
  vi.stubGlobal('confirm', confirmSpy);
});

describe('the kid logins list', () => {
  it('CONTROL-65D52616BD06 Create login opens the username and PIN row for a child with no login, prefilled with a suggested username', async () => {
    let tree = screen();
    expect(text(tree)).toContain('Milo');
    expect(allByName(tree, 'Username')).toHaveLength(0);

    const open = byName(tree, 'Create login', 'button');
    await click(open);
    tree = screen();

    expect(allByName(tree, 'Create login', 'button')).toHaveLength(0);
    const username = field(tree, 'Username');
    expect(username.props.value).toBe('milo');
    expect(field(tree, '4-digit PIN').props.value).toBe('');
    const submit = byName(tree, 'Create a login for Milo', 'button');
    // Nothing valid to save yet: the PIN is empty.
    expect(submit.props.disabled).toBe(true);
    // Zoe's row is untouched: still her reset controls.
    expect(text(tree)).toContain('@zoe.k');
    expect(actions.createChildLoginAction).not.toHaveBeenCalled();
  });

  it('CONTROL-D4B6411773B6 the Username field takes what the parent types, and the login is created under it normalized', async () => {
    await click(byName(screen(), 'Create login', 'button'));
    let tree = screen();
    change(field(tree, 'Username'), '  Milo_Star ');
    change(field(tree, '4-digit PIN'), '2580');
    tree = screen();
    expect(field(tree, 'Username').props.value).toBe('  Milo_Star ');
    expect(field(tree, 'Username').props.autoCapitalize).toBe('none');

    // An invalid username keeps the create button off even with a good PIN.
    change(field(tree, 'Username'), 'm');
    tree = screen();
    expect(byName(tree, 'Create a login for Milo', 'button').props.disabled).toBe(true);
    change(field(tree, 'Username'), '  Milo_Star ');
    tree = screen();

    actions.createChildLoginAction.mockResolvedValue({ ok: true, data: { username: 'milo_star' } });
    await click(byName(tree, 'Create a login for Milo', 'button'));
    expect(actions.createChildLoginAction).toHaveBeenCalledWith({ memberId: 'member-milo', username: 'milo_star', pin: '2580' });
  });

  it('CONTROL-2D46BFCED830 the PIN field keeps only four digits and enables the create button once it holds four', async () => {
    await click(byName(screen(), 'Create login', 'button'));
    let tree = screen();
    const pin = field(tree, '4-digit PIN');
    expect(pin.props.inputMode).toBe('numeric');

    change(pin, '7a3');
    tree = screen();
    expect(field(tree, '4-digit PIN').props.value).toBe('73');
    expect(byName(tree, 'Create a login for Milo', 'button').props.disabled).toBe(true);

    change(field(tree, '4-digit PIN'), '7-3-9-1-5');
    tree = screen();
    expect(field(tree, '4-digit PIN').props.value).toBe('7391');
    expect(byName(tree, 'Create a login for Milo', 'button').props.disabled).toBe(false);

    actions.createChildLoginAction.mockResolvedValue({ ok: true, data: { username: 'milo' } });
    await click(byName(tree, 'Create a login for Milo', 'button'));
    expect(actions.createChildLoginAction).toHaveBeenCalledWith({ memberId: 'member-milo', username: 'milo', pin: '7391' });
  });

  it('CONTROL-67B120CDC38F the named create button saves the login, shows pending, toasts, and refreshes the list; a refusal is shown', async () => {
    await click(byName(screen(), 'Create login', 'button'));
    let tree = screen();
    change(field(tree, 'Username'), 'milo.b');
    change(field(tree, '4-digit PIN'), '4826');
    tree = screen();

    const submit = byName(tree, 'Create a login for Milo', 'button');
    expect(submit.props.type).toBe('button');
    expect(submit.props.disabled).toBe(false);

    // A refusal from the server is shown, nothing refreshes, the row stays open.
    actions.createChildLoginAction.mockResolvedValueOnce({ ok: false, error: 'That username is taken' });
    await click(submit);
    expect(h.toasts.error).toEqual(['That username is taken']);
    expect(router.refresh).not.toHaveBeenCalled();
    tree = screen();
    expect(field(tree, 'Username').props.value).toBe('milo.b');

    // While the save is in flight the button is disabled and a second press does nothing.
    const pending = deferred<{ ok: true; data: { username: string } }>();
    actions.createChildLoginAction.mockReturnValueOnce(pending.promise);
    const running = click(byName(tree, 'Create a login for Milo', 'button'));
    tree = screen();
    expect(byName(tree, 'Create a login for Milo', 'button').props.disabled).toBe(true);
    pending.resolve({ ok: true, data: { username: 'milo.b' } });
    await running;

    expect(actions.createChildLoginAction).toHaveBeenCalledTimes(2);
    expect(actions.createChildLoginAction).toHaveBeenLastCalledWith({ memberId: 'member-milo', username: 'milo.b', pin: '4826' });
    expect(h.toasts.success).toEqual(['Login created for Milo']);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // The page re-reads on refresh; with the login now on the member the row
    // shows the username and the reset controls instead of the create row.
    tree = screen([{ ...MILO, username: 'milo.b' }, ZOE]);
    expect(text(tree)).toContain('@milo.b');
    expect(allByName(tree, 'Create a login for Milo')).toHaveLength(0);
    expect(allByName(tree, 'Reset PIN', 'button')).toHaveLength(2);
  });

  it('CONTROL-4ACE6EE8163E Reset PIN opens a new-PIN field for that child only', async () => {
    let tree = screen([MILO, ZOE, { ...MILO, id: 'member-ivy', display_name: 'Ivy', username: 'ivy' }]);
    const resets = allByName(tree, 'Reset PIN', 'button');
    expect(resets).toHaveLength(2);
    // Zoe's row comes first of the two.
    await click(resets[0]);
    tree = screen([MILO, ZOE, { ...MILO, id: 'member-ivy', display_name: 'Ivy', username: 'ivy' }]);

    expect(field(tree, 'New PIN for Zoe').props.value).toBe('');
    expect(field(tree, 'New PIN for Zoe').props.placeholder).toBe('new PIN');
    expect(allByName(tree, 'New PIN for Ivy')).toHaveLength(0);
    expect(allByName(tree, 'Reset PIN', 'button')).toHaveLength(1);
    expect(byName(tree, "Save Zoe's new PIN", 'button').props.disabled).toBe(true);
    expect(actions.resetChildPinAction).not.toHaveBeenCalled();
  });

  it('CONTROL-5E27FA0E7028 the new-PIN field keeps only digits, at most four', async () => {
    await click(byName(screen(), 'Reset PIN', 'button'));
    let tree = screen();
    const pin = field(tree, 'New PIN for Zoe');
    expect(pin.props.inputMode).toBe('numeric');
    change(pin, '9x8');
    tree = screen();
    expect(field(tree, 'New PIN for Zoe').props.value).toBe('98');
    expect(byName(tree, "Save Zoe's new PIN", 'button').props.disabled).toBe(true);
    change(field(tree, 'New PIN for Zoe'), '98761');
    tree = screen();
    expect(field(tree, 'New PIN for Zoe').props.value).toBe('9876');
    expect(byName(tree, "Save Zoe's new PIN", 'button').props.disabled).toBe(false);

    actions.resetChildPinAction.mockResolvedValue({ ok: true });
    await click(byName(tree, "Save Zoe's new PIN", 'button'));
    expect(actions.resetChildPinAction).toHaveBeenCalledWith({ memberId: 'member-zoe', pin: '9876' });
  });

  it("CONTROL-7690ABE9BA73 Save sets the child's new PIN, shows pending, toasts and closes the row; a refusal is shown and the row stays", async () => {
    await click(byName(screen(), 'Reset PIN', 'button'));
    let tree = screen();
    change(field(tree, 'New PIN for Zoe'), '3141');
    tree = screen();
    const save = byName(tree, "Save Zoe's new PIN", 'button');
    expect(text(save)).toBe('Save');
    expect(save.props.type).toBe('button');

    actions.resetChildPinAction.mockResolvedValueOnce({ ok: false, error: 'Could not reset the PIN' });
    await click(save);
    expect(h.toasts.error).toEqual(['Could not reset the PIN']);
    tree = screen();
    expect(field(tree, 'New PIN for Zoe').props.value).toBe('3141');

    const pending = deferred<{ ok: true }>();
    actions.resetChildPinAction.mockReturnValueOnce(pending.promise);
    const running = click(byName(tree, "Save Zoe's new PIN", 'button'));
    tree = screen();
    expect(byName(tree, "Save Zoe's new PIN", 'button').props.disabled).toBe(true);
    expect(text(byName(tree, "Save Zoe's new PIN", 'button'))).toBe('');
    pending.resolve({ ok: true });
    await running;

    expect(actions.resetChildPinAction).toHaveBeenCalledTimes(2);
    expect(actions.resetChildPinAction).toHaveBeenLastCalledWith({ memberId: 'member-zoe', pin: '3141' });
    expect(h.toasts.success).toEqual(['PIN reset']);
    tree = screen();
    expect(allByName(tree, 'New PIN for Zoe')).toHaveLength(0);
    expect(allByName(tree, 'Reset PIN', 'button')).toHaveLength(1);
    expect(byName(tree, "Remove Zoe's kid login", 'button').props.disabled).toBe(false);
  });

  it("Remove login asks first, in the catalogue's words, and removes the login only on yes", async () => {
    let tree = screen();
    const remove = byName(tree, "Remove Zoe's kid login", 'button');
    expect(text(remove)).toContain('Remove login');

    confirmSpy.mockReturnValueOnce(false);
    await click(remove);
    expect(confirmSpy).toHaveBeenCalledWith("Remove Zoe's kid login? They won't be able to sign in with their username and PIN. Their place in the family stays.");
    expect(actions.removeChildLoginAction).not.toHaveBeenCalled();

    confirmSpy.mockReturnValueOnce(true);
    actions.removeChildLoginAction.mockResolvedValueOnce({ ok: true });
    tree = screen();
    await click(byName(tree, "Remove Zoe's kid login", 'button'));
    expect(actions.removeChildLoginAction).toHaveBeenCalledWith({ memberId: 'member-zoe' });
    expect(h.toasts.success).toEqual(["Zoe's kid login was removed."]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('Cancel closes the reset row without saving, clears the typed PIN, and brings back Remove login', async () => {
    await click(byName(screen(), 'Reset PIN', 'button'));
    let tree = screen();
    change(field(tree, 'New PIN for Zoe'), '5555');
    tree = screen();
    expect(allByName(tree, "Remove Zoe's kid login", 'button')).toHaveLength(0);

    const cancel = byName(tree, "Cancel resetting Zoe's PIN", 'button');
    expect(text(cancel)).toBe('Cancel');
    await click(cancel);
    tree = screen();
    expect(allByName(tree, 'New PIN for Zoe')).toHaveLength(0);
    expect(byName(tree, "Remove Zoe's kid login", 'button').props.disabled).toBe(false);
    expect(actions.resetChildPinAction).not.toHaveBeenCalled();

    // Reopened, the row starts empty rather than holding the abandoned PIN.
    await click(byName(tree, 'Reset PIN', 'button'));
    tree = screen();
    expect(field(tree, 'New PIN for Zoe').props.value).toBe('');
  });

  it('Cancel closes the create row without creating a login, and Create login can open it again', async () => {
    await click(byName(screen(), 'Create login', 'button'));
    let tree = screen();
    change(field(tree, '4-digit PIN'), '1357');
    tree = screen();

    const cancel = byName(tree, 'Cancel creating a login for Milo', 'button');
    expect(text(cancel)).toBe('Cancel');
    await click(cancel);
    tree = screen();
    expect(allByName(tree, 'Username')).toHaveLength(0);
    expect(allByName(tree, 'Create a login for Milo')).toHaveLength(0);
    expect(actions.createChildLoginAction).not.toHaveBeenCalled();

    await click(byName(tree, 'Create login', 'button'));
    tree = screen();
    expect(field(tree, '4-digit PIN').props.value).toBe('');
  });

  it('says there is no one to give a login to, and warns when the server secret is missing', () => {
    expect(text(screen([]))).toContain('No family members to give a login to yet.');
    expect(text(screen([MILO], false))).toContain('CHILD_LOGIN_SECRET');
    expect(text(screen([MILO], true))).not.toContain('CHILD_LOGIN_SECRET');
  });
});
