// components/modules/meals-module.tsx — the meal planner page. It plans a
// Monday-to-Sunday week slot by slot (pick a saved meal or recipe, create a
// meal, remove one), auto-plans the week through the planner endpoint, keeps a
// meal library, lists recipes and favourites, sends the week's ingredients to
// the grocery list and ticks grocery items off, runs the family's dinner vote
// and analyses the week's nutrition.
//
// The REAL MealsModule, driven through tests/helpers/module-harness.tsx the
// way tests/a-guests-pick-does-not-withdraw-their-ballot.test.ts drives it:
// the database is an InMemorySupabase, the server actions and `fetch` are the
// mocked boundaries, and every read-back goes through the component's own
// fetchers (lib/meals/collection-reads.ts).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { formatMealDay, mealWeek } from '@/lib/meals/week';
import { readMealWeek } from '@/lib/meals/collection-reads';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, change, click, clientFor, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  createMealAction: vi.fn(), planMealAction: vi.fn(), removeMealPlanAction: vi.fn(),
  addMealPlanToGroceryListAction: vi.fn(), setGroceryItemCheckedAction: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
// The harness hook, with one difference the real hook has: a confirmed
// read-back resolves only after React has COMMITTED the new rows (the real
// hook settles its confirmations in an effect), so the writer's refs already
// hold them. `commit` re-renders the module before resolving.
const commit = vi.hoisted(() => ({ render: () => {} }));
vi.mock('@/lib/hooks/use-realtime-query', async () => {
  const base = (await import('./helpers/module-harness')).realtimeQueryModule(h);
  return {
    useRealtimeQuery: (query: Parameters<typeof base.useRealtimeQuery>[0]) => {
      const live = base.useRealtimeQuery(query);
      return { ...live, refreshAndConfirm: async () => { const result = await live.refreshAndConfirm(); if (result.ok) commit.render(); return result; } };
    },
  };
});
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The real ErrorState, so its Try again button (the module's `onRetry`) is on screen.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await import('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/hooks/use-dismiss-on-escape', () => ({ useDismissOnEscape: () => {} }));
vi.mock('@/app/(app)/dashboard/meals/actions', () => ({
  createMealAction: actions.createMealAction, planMealAction: actions.planMealAction, removeMealPlanAction: actions.removeMealPlanAction,
}));
vi.mock('@/app/(app)/dashboard/grocery/actions', () => ({
  addMealPlanToGroceryListAction: actions.addMealPlanToGroceryListAction, setGroceryItemCheckedAction: actions.setGroceryItemCheckedAction,
}));

const { MealsModule } = await import('@/components/modules/meals-module');
commit.render = () => { render(h.hooks, createElement(MealsModule)); };

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
let db: ReturnType<typeof createInMemorySupabase>;
let fetchMock: ReturnType<typeof vi.fn>;

// Saturday 10 October 2026, UTC household: the week is Mon 5 – Sun 11 October.
const NOW = new Date('2026-10-10T15:00:00Z');
const WEEK = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11'];
const dayLabel = (day: string) => formatMealDay(day, 'en-US', { weekday: 'long', month: 'short', day: 'numeric' });
const rangeOf = (days: string[]) =>
  `${formatMealDay(days[0], 'en-US', { month: 'short', day: 'numeric' })} – ${formatMealDay(days[6], 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
const slotName = (type: string, day: string) => t('mealsPlanner.forDay', { meal: t(`mealsPlanner.${type}`), date: dayLabel(day) });
const removeName = (type: string, day: string) => `${t('meals.removeMeal')}: ${t(`mealsPlanner.${type}`)}, ${dayLabel(day)}`;

const meal = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, family_id: FAMILY, name, meal_type: 'dinner', ingredients: [], image_url: null, recipe_url: null, ...extra });

function seed({ plans = true } = {}) {
  db.seed('meals', [
    meal('meal-curry', 'Chickpea curry', { image_url: 'https://img.invalid/curry.jpg', recipe_url: 'https://recipes.invalid/curry' }),
    meal('meal-pasta', 'Pesto pasta'),
    meal('meal-oats', 'Overnight oats', { meal_type: 'breakfast' }),
  ]);
  if (plans) {
    db.seed('meal_plans', [
      { id: 'plan-mon', family_id: FAMILY, meal_id: 'meal-curry', plan_date: '2026-10-05', meal_type: 'dinner' },
      { id: 'plan-tue-bf', family_id: FAMILY, meal_id: 'meal-oats', plan_date: '2026-10-06', meal_type: 'breakfast' },
      { id: 'plan-wed', family_id: FAMILY, meal_id: 'meal-pasta', plan_date: '2026-10-07', meal_type: 'dinner' },
    ]);
  }
  db.seed('family_recipes', [
    { id: 'recipe-soup', name: 'Tomato soup', last_made_at: '2026-10-01T18:00:00Z', is_favorite: false },
    { id: 'recipe-salad', name: 'Greek salad', is_favorite: true },
  ]);
  db.seed('grocery_items', [
    { id: 'g-milk', family_id: FAMILY, name: 'Milk', list_id: 'list-1', is_checked: false, created_at: '2026-10-09T10:00:00Z', quantity: '1 gal', category: 'dairy' },
    { id: 'g-eggs', family_id: FAMILY, name: 'Eggs', list_id: 'list-1', is_checked: true, created_at: '2026-10-08T10:00:00Z', quantity: null, category: null },
  ]);
}

/** The week's plans as the module's own read returns them (each with its dish). */
async function screenThisWeek() {
  const result = await readMealWeek(clientFor(h) as never, FAMILY, WEEK);
  h.rows.meal_plans = (result.data ?? []) as never;
}

const view = (): ReactNode => render(h.hooks, createElement(MealsModule));
async function mounted(): Promise<ReactNode> {
  await screenThisWeek();
  view();
  await settle();
  return view();
}
const dialog = (tree: ReactNode, title: string): Node | undefined =>
  nodes(tree).find((node) => node.props.role === 'dialog' && node.props['aria-label'] === title);
/** The control inside the Field labelled `label`. */
function field(tree: ReactNode, label: string): Node {
  const host = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && (node.props.children as unknown[])[0] === label);
  const control = host && nodes(host.props.children as ReactNode).find((node) => ['input', 'select', 'textarea'].includes(node.type as string));
  if (!control) throw new Error(`no field ${label}`);
  return control;
}
/** A checkbox by the label text that wraps it. */
function labelled(tree: ReactNode, words: string): { label: Node; box: Node } {
  const label = nodes(tree).find((node) => node.type === 'label' && text(node).includes(words));
  const box = label && nodes(label.props.children as ReactNode).find((node) => node.type === 'input' && node.props.type === 'checkbox');
  if (!label || !box) throw new Error(`no checkbox labelled ${words}`);
  return { label, box };
}
const tab = (tree: ReactNode, key: string) => byName(tree, t(key), 'button');
const buttonWithText = (tree: ReactNode, words: string) => {
  const found = nodes(tree).find((node) => node.type === 'button' && text(node).includes(words));
  if (!found) throw new Error(`no button with ${words}`);
  return found;
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  const self = { id: 'member-1', family_id: FAMILY, display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
  h.app = { ...h.app, members: [self], selfMember: self, family: { id: FAMILY, name: 'Fixture family', timezone: 'UTC' } };
  (h.app as unknown as { role: string }).role = 'parent';
  for (const fn of Object.values(actions)) fn.mockReset();
  fetchMock = vi.fn(async () => { throw new Error('unexpected fetch'); });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('window', { setInterval: () => 1, clearInterval: () => {}, addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the week plan', () => {
  it('CONTROL-2CA903FE8939 a dish photo that fails to load is replaced by the meal emoji', async () => {
    seed();
    let tree: ReactNode = await mounted();
    const photos = () => nodes(view()).filter((node) => node.type === 'img' && node.props.src === 'https://img.invalid/curry.jpg');
    // The Monday slot and the dinner card both show the curry's photo.
    expect(photos()).toHaveLength(2);
    const slot = byName(tree, slotName('dinner', '2026-10-05'), 'button');
    const img = nodes(slot.props.children as ReactNode).find((node) => node.type === 'img')!;
    expect(img.props.alt).toBe('');
    (img.props.onError as () => void)();
    tree = view();
    expect(photos()).toHaveLength(1);
    const after = byName(tree, slotName('dinner', '2026-10-05'), 'button');
    expect(nodes(after.props.children as ReactNode).some((node) => node.type === 'img')).toBe(false);
    expect(text(after)).toContain('🍽️');
  });

  it('CONTROL-0E03BA79C539 a week that could not be read shows why, and Try again re-reads it', async () => {
    seed();
    await screenThisWeek();
    h.readErrors.meal_plans = t('mealsPlanner.choicesUnavailable');
    view(); await settle();
    let tree = view();
    expect(has(tree, t('mealsPlanner.choicesUnavailable'))).toBe(true);
    expect(allByName(tree, slotName('dinner', '2026-10-05'))).toHaveLength(0);
    // The grocery add refuses to run off a week it could not read.
    expect(byName(tree, t('mealsModule.addThisWeekToThe'), 'button').props.disabled).toBe(true);

    await click(byName(tree, t('states.tryAgain'), 'button'));
    tree = view();
    expect(h.refreshes).toContain('meal_plans');
    expect(has(tree, t('mealsPlanner.choicesUnavailable'))).toBe(false);
    expect(text(byName(tree, slotName('dinner', '2026-10-05'), 'button'))).toContain('Chickpea curry');
  });

  it('CONTROL-9B1EB3052403 CONTROL-3660A3C18BA6 CONTROL-CFBA44EB6B79 the week arrows move a week back and forward, and This Week returns to today', async () => {
    seed();
    let tree: ReactNode = await mounted();
    expect(has(tree, rangeOf(WEEK))).toBe(true);
    expect(byName(tree, t('meals.previousWeek'), 'button')).toBeDefined();

    await click(byName(tree, t('meals.previousWeek'), 'button'));
    tree = view();
    const previous = mealWeek('UTC', -1, NOW).days;
    expect(previous[0]).toBe('2026-09-28');
    expect(has(tree, rangeOf(previous))).toBe(true);
    expect(allByName(tree, slotName('dinner', '2026-09-28'), 'button')).toHaveLength(1);

    await click(byName(tree, t('meals.nextWeek'), 'button'));
    tree = view();
    await click(byName(tree, t('meals.nextWeek'), 'button'));
    tree = view();
    const next = mealWeek('UTC', 1, NOW).days;
    expect(next[0]).toBe('2026-10-12');
    expect(has(tree, rangeOf(next))).toBe(true);

    await click(byName(tree, t('meals.thisWeek'), 'button'));
    tree = view();
    expect(has(tree, rangeOf(WEEK))).toBe(true);
  });

  it('CONTROL-5EAC26510425 CONTROL-B93534365D2E CONTROL-CABA46042EFB an empty dinner slot opens the picker, and a saved meal picked there is planned into that slot', async () => {
    seed();
    let tree: ReactNode = await mounted();
    const slot = byName(tree, slotName('dinner', '2026-10-06'), 'button');
    expect(text(slot)).toContain(t('mealsPlanner.choose'));
    await click(slot);
    tree = view();
    const picker = dialog(tree, slotName('dinner', '2026-10-06'))!;
    expect(picker).toBeDefined();
    const save = byName(picker, t('mealsPlanner.save'), 'button');
    expect(save.props.disabled).toBe(true);

    actions.planMealAction.mockImplementation(async (input: { date: string; mealType: string; mealId: string }) => {
      db.seed('meal_plans', [{ id: 'plan-tue', family_id: FAMILY, meal_id: input.mealId, plan_date: input.date, meal_type: input.mealType }]);
      return { ok: true, id: 'plan-tue', slot: { id: 'plan-tue', date: input.date, mealType: input.mealType, mealId: input.mealId, name: 'Pesto pasta', ingredients: [] } };
    });
    await click(buttonWithText(picker, 'Pesto pasta'));
    tree = view();
    expect(buttonWithText(dialog(tree, slotName('dinner', '2026-10-06'))!, 'Pesto pasta').props['aria-pressed']).toBe(true);
    await submit(form(tree));
    tree = view();

    expect(actions.planMealAction).toHaveBeenCalledWith({ date: '2026-10-06', mealType: 'dinner', mealId: 'meal-pasta' });
    expect(h.toasts.success).toEqual([t('mealsPlanner.saved')]);
    expect(dialog(tree, slotName('dinner', '2026-10-06'))).toBeUndefined();
    expect(text(byName(tree, slotName('dinner', '2026-10-06'), 'button'))).toContain('Pesto pasta');
  });

  it('CONTROL-B93534365D2E the picker dialog closes from its own close and from Cancel without planning anything', async () => {
    seed();
    let tree: ReactNode = await mounted();
    await click(byName(tree, slotName('dinner', '2026-10-09'), 'button'));
    tree = view();
    const picker = dialog(tree, slotName('dinner', '2026-10-09'))!;
    (picker.props.onClose as () => void)();
    tree = view();
    expect(dialog(tree, slotName('dinner', '2026-10-09'))).toBeUndefined();

    await click(byName(tree, slotName('dinner', '2026-10-09'), 'button'));
    tree = view();
    await click(byName(dialog(tree, slotName('dinner', '2026-10-09'))!, t('meals.cancel'), 'button'));
    tree = view();
    expect(dialog(tree, slotName('dinner', '2026-10-09'))).toBeUndefined();
    expect(actions.planMealAction).not.toHaveBeenCalled();
  });

  it('CONTROL-B7731E4986C6 Create a meal in the picker plans a new named meal, and a refused plan is shown in the dialog', async () => {
    seed();
    let tree: ReactNode = await mounted();
    await click(byName(tree, slotName('dinner', '2026-10-08'), 'button'));
    tree = view();
    await click(byName(dialog(tree, slotName('dinner', '2026-10-08'))!, t('mealsPlanner.newMeal'), 'button'));
    tree = view();
    const picker = () => dialog(view(), slotName('dinner', '2026-10-08'))!;
    change(field(picker(), t('meals.mealName')), 'Leftovers');
    change(field(picker(), `${t('mealsPlanner.ingredient')} 1`), 'Rice');

    actions.planMealAction.mockResolvedValueOnce({ ok: false, error: 'That slot is locked' });
    await submit(form(picker()));
    expect(actions.planMealAction).toHaveBeenCalledWith({ date: '2026-10-08', mealType: 'dinner', mealName: 'Leftovers', ingredients: [{ name: 'Rice', quantity: null, unit: null }] });
    const alert = nodes(picker()).find((node) => node.props.role === 'alert');
    expect(alert && text(alert)).toBe('That slot is locked');
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-50AF24ED5C6A the remove button on a planned dinner removes that plan and the slot goes back to Choose a meal', async () => {
    seed();
    let tree: ReactNode = await mounted();
    actions.removeMealPlanAction.mockImplementation(async (id: string) => {
      await db.from('meal_plans').delete().eq('id', id);
      return { ok: true, id };
    });
    await click(byName(tree, removeName('dinner', '2026-10-05'), 'button'));
    tree = view();
    expect(actions.removeMealPlanAction).toHaveBeenCalledWith('plan-mon');
    expect(h.toasts.success).toEqual([t('mealsPlanner.removed')]);
    expect(text(byName(tree, slotName('dinner', '2026-10-05'), 'button'))).toContain(t('mealsPlanner.choose'));
    expect(allByName(tree, removeName('dinner', '2026-10-05'))).toHaveLength(0);
  });

  it('CONTROL-50AF24ED5C6A a refused removal is reported and the meal stays planned', async () => {
    seed();
    let tree: ReactNode = await mounted();
    actions.removeMealPlanAction.mockResolvedValueOnce({ ok: false, error: 'Not allowed' });
    await click(byName(tree, removeName('dinner', '2026-10-07'), 'button'));
    tree = view();
    expect(h.toasts.error).toEqual(['Not allowed']);
    expect(text(byName(tree, slotName('dinner', '2026-10-07'), 'button'))).toContain('Pesto pasta');
  });

  it('CONTROL-73DAC3817052 CONTROL-77DC0B401EAD Show all meals lists every meal of the day: a breakfast slot opens its picker and its remove button removes it', async () => {
    seed();
    let tree: ReactNode = await mounted();
    expect(allByName(tree, slotName('breakfast', '2026-10-06'))).toHaveLength(0);
    const toggle = byName(tree, t('mealsPlanner.showAll'), 'button');
    expect(toggle.props['aria-pressed']).toBe(false);
    await click(toggle);
    tree = view();
    expect(byName(tree, t('mealsPlanner.dinnersOnly'), 'button').props['aria-pressed']).toBe(true);

    await click(byName(tree, slotName('lunch', '2026-10-06'), 'button'));
    tree = view();
    expect(dialog(tree, slotName('lunch', '2026-10-06'))).toBeDefined();
    (dialog(tree, slotName('lunch', '2026-10-06'))!.props.onClose as () => void)();
    tree = view();

    expect(text(byName(tree, slotName('breakfast', '2026-10-06'), 'button'))).toContain('Overnight oats');
    actions.removeMealPlanAction.mockImplementation(async (id: string) => {
      await db.from('meal_plans').delete().eq('id', id);
      return { ok: true, id };
    });
    await click(byName(tree, removeName('breakfast', '2026-10-06'), 'button'));
    tree = view();
    expect(actions.removeMealPlanAction).toHaveBeenCalledWith('plan-tue-bf');
    expect(text(byName(tree, slotName('breakfast', '2026-10-06'), 'button'))).toContain(t('mealsPlanner.choose'));
  });
});

describe('the header and tabs', () => {
  it('CONTROL-D1DB7A8C0489 each tab shows its own panel and is marked pressed', async () => {
    seed();
    let tree: ReactNode = await mounted();
    expect(tab(tree, 'mealsModule.tab.plan').props['aria-pressed']).toBe(true);
    await click(tab(tree, 'mealsModule.tab.groceries'));
    tree = view();
    expect(tab(tree, 'mealsModule.tab.groceries').props['aria-pressed']).toBe(true);
    expect(tab(tree, 'mealsModule.tab.plan').props['aria-pressed']).toBe(false);
    expect(byName(tree, t('meals.openFullList'), 'a')).toBeDefined();
    await click(tab(tree, 'mealsModule.tab.favorites'));
    tree = view();
    expect(has(tree, 'Greek salad')).toBe(true);
    expect(allByName(tree, slotName('dinner', '2026-10-05'))).toHaveLength(0);
    await click(tab(tree, 'mealsModule.tab.plan'));
    tree = view();
    expect(allByName(tree, slotName('dinner', '2026-10-05'), 'button')).toHaveLength(1);
  });

  it('CONTROL-D916D231A931 Recipe Search opens the recipes tab with its search box', async () => {
    seed();
    let tree: ReactNode = await mounted();
    expect(nodes(tree).some((node) => node.props.placeholder === t('meals.searchRecipes'))).toBe(false);
    await click(byName(tree, t('meals.recipeSearch'), 'button'));
    tree = view();
    expect(tab(tree, 'mealsModule.tab.recipes').props['aria-pressed']).toBe(true);
    expect(nodes(tree).some((node) => node.props.placeholder === t('meals.searchRecipes'))).toBe(true);
  });

  it('CONTROL-77247B7954A4 CONTROL-A0EE19D10EED More opens the menu and a click outside it closes it', async () => {
    seed();
    let tree: ReactNode = await mounted();
    expect(allByName(tree, t('meals.autoPlanTheWeek'))).toHaveLength(0);
    await click(byName(tree, t('meals.more'), 'button'));
    tree = view();
    expect(byName(tree, t('meals.autoPlanTheWeek'), 'button')).toBeDefined();
    const backdrop = nodes(tree).find((node) => node.type === 'div' && node.props['aria-hidden'] === 'true' && typeof node.props.onClick === 'function')!;
    await click(backdrop);
    tree = view();
    expect(allByName(tree, t('meals.autoPlanTheWeek'))).toHaveLength(0);
    // More toggles: a second press closes it too.
    await click(byName(tree, t('meals.more'), 'button'));
    tree = view();
    await click(byName(tree, t('meals.more'), 'button'));
    tree = view();
    expect(allByName(tree, t('meals.autoPlanTheWeek'))).toHaveLength(0);
  });
});

describe('the meal library dialog', () => {
  async function openNewMeal() {
    const tree = await mounted();
    expect(dialog(tree, t('meals.addMeal'))).toBeUndefined();
    await click(byName(tree, t('mealsPlanner.addMealToLibrary'), 'button'));
    return () => dialog(view(), t('meals.addMeal'))!;
  }

  it('CONTROL-5AA63295BBC1 CONTROL-AA3572D12580 CONTROL-7A8D38D2432E CONTROL-ECE021F06051 CONTROL-9BC6A521D3FB CONTROL-FAF0E6C7E860 CONTROL-5C0C1F24A35A CONTROL-F8C3FD810E10 CONTROL-5B98B92EDF1F Add meal to library saves the named meal with its type, photo and recipe link', async () => {
    seed();
    const modal = await openNewMeal();
    expect(modal()).toBeDefined();
    const type = field(modal(), t('meals.type'));
    expect(type.type).toBe('select');
    expect(type.props.name).toBe('meal_type');
    expect(type.props.defaultValue).toBe('dinner');
    expect(field(modal(), t('meals.photoUrl')).props.name).toBe('image_url');
    expect(field(modal(), t('meals.recipeLink')).props.name).toBe('recipe_url');
    change(field(modal(), t('meals.mealName')), '  Banana bread ');
    change(field(modal(), `${t('mealsPlanner.ingredient')} 1`), 'Flour');
    change(field(modal(), `${t('mealsPlanner.quantity')} 1`), '2');
    change(field(modal(), `${t('mealsPlanner.unit')} 1`), 'cups');

    let finish!: (value: unknown) => void;
    actions.createMealAction.mockImplementation((input: { name: string; mealType: string; imageUrl: string | null; recipeUrl: string | null; ingredients: unknown[] }) => new Promise((resolve) => {
      finish = () => {
        const row = meal('meal-bread', input.name, { meal_type: input.mealType, image_url: input.imageUrl, recipe_url: input.recipeUrl, ingredients: input.ingredients });
        db.seed('meals', [row]);
        resolve({ ok: true, meal: row });
      };
    }));
    const submitted = submit(form(modal()), { meal_type: 'breakfast', image_url: ' https://img.invalid/bread.jpg ', recipe_url: '' });
    // While the save runs the Save button is pending.
    const pendingSave = byName(modal(), t('mealsPlanner.save'), 'button');
    expect(pendingSave.props.type).toBe('submit');
    expect(pendingSave.props['data-loading']).toBe(true);
    expect(pendingSave.props.disabled).toBe(true);
    finish(undefined);
    await submitted;
    await settle();

    expect(actions.createMealAction).toHaveBeenCalledWith({
      name: 'Banana bread', mealType: 'breakfast', imageUrl: 'https://img.invalid/bread.jpg', recipeUrl: null,
      ingredients: [{ name: 'Flour', quantity: '2', unit: 'cups' }],
    });
    expect(h.refreshes).toContain('meals');
    expect(h.toasts.success).toEqual([t('mealsPlanner.saved')]);
    expect(dialog(view(), t('meals.addMeal'))).toBeUndefined();
  });

  it('CONTROL-ECE021F06051 CONTROL-9BC6A521D3FB the Add Meal form refuses a meal with no name and shows a refused save', async () => {
    seed();
    const modal = await openNewMeal();
    await submit(form(modal()));
    expect(actions.createMealAction).not.toHaveBeenCalled();
    expect(text(nodes(modal()).find((node) => node.props.role === 'alert')!)).toBe(t('mealsModule.nameRequired'));

    change(field(modal(), t('meals.mealName')), 'Tacos');
    actions.createMealAction.mockResolvedValueOnce({ ok: false, error: 'You cannot add meals' });
    await submit(form(modal()));
    expect(actions.createMealAction).toHaveBeenCalledTimes(1);
    expect(text(nodes(modal()).find((node) => node.props.role === 'alert')!)).toBe('You cannot add meals');
    expect(byName(modal(), t('mealsPlanner.save'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-5DD81743BF54 Cancel closes the Add Meal dialog without saving', async () => {
    seed();
    const modal = await openNewMeal();
    await click(byName(modal(), t('meals.cancel'), 'button'));
    expect(dialog(view(), t('meals.addMeal'))).toBeUndefined();
    expect(actions.createMealAction).not.toHaveBeenCalled();
  });
});

describe('the auto-planner', () => {
  async function openAutoPlan() {
    let tree: ReactNode = await mounted();
    await click(byName(tree, t('meals.more'), 'button'));
    tree = view();
    await click(byName(tree, t('meals.autoPlanTheWeek'), 'button'));
    return () => dialog(view(), t('meals.autoPlanYourWeek'))!;
  }

  it('CONTROL-6ABC2AD78047 CONTROL-22814D075756 CONTROL-7FEDC9F4D5FD CONTROL-07EC2FDC4794 CONTROL-F13307B75465 CONTROL-50F4A2F3DD62 CONTROL-38D77A6B1C92 CONTROL-8F677069BF90 CONTROL-059581A8DC6A CONTROL-92FAB6A6F409 CONTROL-21811049193F Auto-plan the week sends the chosen meals, diet, notes and options to the planner and saves what it wrote', async () => {
    seed();
    const modal = await openAutoPlan();
    expect(modal()).toBeDefined();
    // The menu closed behind it.
    expect(allByName(view(), t('meals.autoPlanTheWeek'))).toHaveLength(0);

    await click(byName(modal(), t('mealsPlanner.breakfast'), 'button'));
    await click(byName(modal(), t('mealsPlanner.dinner'), 'button'));
    change(field(modal(), t('meals.dietaryNeeds')), 'vegetarian, , nut-free ');
    change(field(modal(), t('meals.anythingElse')), 'Quick mornings');
    const expiring = labelled(modal(), t('meals.useUpPantryItemsThatAre'));
    const repeats = labelled(modal(), t('meals.avoidRepeatingDishesThisWeek'));
    expect(expiring.box.props.checked).toBe(true);
    expect(repeats.box.props.checked).toBe(true);
    (expiring.box.props.onChange as (e: unknown) => void)({ target: { checked: false } });
    (labelled(modal(), t('meals.avoidRepeatingDishesThisWeek')).box.props.onChange as (e: unknown) => void)({ target: { checked: false } });
    expect(labelled(modal(), t('meals.useUpPantryItemsThatAre')).box.props.checked).toBe(false);
    expect(labelled(modal(), t('meals.avoidRepeatingDishesThisWeek')).box.props.checked).toBe(false);

    fetchMock.mockImplementation(async () => {
      db.seed('meal_plans', [{ id: 'plan-ai', family_id: FAMILY, meal_id: 'meal-oats', plan_date: '2026-10-08', meal_type: 'breakfast' }]);
      return json({ written: true, count: 1, slots: [{ id: 'plan-ai', date: '2026-10-08', mealType: 'breakfast', mealId: 'meal-oats', name: 'Overnight oats', ingredients: [] }] });
    });
    await click(byName(modal(), new RegExp(t('meals.generatePlan')), 'button'));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/ai/meals/plan');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      weekStart: '2026-10-05', mealTypes: ['breakfast'], dietary: ['vegetarian', 'nut-free'],
      notes: 'Quick mornings', useExpiring: false, avoidRepeats: false, write: true,
    });
    expect(h.toasts.success).toEqual([t('mealsPlanner.autoSaved', { count: 1 })]);
    expect(dialog(view(), t('meals.autoPlanYourWeek'))).toBeUndefined();
  });

  it('CONTROL-07EC2FDC4794 CONTROL-21811049193F Generate plan with no meal types picked asks for one and calls nothing; a planner failure is shown', async () => {
    seed();
    const modal = await openAutoPlan();
    await click(byName(modal(), t('mealsPlanner.dinner'), 'button'));
    await click(byName(modal(), new RegExp(t('meals.generatePlan')), 'button'));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('mealsModule.pickAtLeastOneMeal')]);

    await click(byName(modal(), t('mealsPlanner.dinner'), 'button'));
    fetchMock.mockResolvedValueOnce(json({ error: 'The planner is busy' }, 503));
    await click(byName(modal(), new RegExp(t('meals.generatePlan')), 'button'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(text(nodes(modal()).find((node) => node.props.role === 'alert')!)).toBe('The planner is busy');
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-5534CD000D2C Cancel closes the auto-planner without planning', async () => {
    seed();
    const modal = await openAutoPlan();
    await click(byName(modal(), t('meals.cancel'), 'button'));
    expect(dialog(view(), t('meals.autoPlanYourWeek'))).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('groceries', () => {
  const receipt = { ok: true, listId: 'list-1', added: 2, skipped: ['Milk'], inPantry: [], meals: [], substitutions: [] };

  it('CONTROL-88F211793DD2 Add this week to the list sends the week (and the pantry choice) and opens the grocery tab with what changed', async () => {
    seed();
    let tree: ReactNode = await mounted();
    (labelled(tree, t('mealsPlanner.skipPantry')).box.props.onChange as (e: unknown) => void)({ target: { checked: true } });
    tree = view();
    actions.addMealPlanToGroceryListAction.mockImplementation(async () => {
      db.seed('grocery_items', [{ id: 'g-rice', family_id: FAMILY, name: 'Chickpeas', list_id: 'list-1', is_checked: false, created_at: '2026-10-10T15:00:00Z', quantity: null, category: null }]);
      return receipt;
    });
    await click(byName(tree, t('mealsModule.addThisWeekToThe'), 'button'));
    tree = view();
    expect(actions.addMealPlanToGroceryListAction).toHaveBeenCalledWith({ from: '2026-10-05', to: '2026-10-11', usePantry: true });
    expect(tab(tree, 'mealsModule.tab.groceries').props['aria-pressed']).toBe(true);
    expect(h.toasts.success).toEqual([t('mealsModule.addedItemsToYourGrocery', { count: 2 })]);
    expect(has(tree, t('mealsModule.whatChangedOnYourList'))).toBe(true);
    expect(has(tree, t('mealsModule.alreadyOnTheListItems', { count: 1 }))).toBe(true);
    expect(has(tree, 'Chickpeas')).toBe(true);
  });

  it('CONTROL-88F211793DD2 Add this week to the list is disabled with nothing planned, and a refused add is reported', async () => {
    seed({ plans: false });
    let tree: ReactNode = await mounted();
    expect(byName(tree, t('mealsModule.addThisWeekToThe'), 'button').props.disabled).toBe(true);

    resetHookSlots(h.hooks); h.rows = {};
    db.seed('meal_plans', [{ id: 'plan-mon', family_id: FAMILY, meal_id: 'meal-curry', plan_date: '2026-10-05', meal_type: 'dinner' }]);
    tree = await mounted();
    actions.addMealPlanToGroceryListAction.mockResolvedValueOnce({ ok: false, error: 'There are no meals planned' });
    await click(byName(tree, t('mealsModule.addThisWeekToThe'), 'button'));
    tree = view();
    expect(actions.addMealPlanToGroceryListAction).toHaveBeenCalledWith({ from: '2026-10-05', to: '2026-10-11', usePantry: false });
    expect(h.toasts.error).toEqual(['There are no meals planned']);
    expect(tab(tree, 'mealsModule.tab.plan').props['aria-pressed']).toBe(true);
  });

  it('CONTROL-BADEE02A3C4C CONTROL-165385E6AB62 the grocery tab has its own Add this week button and a link to the full list', async () => {
    seed();
    let tree: ReactNode = await mounted();
    await click(tab(tree, 'mealsModule.tab.groceries'));
    tree = view();
    const link = byName(tree, t('meals.openFullList'), 'a');
    expect(link.props.href).toBe('/dashboard/grocery');
    actions.addMealPlanToGroceryListAction.mockResolvedValueOnce({ ...receipt, added: 0 });
    await click(byName(tree, t('mealsModule.addThisWeekToThe'), 'button'));
    tree = view();
    expect(actions.addMealPlanToGroceryListAction).toHaveBeenCalledWith({ from: '2026-10-05', to: '2026-10-11', usePantry: false });
    expect(h.toasts.success).toEqual([t('mealsModule.nothingNewToBuyEverything')]);
    expect(h.refreshes).toContain('grocery_items');
  });

  it('CONTROL-603A80B5183E ticking a grocery item on the grocery tab checks it through the shopping action', async () => {
    seed();
    let tree: ReactNode = await mounted();
    await click(tab(tree, 'mealsModule.tab.groceries'));
    tree = view();
    const milk = () => nodes(view()).find((node) => node.props.role === 'checkbox' && !node.props['aria-label'] && text(node).includes('Milk'))!;
    expect(milk().props['aria-checked']).toBe(false);
    actions.setGroceryItemCheckedAction.mockImplementation(async (id: string, checked: boolean) => {
      await db.from('grocery_items').update({ is_checked: checked }).eq('id', id);
      return { ok: true };
    });
    await click(milk());
    expect(actions.setGroceryItemCheckedAction).toHaveBeenCalledWith('g-milk', true);
    expect(milk().props['aria-checked']).toBe(true);

    actions.setGroceryItemCheckedAction.mockResolvedValueOnce({ ok: false, error: 'Item is gone' });
    await click(milk());
    expect(h.toasts.error).toEqual(['Item is gone']);
  });

  it('CONTROL-751E14B4D0A5 CONTROL-31C3F69E74D8 the sidebar grocery list ticks an item by its name and View List opens the grocery tab', async () => {
    seed();
    let tree: ReactNode = await mounted();
    const eggs = byName(tree, 'Eggs', 'button');
    expect(eggs.props.role).toBe('checkbox');
    expect(eggs.props['aria-checked']).toBe(true);
    actions.setGroceryItemCheckedAction.mockImplementation(async (id: string, checked: boolean) => {
      await db.from('grocery_items').update({ is_checked: checked }).eq('id', id);
      return { ok: true };
    });
    await click(eggs);
    tree = view();
    expect(actions.setGroceryItemCheckedAction).toHaveBeenCalledWith('g-eggs', false);
    expect(byName(tree, 'Eggs', 'button').props['aria-checked']).toBe(false);

    await click(byName(tree, t('meals.viewList'), 'button'));
    tree = view();
    expect(tab(tree, 'mealsModule.tab.groceries').props['aria-pressed']).toBe(true);
  });
});

describe('recipes and favourites', () => {
  it('CONTROL-55D39A8410D4 View all beside Recently Cooked opens the recipes tab', async () => {
    seed();
    let tree: ReactNode = await mounted();
    expect(has(tree, t('meals.recentlyCooked'))).toBe(true);
    await click(byName(tree, t('meals.viewAll'), 'button'));
    tree = view();
    expect(tab(tree, 'mealsModule.tab.recipes').props['aria-pressed']).toBe(true);
  });

  it('CONTROL-35EDBDAA0926 CONTROL-CBE6174E2327 CONTROL-89857CD42C9C the recipe search filters the grid by name and Clear empties it', async () => {
    seed();
    let tree: ReactNode = await mounted();
    await click(tab(tree, 'mealsModule.tab.recipes'));
    tree = view();
    const search = () => nodes(view()).find((node) => node.type === 'input' && node.props.placeholder === t('meals.searchRecipes'))!;
    expect(has(tree, 'Tomato soup') && has(tree, 'Greek salad')).toBe(true);
    expect(allByName(tree, t('meals.clear'))).toHaveLength(0);

    change(search(), 'SOUP');
    tree = view();
    expect(search().props.value).toBe('SOUP');
    expect(has(tree, 'Tomato soup')).toBe(true);
    expect(has(tree, 'Greek salad')).toBe(false);

    change(search(), 'zzz');
    tree = view();
    expect(has(tree, t('mealsPlanner.noMatches'))).toBe(true);

    await click(byName(tree, t('meals.clear'), 'button'));
    tree = view();
    expect(search().props.value).toBe('');
    expect(has(tree, 'Tomato soup') && has(tree, 'Greek salad')).toBe(true);
  });

  it('CONTROL-C634A3F98E21 CONTROL-89857CD42C9C the heart on a recipe favourites it, and a write the database refuses is reported', async () => {
    seed();
    let tree: ReactNode = await mounted();
    await click(tab(tree, 'mealsModule.tab.recipes'));
    tree = view();
    const hearts = allByName(tree, t('uiText.favorite'), 'button');
    expect(hearts).toHaveLength(1);
    expect(allByName(tree, t('uiText.unfavorite'), 'button')).toHaveLength(1);
    await click(hearts[0]);
    tree = view();
    expect(db.table('family_recipes').find((row) => row.id === 'recipe-soup')!.is_favorite).toBe(true);
    expect(h.refreshes).toContain('family_recipes');
    expect(allByName(tree, t('uiText.unfavorite'), 'button')).toHaveLength(2);

    h.fault = (table, calls) => (table === 'family_recipes' && calls.includes('update') ? { code: '42501', message: 'permission denied for table family_recipes' } : null);
    await click(allByName(tree, t('uiText.unfavorite'), 'button')[0]);
    expect(h.toasts.error).toHaveLength(1);
    expect(db.table('family_recipes').every((row) => row.is_favorite === true)).toBe(true);
  });

  it('CONTROL-A40BDD43B594 the favourites tab lists only favourites and unfavouriting empties it', async () => {
    seed();
    let tree: ReactNode = await mounted();
    await click(tab(tree, 'mealsModule.tab.favorites'));
    tree = view();
    expect(has(tree, 'Greek salad')).toBe(true);
    expect(has(tree, 'Tomato soup')).toBe(false);
    await click(byName(tree, t('uiText.unfavorite'), 'button'));
    tree = view();
    expect(db.table('family_recipes').find((row) => row.id === 'recipe-salad')!.is_favorite).toBe(false);
    expect(has(tree, t('meals.noFavoritesYet'))).toBe(true);
  });
});

describe('the sidebar', () => {
  it('CONTROL-12CE3EB2656A CONTROL-F6CC8087FC8B CONTROL-5942F1D8FAD8 the dinner card links to the recipe and its arrows step through the week’s dinners', async () => {
    seed();
    let tree: ReactNode = await mounted();
    expect(has(tree, t('mealsPlanner.progress', { count: 2 }))).toBe(true);
    const link = byName(tree, t('meals.viewRecipe'), 'a');
    expect(link.props).toMatchObject({ href: 'https://recipes.invalid/curry', target: '_blank', rel: 'noreferrer' });
    expect(has(tree, dayLabel('2026-10-05'))).toBe(true);

    await click(byName(tree, t('meals.nextDinner'), 'button'));
    tree = view();
    // Pesto pasta has no recipe link, so the card offers none.
    expect(allByName(tree, t('meals.viewRecipe'), 'a')).toHaveLength(0);
    expect(nodes(tree).some((node) => node.type === 'p' && text(node) === 'Pesto pasta')).toBe(true);

    await click(byName(tree, t('meals.nextDinner'), 'button'));
    tree = view();
    expect(byName(tree, t('meals.viewRecipe'), 'a').props.href).toBe('https://recipes.invalid/curry');

    await click(byName(tree, t('meals.previousDinner'), 'button'));
    tree = view();
    expect(nodes(tree).some((node) => node.type === 'p' && text(node) === 'Pesto pasta')).toBe(true);
  });

  it('CONTROL-1AB3AF7D0783 CONTROL-4A9D524844BE the family vote card shows the options and a pick records the member’s ballot', async () => {
    seed();
    db.seed('meal_votes', [{ id: 'vote-1', family_id: FAMILY, title: 'What’s for Friday?', status: 'open', meal_date: null, meal_type: 'dinner', deadline: null, allow_maybe: true, winner_option_id: null, created_by: null }]);
    db.seed('meal_vote_options', [
      { id: 'opt-tacos', vote_id: 'vote-1', family_id: FAMILY, recipe_id: null, label: 'Tacos', photo_url: null },
      { id: 'opt-pizza', vote_id: 'vote-1', family_id: FAMILY, recipe_id: null, label: 'Pizza', photo_url: null },
    ]);
    let tree: ReactNode = await mounted();
    expect(has(tree, t('meals.familyVote'))).toBe(true);
    expect(has(tree, 'What’s for Friday?')).toBe(true);
    const pizza = buttonWithText(tree, 'Pizza');
    expect(pizza.props.disabled).toBe(false);
    await click(pizza);
    tree = view();
    expect(db.table('meal_vote_ballots')).toEqual([expect.objectContaining({ vote_id: 'vote-1', option_id: 'opt-pizza', member_id: 'member-1', choice: 'yes' })]);
    expect(h.toasts.success).toEqual([t('mealsModule.voteRecorded')]);
    expect(text(buttonWithText(tree, 'Pizza'))).toContain('1');
  });

  it('CONTROL-7D3C24AFA88E CONTROL-AA230502887C Analyze week asks for the week’s nutrition and Re-analyze asks for a fresh one', async () => {
    seed();
    let tree: ReactNode = await mounted();
    const analyze = byName(tree, new RegExp(t('meals.analyzeWeek')), 'button');
    expect(analyze.props.disabled).toBe(false);
    fetchMock.mockImplementation(async () => json({
      nutrition: { calories: 2100, protein_g: 80, carbs_g: 250, fat_g: 70, fiber_g: 30, sugar_g: 40, sodium_mg: 2000, summary: 'A balanced week.' }, cached: false,
    }));
    await click(analyze);
    tree = view();
    expect(fetchMock).toHaveBeenCalledWith('/api/ai/meals/nutrition', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({ subjectType: 'week', subjectId: '2026-10-05', refresh: false });
    expect(has(tree, 'A balanced week.')).toBe(true);

    await click(byName(tree, 'Re-analyze', 'button'));
    expect(JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body))).toEqual({ subjectType: 'week', subjectId: '2026-10-05', refresh: true });
  });

  it('CONTROL-7D3C24AFA88E Analyze week is disabled with nothing planned, and a failed analysis is reported', async () => {
    seed({ plans: false });
    let tree: ReactNode = await mounted();
    expect(byName(tree, new RegExp(t('meals.analyzeWeek')), 'button').props.disabled).toBe(true);

    resetHookSlots(h.hooks); h.rows = {};
    db.seed('meal_plans', [{ id: 'plan-mon', family_id: FAMILY, meal_id: 'meal-curry', plan_date: '2026-10-05', meal_type: 'dinner' }]);
    tree = await mounted();
    fetchMock.mockResolvedValueOnce(json({ error: 'Nutrition is unavailable' }, 500));
    await click(byName(tree, new RegExp(t('meals.analyzeWeek')), 'button'));
    tree = view();
    expect(h.toasts.error).toEqual(['Nutrition is unavailable']);
    expect(byName(tree, new RegExp(t('meals.analyzeWeek')), 'button').props.disabled).toBe(false);
  });
});
