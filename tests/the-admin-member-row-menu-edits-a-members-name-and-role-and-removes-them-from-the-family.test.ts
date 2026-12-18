// components/admin/member-row-actions.tsx — the "Row actions" menu on each
// member row of the support console's Users page (app/(app)/admin/users/page.tsx).
// It opens a small menu with two items: "Edit member" opens a dialog that saves
// the member's name and role through adminUpdateMemberAction, and "Remove from
// family" asks first, then calls adminRemoveMemberAction. Both refresh the
// server page on success so the row shows the change.
//
// The REAL MemberRowActions, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, the router, the
// toast, the locale provider (the real en-US catalogue) and the UI primitives
// (plain host elements). The browser's own confirm() and document are stubbed.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { ROLE_LABEL_KEYS, ROLE_ORDER } from '@/lib/constants/roles';
import type { MemberRole } from '@/lib/database.types';
import { byName, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  remove: vi.fn(),
  update: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: server.refresh, push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/app/(app)/admin/actions', () => ({
  adminRemoveMemberAction: server.remove,
  adminUpdateMemberAction: server.update,
}));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);

const { MemberRowActions } = await import('@/components/admin/member-row-actions');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

let listeners: Map<string, Set<(event: { key: string }) => void>>;
let asked: string[];
let answer: boolean;

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  server.remove.mockReset();
  server.update.mockReset();
  server.refresh.mockReset();
  listeners = new Map();
  vi.stubGlobal('document', {
    addEventListener: (type: string, fn: (event: { key: string }) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (event: { key: string }) => void) => { listeners.get(type)?.delete(fn); },
  });
  asked = [];
  answer = true;
  vi.stubGlobal('confirm', (message: string) => { asked.push(message); return answer; });
});
afterEach(() => { vi.unstubAllGlobals(); });

type Props = { memberId: string; displayName: string; role: MemberRole };
const ADA: Props = { memberId: 'member-7', displayName: 'Ada Lovelace', role: 'adult' };
const row = (props: Props = ADA) => render(h.hooks, createElement(MemberRowActions, props));

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const trigger = (tree: ReactNode) => byName(tree, t('memberRowActions.rowActions'), 'button');
const menuItem = (tree: ReactNode, key: string) => byName(tree, t(key), 'button');
const hasMenu = (tree: ReactNode) => nodes(tree).some((node) => node.type === 'button' && text(node).includes(t('memberRowActions.removeFromFamily')));
const overlay = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'div' && node.props['aria-hidden'] === 'true' && typeof node.props.onClick === 'function');

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const submitButton = (tree: ReactNode) => {
  const found = nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
};

async function openMenu(props: Props = ADA): Promise<ReactNode> {
  await click(trigger(row(props)));
  return row(props);
}
async function openEditor(props: Props = ADA): Promise<ReactNode> {
  await click(menuItem(await openMenu(props), 'memberRowActions.editMember'));
  return row(props);
}

