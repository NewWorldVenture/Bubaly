// components/dashboard/quick-actions.tsx — the Quick Access block on the home
// dashboard. A member sees two fixed tiles, their own shortcut tiles and the
// pinned Social Feed; Customize turns the tiles into an editor (remove, replace,
// reorder, add, then Save, Reset or Cancel). A parent also gets "Set family
// default" in the editor and a Family dialog with the two household rules and
// "reset everyone". Features above the family's plan sit in "Unlock more" and
// lead to pricing.
//
// The REAL DashboardQuickActions, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the customize server actions, the router,
// toast, the confirm dialog (it records the question and answers as the test
// says), the locale provider (real en-US catalogue), next/link and the Modal
// shell (a plain dialog element carrying its title and onClose).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { DASH_FEATURES, FIXED_FEATURES, MAX_DASH_BUTTONS } from '@/lib/dashboard/registry';
import { allByName, byName, change, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  saveDashboardLayoutAction: vi.fn(),
  resetDashboardLayoutAction: vi.fn(),
  logDashboardEventAction: vi.fn(),
  saveFamilyDefaultLayoutAction: vi.fn(),
  saveDashboardSettingsAction: vi.fn(),
  resetAllLayoutsAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
const ask = vi.hoisted(() => vi.fn<(request: { title: string; body?: string; confirmLabel?: string }) => Promise<boolean>>());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/components/ui/confirm', () => ({ useConfirm: () => ask }));
vi.mock('@/app/(app)/dashboard/customize-actions', () => actions);

const { DashboardQuickActions } = await import('@/components/dashboard/quick-actions');

type QuickActionsProps = Parameters<typeof DashboardQuickActions>[0];
const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const FREE = DASH_FEATURES.filter((feature) => feature.requiredTier === 'free');
const PAID = DASH_FEATURES.filter((feature) => feature.requiredTier !== 'free');
const START = ['calendar', 'grocery', 'tasks'];
const SETTINGS = { allowChildCustomization: true, lockToFamilyDefault: false };

let props: QuickActionsProps;
const confirmNative = vi.fn<(message?: string) => boolean>();

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  router.refresh.mockReset();
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue({ ok: true });
  ask.mockReset().mockResolvedValue(true);
  confirmNative.mockReset().mockReturnValue(true);
  vi.stubGlobal('confirm', confirmNative);
  props = { fixed: FIXED_FEATURES, primaryKeys: START, available: FREE, locked: PAID, canCustomize: true, canManage: true, settings: SETTINGS };
});
afterEach(() => { vi.unstubAllGlobals(); });

const screen = () => render(h.hooks, createElement(DashboardQuickActions, props));
const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
const hrefOf = (tree: ReactNode, name: string | RegExp) => byName(tree, name, 'a').props.href;
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
function dialog(tree: ReactNode, title: string): Node {
  const found = dialogs(tree).find((node) => node.props['aria-label'] === title);
  if (!found) throw new Error(`no dialog titled ${title}`);
  return found;
}
const buttonNames = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button')
  .map((node) => (typeof node.props['aria-label'] === 'string' ? node.props['aria-label'] : text(node).trim()));
/** The tiles a member sees outside the editor: the links between the two fixed tiles and Social Feed. */
function shownTiles(tree: ReactNode): string[] {
  const names = links(tree).map((node) => text(node).trim());
  return names.slice(FIXED_FEATURES.length, names.findIndex((name) => name.startsWith(t('quickActions.socialFeed'))));
}
/** The tiles in the editor, by the name on each one's remove button. */
const editorTiles = (tree: ReactNode) => allByName(tree, /^Remove /, 'button').map((node) => String(node.props['aria-label']).replace(/^Remove /, ''));
const pickerChoices = (picker: Node) => nodes(picker).filter((node) => node.type === 'button' && FREE.some((feature) => feature.label === text(node).trim())).map((node) => text(node).trim());

