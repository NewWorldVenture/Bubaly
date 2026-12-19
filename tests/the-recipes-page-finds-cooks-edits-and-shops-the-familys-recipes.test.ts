// components/modules/recipes-module.tsx — the family cookbook. It lists the
// family's recipes (search, tabs, a category filter), opens one in a detail
// dialog (favourite, edit, delete, scale servings, add to the grocery list, AI
// remix, mark as made), asks "what can we make tonight?", and adds or edits a
// recipe in a form.
//
// The real RecipesModule and its real RecipeFormModal, driven with
// tests/helpers/module-harness.tsx against an in-memory database. Mocked only at
// module boundaries: the grocery server action, `fetch` (the two AI routes) and
// the browser's `confirm`.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import {
  allByName, byName, change, click, form, nodes, render, settle, submit, text, type Node,
} from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const grocery = vi.hoisted(() => ({ add: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/badge', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The shared stub drops ErrorState's `onRetry`; this one keeps it as the retry
// button the real ErrorState renders, so the retry can be pressed.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) =>
      el('div', { role: 'alert' }, message, el('button', { type: 'button', onClick: onRetry }, 'Try again')),
  };
});
vi.mock('@/app/(app)/dashboard/grocery/actions', () => ({ addGroceryItemsAction: grocery.add }));

const { RecipesModule } = await import('@/components/modules/recipes-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;

const RECIPE_DEFAULTS = {
  description: null, cuisine: null, prep_time_mins: null, cook_time_mins: null, notes: null, photo_url: null,
  source_url: null, tags: [], allergy_flags: [], is_favorite: false, times_made: 0, last_made_at: null,
  ai_generated: false, difficulty: 'medium', category: 'dinner', servings: 4, ingredients: [], instructions: [],
};

const PASTA = {
  id: 'r-pasta', family_id: FAMILY, name: 'Spaghetti', description: 'Grandma style', category: 'dinner',
  cuisine: 'Italian', servings: 4, prep_time_mins: 10, cook_time_mins: 20, difficulty: 'easy',
  ingredients: [{ name: 'spaghetti', quantity: '2', unit: 'cups' }, { name: 'salt', quantity: 'to taste', unit: '' }],
  instructions: [{ step: 1, text: 'Boil the water' }], notes: 'Salt the water', tags: ['weeknight'],
  allergy_flags: ['Vegetarian'], is_favorite: false, times_made: 2, last_made_at: '2026-12-01T18:00:00Z',
  source_url: 'https://example.com/pasta', photo_url: null, ai_generated: false,
};
const PANCAKES = {
  id: 'r-pancakes', family_id: FAMILY, name: 'Pancakes', description: null, category: 'breakfast', cuisine: 'American',
  servings: 2, difficulty: 'easy', ingredients: [{ name: 'flour', quantity: '1', unit: 'cup' }], instructions: [],
  is_favorite: true, times_made: 0, last_made_at: null,
};
const CURRY = {
  id: 'r-curry', family_id: FAMILY, name: 'Green Curry', description: 'Weeknight curry', category: 'dinner',
  cuisine: 'Thai', servings: 4, difficulty: 'medium', ingredients: [], instructions: [],
  is_favorite: false, times_made: 1, last_made_at: '2026-12-10T18:00:00Z',
};

let db: ReturnType<typeof createInMemorySupabase>;
const fetchMock = vi.fn();
const confirmMock = vi.fn();
const row = (id: string) => db.table('family_recipes').find((r) => r.id === id);

function seed(...recipes: Record<string, unknown>[]) {
  db.seed('family_recipes', recipes);
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { family_recipes: RECIPE_DEFAULTS } });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  grocery.add.mockReset().mockResolvedValue({ ok: true, added: 2, skipped: [] });
  fetchMock.mockReset();
  confirmMock.mockReset().mockReturnValue(true);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('confirm', confirmMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// ── reading the screen ───────────────────────────────────────────────────────

const screen = (): ReactNode => render(h.hooks, createElement(RecipesModule));
const cards = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'div' && n.props.role === 'presentation');
const cardNames = (tree: ReactNode) => cards(tree).map((card) => text(nodes(card).find((n) => n.type === 'h3')));
const card = (tree: ReactNode, name: string) => {
  const found = cards(tree).find((c) => nodes(c).some((n) => n.type === 'h3' && text(n) === name));
  if (!found) throw new Error(`no card for ${name}`);
  return found;
};
const dialogs = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'dialog');
const dialog = (tree: ReactNode, label: string) => {
  const found = dialogs(tree).find((d) => d.props['aria-label'] === label);
  if (!found) throw new Error(`no dialog ${label}`);
  return found;
};
/** The detail dialog: the one that heads itself with the recipe's name. */
const detail = (tree: ReactNode) => dialogs(tree).find((d) => nodes(d).some((n) => n.type === 'h2')) ?? null;
const byPlaceholder = (tree: ReactNode, placeholder: string, type = 'input') => {
  const found = nodes(tree).filter((n) => n.type === type && n.props.placeholder === placeholder);
  if (!found.length) throw new Error(`no ${type} with placeholder ${placeholder}`);
  return found;
};
const tab = (tree: ReactNode, label: string) => byName(tree, label, 'button');
const categoryFilter = (tree: ReactNode) => nodes(tree).find((n) => n.type === 'select' && n.props['aria-label'] === t('recipes.category'))!;
const servingsShown = (d: Node) => {
  const minus = byName(d, '−', 'button');
  const row = nodes(d).find((n) => n.type === 'div' && (n.props.children as unknown[] | undefined)?.includes?.(minus));
  return text(nodes(row).find((n) => n.type === 'span'));
};
const ingredientLines = (d: Node) => nodes(d)
  .filter((n) => n.type === 'div' && String(n.props.className).includes('bg-elevated/40'))
  .map((n) => nodes(n).filter((c) => c.type === 'span' && text(c)).map((c) => text(c).trim()).join(' '));

async function openDetail(name: string) {
  await click(card(screen(), name));
  const d = detail(screen());
  expect(d, `the ${name} detail dialog is open`).not.toBeNull();
  return d!;
}
const press = async (label: string | RegExp, within?: Node) => click(byName(within ?? screen(), label, 'button'));

/**
 * The database refusing one table's calls. `h.fault` answers only an awaited
 * builder, and these reads and the list insert end in `.maybeSingle()` /
 * `.single()`, so the refusal is a builder whose terminal answers the error.
 */
