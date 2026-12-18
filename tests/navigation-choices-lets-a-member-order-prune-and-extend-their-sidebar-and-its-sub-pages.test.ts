// components/settings/navigation-choices.tsx — Settings › Navigation Choices.
// A member reorders, removes and re-adds the destinations of their own sidebar,
// and does the same for each expandable group's sub-pages; can put Outcomes
// first with one preset; and can reset either the whole layout or one group.
// Every change is saved through saveSidebarNavAction and the screen follows it.
//
// The REAL NavigationChoices, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, app context,
// toast, confirm, the locale provider (the real en-US catalogue) and the Button
// primitive. `window` is a real EventTarget with an in-memory localStorage, so
// the component's own cache and broadcast run as written.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { DEFAULT_SIDEBAR_NAV_KEYS, NAV_CHILD_KEYS_BY_PARENT } from '@/lib/constants/navigation';
import { SIDEBAR_NAV_EVENT, SIDEBAR_NAV_STORAGE_KEY } from '@/lib/navigation/customize';
import { byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn(), asked: [] as { title: string; body?: string }[] }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/app/(app)/dashboard/navigation-actions', () => ({ loadSidebarPrefs: actions.load, saveSidebarNavAction: actions.save }));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness confirm, recording what the member is asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { actions.asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);

const { NavigationChoices } = await import('@/components/settings/navigation-choices');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const HOME = '/home';
const CALENDAR = '/dashboard/calendar';
const TASKS = '/dashboard/todos';
const MEALS = '/dashboard/meals';
const MEAL_PLANNER = '/dashboard/meals';
const RECIPES = '/dashboard/recipes';
const GROCERY = '/dashboard/grocery';
const MOMENTS = '/dashboard/moments';
const OUTCOMES = '/dashboard/outcomes';
const MEAL_KIDS = NAV_CHILD_KEYS_BY_PARENT.get(MEALS) ?? [];