describe('the admin member row menu', () => {
  it('CONTROL-676A3A125D62 the Row actions button is named and toggles the menu open and shut', async () => {
    const closed = row();
    expect(hasMenu(closed)).toBe(false);
    const button = trigger(closed);
    expect(button.props['aria-label']).toBe('Row actions');

    await click(button);
    const opened = row();
    expect(hasMenu(opened)).toBe(true);
    expect(text(menuItem(opened, 'memberRowActions.editMember'))).toContain('Edit member');
    expect(text(menuItem(opened, 'memberRowActions.removeFromFamily'))).toContain('Remove from family');

    await click(trigger(opened));
    expect(hasMenu(row())).toBe(false);
  });

  it('CONTROL-78109F6C667F a click on the backdrop behind the open menu closes it, and so does Escape', async () => {
    // The keyboard path first, while only this menu listens (the slot harness
    // runs effects but not their cleanups, so a listener outlives its close).
    await openMenu();
    expect(listeners.get('keydown')?.size).toBe(1);
    const [onKey] = [...listeners.get('keydown')!];
    onKey({ key: 'Enter' });
    expect(hasMenu(row())).toBe(true);
    onKey({ key: 'Escape' });
    expect(hasMenu(row())).toBe(false);

    const opened = await openMenu();
    const backdrop = overlay(opened);
    expect(backdrop).toBeDefined();
    await click(backdrop!);
    const shut = row();
    expect(hasMenu(shut)).toBe(false);
    expect(overlay(shut)).toBeUndefined();
    expect(server.remove).not.toHaveBeenCalled();
    expect(dialogs(shut)).toHaveLength(0);
  });

  it('CONTROL-EE8BEE933EA7 Edit member closes the menu and opens the edit dialog filled with the member as they are', async () => {
    const opened = await openMenu();
    await click(menuItem(opened, 'memberRowActions.editMember'));
    const tree = row();
    expect(hasMenu(tree)).toBe(false);
    const [dialog] = dialogs(tree);
    expect(dialogs(tree)).toHaveLength(1);
    expect(dialog.props['aria-label']).toBe('Edit member');
    expect(field(tree, t('memberRowActions.name')).props.defaultValue).toBe('Ada Lovelace');
    expect(field(tree, t('memberRowActions.role')).props.defaultValue).toBe('adult');
  });

  describe('Remove from family', () => {
    it('CONTROL-1837407D5B9B asks first, then removes this member, closes the menu, says so and refreshes the page', async () => {
      server.remove.mockResolvedValue({ ok: true });
      const opened = await openMenu();
      const remove = menuItem(opened, 'memberRowActions.removeFromFamily');
      expect(remove.props.disabled).toBe(false);

      // Declined: nothing is written.
      answer = false;
      await click(remove);
      expect(asked).toEqual([t('memberRowActions.removeThisPersonFromThe')]);
      expect(server.remove).not.toHaveBeenCalled();
      expect(hasMenu(row())).toBe(true);

      // Accepted: the action runs for this member, and the item is disabled while it does.
      answer = true;
      let finish!: (value: unknown) => void;
      server.remove.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
      const running = click(menuItem(row(), 'memberRowActions.removeFromFamily'));
      await settle();
      expect(menuItem(row(), 'memberRowActions.removeFromFamily').props.disabled).toBe(true);
      finish({ ok: true });
      await running;

      expect(server.remove).toHaveBeenCalledTimes(1);
      expect(server.remove).toHaveBeenCalledWith('member-7');
      expect(h.toasts.success).toEqual(['Removed from family']);
      expect(h.toasts.error).toEqual([]);
      expect(server.refresh).toHaveBeenCalledTimes(1);
      expect(hasMenu(row())).toBe(false);
    });

    it('CONTROL-1837407D5B9B a refused removal shows the server error and does not refresh; a removal with a warning shows the warning', async () => {
      server.remove.mockResolvedValueOnce({ ok: false, error: 'Only Bubaly support can do that.' });
      await click(menuItem(await openMenu(), 'memberRowActions.removeFromFamily'));
      expect(h.toasts.error).toEqual(['Only Bubaly support can do that.']);
      expect(h.toasts.success).toEqual([]);
      expect(server.refresh).not.toHaveBeenCalled();
      // Not stuck: the item is usable again.
      expect(menuItem(await openMenu(), 'memberRowActions.removeFromFamily').props.disabled).toBe(false);

      server.remove.mockResolvedValueOnce({ ok: true, data: { warning: t('familyModule.removedButLoginStillActive') } });
      await click(menuItem(row(), 'memberRowActions.removeFromFamily'));
      expect(h.toasts.error).toEqual(['Only Bubaly support can do that.', t('familyModule.removedButLoginStillActive')]);
      expect(h.toasts.success).toEqual([]);
      expect(server.refresh).toHaveBeenCalledTimes(1);
    });
    it('CONTROL-1837407D5B9B a removal that never reaches the server says so and leaves the item usable again', async () => {
      server.remove.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await click(menuItem(await openMenu(), 'memberRowActions.removeFromFamily'));
      expect(h.toasts.error).toEqual([t('actions.couldNotRemoveThatMember')]);
      expect(h.toasts.success).toEqual([]);
      expect(server.refresh).not.toHaveBeenCalled();
      expect(menuItem(await openMenu(), 'memberRowActions.removeFromFamily').props.disabled).toBe(false);
    });
  });

  describe('the edit dialog', () => {
    it('CONTROL-56AA610E2884 the dialog is titled Edit member and its own close dismisses it without saving', async () => {
      const tree = await openEditor();
      const [dialog] = dialogs(tree);
      expect(dialog.props['aria-label']).toBe('Edit member');
      expect(typeof dialog.props.onClose).toBe('function');
      (dialog.props.onClose as () => void)();
      const after = row();
      expect(dialogs(after)).toHaveLength(0);
      expect(nodes(after).some((node) => node.type === 'form')).toBe(false);
      expect(server.update).not.toHaveBeenCalled();
    });

    it('CONTROL-DE27F7AAE1CF submitting the form saves the new name and role for this member, closes the dialog, says so and refreshes', async () => {
      server.update.mockResolvedValue({ ok: true });
      const tree = await openEditor();
      const theForm = form(tree);
      expect(typeof theForm.props.onSubmit).toBe('function');
      expect(field(tree, t('memberRowActions.name')).props.name).toBe('display_name');
      expect(field(tree, t('memberRowActions.role')).props.name).toBe('role');

      await submit(theForm, { display_name: '  Grace Hopper  ', role: 'caregiver' });

      expect(server.update).toHaveBeenCalledTimes(1);
      expect(server.update).toHaveBeenCalledWith('member-7', { displayName: 'Grace Hopper', role: 'caregiver' });
      expect(h.toasts.success).toEqual(['Member updated']);
      expect(server.refresh).toHaveBeenCalledTimes(1);
      expect(dialogs(row())).toHaveLength(0);

      // The refreshed page hands the row the saved member; reopening shows it.
      const saved: Props = { memberId: 'member-7', displayName: 'Grace Hopper', role: 'caregiver' };
      const reopened = await openEditor(saved);
      expect(field(reopened, t('memberRowActions.name')).props.defaultValue).toBe('Grace Hopper');
      expect(field(reopened, t('memberRowActions.role')).props.defaultValue).toBe('caregiver');
    });

    it('CONTROL-DE27F7AAE1CF a refused save keeps the dialog open with the server error and does not refresh; a warning is shown instead of success', async () => {
      server.update.mockResolvedValueOnce({ ok: false, error: 'A kid login cannot be a manager.' });
      const tree = await openEditor();
      await submit(form(tree), { display_name: 'Grace Hopper', role: 'parent' });
      expect(h.toasts.error).toEqual(['A kid login cannot be a manager.']);
      expect(h.toasts.success).toEqual([]);
      expect(server.refresh).not.toHaveBeenCalled();
      const still = row();
      expect(dialogs(still)).toHaveLength(1);
      expect(submitButton(still).props.disabled).toBe(false);

      server.update.mockResolvedValueOnce({ ok: true, data: { warning: 'Role changed, but an invite they sent is still open.' } });
      await submit(form(still), { display_name: 'Grace Hopper', role: 'teen' });
      expect(h.toasts.error).toEqual(['A kid login cannot be a manager.', 'Role changed, but an invite they sent is still open.']);
      expect(h.toasts.success).toEqual([]);
      expect(server.refresh).toHaveBeenCalledTimes(1);
      expect(dialogs(row())).toHaveLength(0);
    });

    it('CONTROL-69A31C3B1F08 the Name field is labelled, named display_name, holds the current name, and a blank name is refused before any save', async () => {
      const tree = await openEditor();
      const name = field(tree, 'Name');
      expect(name.type).toBe('input');
      expect(name.props.name).toBe('display_name');
      expect(name.props.defaultValue).toBe('Ada Lovelace');
      expect(name.props.autoFocus).toBe(true);

      await submit(form(tree), { display_name: '   ' });
      expect(server.update).not.toHaveBeenCalled();
      expect(h.toasts.error).toEqual(['Name is required']);
      expect(dialogs(row())).toHaveLength(1);

      server.update.mockResolvedValue({ ok: true });
      await submit(form(row()), { display_name: 'Augusta Ada King' });
      expect(server.update).toHaveBeenCalledWith('member-7', { displayName: 'Augusta Ada King', role: 'adult' });
    });

    it('CONTROL-8FB91E20D924 the Role select is labelled, named role, offers every role by its translated label, and the picked role is saved', async () => {
      server.update.mockResolvedValue({ ok: true });
      const tree = await openEditor();
      const select = field(tree, 'Role');
      expect(select.type).toBe('select');
      expect(select.props.name).toBe('role');
      expect(select.props.defaultValue).toBe('adult');
      const options = nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');
      expect(options.map((o) => o.props.value)).toEqual(ROLE_ORDER);
      expect(options.map((o) => text(o))).toEqual(ROLE_ORDER.map((r) => t(ROLE_LABEL_KEYS[r])));
      expect(options.map((o) => text(o))).not.toContain(ROLE_LABEL_KEYS.teen);

      await submit(form(tree), { role: 'teen' });
      expect(server.update).toHaveBeenCalledWith('member-7', { displayName: 'Ada Lovelace', role: 'teen' });
    });

    it('CONTROL-258490F36582 Cancel is a plain button that closes the dialog without saving', async () => {
      const tree = await openEditor();
      const cancel = byName(form(tree), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(row())).toHaveLength(0);
      expect(server.update).not.toHaveBeenCalled();
      expect(server.refresh).not.toHaveBeenCalled();
    });

    it('CONTROL-4F0C40797800 Save changes is the form submit, and is disabled while the save is in flight', async () => {
      const tree = await openEditor();
      const save = submitButton(tree);
      expect(save.props.type).toBe('submit');
      expect(text(save)).toBe('Save changes');
      expect(save.props.disabled).toBe(false);

      let finish!: (value: unknown) => void;
      server.update.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
      const running = submit(form(tree), { display_name: 'Grace Hopper' });
      await settle();
      const busy = submitButton(row());
      expect(busy.props.disabled).toBe(true);
      expect(text(busy)).toBe('Saving…');
      finish({ ok: true });
      await running;
      expect(server.update).toHaveBeenCalledWith('member-7', { displayName: 'Grace Hopper', role: 'adult' });
      expect(dialogs(row())).toHaveLength(0);
    });

    it('CONTROL-DE27F7AAE1CF a save that never reaches the server says so and does not leave Save stuck on Saving', async () => {
      server.update.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const tree = await openEditor();
      await submit(form(tree), { display_name: 'Grace Hopper', role: 'teen' });
      expect(h.toasts.error).toEqual([t('actions.couldNotUpdateThatMember')]);
      expect(h.toasts.success).toEqual([]);
      expect(server.refresh).not.toHaveBeenCalled();
      const still = row();
      expect(dialogs(still)).toHaveLength(1);
      const save = submitButton(still);
      expect(save.props.disabled).toBe(false);
      expect(text(save)).toBe('Save changes');
    });
  });
});