function refuse(table: string, error: { message: string; code?: string }, when: (calls: string[]) => boolean = () => true) {
  const realFrom = db.from.bind(db);
  db.from = ((name: string) => {
    const real = realFrom(name);
    if (name !== table) return real;
    const calls: string[] = [];
    const answer = () => (when(calls) ? Promise.resolve({ data: null, error, count: null }) : undefined);
    const proxy: object = new Proxy(real, {
      get(target, property) {
        const value = Reflect.get(target, property);
        if (property === 'then') {
          const refused = answer();
          return refused ? refused.then.bind(refused) : (value as () => unknown).bind(target);
        }
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          calls.push(String(property));
          if (property === 'single' || property === 'maybeSingle') return answer() ?? Reflect.apply(value, target, args);
          const out = Reflect.apply(value, target, args);
          return out === target ? proxy : out;
        };
      },
    });
    return proxy;
  }) as typeof db.from;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const reply = (ok: boolean, body: unknown) => ({ ok, json: async () => body });

// ── the list ─────────────────────────────────────────────────────────────────

describe('the recipe list', () => {
  it('CONTROL-3A7E2D9BAB80 a failed read shows the load error, and its retry reads the recipes again', async () => {
    seed(PASTA);
    h.readErrors.family_recipes = 'canceling statement due to statement timeout';
    let tree = screen();
    const alert = nodes(tree).find((n) => n.props.role === 'alert')!;
    expect(text(alert)).toContain(t('recipesModule.couldNotLoadFamilyRecipes'));
    expect(cards(tree)).toHaveLength(0);

    await click(byName(alert, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['family_recipes']);
    tree = screen();
    expect(nodes(tree).some((n) => n.props.role === 'alert')).toBe(false);
    expect(cardNames(tree)).toEqual(['Spaghetti']);
  });

  it('CONTROL-C6B72D6F4C09 the search box narrows the list by name, description, cuisine or tag', () => {
    seed(PASTA, PANCAKES, CURRY);
    const search = () => byPlaceholder(screen(), t('recipes.searchRecipes'))[0];
    expect(search().props.inputMode).toBe('search');

    change(search(), 'thai');
    expect(cardNames(screen())).toEqual(['Green Curry']);
    change(search(), 'GRANDMA');
    expect(cardNames(screen())).toEqual(['Spaghetti']);
    // A tag, and a description, both match "weeknight".
    change(search(), 'weeknight');
    expect(cardNames(screen())).toEqual(['Spaghetti', 'Green Curry']);
    change(search(), 'lasagne');
    const tree = screen();
    expect(cards(tree)).toHaveLength(0);
    expect(text(tree)).toContain(t('dashboardRecipesDiscoverDiscoverClient.noRecipesFoundTryAnotherSearch'));
    // A search that matched nothing is not "you have no recipes": no first-recipe button.
    expect(allByName(tree, new RegExp(t('recipes.addFirstRecipe')), 'button')).toHaveLength(0);
  });

  it('CONTROL-D7B40D873503 the named Clear search button empties the search and brings every recipe back', async () => {
    seed(PASTA, PANCAKES, CURRY);
    expect(allByName(screen(), t('a11y.clearSearch'), 'button')).toHaveLength(0);
    change(byPlaceholder(screen(), t('recipes.searchRecipes'))[0], 'thai');
    expect(cardNames(screen())).toEqual(['Green Curry']);

    await press(t('a11y.clearSearch'));

    const tree = screen();
    expect(byPlaceholder(tree, t('recipes.searchRecipes'))[0].props.value).toBe('');
    expect(cardNames(tree)).toEqual(['Spaghetti', 'Pancakes', 'Green Curry']);
    expect(allByName(tree, t('a11y.clearSearch'), 'button')).toHaveLength(0);
  });

  it('CONTROL-62EBF681785D the Tonight? button opens the what-can-we-make-tonight dialog', async () => {
    seed(PASTA);
    expect(dialogs(screen())).toHaveLength(0);
    await press('Tonight?');
    const d = dialog(screen(), t('recipes.whatCanWeMakeTonight'));
    expect(text(d)).toContain(t('recipes.weAposLlPickFromYour'));
    expect(byName(d, 'Suggest dinner', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-E84B387FEA0B the Vote link goes to the meal vote page', () => {
    seed(PASTA);
    const link = byName(screen(), t('recipes.vote'), 'a');
    expect(link.props.href).toBe('/dashboard/recipes/vote');
    expect(existsSync('app/(app)/dashboard/recipes/vote/page.tsx')).toBe(true);
  });

  it('CONTROL-7C4C86D67BF0 the Discover link goes to the recipe discovery page', () => {
    seed(PASTA);
    const link = byName(screen(), t('recipes.discover'), 'a');
    expect(link.props.href).toBe('/dashboard/recipes/discover');
    expect(existsSync('app/(app)/dashboard/recipes/discover/page.tsx')).toBe(true);
  });

  it('CONTROL-0F5026952AEF the Add Recipe button opens an empty new-recipe form', async () => {
    seed(PASTA);
    await press(t('recipes.addRecipe'));
    const d = dialog(screen(), t('dialogTitle.newRecipe'));
    const name = nodes(d).find((n) => n.props.name === 'name')!;
    expect(name.props.defaultValue).toBe('');
    expect(byName(d, 'Add Recipe', 'button').props.type).toBe('submit');
  });

  it('CONTROL-C4FAEAD2732D the tabs show all recipes, only favourites, or the recently made newest first', async () => {
    seed(PASTA, PANCAKES, CURRY);
    expect(String(tab(screen(), 'All Recipes').props.className)).toContain('tab-item-active');

    await press('⭐ Favorites');
    let tree = screen();
    expect(cardNames(tree)).toEqual(['Pancakes']);
    expect(String(tab(tree, '⭐ Favorites').props.className)).toContain('tab-item-active');
    expect(String(tab(tree, 'All Recipes').props.className)).toContain('tab-item-inactive');

    await press('🍳 Recently Made');
    tree = screen();
    // Never-made pancakes drop out; curry (Dec 10) before pasta (Dec 1).
    expect(cardNames(tree)).toEqual(['Green Curry', 'Spaghetti']);

    await press('All Recipes');
    expect(cardNames(screen())).toEqual(['Spaghetti', 'Pancakes', 'Green Curry']);
  });

  it('CONTROL-D02C2FE8DE42 the named category filter shows only the chosen category', () => {
    seed(PASTA, PANCAKES, CURRY);
    const select = categoryFilter(screen());
    expect(select.props.value).toBe('all');
    const options = nodes(select).filter((n) => n.type === 'option');
    expect(options.map((o) => o.props.value)).toEqual(['all', 'breakfast', 'lunch', 'dinner', 'snack', 'dessert', 'drink', 'side', 'appetizer', 'other']);
    expect(text(options[1])).toBe(`🥞 ${t('recipesModule.category.breakfast')}`);

    change(select, 'breakfast');
    expect(cardNames(screen())).toEqual(['Pancakes']);
    change(categoryFilter(screen()), 'dinner');
    expect(cardNames(screen())).toEqual(['Spaghetti', 'Green Curry']);
    change(categoryFilter(screen()), 'dessert');
    expect(cards(screen())).toHaveLength(0);
    change(categoryFilter(screen()), 'all');
    expect(cardNames(screen())).toHaveLength(3);
  });

  it('CONTROL-43BAF8529275 a family with no recipes is offered Add First Recipe, which opens the new-recipe form', async () => {
    const tree = screen();
    expect(text(tree)).toContain(t('recipes.noRecipesYet'));
    expect(text(tree)).toContain(t('recipesModule.addYourFamilySFavorite'));

    await press(new RegExp(`${t('recipes.addFirstRecipe')}$`));
    expect(dialog(screen(), t('dialogTitle.newRecipe'))).toBeTruthy();
  });

  it('CONTROL-B3616AAE845A clicking a recipe card, or its title button, opens that recipe', async () => {
    seed(PASTA, PANCAKES);
    const d = await openDetail('Spaghetti');
    expect(text(nodes(d).find((n) => n.type === 'h2'))).toBe('Spaghetti');
    expect(text(d)).toContain('Grandma style');

    // The keyboard path: the title button inside the card.
    resetHookSlots(h.hooks);
    const titleButton = nodes(card(screen(), 'Pancakes')).find((n) => n.type === 'button' && n.props.type === 'button')!;
    await click(titleButton);
    expect(text(nodes(detail(screen())!).find((n) => n.type === 'h2'))).toBe('Pancakes');
  });

  it('CONTROL-6D870B5EBC5F the card heart is a named toggle that saves the favourite without opening the recipe', async () => {
    seed(PASTA);
    const heart = byName(card(screen(), 'Spaghetti'), t('iconAction.favorite'), 'button');
    expect(heart.props['aria-pressed']).toBe(false);

    await click(heart);

    expect(row('r-pasta')!.is_favorite).toBe(true);
    expect(h.refreshes).toEqual(['family_recipes']);
    const tree = screen();
    expect(detail(tree)).toBeNull();
    expect(byName(card(tree, 'Spaghetti'), t('iconAction.favorite'), 'button').props['aria-pressed']).toBe(true);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-6D870B5EBC5F a refused favourite says so and changes nothing', async () => {
    seed(PASTA);
    h.fault = (table, calls) => (table === 'family_recipes' && calls.includes('update')
      ? { message: 'new row violates row-level security policy', code: '42501' } : null);
    await click(byName(card(screen(), 'Spaghetti'), t('iconAction.favorite'), 'button'));
    expect(h.toasts.error).toEqual([describeDbError({ code: '42501', message: 'new row violates row-level security policy' })]);
    expect(row('r-pasta')!.is_favorite).toBe(false);
    expect(h.refreshes).toEqual([]);
  });
});

// ── the detail dialog ────────────────────────────────────────────────────────

describe('the recipe detail dialog', () => {
  it('CONTROL-E6BA1B93603C closing the detail dialog closes it and forgets the servings it was scaled to', async () => {
    seed(PASTA);
    let d = await openDetail('Spaghetti');
    await press('+', d);
    expect(servingsShown(detail(screen())!)).toBe('5');

    (detail(screen())!.props.onClose as () => void)();
    expect(detail(screen())).toBeNull();

    d = await openDetail('Spaghetti');
    expect(servingsShown(d)).toBe('4');
  });

  it('CONTROL-D4083E75C000 the dialog heart is a named toggle that saves the recipe as a favourite', async () => {
    seed(PASTA);
    const d = await openDetail('Spaghetti');
    const heart = byName(d, t('iconAction.favorite'), 'button');
    expect(heart.props['aria-pressed']).toBe(false);

    await click(heart);

    expect(row('r-pasta')!.is_favorite).toBe(true);
    expect(h.refreshes).toEqual(['family_recipes']);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-CFDE0EF2FB0C the named Edit button swaps the detail dialog for the recipe filled into the edit form', async () => {
    seed(PASTA);
    const d = await openDetail('Spaghetti');
    await press(t('a11y.edit'), d);

    const tree = screen();
    expect(detail(tree)).toBeNull();
    const edit = dialog(tree, t('dialogTitle.editRecipe'));
    const field = (name: string) => nodes(edit).find((n) => n.props.name === name)!;
    expect(field('name').props.defaultValue).toBe('Spaghetti');
    expect(field('description').props.defaultValue).toBe('Grandma style');
    expect(field('category').props.defaultValue).toBe('dinner');
    expect(field('difficulty').props.defaultValue).toBe('easy');
    expect(field('servings').props.defaultValue).toBe(4);
    expect(field('source_url').props.defaultValue).toBe('https://example.com/pasta');
    expect(byName(edit, 'Save Recipe', 'button').props.type).toBe('submit');
  });

  it('CONTROL-CFFEC35313B1 the named Delete button asks first, then deletes the recipe and closes the dialog', async () => {
    seed(PASTA, CURRY);
    const d = await openDetail('Spaghetti');

    confirmMock.mockReturnValueOnce(false);
    await press(t('a11y.delete'), d);
    expect(confirmMock).toHaveBeenCalledWith(t('recipesModule.deleteThisRecipe'));
    expect(row('r-pasta')).toBeDefined();
    expect(detail(screen())).not.toBeNull();

    await press(t('a11y.delete'), detail(screen())!);
    expect(row('r-pasta')).toBeUndefined();
    const tree = screen();
    expect(detail(tree)).toBeNull();
    expect(cardNames(tree)).toEqual(['Green Curry']);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-CFFEC35313B1 a delete that removed nothing says the change was not saved and keeps the dialog open', async () => {
    seed(PASTA);
    const d = await openDetail('Spaghetti');
    // Someone else deleted it (or RLS hid it) after this screen read it.
    db.replace('family_recipes', []);
    await press(t('a11y.delete'), d);
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(detail(screen())).not.toBeNull();
  });

  it('CONTROL-2CCCA180B5CA the minus button lowers the servings and scales the ingredients, never below one', async () => {
    seed(PASTA);
    const d = await openDetail('Spaghetti');
    expect(servingsShown(d)).toBe('4');
    expect(ingredientLines(d)).toEqual(['2 cups spaghetti', 'to taste salt']);

    await press('−', d);
    let now = detail(screen())!;
    expect(servingsShown(now)).toBe('3');
    expect(ingredientLines(now)).toEqual(['1.5 cups spaghetti', 'to taste salt']);

    await press('−', now);
    await press('−', detail(screen())!);
    await press('−', detail(screen())!);
    now = detail(screen())!;
    expect(servingsShown(now)).toBe('1');
    expect(ingredientLines(now)[0]).toBe('0.5 cups spaghetti');
  });

  it('CONTROL-615391F72BC8 the plus button raises the servings and scales the ingredients', async () => {
    seed(PASTA);
    const d = await openDetail('Spaghetti');
    await press('+', d);
    await press('+', detail(screen())!);
    const now = detail(screen())!;
    expect(servingsShown(now)).toBe('6');
    expect(ingredientLines(now)).toEqual(['3 cups spaghetti', 'to taste salt']);
  });

  it('CONTROL-FF8329575011 Add to Grocery List sends the scaled ingredients to the family list', async () => {
    seed(PASTA);
    db.seed('grocery_lists', [{ id: 'list-1', family_id: FAMILY, name: 'Groceries', is_archived: false, archived_at: null, created_at: '2026-01-01T00:00:00Z' }]);
    const d = await openDetail('Spaghetti');
    await press('+', d);
    await press('+', detail(screen())!);

    await press(t('recipes.addToGroceryList'), detail(screen())!);

    expect(grocery.add).toHaveBeenCalledTimes(1);
    expect(grocery.add).toHaveBeenCalledWith({
      listId: 'list-1',
      items: [
        { name: 'spaghetti', quantity: '3 cups', category: 'Pantry' },
        { name: 'salt', quantity: 'to taste', category: 'Pantry' },
      ],
    });
    expect(h.toasts.success).toEqual(['Added 2 items to your grocery list']);
    expect(db.table('grocery_lists')).toHaveLength(1);
  });

  it('CONTROL-FF8329575011 Add to Grocery List warns when every ingredient was already on the list, and shows a refusal', async () => {
    seed(PASTA);
    db.seed('grocery_lists', [{ id: 'list-1', family_id: FAMILY, name: 'Groceries', is_archived: false, archived_at: null, created_at: '2026-01-01T00:00:00Z' }]);
    const d = await openDetail('Spaghetti');
    grocery.add.mockResolvedValueOnce({ ok: true, added: 0, skipped: ['spaghetti', 'salt'] });
    await press(t('recipes.addToGroceryList'), d);
    expect(h.toasts.error).toEqual(['All 2 items were already on your list']);

    grocery.add.mockResolvedValueOnce({ ok: false, error: 'Only adults can add to this list' });
    await press(t('recipes.addToGroceryList'), detail(screen())!);
    expect(h.toasts.error.at(-1)).toBe('Only adults can add to this list');
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-FF8329575011 Add to Grocery List does not offer to create a list when it could not read the lists', async () => {
    seed(PASTA);
    db.seed('grocery_lists', [{ id: 'list-1', family_id: FAMILY, name: 'Groceries', is_archived: false, archived_at: null, created_at: '2026-01-01T00:00:00Z' }]);
    refuse('grocery_lists', { message: 'canceling statement due to statement timeout' });
    const d = await openDetail('Spaghetti');
    await press(t('recipes.addToGroceryList'), d);
    expect(h.toasts.error).toEqual([t('recipes.couldNotCheckYourGrocery')]);
    expect(grocery.add).not.toHaveBeenCalled();
    expect(dialogs(screen()).some((x) => x.props['aria-label'] === t('recipes.createAGroceryList'))).toBe(false);
  });

  it('CONTROL-8130EBF7A6B6 each AI remix button saves a variant, closes the dialog and re-reads the list', async () => {
    seed(PASTA);
    const d = await openDetail('Spaghetti');
    const remixes = nodes(d).filter((n) => n.type === 'button' && String(n.props.className).includes('rounded-full border border-border bg-surface'));
    expect(remixes.map((b) => text(b))).toEqual([
      'Make it healthier', 'Make it cheaper', 'Higher protein', 'Lower sodium', 'Kid-friendly',
      'Gluten-free', 'Dairy-free', 'Vegetarian', 'Vegan', 'Liver-friendly',
    ]);

    const answer = deferred<ReturnType<typeof reply>>();
    fetchMock.mockReturnValueOnce(answer.promise);
    const running = (byName(d, 'Higher protein', 'button').props.onClick as () => Promise<void>)();

    // While it works: that button says so and every remix button is disabled.
    const busy = detail(screen())!;
    expect(text(busy)).toContain(t('recipesModule.working'));
    const busyButtons = nodes(busy).filter((n) => n.type === 'button' && String(n.props.className).includes('rounded-full border border-border bg-surface'));
    expect(busyButtons.every((b) => b.props.disabled === true)).toBe(true);

    answer.resolve(reply(true, { id: 'r-variant' }));
    await running;
    await settle();

    expect(fetchMock).toHaveBeenCalledWith('/api/recipes/transform', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ recipeId: 'r-pasta', actionId: 'higher_protein' });
    expect(h.toasts.success).toEqual([t('recipesModule.aiVariantSavedToYour')]);
    expect(h.refreshes).toEqual(['family_recipes']);
    expect(detail(screen())).toBeNull();
  });

  it('CONTROL-8130EBF7A6B6 a refused AI remix shows the reason, keeps the dialog open and frees the buttons', async () => {
    seed(PASTA);
    const d = await openDetail('Spaghetti');
    fetchMock.mockResolvedValueOnce(reply(false, { error: 'You have used today\'s AI remixes' }));
    await press('Vegan', d);
    expect(h.toasts.error).toEqual(['You have used today\'s AI remixes']);
    expect(h.toasts.success).toEqual([]);
    const still = detail(screen())!;
    expect(byName(still, 'Vegan', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-712F7C79BCBA CONTROL-AEE115ADC5A8 View original opens the recipe source in a new tab, and only a web address', async () => {
    seed(PASTA, { ...CURRY, source_url: 'javascript:alert(1)' });
    const d = await openDetail('Spaghetti');
    const link = byName(d, t('recipes.viewOriginal'), 'a');
    expect(link.props.href).toBe('https://example.com/pasta');
    expect(link.props.target).toBe('_blank');
    expect(link.props.rel).toBe('noreferrer');

    (detail(screen())!.props.onClose as () => void)();
    const curry = await openDetail('Green Curry');
    expect(byName(curry, t('recipes.viewOriginal'), 'a').props.href).toBeUndefined();
  });

  it('CONTROL-9A162F80500F Made it today adds one cook to the live count and says so', async () => {
    seed(PASTA);
    const d = await openDetail('Spaghetti');
    // Another member cooked it after this screen read 2.
    row('r-pasta')!.times_made = 5;

    await press(t('recipes.madeItToday'), d);

    expect(row('r-pasta')!.times_made).toBe(6);
    expect(typeof row('r-pasta')!.last_made_at).toBe('string');
    expect(row('r-pasta')!.last_made_at).not.toBe(PASTA.last_made_at);
    expect(h.toasts.success).toEqual([t('recipesModule.markedAsMadeToday')]);
    expect(text(card(screen(), 'Spaghetti'))).toContain(`6${t('recipes.made')}`);
  });

  it('CONTROL-9A162F80500F a refused Made it today shows the error and counts nothing', async () => {
    seed(PASTA);
    h.fault = (table, calls) => (table === 'family_recipes' && calls.includes('update')
      ? { message: 'new row violates row-level security policy', code: '42501' } : null);
    const d = await openDetail('Spaghetti');
    await press(t('recipes.madeItToday'), d);
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.success).toEqual([]);
    expect(row('r-pasta')!.times_made).toBe(2);
  });
});

// ── creating a grocery list inline ───────────────────────────────────────────

async function openGroceryPrompt() {
  seed(PASTA);
  const d = await openDetail('Spaghetti');
  await press(t('recipes.addToGroceryList'), d);
  return dialog(screen(), t('recipes.createAGroceryList'));
}
const listNameInput = (tree: ReactNode) => byPlaceholder(dialog(tree, t('recipes.createAGroceryList')), t('recipes.groceries'))[0];
const createButton = (tree: ReactNode) => byName(dialog(tree, t('recipes.createAGroceryList')), t('recipes.createAmpAdd'), 'button');

describe('the create-a-grocery-list prompt', () => {
  it('CONTROL-34D2CCCA6D38 a family with no list is asked to name one, and closing the prompt creates nothing', async () => {
    const prompt = await openGroceryPrompt();
    expect(text(prompt)).toContain('Spaghetti');
    expect(grocery.add).not.toHaveBeenCalled();

    (prompt.props.onClose as () => void)();
    expect(dialogs(screen()).some((x) => x.props['aria-label'] === t('recipes.createAGroceryList'))).toBe(false);
    expect(db.table('grocery_lists')).toHaveLength(0);
  });

  it('CONTROL-59D5A8943D3F submitting the prompt creates the list and adds the ingredients to it', async () => {
    await openGroceryPrompt();
    await submit(form(screen()));

    expect(db.table('grocery_lists')).toHaveLength(1);
    const created = db.table('grocery_lists')[0];
    expect(created).toMatchObject({ family_id: FAMILY, name: 'Groceries', created_by: h.app.userId });
    expect(grocery.add).toHaveBeenCalledWith({
      listId: created.id,
      items: [
        { name: 'spaghetti', quantity: '2 cups', category: 'Pantry' },
        { name: 'salt', quantity: 'to taste', category: 'Pantry' },
      ],
    });
    expect(h.toasts.success).toEqual(['Added 2 items to your grocery list']);
    expect(dialogs(screen()).some((x) => x.props['aria-label'] === t('recipes.createAGroceryList'))).toBe(false);
  });

  it('CONTROL-59D5A8943D3F a list that could not be created says so and adds nothing', async () => {
    await openGroceryPrompt();
    refuse('grocery_lists', { message: 'new row violates row-level security policy', code: '42501' }, (calls) => calls.includes('insert'));
    await submit(form(screen()));
    expect(h.toasts.error).toEqual([describeDbError({ code: '42501', message: 'new row violates row-level security policy' })]);
    expect(grocery.add).not.toHaveBeenCalled();
    expect(createButton(screen()).props.disabled).toBe(false);
  });

  it('CONTROL-E5E983178F3E the list name field names the new list', async () => {
    await openGroceryPrompt();
    expect(listNameInput(screen()).props.value).toBe('Groceries');
    change(listNameInput(screen()), 'Weekly shop');
    expect(listNameInput(screen()).props.value).toBe('Weekly shop');
    await submit(form(screen()));
    expect(db.table('grocery_lists').map((l) => l.name)).toEqual(['Weekly shop']);
  });

  it('CONTROL-6AD69EA85D70 Cancel closes the prompt without creating a list', async () => {
    await openGroceryPrompt();
    await press(t('recipes.cancel'), dialog(screen(), t('recipes.createAGroceryList')));
    expect(dialogs(screen()).some((x) => x.props['aria-label'] === t('recipes.createAGroceryList'))).toBe(false);
    expect(db.table('grocery_lists')).toHaveLength(0);
    expect(grocery.add).not.toHaveBeenCalled();
  });

  it('CONTROL-453EB2B68DAF Create & add is a submit button, disabled for a blank name and busy while it adds', async () => {
    await openGroceryPrompt();
    expect(createButton(screen()).props.type).toBe('submit');
    change(listNameInput(screen()), '   ');
    expect(createButton(screen()).props.disabled).toBe(true);
    change(listNameInput(screen()), 'Groceries');
    expect(createButton(screen()).props.disabled).toBe(false);

    const added = deferred<{ ok: true; added: number; skipped: string[] }>();
    grocery.add.mockReturnValueOnce(added.promise);
    const running = (form(screen()).props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
    await settle();
    expect(createButton(screen()).props['data-loading']).toBe(true);
    expect(createButton(screen()).props.disabled).toBe(true);

    added.resolve({ ok: true, added: 2, skipped: [] });
    await running;
    await settle();
    expect(dialogs(screen()).some((x) => x.props['aria-label'] === t('recipes.createAGroceryList'))).toBe(false);
  });
});

// ── what can we make tonight ─────────────────────────────────────────────────

async function openTonight() {
  seed(PASTA, PANCAKES, CURRY);
  await press('Tonight?');
  return dialog(screen(), t('recipes.whatCanWeMakeTonight'));
}
const tonight = () => dialog(screen(), t('recipes.whatCanWeMakeTonight'));

describe('the what-can-we-make-tonight dialog', () => {
  it('CONTROL-6F05CEC91994 closing the tonight dialog closes it', async () => {
    const d = await openTonight();
    (d.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-2DDB25E1C5EE the tonight field sends what the family has to the suggester', async () => {
    await openTonight();
    const field = () => byPlaceholder(tonight(), t('recipes.eGWeHaveChickenRice'))[0];
    change(field(), 'we have chicken, no dairy');
    expect(field().props.value).toBe('we have chicken, no dairy');
    fetchMock.mockResolvedValueOnce(reply(true, { picks: [] }));
    await press('Suggest dinner', tonight());
    expect(fetchMock).toHaveBeenCalledWith('/api/recipes/suggest', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ constraint: 'we have chicken, no dairy' });
  });

  it('CONTROL-FD90C09E5634 Suggest dinner is busy while it thinks, then lists the picks with their reasons', async () => {
    await openTonight();
    const answer = deferred<ReturnType<typeof reply>>();
    fetchMock.mockReturnValueOnce(answer.promise);
    const running = (byName(tonight(), 'Suggest dinner', 'button').props.onClick as () => Promise<void>)();

    const busy = byName(tonight(), 'Thinking…', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);

    answer.resolve(reply(true, { picks: [{ id: 'r-curry', name: 'Green Curry', cuisine: 'Thai', reason: 'Uses the chicken' }] }));
    await running;
    await settle();

    const d = tonight();
    expect(byName(d, 'Suggest dinner', 'button').props.disabled).toBe(false);
    expect(text(d)).toContain('Green Curry');
    expect(text(d)).toContain('Uses the chicken');
  });

  it('CONTROL-FD90C09E5634 Suggest dinner says when nothing matches, and shows a failure', async () => {
    await openTonight();
    fetchMock.mockResolvedValueOnce(reply(true, { picks: [] }));
    await press('Suggest dinner', tonight());
    expect(text(tonight())).toContain(t('recipes.noMatchesYetSaveAFew'));

    fetchMock.mockResolvedValueOnce(reply(false, { error: 'AI is unavailable right now' }));
    await press('Suggest dinner', tonight());
    expect(h.toasts.error).toEqual(['AI is unavailable right now']);
    expect(text(tonight())).not.toContain(t('recipes.noMatchesYetSaveAFew'));
  });

  it('CONTROL-DE2341830C20 choosing a pick closes the tonight dialog and opens that recipe', async () => {
    await openTonight();
    fetchMock.mockResolvedValueOnce(reply(true, { picks: [{ id: 'r-curry', name: 'Green Curry', cuisine: 'Thai', reason: 'Uses the chicken' }] }));
    await press('Suggest dinner', tonight());

    await press(/^Green Curry/, tonight());

    const tree = screen();
    expect(dialogs(tree).some((x) => x.props['aria-label'] === t('recipes.whatCanWeMakeTonight'))).toBe(false);
    expect(text(nodes(detail(tree)!).find((n) => n.type === 'h2'))).toBe('Green Curry');
  });
});

// ── the add / edit form ──────────────────────────────────────────────────────

async function openNewForm() {
  seed(PASTA);
  await press(t('recipes.addRecipe'));
  return dialog(screen(), t('dialogTitle.newRecipe'));
}
const newForm = () => dialog(screen(), t('dialogTitle.newRecipe'));
const added = () => db.table('family_recipes').find((r) => r.id !== 'r-pasta');
const group = (d: Node, label: string) => {
  const span = nodes(d).find((n) => n.type === 'span' && text(n) === label && typeof n.props.id === 'string')!;
  return nodes(d).find((n) => n.props.role === 'group' && n.props['aria-labelledby'] === span.props.id)!;
};

describe('the recipe form', () => {
  it('CONTROL-ED74434909C4 CONTROL-D9CCB2702839 the form dialog is titled New recipe or Edit recipe, and closing it closes it', async () => {
    const d = await openNewForm();
    expect(d.props['aria-label']).toBe(t('dialogTitle.newRecipe'));
    (d.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);

    const detailDialog = await openDetail('Spaghetti');
    await press(t('a11y.edit'), detailDialog);
    const edit = dialog(screen(), t('dialogTitle.editRecipe'));
    (edit.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table('family_recipes')).toHaveLength(1);
  });

  it('CONTROL-503D99A5DCD1 CONTROL-D9CCB2702839 submitting a new recipe saves it to the family, closes the form and lists it', async () => {
    await openNewForm();
    await submit(form(screen()), { name: '  Tacos  ' });

    expect(added()).toMatchObject({
      name: 'Tacos', family_id: FAMILY, created_by: h.app.userId, category: 'dinner', difficulty: 'medium',
      servings: 4, prep_time_mins: null, cook_time_mins: null, description: null, cuisine: null,
      notes: null, source_url: null, photo_url: null, ingredients: [], instructions: [], allergy_flags: [],
    });
    expect(h.toasts.success).toEqual(['Recipe added']);
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(cardNames(tree)).toContain('Tacos');
  });

  it('CONTROL-503D99A5DCD1 a recipe without a name is refused and nothing is saved', async () => {
    await openNewForm();
    await submit(form(screen()), { name: '   ' });
    expect(h.toasts.error).toEqual([t('recipesModule.recipeNameIsRequired')]);
    expect(db.table('family_recipes')).toHaveLength(1);
    expect(newForm()).toBeTruthy();
  });

  it('CONTROL-503D99A5DCD1 a refused save shows the error and keeps the form open', async () => {
    await openNewForm();
    h.fault = (table, calls) => (table === 'family_recipes' && calls.includes('insert')
      ? { message: 'new row violates row-level security policy', code: '42501' } : null);
    await submit(form(screen()), { name: 'Tacos' });
    expect(h.toasts.error).toEqual([describeDbError({ code: '42501', message: 'new row violates row-level security policy' })]);
    expect(newForm()).toBeTruthy();
    expect(byName(newForm(), 'Add Recipe', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-503D99A5DCD1 saving the edit form updates that recipe in place', async () => {
    seed(PASTA);
    await press(t('a11y.edit'), await openDetail('Spaghetti'));
    await submit(form(screen()), { name: 'Spaghetti al pomodoro', servings: '6' });
    expect(db.table('family_recipes')).toHaveLength(1);
    expect(row('r-pasta')).toMatchObject({
      name: 'Spaghetti al pomodoro', servings: 6, description: 'Grandma style', difficulty: 'easy',
      ingredients: PASTA.ingredients, instructions: PASTA.instructions, allergy_flags: ['Vegetarian'],
    });
    expect(h.toasts.success).toEqual(['Recipe updated']);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-AFF2C7388349 the required Recipe name field is the saved name', async () => {
    const d = await openNewForm();
    const field = nodes(d).find((n) => n.props.name === 'name')!;
    expect(field.props.placeholder).toBe(t('recipesModule.grandmaSSpaghettiTacoTuesday'));
    expect(text(nodes(d).find((n) => n.type === 'label' && nodes(n).includes(field)))).toContain(t('recipes.recipeName'));
    await submit(form(screen()), { name: 'Shakshuka' });
    expect(added()!.name).toBe('Shakshuka');
  });

  it('CONTROL-07803EC2444C the Description field is saved as the description', async () => {
    await openNewForm();
    expect(nodes(newForm()).find((n) => n.props.name === 'description')!.type).toBe('textarea');
    await submit(form(screen()), { name: 'Soup', description: 'Warming' });
    expect(added()!.description).toBe('Warming');
  });

  it('CONTROL-FBDFF942361D the Category select defaults to dinner and saves the chosen category', async () => {
    const d = await openNewForm();
    const select = nodes(d).find((n) => n.props.name === 'category')!;
    expect(select.props.defaultValue).toBe('dinner');
    expect(nodes(select).filter((n) => n.type === 'option').map((o) => o.props.value)).toHaveLength(9);
    await submit(form(screen()), { name: 'Brownies', category: 'dessert' });
    expect(added()!.category).toBe('dessert');
  });

  it('CONTROL-2C926B77B72D the Difficulty select defaults to medium and saves the chosen difficulty', async () => {
    const d = await openNewForm();
    const select = nodes(d).find((n) => n.props.name === 'difficulty')!;
    expect(select.props.defaultValue).toBe('medium');
    expect(nodes(select).filter((n) => n.type === 'option').map((o) => text(o))).toEqual([
      t('recipesModule.difficulty.easy'), t('recipesModule.difficulty.medium'), t('recipesModule.difficulty.hard'),
    ]);
    await submit(form(screen()), { name: 'Croissants', difficulty: 'hard' });
    expect(added()!.difficulty).toBe('hard');
  });

  it('CONTROL-8C37153431F0 the Servings field is a number of at least one, saved as a number', async () => {
    const d = await openNewForm();
    const field = nodes(d).find((n) => n.props.name === 'servings')!;
    expect(field.props).toMatchObject({ type: 'number', min: 1, defaultValue: 4 });
    await submit(form(screen()), { name: 'Chili', servings: '8' });
    expect(added()!.servings).toBe(8);
  });

  it('CONTROL-952A4B2B9EE0 the Prep time field saves minutes, or nothing when left blank', async () => {
    const d = await openNewForm();
    expect(nodes(d).find((n) => n.props.name === 'prep_time_mins')!.props).toMatchObject({ type: 'number', min: 0 });
    await submit(form(screen()), { name: 'Salad', prep_time_mins: '15' });
    expect(added()!.prep_time_mins).toBe(15);
  });

  it('CONTROL-043C612D4B04 the Cook time field saves minutes, or nothing when left blank', async () => {
    const d = await openNewForm();
    expect(nodes(d).find((n) => n.props.name === 'cook_time_mins')!.props).toMatchObject({ type: 'number', min: 0 });
    await submit(form(screen()), { name: 'Roast', cook_time_mins: '90' });
    expect(added()!.cook_time_mins).toBe(90);
  });

  it('CONTROL-4E55F33F0393 the Cuisine field is saved as the cuisine', async () => {
    await openNewForm();
    await submit(form(screen()), { name: 'Pho', cuisine: 'Vietnamese' });
    expect(added()!.cuisine).toBe('Vietnamese');
  });

  it('CONTROL-7F9B275E79C6 the Photo URL field is a URL field saved as the photo', async () => {
    const d = await openNewForm();
    expect(nodes(d).find((n) => n.props.name === 'photo_url')!.props.type).toBe('url');
    await submit(form(screen()), { name: 'Paella', photo_url: 'https://example.com/paella.jpg' });
    expect(added()!.photo_url).toBe('https://example.com/paella.jpg');
  });

  it('CONTROL-2EC1C988D54F the Ingredients heading names the group of ingredient rows', async () => {
    const d = await openNewForm();
    const rows = group(d, t('recipes.ingredients'));
    expect(rows.props.role).toBe('group');
    expect(nodes(rows).filter((n) => n.type === 'input')).toHaveLength(3);
  });

  it('CONTROL-341F9F14819E Add ingredient adds another empty ingredient row', async () => {
    await openNewForm();
    await press(t('recipes.addIngredient'), newForm());
    const rows = group(newForm(), t('recipes.ingredients'));
    expect(nodes(rows).filter((n) => n.type === 'input' && n.props.placeholder === t('recipes.ingredientName'))).toHaveLength(2);
  });

  it('CONTROL-401FAC6F466D CONTROL-77CCA63C9796 CONTROL-35B683DE5FEC the quantity, unit and name fields of an ingredient row are saved, and a row with no name is dropped', async () => {
    await openNewForm();
    change(byPlaceholder(newForm(), '2')[0], '3');
    change(byPlaceholder(newForm(), 'cups')[0], 'tbsp');
    change(byPlaceholder(newForm(), t('recipes.ingredientName'))[0], 'olive oil');
    await press(t('recipes.addIngredient'), newForm());
    change(byPlaceholder(newForm(), '2')[1], '1');
    expect(byPlaceholder(newForm(), t('recipes.ingredientName'))[0].props.value).toBe('olive oil');

    await submit(form(screen()), { name: 'Dressing' });
    expect(added()!.ingredients).toEqual([{ name: 'olive oil', quantity: '3', unit: 'tbsp' }]);
  });

  it('CONTROL-D87DBBFCEB54 the named Remove button takes out that ingredient row', async () => {
    await openNewForm();
    change(byPlaceholder(newForm(), t('recipes.ingredientName'))[0], 'eggs');
    await press(t('recipes.addIngredient'), newForm());
    change(byPlaceholder(newForm(), t('recipes.ingredientName'))[1], 'milk');

    const removes = allByName(group(newForm(), t('recipes.ingredients')), t('a11y.remove'), 'button');
    expect(removes).toHaveLength(2);
    await click(removes[0]);

    expect(byPlaceholder(newForm(), t('recipes.ingredientName')).map((n) => n.props.value)).toEqual(['milk']);
    await submit(form(screen()), { name: 'Custard' });
    expect(added()!.ingredients).toEqual([{ name: 'milk', quantity: '', unit: '' }]);
  });

  it('CONTROL-97E4C2189790 the Instructions heading names the group of steps', async () => {
    const d = await openNewForm();
    const steps = group(d, t('recipes.instructions'));
    expect(steps.props.role).toBe('group');
    expect(nodes(steps).filter((n) => n.type === 'textarea')).toHaveLength(1);
  });

  it('CONTROL-9E4E9F57E7EF Add step adds the next numbered step', async () => {
    await openNewForm();
    await press(t('recipes.addStep'), newForm());
    const placeholders = nodes(group(newForm(), t('recipes.instructions'))).filter((n) => n.type === 'textarea').map((n) => n.props.placeholder);
    expect(placeholders).toEqual([t('recipes.stepPlaceholder', { n: 1 }), t('recipes.stepPlaceholder', { n: 2 })]);
  });

  it('CONTROL-FEBBD38BF539 a step field is saved as that step, and an empty step is dropped', async () => {
    await openNewForm();
    change(byPlaceholder(newForm(), t('recipes.stepPlaceholder', { n: 1 }), 'textarea')[0], 'Whisk the eggs');
    await press(t('recipes.addStep'), newForm());
    await submit(form(screen()), { name: 'Omelette' });
    expect(added()!.instructions).toEqual([{ step: 1, text: 'Whisk the eggs' }]);
  });

  it('CONTROL-DF746F946A07 the named Remove button takes out a step and renumbers the rest', async () => {
    await openNewForm();
    change(byPlaceholder(newForm(), t('recipes.stepPlaceholder', { n: 1 }), 'textarea')[0], 'Preheat');
    await press(t('recipes.addStep'), newForm());
    change(byPlaceholder(newForm(), t('recipes.stepPlaceholder', { n: 2 }), 'textarea')[0], 'Bake');

    await click(allByName(group(newForm(), t('recipes.instructions')), t('a11y.remove'), 'button')[0]);

    const steps = nodes(group(newForm(), t('recipes.instructions'))).filter((n) => n.type === 'textarea');
    expect(steps.map((n) => [n.props.placeholder, n.props.value])).toEqual([[t('recipes.stepPlaceholder', { n: 1 }), 'Bake']]);
    await submit(form(screen()), { name: 'Bread' });
    expect(added()!.instructions).toEqual([{ step: 1, text: 'Bake' }]);
  });

  it('CONTROL-41A38AA30EE6 the Dietary flags heading names the group of flag buttons', async () => {
    const d = await openNewForm();
    const flags = group(d, t('recipes.dietaryFlags'));
    expect(nodes(flags).filter((n) => n.type === 'button').map((b) => text(b))).toEqual([
      'Gluten-free', 'Dairy-free', 'Nut-free', 'Vegan', 'Vegetarian', 'Egg-free', 'Soy-free', 'Low-carb',
    ]);
  });

  it('CONTROL-D8063A193788 a dietary flag button toggles that flag on the saved recipe', async () => {
    await openNewForm();
    const flag = (label: string) => byName(group(newForm(), t('recipes.dietaryFlags')), label, 'button');
    await click(flag('Vegan'));
    await click(flag('Nut-free'));
    expect(String(flag('Vegan').props.className)).toContain('border-success/60');
    await click(flag('Nut-free'));
    expect(String(flag('Nut-free').props.className)).not.toContain('border-success/60');

    await submit(form(screen()), { name: 'Lentil stew' });
    expect(added()!.allergy_flags).toEqual(['Vegan']);
  });

  it('CONTROL-E5FF4C394762 the Notes field is saved as the notes', async () => {
    await openNewForm();
    expect(nodes(newForm()).find((n) => n.props.name === 'notes')!.type).toBe('textarea');
    await submit(form(screen()), { name: 'Risotto', notes: 'Stir constantly' });
    expect(added()!.notes).toBe('Stir constantly');
  });

  it('CONTROL-0B565BDDBF84 the Source URL field is a URL field saved as the source', async () => {
    const d = await openNewForm();
    expect(nodes(d).find((n) => n.props.name === 'source_url')!.props.type).toBe('url');
    await submit(form(screen()), { name: 'Ramen', source_url: 'https://example.com/ramen' });
    expect(added()!.source_url).toBe('https://example.com/ramen');
  });

  it('CONTROL-FE1B75468ACE Cancel closes the form without saving', async () => {
    await openNewForm();
    await press(t('recipes.cancel'), newForm());
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table('family_recipes')).toHaveLength(1);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-71FD1FF30CCF the submit button reads Add Recipe for a new recipe and Save Recipe for an edit, and submits', async () => {
    const d = await openNewForm();
    const addButton = byName(d, 'Add Recipe', 'button');
    expect(addButton.props).toMatchObject({ type: 'submit', disabled: false });
    expect(allByName(d, 'Save Recipe', 'button')).toHaveLength(0);
    await submit(form(screen()), { name: 'Falafel' });
    expect(added()!.name).toBe('Falafel');

    await press(t('a11y.edit'), await openDetail('Spaghetti'));
    const edit = dialog(screen(), t('dialogTitle.editRecipe'));
    expect(byName(edit, 'Save Recipe', 'button').props.type).toBe('submit');
    expect(allByName(edit, 'Add Recipe', 'button')).toHaveLength(0);
  });
});