async function edit(): Promise<ReactNode> {
  await click(byName(screen(), t('quickActions.customize'), 'button'));
  return screen();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const EDIT_BAR = [t('quickActions.setFamilyDefault'), t('quickActions.reset'), t('quickActions.cancel'), t('quickActions.save')];
const editBarDisabled = (tree: ReactNode) => EDIT_BAR.map((name) => Boolean(byName(tree, name, 'button').props.disabled));

const ALLOW = new RegExp(`^${t('quickActions.allowChildrenToCustomize')}`);
const LOCK = new RegExp(`^${t('quickActions.useTheFamilyDefaultForEveryone')}`);
const FAMILY_TITLE = t('quickActions.familyDashboardSettings');
async function openFamily(): Promise<ReactNode> {
  await click(byName(screen(), t('quickActions.family'), 'button'));
  return screen();
}
/** A toggle paints its track in the brand colour when it is on. */
const trackOn = (toggle: Node) => String(nodes(toggle.props.children as ReactNode)[0].props.className).split(' ').includes('bg-brand');

describe('the dashboard quick actions', () => {
  describe('outside the editor', () => {
    it('CONTROL-D7112368DD2B the fixed Add and AI tiles are links to capture and the assistant, and stay links in the editor marked Fixed', async () => {
      const tree = screen();
      expect(hrefOf(tree, 'Add')).toBe('/capture');
      expect(hrefOf(tree, 'AI')).toBe('/dashboard/assistant');

      const editing = await edit();
      expect(hrefOf(editing, `Add${t('quickActions.fixed')}`)).toBe('/capture');
      expect(hrefOf(editing, `AI${t('quickActions.fixed')}`)).toBe('/dashboard/assistant');
      // Fixed tiles get no remove button.
      expect(editorTiles(editing)).toEqual(['Calendar', 'Shopping', 'Tasks']);
    });

    it('CONTROL-EF8D97AAD8BE each shortcut tile is a link to its own feature, in the saved order', () => {
      const tree = screen();
      expect(shownTiles(tree)).toEqual(['Calendar', 'Shopping', 'Tasks']);
      expect(hrefOf(tree, 'Calendar')).toBe('/dashboard/calendar');
      expect(hrefOf(tree, 'Shopping')).toBe('/dashboard/grocery');
      expect(hrefOf(tree, 'Tasks')).toBe('/dashboard/todos');
    });

    it('CONTROL-F4931DD03A56 the pinned Social Feed tile links to the social feed and is marked Pinned in the editor', async () => {
      expect(hrefOf(screen(), t('quickActions.socialFeed'))).toBe('/dashboard/social-feed');
      const editing = await edit();
      expect(hrefOf(editing, `${t('quickActions.socialFeed')}${t('quickActions.pinned')}`)).toBe('/dashboard/social-feed');
    });

    it('CONTROL-227830BE3056 the Customize button opens the editor, and a member who may not customize sees "Set by a parent" instead', async () => {
      const tree = screen();
      expect(buttonNames(tree)).toEqual([t('quickActions.family'), t('quickActions.customize')]);
      await click(byName(tree, t('quickActions.customize'), 'button'));
      const editing = screen();
      expect(buttonNames(editing).slice(0, 4)).toEqual(EDIT_BAR);
      expect(allByName(editing, t('quickActions.customize'), 'button')).toHaveLength(0);
      expect(has(editing, t('quickActions.lockedFeaturesArentShownAsPrimary'))).toBe(true);
      // The tiles are no longer links; each is an editable tile.
      expect(shownTiles(editing)).toEqual([]);
      expect(editorTiles(editing)).toEqual(['Calendar', 'Shopping', 'Tasks']);

      resetHookSlots(h.hooks);
      props = { ...props, canCustomize: false, canManage: false };
      const locked = screen();
      expect(buttonNames(locked)).toEqual([]);
      expect(has(locked, t('quickActions.setByAParent'))).toBe(true);
      expect(shownTiles(locked)).toEqual(['Calendar', 'Shopping', 'Tasks']);
    });

    it('CONTROL-87A5AA4B12F3 the Family button opens the family dashboard settings, and only a parent whose settings were read gets it', async () => {
      const tree = screen();
      expect(dialogTitles(tree)).toEqual([]);
      await click(byName(tree, t('quickActions.family'), 'button'));
      expect(dialogTitles(screen())).toEqual([FAMILY_TITLE]);

      resetHookSlots(h.hooks);
      props = { ...props, canManage: false };
      expect(buttonNames(screen())).toEqual([t('quickActions.customize')]);

      resetHookSlots(h.hooks);
      props = { ...props, canManage: true, settings: undefined };
      const unread = screen();
      expect(buttonNames(unread)).toEqual([t('quickActions.customize')]);
      expect(has(unread, t('quickActions.setByAParent'))).toBe(false);
    });
  });

  describe('the editor', () => {
    it('CONTROL-7BE2987AFB55 the remove button on a tile is named for it and takes that tile out of the layout that Save sends', async () => {
      const editing = await edit();
      const remove = byName(editing, t('itemAction.remove', { name: 'Shopping' }), 'button');
      expect(remove.props['aria-label']).toBe('Remove Shopping');
      await click(remove);
      const after = screen();
      expect(editorTiles(after)).toEqual(['Calendar', 'Tasks']);

      await click(byName(after, t('quickActions.save'), 'button'));
      expect(actions.saveDashboardLayoutAction).toHaveBeenCalledWith({ featureKeys: ['calendar', 'tasks'] });
      expect(shownTiles(screen())).toEqual(['Calendar', 'Tasks']);
    });

    it('CONTROL-E2BD78495EAF the move up button swaps a tile with the one before it and is disabled on the first tile', async () => {
      const editing = await edit();
      const ups = allByName(editing, t('quickActions.moveUp'), 'button');
      expect(ups.map((node) => Boolean(node.props.disabled))).toEqual([true, false, false]);
      // The middle tile: up and down land it in different places.
      await click(ups[1]);
      const after = screen();
      expect(editorTiles(after)).toEqual(['Shopping', 'Calendar', 'Tasks']);
      expect(allByName(after, t('quickActions.moveUp'), 'button').map((node) => Boolean(node.props.disabled))).toEqual([true, false, false]);

      await click(byName(after, t('quickActions.save'), 'button'));
      expect(actions.saveDashboardLayoutAction).toHaveBeenCalledWith({ featureKeys: ['grocery', 'calendar', 'tasks'] });
      expect(shownTiles(screen())).toEqual(['Shopping', 'Calendar', 'Tasks']);
    });

    it('CONTROL-AD1FCB570D34 the move down button swaps a tile with the one after it and is disabled on the last tile', async () => {
      const editing = await edit();
      const downs = allByName(editing, t('quickActions.moveDown'), 'button');
      expect(downs.map((node) => Boolean(node.props.disabled))).toEqual([false, false, true]);
      await click(downs[1]);
      const after = screen();
      expect(editorTiles(after)).toEqual(['Calendar', 'Tasks', 'Shopping']);

      await click(byName(after, t('quickActions.save'), 'button'));
      expect(actions.saveDashboardLayoutAction).toHaveBeenCalledWith({ featureKeys: ['calendar', 'tasks', 'grocery'] });
      expect(shownTiles(screen())).toEqual(['Calendar', 'Tasks', 'Shopping']);
    });

    it('CONTROL-EA634107D2ED the icon button on a tile is named "Replace shortcut" and opens the replace picker for that tile', async () => {
      const editing = await edit();
      const replace = allByName(editing, t('iconAction.replaceShortcut'), 'button');
      expect(replace).toHaveLength(3);
      expect(dialogTitles(editing)).toEqual([]);
      await click(replace[1]);
      const picking = screen();
      expect(dialogTitles(picking)).toEqual(['Replace button']);
      // Offered: everything not already a tile, plus the tile being replaced.
      const choices = pickerChoices(dialog(picking, 'Replace button'));
      expect(choices).toContain('Shopping');
      expect(choices).not.toContain('Calendar');
      expect(choices).not.toContain('Tasks');
      expect(choices).toHaveLength(FREE.length - 2);
    });

    it('CONTROL-60CE6D196C1E the picker opened from a tile replaces that tile in place, and closing it changes nothing', async () => {
      let tree: ReactNode = await edit();
      await click(allByName(tree, t('iconAction.replaceShortcut'), 'button')[1]);
      tree = screen();
      await click(byName(dialog(tree, 'Replace button'), 'Notes', 'button'));
      tree = screen();
      expect(dialogTitles(tree)).toEqual([]);
      expect(editorTiles(tree)).toEqual(['Calendar', 'Notes', 'Tasks']);

      await click(allByName(tree, t('iconAction.replaceShortcut'), 'button')[0]);
      tree = screen();
      (dialog(tree, 'Replace button').props.onClose as () => void)();
      tree = screen();
      expect(dialogTitles(tree)).toEqual([]);
      expect(editorTiles(tree)).toEqual(['Calendar', 'Notes', 'Tasks']);

      await click(byName(tree, t('quickActions.save'), 'button'));
      expect(actions.saveDashboardLayoutAction).toHaveBeenCalledWith({ featureKeys: ['calendar', 'notes', 'tasks'] });
    });

    it('CONTROL-F7D1F4DF4725 the Add tile opens the add picker, whose choice goes on the end, and is hidden once the layout is full or nothing is left to add', async () => {
      let tree: ReactNode = await edit();
      const add = byName(tree, 'Add', 'button');
      await click(add);
      tree = screen();
      expect(dialogTitles(tree)).toEqual(['Add a button']);
      const choices = pickerChoices(dialog(tree, 'Add a button'));
      expect(choices).toHaveLength(FREE.length - 3);
      expect(choices).not.toContain('Shopping');
      await click(byName(dialog(tree, 'Add a button'), 'Wallet', 'button'));
      tree = screen();
      expect(dialogTitles(tree)).toEqual([]);
      expect(editorTiles(tree)).toEqual(['Calendar', 'Shopping', 'Tasks', 'Wallet']);
      await click(byName(tree, t('quickActions.save'), 'button'));
      expect(actions.saveDashboardLayoutAction).toHaveBeenCalledWith({ featureKeys: ['calendar', 'grocery', 'tasks', 'wallet'] });

      // Full: the maximum number of tiles.
      resetHookSlots(h.hooks);
      props = { ...props, primaryKeys: FREE.slice(0, MAX_DASH_BUTTONS).map((feature) => feature.key) };
      tree = await edit();
      expect(editorTiles(tree)).toHaveLength(MAX_DASH_BUTTONS);
      expect(allByName(tree, 'Add', 'button')).toHaveLength(0);

      // Nothing left: every available feature is already a tile.
      resetHookSlots(h.hooks);
      props = { ...props, primaryKeys: START, available: FREE.filter((feature) => START.includes(feature.key)) };
      tree = await edit();
      expect(editorTiles(tree)).toEqual(['Calendar', 'Shopping', 'Tasks']);
      expect(allByName(tree, 'Add', 'button')).toHaveLength(0);
    });

    it('CONTROL-4907952E170B the Save button saves the edited layout, shows it, and keeps the editor open with the error when the save is refused', async () => {
      let tree: ReactNode = await edit();
      await click(allByName(tree, t('quickActions.moveDown'), 'button')[0]);
      tree = screen();

      // While the save is in flight every editor button is disabled.
      const pending = deferred<{ ok: boolean; error?: string }>();
      actions.saveDashboardLayoutAction.mockReturnValueOnce(pending.promise);
      expect(editBarDisabled(tree)).toEqual([false, false, false, false]);
      const running = click(byName(tree, t('quickActions.save'), 'button'));
      expect(editBarDisabled(screen())).toEqual([true, true, true, true]);
      pending.resolve({ ok: false, error: 'A parent has turned off dashboard customization for children.' });
      await running;

      tree = screen();
      expect(h.toasts).toEqual({ success: [], error: ['A parent has turned off dashboard customization for children.'] });
      expect(editBarDisabled(tree)).toEqual([false, false, false, false]);
      expect(editorTiles(tree)).toEqual(['Shopping', 'Calendar', 'Tasks']);
      expect(router.refresh).not.toHaveBeenCalled();

      await click(byName(tree, t('quickActions.save'), 'button'));
      expect(actions.saveDashboardLayoutAction).toHaveBeenCalledTimes(2);
      expect(actions.saveDashboardLayoutAction).toHaveBeenLastCalledWith({ featureKeys: ['grocery', 'calendar', 'tasks'] });
      expect(h.toasts.success).toEqual([t('quickActions.dashboardSaved')]);
      expect(router.refresh).toHaveBeenCalledTimes(1);
      tree = screen();
      expect(buttonNames(tree)).toEqual([t('quickActions.family'), t('quickActions.customize')]);
      expect(shownTiles(tree)).toEqual(['Shopping', 'Calendar', 'Tasks']);
    });

    it('CONTROL-304C02D61BA2 the Cancel button throws the edits away and closes the editor without saving', async () => {
      let tree: ReactNode = await edit();
      await click(byName(tree, t('itemAction.remove', { name: 'Calendar' }), 'button'));
      tree = screen();
      expect(editorTiles(tree)).toEqual(['Shopping', 'Tasks']);
      await click(byName(tree, t('quickActions.cancel'), 'button'));
      tree = screen();
      expect(buttonNames(tree)).toEqual([t('quickActions.family'), t('quickActions.customize')]);
      expect(shownTiles(tree)).toEqual(['Calendar', 'Shopping', 'Tasks']);
      for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
      expect(h.toasts).toEqual({ success: [], error: [] });
      // The next edit starts from the saved layout again.
      expect(editorTiles(await edit())).toEqual(['Calendar', 'Shopping', 'Tasks']);
    });

    it('CONTROL-5D0D3239E81A the Reset button asks the server to drop the personal layout, and reports a reset that failed', async () => {
      let tree: ReactNode = await edit();
      actions.resetDashboardLayoutAction.mockResolvedValueOnce({ ok: false, error: 'We could not reach the server.' });
      await click(byName(tree, t('quickActions.reset'), 'button'));
      tree = screen();
      expect(actions.resetDashboardLayoutAction).toHaveBeenCalledWith({});
      expect(h.toasts).toEqual({ success: [], error: ['We could not reach the server.'] });
      expect(router.refresh).not.toHaveBeenCalled();
      expect(buttonNames(tree).slice(0, 4)).toEqual(EDIT_BAR);

      await click(byName(tree, t('quickActions.reset'), 'button'));
      expect(actions.resetDashboardLayoutAction).toHaveBeenCalledTimes(2);
      expect(h.toasts.success).toEqual([t('quickActions.resetToDefault')]);
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(buttonNames(screen())).toEqual([t('quickActions.family'), t('quickActions.customize')]);
      expect(actions.saveDashboardLayoutAction).not.toHaveBeenCalled();
    });

    it('CONTROL-5D0D3239E81A the Reset button asks before it deletes the saved layout, and a "no" leaves the layout and the edits alone', async () => {
      let tree: ReactNode = await edit();
      await click(byName(tree, t('itemAction.remove', { name: 'Shopping' }), 'button'));
      tree = screen();

      ask.mockResolvedValueOnce(false);
      await click(byName(tree, t('quickActions.reset'), 'button'));
      expect(ask).toHaveBeenCalledTimes(1);
      expect(ask).toHaveBeenCalledWith({ title: 'Reset your dashboard to the default?', body: t('confirm.cannotBeUndone'), confirmLabel: t('quickActions.reset') });
      expect(actions.resetDashboardLayoutAction).not.toHaveBeenCalled();
      expect(router.refresh).not.toHaveBeenCalled();
      expect(h.toasts).toEqual({ success: [], error: [] });
      tree = screen();
      expect(buttonNames(tree).slice(0, 4)).toEqual(EDIT_BAR);
      expect(editorTiles(tree)).toEqual(['Calendar', 'Tasks']);

      await click(byName(tree, t('quickActions.reset'), 'button'));
      expect(ask).toHaveBeenCalledTimes(2);
      expect(actions.resetDashboardLayoutAction).toHaveBeenCalledTimes(1);
    });

    it('CONTROL-5D0D3239E81A after a reset the screen shows the saved tiles again and then the default the refresh brings, never the abandoned edits', async () => {
      let tree: ReactNode = await edit();
      await click(byName(tree, t('itemAction.remove', { name: 'Shopping' }), 'button'));
      tree = screen();
      expect(editorTiles(tree)).toEqual(['Calendar', 'Tasks']);

      await click(byName(tree, t('quickActions.reset'), 'button'));
      expect(h.toasts.success).toEqual([t('quickActions.resetToDefault')]);
      // The removal was never saved, so it is not what the dashboard holds.
      expect(shownTiles(screen())).toEqual(['Calendar', 'Shopping', 'Tasks']);

      // router.refresh() re-renders the page with the tier default.
      expect(router.refresh).toHaveBeenCalledTimes(1);
      props = { ...props, primaryKeys: ['notes', 'photos', 'contacts', 'wallet'] };
      tree = screen();
      expect(shownTiles(tree)).toEqual(['Notes', 'Photos', 'Contacts', 'Wallet']);
      expect(hrefOf(tree, 'Wallet')).toBe('/wallet');
      // And the editor opens on those tiles, not on the ones from before.
      expect(editorTiles(await edit())).toEqual(['Notes', 'Photos', 'Contacts', 'Wallet']);
    });

    it('a layout the page is refreshed with replaces the tiles on screen, but not the edits of an open editor', async () => {
      expect(shownTiles(screen())).toEqual(['Calendar', 'Shopping', 'Tasks']);
      // A parent locked the family to its default, or reset everyone: the next render carries other tiles.
      props = { ...props, primaryKeys: ['meals', 'weather'] };
      expect(shownTiles(screen())).toEqual(['Meals', 'Weather']);

      let tree: ReactNode = await edit();
      await click(byName(tree, t('itemAction.remove', { name: 'Meals' }), 'button'));
      props = { ...props, primaryKeys: ['habits', 'journal'] };
      tree = screen();
      expect(editorTiles(tree)).toEqual(['Weather']);
      await click(byName(tree, t('quickActions.save'), 'button'));
      expect(actions.saveDashboardLayoutAction).toHaveBeenCalledWith({ featureKeys: ['weather'] });
      // What was saved stays on screen until the refresh confirms it.
      expect(shownTiles(screen())).toEqual(['Weather']);
      props = { ...props, primaryKeys: ['weather'] };
      expect(shownTiles(screen())).toEqual(['Weather']);

      // Cancel goes back to the layout the page holds now.
      tree = await edit();
      await click(byName(tree, t('quickActions.moveUp'), 'button'));
      props = { ...props, primaryKeys: ['weather', 'recipes'] };
      await click(byName(screen(), t('quickActions.cancel'), 'button'));
      expect(shownTiles(screen())).toEqual(['Weather', 'Recipes']);
    });

    it('CONTROL-EF4F785B3772 the Set family default button publishes the edited tiles as the family default, for a parent only, and reports a refusal', async () => {
      let tree: ReactNode = await edit();
      await click(byName(tree, t('itemAction.remove', { name: 'Tasks' }), 'button'));
      tree = screen();

      const pending = deferred<{ ok: boolean; error?: string }>();
      actions.saveFamilyDefaultLayoutAction.mockReturnValueOnce(pending.promise);
      const running = click(byName(tree, t('quickActions.setFamilyDefault'), 'button'));
      expect(editBarDisabled(screen())).toEqual([true, true, true, true]);
      pending.resolve({ ok: true });
      await running;
      expect(actions.saveFamilyDefaultLayoutAction).toHaveBeenCalledWith({ featureKeys: ['calendar', 'grocery'] });
      expect(h.toasts).toEqual({ success: [t('quickActions.savedAsTheFamilyDefault')], error: [] });
      // The member's own layout is not saved by it, and the editor stays open on the same tiles.
      expect(actions.saveDashboardLayoutAction).not.toHaveBeenCalled();
      tree = screen();
      expect(editBarDisabled(tree)).toEqual([false, false, false, false]);
      expect(editorTiles(tree)).toEqual(['Calendar', 'Shopping']);

      actions.saveFamilyDefaultLayoutAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent or guardian can set the family default.' });
      await click(byName(tree, t('quickActions.setFamilyDefault'), 'button'));
      expect(h.toasts).toEqual({ success: [t('quickActions.savedAsTheFamilyDefault')], error: ['Only a parent or guardian can set the family default.'] });

      resetHookSlots(h.hooks);
      props = { ...props, canManage: false };
      expect(buttonNames(await edit()).slice(0, 3)).toEqual(EDIT_BAR.slice(1));
    });
  });

  describe('the feature picker', () => {
    async function addPicker(): Promise<ReactNode> {
      await click(byName(await edit(), 'Add', 'button'));
      return screen();
    }

    it('CONTROL-C8578EC5A0EE the picker dialog is titled for adding or replacing and its own close dismisses it', async () => {
      let tree: ReactNode = await addPicker();
      expect(dialogTitles(tree)).toEqual(['Add a button']);
      (dialog(tree, 'Add a button').props.onClose as () => void)();
      tree = screen();
      expect(dialogTitles(tree)).toEqual([]);
      expect(editorTiles(tree)).toEqual(['Calendar', 'Shopping', 'Tasks']);

      await click(allByName(tree, t('iconAction.replaceShortcut'), 'button')[2]);
      tree = screen();
      expect(dialogTitles(tree)).toEqual(['Replace button']);
      (dialog(tree, 'Replace button').props.onClose as () => void)();
      expect(dialogTitles(screen())).toEqual([]);
    });

    it('CONTROL-406F9A838104 typing in the search box narrows the choices by name, whatever the case, and says when nothing matches', async () => {
      let tree: ReactNode = await addPicker();
      const search = () => {
        const input = nodes(dialog(tree, 'Add a button')).find((node) => node.type === 'input');
        if (!input) throw new Error('the picker has no search box');
        return input;
      };
      expect(search().props.placeholder).toBe(t('quickActions.searchFeatures'));
      expect(search().props.value).toBe('');

      change(search(), 'REC');
      tree = screen();
      expect(search().props.value).toBe('REC');
      expect(pickerChoices(dialog(tree, 'Add a button'))).toEqual(['Recipes']);
      expect(has(tree, t('quickActions.noFeaturesMatch'))).toBe(false);

      change(search(), 'zzz');
      tree = screen();
      expect(pickerChoices(dialog(tree, 'Add a button'))).toEqual([]);
      expect(has(tree, t('quickActions.noFeaturesMatch'))).toBe(true);
    });

    it('CONTROL-00FFA9007A86 a category chip narrows the choices to that category and "all" brings them back', async () => {
      let tree: ReactNode = await addPicker();
      const addable = FREE.filter((feature) => !START.includes(feature.key));
      const inCategory = (category: string) => addable.filter((feature) => feature.category === category).map((feature) => feature.label);
      const chips = ['all', ...new Set(addable.map((feature) => feature.category))];
      expect(chips).toEqual(['all', 'daily', 'family', 'finance']);
      expect(buttonNames(dialog(tree, 'Add a button')).slice(0, chips.length)).toEqual(chips);
      expect(pickerChoices(dialog(tree, 'Add a button'))).toHaveLength(addable.length);

      await click(byName(dialog(tree, 'Add a button'), 'finance', 'button'));
      tree = screen();
      expect(pickerChoices(dialog(tree, 'Add a button'))).toEqual(['Wallet', 'Finances']);
      expect(inCategory('finance')).toEqual(['Wallet', 'Finances']);

      await click(byName(dialog(tree, 'Add a button'), 'family', 'button'));
      tree = screen();
      expect(pickerChoices(dialog(tree, 'Add a button'))).toEqual(['School', 'Chores']);

      await click(byName(dialog(tree, 'Add a button'), 'all', 'button'));
      tree = screen();
      expect(pickerChoices(dialog(tree, 'Add a button'))).toHaveLength(addable.length);
    });

    it('CONTROL-F35372677225 a feature button in the picker picks that feature and closes the picker', async () => {
      let tree: ReactNode = await addPicker();
      const choice = byName(dialog(tree, 'Add a button'), 'Journal', 'button');
      expect(text(choice)).toBe('Journal');
      await click(choice);
      tree = screen();
      expect(dialogTitles(tree)).toEqual([]);
      expect(editorTiles(tree)).toEqual(['Calendar', 'Shopping', 'Tasks', 'Journal']);
      // Once picked it is a tile, so the add picker no longer offers it.
      await click(byName(tree, 'Add', 'button'));
      expect(pickerChoices(dialog(screen(), 'Add a button'))).not.toContain('Journal');
    });
  });

  describe('the family dashboard settings', () => {
    it('CONTROL-F9143730C44C the dialog opens showing the family\'s saved rules', async () => {
      props = { ...props, settings: { allowChildCustomization: false, lockToFamilyDefault: true } };
      const tree = await openFamily();
      const family = dialog(tree, FAMILY_TITLE);
      expect(trackOn(byName(family, ALLOW, 'button'))).toBe(false);
      expect(trackOn(byName(family, LOCK, 'button'))).toBe(true);
      expect(has(family, t('quickActions.letKidAccountsPersonalizeTheir'))).toBe(true);
      expect(buttonNames(family).slice(2)).toEqual([t('quickActions.resetAllMembersDashboardsToDefault'), t('quickActions.cancel'), t('quickActions.save')]);
    });

    it('CONTROL-449398E52311 the dialog is titled "Family dashboard settings" and its own close dismisses it without saving', async () => {
      const tree = await openFamily();
      const family = dialog(tree, FAMILY_TITLE);
      expect(family.props['aria-label']).toBe('Family dashboard settings');
      (family.props.onClose as () => void)();
      expect(dialogTitles(screen())).toEqual([]);
      expect(actions.saveDashboardSettingsAction).not.toHaveBeenCalled();
    });

    it('CONTROL-E2872B89E64E each rule is a button that flips its switch on every press', async () => {
      let tree: ReactNode = await openFamily();
      const toggles = () => [byName(dialog(tree, FAMILY_TITLE), ALLOW, 'button'), byName(dialog(tree, FAMILY_TITLE), LOCK, 'button')];
      expect(toggles().map((toggle) => toggle.props.type)).toEqual(['button', 'button']);
      expect(toggles().map(trackOn)).toEqual([true, false]);
      // Each says it is a switch and whether it is on, not only by its colour.
      expect(toggles().map((toggle) => [toggle.props.role, toggle.props['aria-checked']])).toEqual([['switch', true], ['switch', false]]);
      await click(toggles()[0]);
      await click(toggles()[1]);
      tree = screen();
      expect(toggles().map(trackOn)).toEqual([false, true]);
      expect(toggles().map((toggle) => toggle.props['aria-checked'])).toEqual([false, true]);
      await click(toggles()[0]);
      tree = screen();
      expect(toggles().map(trackOn)).toEqual([true, true]);
      expect(toggles().map((toggle) => toggle.props['aria-checked'])).toEqual([true, true]);
    });

    it('CONTROL-278FA2817C4A the "Allow children to customize" switch turns child customization off in what Save sends', async () => {
      let tree: ReactNode = await openFamily();
      await click(byName(dialog(tree, FAMILY_TITLE), ALLOW, 'button'));
      tree = screen();
      expect(trackOn(byName(dialog(tree, FAMILY_TITLE), ALLOW, 'button'))).toBe(false);
      expect(trackOn(byName(dialog(tree, FAMILY_TITLE), LOCK, 'button'))).toBe(false);
      await click(byName(dialog(tree, FAMILY_TITLE), t('quickActions.save'), 'button'));
      expect(actions.saveDashboardSettingsAction).toHaveBeenCalledWith({ allowChildCustomization: false, lockToFamilyDefault: false });
    });

    it('CONTROL-A32BCDDEDCE1 the "Use the family default for everyone" switch turns the lock on in what Save sends', async () => {
      let tree: ReactNode = await openFamily();
      await click(byName(dialog(tree, FAMILY_TITLE), LOCK, 'button'));
      tree = screen();
      expect(trackOn(byName(dialog(tree, FAMILY_TITLE), ALLOW, 'button'))).toBe(true);
      expect(trackOn(byName(dialog(tree, FAMILY_TITLE), LOCK, 'button'))).toBe(true);
      await click(byName(dialog(tree, FAMILY_TITLE), t('quickActions.save'), 'button'));
      expect(actions.saveDashboardSettingsAction).toHaveBeenCalledWith({ allowChildCustomization: true, lockToFamilyDefault: true });
    });

    it('CONTROL-181DDF272481 the Save button saves both rules and closes the dialog, and keeps it open with the error when the save is refused', async () => {
      let tree: ReactNode = await openFamily();
      await click(byName(dialog(tree, FAMILY_TITLE), ALLOW, 'button'));
      await click(byName(dialog(tree, FAMILY_TITLE), LOCK, 'button'));
      tree = screen();

      const pending = deferred<{ ok: boolean; error?: string }>();
      actions.saveDashboardSettingsAction.mockReturnValueOnce(pending.promise);
      const running = click(byName(dialog(tree, FAMILY_TITLE), t('quickActions.save'), 'button'));
      const busy = dialog(screen(), FAMILY_TITLE);
      expect(byName(busy, t('quickActions.save'), 'button').props.disabled).toBe(true);
      expect(byName(busy, t('quickActions.resetAllMembersDashboardsToDefault'), 'button').props.disabled).toBe(true);
      pending.resolve({ ok: false, error: 'Only a parent or guardian can change these settings.' });
      await running;

      tree = screen();
      expect(dialogTitles(tree)).toEqual([FAMILY_TITLE]);
      expect(h.toasts).toEqual({ success: [], error: ['Only a parent or guardian can change these settings.'] });
      expect(router.refresh).not.toHaveBeenCalled();
      // The choices are still there to retry.
      expect(trackOn(byName(dialog(tree, FAMILY_TITLE), ALLOW, 'button'))).toBe(false);
      expect(trackOn(byName(dialog(tree, FAMILY_TITLE), LOCK, 'button'))).toBe(true);
      const save = byName(dialog(tree, FAMILY_TITLE), t('quickActions.save'), 'button');
      expect(save.props.disabled).toBe(false);

      await click(save);
      expect(actions.saveDashboardSettingsAction).toHaveBeenCalledTimes(2);
      expect(actions.saveDashboardSettingsAction).toHaveBeenLastCalledWith({ allowChildCustomization: false, lockToFamilyDefault: true });
      expect(h.toasts.success).toEqual([t('quickActions.dashboardSettingsSaved')]);
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(dialogTitles(screen())).toEqual([]);
    });

    it('CONTROL-0D0B96AE507B the Cancel button closes the dialog and saves nothing, even after a switch was flipped', async () => {
      let tree: ReactNode = await openFamily();
      await click(byName(dialog(tree, FAMILY_TITLE), LOCK, 'button'));
      tree = screen();
      await click(byName(dialog(tree, FAMILY_TITLE), t('quickActions.cancel'), 'button'));
      expect(dialogTitles(screen())).toEqual([]);
      expect(actions.saveDashboardSettingsAction).not.toHaveBeenCalled();
      expect(actions.resetAllLayoutsAction).not.toHaveBeenCalled();
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-4530C675DB93 "Reset all members\' dashboards" asks first, resets everyone only on a yes, and reports a reset that failed', async () => {
      let tree: ReactNode = await openFamily();
      const reset = () => byName(dialog(tree, FAMILY_TITLE), t('quickActions.resetAllMembersDashboardsToDefault'), 'button');

      confirmNative.mockReturnValueOnce(false);
      await click(reset());
      expect(confirmNative).toHaveBeenCalledWith(t('quickActions.resetEveryFamilyMemberS'));
      expect(actions.resetAllLayoutsAction).not.toHaveBeenCalled();
      tree = screen();
      expect(dialogTitles(tree)).toEqual([FAMILY_TITLE]);

      actions.resetAllLayoutsAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent or guardian can reset dashboards.' });
      await click(reset());
      expect(actions.resetAllLayoutsAction).toHaveBeenCalledTimes(1);
      expect(h.toasts).toEqual({ success: [], error: ['Only a parent or guardian can reset dashboards.'] });
      tree = screen();
      expect(dialogTitles(tree)).toEqual([FAMILY_TITLE]);
      expect(router.refresh).not.toHaveBeenCalled();

      await click(reset());
      expect(confirmNative).toHaveBeenCalledTimes(3);
      expect(actions.resetAllLayoutsAction).toHaveBeenCalledTimes(2);
      expect(actions.resetAllLayoutsAction).toHaveBeenLastCalledWith();
      expect(h.toasts.success).toEqual([t('quickActions.everyoneSDashboardWasReset')]);
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(dialogTitles(screen())).toEqual([]);
      expect(actions.saveDashboardSettingsAction).not.toHaveBeenCalled();
    });
  });

  describe('unlock more', () => {
    it('CONTROL-633467338B5A a locked feature shows the plan it needs, leads to pricing and never to the feature, and logs the click', async () => {
      const tree = screen();
      expect(has(tree, t('quickActions.unlockMore'))).toBe(true);
      const shown = PAID.slice(0, 6);
      expect(PAID.length).toBeGreaterThan(6);
      const lockedLinks = links(tree).filter((node) => shown.some((feature) => text(node).trim().startsWith(feature.label)));
      expect(lockedLinks.map((node) => text(node).trim())).toEqual(['Goals Basic', 'Health Basic', 'Vacations Basic', 'Weekend Basic', 'Readiness Basic', 'Sports Plus']);
      expect(lockedLinks.map((node) => node.props.href)).toEqual(Array(6).fill('/pricing'));
      // The seventh locked feature is not listed.
      expect(has(tree, PAID[6].label)).toBe(false);

      await click(lockedLinks[5]);
      expect(actions.logDashboardEventAction).toHaveBeenCalledTimes(1);
      expect(actions.logDashboardEventAction).toHaveBeenCalledWith({ action: 'locked_feature_clicked', featureKey: 'sports' });
      await click(lockedLinks[0]);
      expect(actions.logDashboardEventAction).toHaveBeenLastCalledWith({ action: 'locked_feature_clicked', featureKey: 'goals' });
    });

    it('CONTROL-67AE42D01503 "See upgrade options" leads to pricing and logs the click, and the whole area is absent when nothing is locked', async () => {
      const cta = byName(screen(), t('quickActions.seeUpgradeOptions'), 'a');
      expect(cta.props.href).toBe('/pricing');
      await click(cta);
      expect(actions.logDashboardEventAction).toHaveBeenCalledTimes(1);
      expect(actions.logDashboardEventAction).toHaveBeenCalledWith({ action: 'upgrade_cta_clicked' });

      resetHookSlots(h.hooks);
      props = { ...props, locked: [] };
      const none = screen();
      expect(has(none, t('quickActions.unlockMore'))).toBe(false);
      expect(allByName(none, t('quickActions.seeUpgradeOptions'), 'a')).toHaveLength(0);
    });
  });
});