let storage: Map<string, string>;
let broadcasts: { nav?: string[]; children?: Record<string, string[]> }[];

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  Object.assign(h.app, { role: 'parent', planLevel: 2, isSuperAdmin: false, featureTiers: {} });
  actions.load.mockReset();
  actions.asked = [];
  actions.save.mockReset().mockResolvedValue({ ok: true });
  storage = new Map();
  broadcasts = [];
  const win = new EventTarget();
  win.addEventListener(SIDEBAR_NAV_EVENT, (event) => { broadcasts.push((event as CustomEvent).detail); });
  vi.stubGlobal('window', Object.assign(win, {
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } },
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

const screen = () => render(h.hooks, createElement(NavigationChoices));

/** Open the screen and let the saved layout arrive. */
async function mount(nav: string[], children: Record<string, string[]> = {}) {
  actions.load.mockResolvedValue({ nav, children });
  screen();
  await settle();
  return screen();
}

function list(tree: ReactNode, className: string): string[] {
  const ul = nodes(tree).find((node) => node.type === 'ul' && node.props.className === className);
  if (!ul) return [];
  // Its own rows only, not the rows of a list nested inside one.
  return [ul.props.children as ReactNode].flat(2).filter((node): node is Node => (node as Node | null)?.type === 'li').map((node) => String(node.key));
}
/** The destinations listed, top to bottom. */
const destinations = (tree: ReactNode) => list(tree, 'space-y-1.5');
/** The sub-pages listed in the open group editor, top to bottom. */
const subPages = (tree: ReactNode) => list(tree, 'space-y-1 py-2');
const lastSave = () => actions.save.mock.calls.at(-1)?.[0] as { keys?: string[]; children?: Record<string, string[]>; preset?: string };
const disabled = (node: Node) => Boolean(node.props.disabled);
const findByName = (tree: ReactNode, name: string) => nodes(tree).find((node) =>
  node.type === 'button' && (node.props['aria-label'] === name || (node.props['aria-label'] === undefined && text(node).trim() === name)));

describe('Navigation Choices', () => {
  it('Reset puts the whole sidebar back to the default layout and says so', async () => {
    const custom = [CALENDAR, HOME, TASKS];
    const tree = await mount(custom, { [MEALS]: [RECIPES] });

    const reset = byName(tree, t('navigationChoices.reset'));
    expect(reset.props.title).toBe(t('navigationChoices.resetToTheDefaultLayout'));
    expect(disabled(reset)).toBe(false);
    expect(has(tree, t('navigationChoices.youAposReUsingTheDefault'))).toBe(false);

    await click(reset);

    expect(actions.asked).toEqual([{ title: t('navigationChoices.resetQ'), body: t('navigationChoices.resetBody') }]);
    expect(actions.save).toHaveBeenCalledOnce();
    expect(lastSave()).toEqual({ keys: DEFAULT_SIDEBAR_NAV_KEYS, children: {} });
    expect(h.toasts.success).toEqual([t('navigationChoices.sidebarResetToTheDefault')]);
    const after = screen();
    expect(destinations(after)).toEqual(DEFAULT_SIDEBAR_NAV_KEYS);
    expect(has(after, t('navigationChoices.youAposReUsingTheDefault'))).toBe(true);
    // Nothing left to reset.
    expect(disabled(byName(after, t('navigationChoices.reset')))).toBe(true);
    expect(JSON.parse(storage.get(SIDEBAR_NAV_STORAGE_KEY)!)).toEqual(DEFAULT_SIDEBAR_NAV_KEYS);
  });

  it('Reset asks first, and a member who declines keeps their layout', async () => {
    const custom = [CALENDAR, HOME, TASKS];
    const tree = await mount(custom, { [MEALS]: [RECIPES] });
    h.confirmAnswer = false;

    await click(byName(tree, t('navigationChoices.reset')));

    expect(actions.asked.map((request) => request.title)).toEqual([t('navigationChoices.resetQ')]);
    expect(actions.save).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    const after = screen();
    expect(destinations(after)).toEqual(custom);
    expect(has(after, t('navigationChoices.youAposReUsingTheDefault'))).toBe(false);
  });

  it('the edit controls stay disabled until the saved layout is read, and after the read fails', async () => {
    // The cached layout paints at once; it is not yet what the server holds.
    storage.set(SIDEBAR_NAV_STORAGE_KEY, JSON.stringify([HOME, CALENDAR, MEALS]));
    let answer: (value: unknown) => void = () => {};
    actions.load.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await click(byName(screen(), 'Add a destination'));
    await click(byName(screen(), `${MEAL_KIDS.length} sub-pages`));

    const editors = ['Move Calendar up', 'Move Calendar down', 'Remove Calendar', t('navigationChoices.reset'),
      'Moments', 'Move Recipes up', 'Move Recipes down', 'Remove Recipes'];
    const loading = screen();
    expect(destinations(loading)).toEqual([HOME, CALENDAR, MEALS]);
    expect(editors.filter((name) => !disabled(byName(loading, name)))).toEqual([]);

    answer({ nav: null, children: null, error: 'unavailable' });
    await settle();
    const failed = screen();
    expect(nodes(failed).some((node) => node.props.role === 'alert')).toBe(true);
    expect(editors.filter((name) => !disabled(byName(failed, name)))).toEqual([]);
    expect(actions.save).not.toHaveBeenCalled();
  });

  it('the outcome-first preset saves the preset and shows the layout the server returns', async () => {
    let answer: (value: unknown) => void = () => {};
    actions.load.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const before = screen();
    // Until the saved layout is read, the preset cannot be applied.
    expect(disabled(byName(before, t('outcomeDiscovery.navigationPreset')))).toBe(true);
    answer({ nav: [HOME, CALENDAR, TASKS], children: { [MEALS]: [RECIPES] } });
    await settle();
    const tree = screen();
    const preset = byName(tree, t('outcomeDiscovery.navigationPreset'));
    expect(disabled(preset)).toBe(false);

    actions.save.mockResolvedValueOnce({ ok: true, nav: [OUTCOMES, HOME, CALENDAR, TASKS], children: { [MEALS]: [RECIPES] } });
    await click(preset);

    expect(lastSave()).toEqual({ preset: 'outcomes' });
    expect(destinations(screen())).toEqual([OUTCOMES, HOME, CALENDAR, TASKS]);
    expect(h.toasts.success).toEqual([t('outcomeDiscovery.navigationSaved')]);
    expect(broadcasts.at(-1)).toEqual({ nav: [OUTCOMES, HOME, CALENDAR, TASKS], children: { [MEALS]: [RECIPES] } });
  });

  it('the outcome-first preset keeps the layout and says why when the save is refused', async () => {
    const tree = await mount([HOME, CALENDAR]);
    actions.save.mockResolvedValueOnce({ ok: false, error: 'Preferences are read-only right now.' });

    await click(byName(tree, t('outcomeDiscovery.navigationPreset')));

    expect(h.toasts.error).toEqual(['Preferences are read-only right now.']);
    expect(destinations(screen())).toEqual([HOME, CALENDAR]);
  });

  it('Refresh this page re-reads a layout that failed to load', async () => {
    actions.load.mockResolvedValueOnce({ nav: null, children: null, error: 'unavailable' });
    screen();
    await settle();
    const failed = screen();
    const alert = nodes(failed).find((node) => node.props.role === 'alert');
    expect(alert && text(alert)).toContain(t('outcomeDiscovery.navigationUnavailable'));
    expect(disabled(byName(failed, t('outcomeDiscovery.navigationPreset')))).toBe(true);
    expect(actions.load).toHaveBeenCalledTimes(1);

    actions.load.mockResolvedValueOnce({ nav: [TASKS, HOME], children: {} });
    const refresh = byName(failed, t('outcomeDiscovery.refresh'));
    expect(refresh.props.type).toBe('button');
    await click(refresh);
    screen();
    await settle();
    const recovered = screen();

    expect(actions.load).toHaveBeenCalledTimes(2);
    expect(nodes(recovered).some((node) => node.props.role === 'alert')).toBe(false);
    expect(destinations(recovered)).toEqual([TASKS, HOME]);
    expect(disabled(byName(recovered, t('outcomeDiscovery.navigationPreset')))).toBe(false);
  });

  it('the sub-page toggle opens and closes a group’s sub-page editor', async () => {
    const tree = await mount([HOME, MEALS]);
    expect(subPages(tree)).toEqual([]);
    // Home has no group, so only Meals carries a toggle.
    const toggle = byName(tree, `${MEAL_KIDS.length} sub-pages`);

    await click(toggle);
    const open = screen();
    expect(subPages(open)).toEqual(MEAL_KIDS);
    expect(findByName(open, 'Move Recipes up')).toBeDefined();

    await click(byName(open, `${MEAL_KIDS.length} sub-pages`));
    const closed = screen();
    expect(subPages(closed)).toEqual([]);
    expect(findByName(closed, 'Move Recipes up')).toBeUndefined();
  });

  it('Move up swaps a destination with the one above it, holds the list while it saves, and shows the result', async () => {
    const tree = await mount([HOME, CALENDAR, TASKS]);
    expect(disabled(byName(tree, 'Move Home up'))).toBe(true);

    let release: (value: unknown) => void = () => {};
    actions.save.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    await click(byName(tree, 'Move Calendar up'));

    expect(lastSave()).toEqual({ keys: [CALENDAR, HOME, TASKS], children: {} });
    const saving = screen();
    expect(destinations(saving)).toEqual([CALENDAR, HOME, TASKS]);
    // While the save is in flight, nothing else can be changed.
    expect(disabled(byName(saving, 'Move Tasks up'))).toBe(true);
    expect(disabled(byName(saving, 'Remove Tasks'))).toBe(true);
    expect(disabled(byName(saving, t('outcomeDiscovery.navigationPreset')))).toBe(true);

    release({ ok: true });
    await settle();
    const saved = screen();
    expect(destinations(saved)).toEqual([CALENDAR, HOME, TASKS]);
    expect(disabled(byName(saved, 'Move Tasks up'))).toBe(false);
    expect(h.toasts.error).toEqual([]);
  });

  it('Move up puts the old order back and says so when the save fails', async () => {
    const tree = await mount([HOME, CALENDAR, TASKS]);
    actions.save.mockResolvedValueOnce({ ok: false });

    await click(byName(tree, 'Move Calendar up'));

    expect(destinations(screen())).toEqual([HOME, CALENDAR, TASKS]);
    expect(h.toasts.error).toEqual([t('outcomeDiscovery.navigationUnavailable')]);
    expect(broadcasts.at(-1)?.nav).toEqual([HOME, CALENDAR, TASKS]);
  });

  it('Move down swaps a destination with the one below it', async () => {
    const tree = await mount([HOME, CALENDAR, TASKS]);
    expect(disabled(byName(tree, 'Move Tasks down'))).toBe(true);

    await click(byName(tree, 'Move Calendar down'));

    expect(lastSave()).toEqual({ keys: [HOME, TASKS, CALENDAR], children: {} });
    expect(destinations(screen())).toEqual([HOME, TASKS, CALENDAR]);
  });

  it('Remove takes a destination off the sidebar, and the last one cannot be removed', async () => {
    const tree = await mount([HOME, CALENDAR, TASKS]);

    await click(byName(tree, 'Remove Calendar'));

    expect(lastSave()).toEqual({ keys: [HOME, TASKS], children: {} });
    const after = screen();
    expect(destinations(after)).toEqual([HOME, TASKS]);
    expect(findByName(after, 'Remove Calendar')).toBeUndefined();

    resetHookSlots(h.hooks);
    const single = await mount([HOME]);
    expect(disabled(byName(single, 'Remove Home'))).toBe(true);
  });

  it('a sub-page’s Move up swaps it with the sub-page above', async () => {
    await click(byName(await mount([HOME, MEALS]), `${MEAL_KIDS.length} sub-pages`));
    const open = screen();
    expect(disabled(byName(open, 'Move Meal Planner up'))).toBe(true);

    await click(byName(open, 'Move Recipes up'));

    const expected = [RECIPES, MEAL_PLANNER, ...MEAL_KIDS.slice(2)];
    expect(lastSave()).toEqual({ keys: [HOME, MEALS], children: { [MEALS]: expected } });
    expect(subPages(screen())).toEqual(expected);
  });

  it('a sub-page’s Move down swaps it with the sub-page below', async () => {
    await click(byName(await mount([HOME, MEALS]), `${MEAL_KIDS.length} sub-pages`));
    const open = screen();
    expect(disabled(byName(open, 'Move Dining Out down'))).toBe(true);

    await click(byName(open, 'Move Recipes down'));

    const expected = [MEAL_PLANNER, GROCERY, RECIPES, ...MEAL_KIDS.slice(3)];
    expect(lastSave()).toEqual({ keys: [HOME, MEALS], children: { [MEALS]: expected } });
    expect(subPages(screen())).toEqual(expected);
  });

  it('a sub-page’s Remove drops it from the group and offers it back to add', async () => {
    await click(byName(await mount([HOME, MEALS]), `${MEAL_KIDS.length} sub-pages`));
    const open = screen();
    expect(findByName(open, 'Recipes')).toBeUndefined();

    await click(byName(open, 'Remove Recipes'));

    const expected = MEAL_KIDS.filter((href) => href !== RECIPES);
    expect(lastSave()).toEqual({ keys: [HOME, MEALS], children: { [MEALS]: expected } });
    const after = screen();
    expect(subPages(after)).toEqual(expected);
    expect(findByName(after, `${expected.length} sub-pages`)).toBeDefined();
    expect(findByName(after, 'Recipes')).toBeDefined();
  });

  it('a removed sub-page’s add chip puts it back at the end of the group', async () => {
    const tree = await mount([HOME, MEALS], { [MEALS]: [MEAL_PLANNER, GROCERY] });
    await click(byName(tree, '2 sub-pages'));
    const open = screen();
    expect(subPages(open)).toEqual([MEAL_PLANNER, GROCERY]);

    await click(byName(open, 'Recipes'));

    expect(lastSave()).toEqual({ keys: [HOME, MEALS], children: { [MEALS]: [MEAL_PLANNER, GROCERY, RECIPES] } });
    const after = screen();
    expect(subPages(after)).toEqual([MEAL_PLANNER, GROCERY, RECIPES]);
    expect(findByName(after, 'Recipes')).toBeUndefined();
  });

  it('Reset Meals sub-pages restores the group’s default sub-pages and leaves the destinations alone', async () => {
    const tree = await mount([CALENDAR, MEALS], { [MEALS]: [GROCERY, MEAL_PLANNER] });
    await click(byName(tree, '2 sub-pages'));
    const open = screen();

    await click(byName(open, 'Reset Meals sub-pages'));

    expect(lastSave()).toEqual({ keys: [CALENDAR, MEALS], children: {} });
    const after = screen();
    expect(subPages(after)).toEqual(MEAL_KIDS);
    expect(destinations(after)).toEqual([CALENDAR, MEALS]);
    expect(findByName(after, 'Reset Meals sub-pages')).toBeUndefined();
  });

  it('Add a destination opens the picker, and Close shuts it', async () => {
    const tree = await mount([HOME, CALENDAR]);
    expect(has(tree, t('navigationChoices.addToSidebar'))).toBe(false);

    await click(byName(tree, 'Add a destination'));
    const open = screen();
    expect(has(open, t('navigationChoices.addToSidebar'))).toBe(true);
    expect(findByName(open, 'Moments')).toBeDefined();
    // What is already in the sidebar is not offered again.
    expect(findByName(open, 'Calendar')).toBeUndefined();

    await click(byName(open, 'Close'));
    const closed = screen();
    expect(has(closed, t('navigationChoices.addToSidebar'))).toBe(false);
    expect(findByName(closed, 'Moments')).toBeUndefined();
  });

  it('a destination in the picker is added to the end of the sidebar', async () => {
    await click(byName(await mount([HOME, CALENDAR]), 'Add a destination'));

    await click(byName(screen(), 'Moments'));

    expect(lastSave()).toEqual({ keys: [HOME, CALENDAR, MOMENTS], children: {} });
    const after = screen();
    expect(destinations(after)).toEqual([HOME, CALENDAR, MOMENTS]);
    expect(findByName(after, 'Remove Moments')).toBeDefined();
    expect(findByName(after, 'Moments')).toBeUndefined();
  });
});
