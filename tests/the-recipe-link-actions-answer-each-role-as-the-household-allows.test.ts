// previewRecipeFromLinkAction and saveRecipeFromLinkAction, called the way the
// recipes module calls them, by every household role, against two households.
//
// THE POLICY, from the sources:
//   - `family_recipes` is one is_family_member() policy (0014/0426) and Recipes
//     is a Free feature; saveDiscoveredRecipe already saves for every member,
//     and its role test pins that. A guest is refused here before anything
//     happens: a guest views a household and does not add to it
//     (lib/constants/roles.ts), and a guest's session should not be able to
//     aim our server at outside pages.
//   - The family is always the session's: neither action takes a family from
//     its input, and another family's copy of the same page is neither
//     returned nor touched.
//   - The limiter runs before the page is fetched, keyed on the caller's id.
//
// The page fetch is the one seam: `readRecipeFromLink` answers a fixed recipe
// with no network (its guard is tested in
// tests/a-recipe-link-is-fetched-through-the-guard.test.ts). The save is real.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { CALLERS, FAMILY_A, FAMILY_B, userIdOf, type Caller } from './helpers/role-callers';
import type { LinkRecipe } from '@/lib/recipes/from-link';

const PAGE = 'https://cooking.example.com/recipes/pancakes';

const RECIPE: LinkRecipe = {
  title: 'Sunday Pancakes', description: 'Fluffy.', servings: 4, prepMins: 10, cookMins: 15, totalMins: 25,
  imageUrl: 'https://cdn.example.com/p.jpg', sourceUrl: PAGE, category: 'breakfast', cuisine: null, tags: ['brunch'],
  ingredients: [{ name: 'flour', quantity: '1', unit: 'cup' }, { name: 'eggs', quantity: '2', unit: '' }],
  steps: [{ step: 1, text: 'Mix.' }, { step: 2, text: 'Fry.' }],
};

const harness = vi.hoisted(() => ({
  caller: 'parent' as string | null,
  db: null as unknown,
  revalidatePath: [] as string[],
  limited: false,
  limiterKeys: [] as string[],
  reads: [] as string[],
}));

vi.mock('next/cache', () => ({ revalidatePath: (path: string) => { harness.revalidatePath.push(path); } }));
vi.mock('@/lib/supabase/auth', async () => {
  const callers = await import('./helpers/role-callers');
  return {
    requireUserContext: async () => (harness.caller
      ? callers.contextFor(harness.caller as Caller)
      : callers.signedOut()),
  };
});
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => harness.db, createServiceClient: () => harness.db }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES, translate } = await import('@/lib/i18n/messages');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params) };
});
vi.mock('@/lib/server/request-rate-limit', () => ({
  enforceRequestRateLimit: async (_db: unknown, key: string) => {
    harness.limiterKeys.push(key);
    return harness.limited ? { ok: false, retryAfter: 30 } : { ok: true };
  },
}));
vi.mock('@/lib/recipes/link-import', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/recipes/link-import')>();
  return {
    ...actual,
    readRecipeFromLink: async (url: string) => {
      harness.reads.push(url);
      if (url.includes('no-recipe')) return { ok: false, reason: 'no_recipe', sourceUrl: 'https://blog.example.com/no-recipe' };
      return { ok: true, recipe: RECIPE };
    },
  };
});

const { previewRecipeFromLinkAction, saveRecipeFromLinkAction } = await import('@/app/(app)/dashboard/recipes/link-actions');
const { SOURCE_MESSAGES, translate } = await import('@/lib/i18n/messages');
const msg = (key: string) => translate(SOURCE_MESSAGES, key);

const THEIR_COPY = 'b0000000-0000-4000-8000-0000000f0002';
const MEMBERS: Caller[] = CALLERS.filter((c) => c !== 'guest');

let db: InMemorySupabase;
const recipes = () => db.table('family_recipes');
const ours = () => recipes().filter((row) => row.family_id === FAMILY_A);
const familyB = () => structuredClone(recipes().filter((row) => row.family_id === FAMILY_B));
const as = (caller: Caller | null) => { harness.caller = caller; };

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = createInMemorySupabase({ uniques: { family_recipes: [['family_id', 'source_provider', 'source_recipe_id']] } });
  harness.db = db;
  harness.caller = 'parent';
  harness.revalidatePath = [];
  harness.limited = false;
  harness.limiterKeys = [];
  harness.reads = [];
  // Family B already saved the same page.
  db.seed('family_recipes', [{
    id: THEIR_COPY, family_id: FAMILY_B, name: 'Their Pancakes', category: 'breakfast',
    source_provider: 'web', source_recipe_id: PAGE, created_by: userIdOf('parent', FAMILY_B),
  }]);
});

describe('previewRecipeFromLinkAction', () => {
  it.each(MEMBERS)('a %s sees the recipe and nothing is written', async (caller) => {
    as(caller);
    const before = structuredClone(recipes());
    expect(await previewRecipeFromLinkAction({ url: PAGE })).toEqual({ ok: true, recipe: RECIPE });
    expect(recipes()).toEqual(before);
    expect(harness.limiterKeys.every((key) => key.includes(userIdOf(caller)))).toBe(true);
  });

  it('a guest is refused before the page is fetched', async () => {
    as('guest');
    expect(await previewRecipeFromLinkAction({ url: PAGE })).toEqual({
      ok: false, error: msg('actionRefusal.notAllowed'), reason: 'refused', sourceUrl: null,
    });
    expect(harness.reads).toEqual([]);
    expect(harness.limiterKeys).toEqual([]);
  });

  it('the limiter answers before any page is fetched', async () => {
    harness.limited = true;
    expect(await previewRecipeFromLinkAction({ url: PAGE })).toMatchObject({ ok: false, reason: 'busy' });
    expect(harness.reads).toEqual([]);
  });

  it('a page without a recipe offers the paste path, keeping the link', async () => {
    expect(await previewRecipeFromLinkAction({ url: 'https://blog.example.com/no-recipe' })).toEqual({
      ok: false, error: msg('actions.recipeLinkNoRecipe'), reason: 'no_recipe', sourceUrl: 'https://blog.example.com/no-recipe',
    });
  });

  it('an empty or non-string link is refused without a fetch', async () => {
    for (const url of ['', '   ', 42, null, { href: PAGE }]) {
      expect(await previewRecipeFromLinkAction({ url })).toMatchObject({ ok: false, reason: 'invalid_url' });
    }
    expect(harness.reads).toEqual([]);
  });

  it('a signed-out caller is sent to sign in and nothing is fetched', async () => {
    as(null);
    await expect(previewRecipeFromLinkAction({ url: PAGE })).rejects.toThrow('NEXT_REDIRECT');
    expect(harness.reads).toEqual([]);
  });
});

describe('saveRecipeFromLinkAction', () => {
  it.each(MEMBERS)('a %s saves the recipe into their own family, once, attributed to them', async (caller) => {
    as(caller);
    const first = await saveRecipeFromLinkAction({ recipe: RECIPE });
    expect(ours()).toEqual([expect.objectContaining({
      family_id: FAMILY_A, name: 'Sunday Pancakes', category: 'breakfast', servings: 4, prep_time_mins: 10, cook_time_mins: 15,
      photo_url: 'https://cdn.example.com/p.jpg', source_url: PAGE, source_provider: 'web', source_recipe_id: PAGE,
      attribution: 'Saved from cooking.example.com', created_by: userIdOf(caller),
      ingredients: RECIPE.ingredients, instructions: RECIPE.steps,
    })]);
    expect(first).toEqual({ ok: true, recipe: expect.objectContaining({ id: ours()[0].id }), already: false });
    expect(harness.revalidatePath).toEqual(['/dashboard/recipes']);

    // The same page again finds this family's copy instead of writing a second.
    expect(await saveRecipeFromLinkAction({ recipe: RECIPE })).toEqual({ ok: true, recipe: expect.objectContaining({ id: ours()[0].id }), already: true });
    expect(ours()).toHaveLength(1);
  });

  it("another family's copy of the same page is not this family's: neither returned nor touched", async () => {
    const before = familyB();
    const result = await saveRecipeFromLinkAction({ recipe: RECIPE });
    expect(result).toMatchObject({ ok: true, already: false });
    expect(result.ok && result.recipe.id).not.toBe(THEIR_COPY);
    expect(familyB()).toEqual(before);
  });

  it('a family cannot be chosen from the input', async () => {
    await saveRecipeFromLinkAction({ recipe: RECIPE, family_id: FAMILY_B, familyId: FAMILY_B } as never);
    expect(ours()).toHaveLength(1);
    expect(familyB()).toHaveLength(1);
  });

  it('a guest is refused and nothing is written', async () => {
    as('guest');
    const before = structuredClone(recipes());
    expect(await saveRecipeFromLinkAction({ recipe: RECIPE })).toEqual({ ok: false, error: msg('actionRefusal.notAllowed') });
    expect(recipes()).toEqual(before);
  });

  it('a preview edited in the browser is cleaned again before it is saved', async () => {
    await saveRecipeFromLinkAction({ recipe: { ...RECIPE, title: '<img src=x onerror=alert(1)>Pancakes', imageUrl: 'javascript:alert(1)' } });
    expect(ours()).toEqual([expect.objectContaining({ name: 'Pancakes', photo_url: null })]);
  });

  it('a preview in a shape the parser never produces is refused and nothing is written', async () => {
    const before = structuredClone(recipes());
    for (const recipe of [null, 'Pancakes', { ...RECIPE, sourceUrl: 'javascript:alert(1)' }, { ...RECIPE, extra: true }, { ...RECIPE, ingredients: [], steps: [] }]) {
      expect(await saveRecipeFromLinkAction({ recipe })).toEqual({ ok: false, error: msg('actions.couldNotSaveTheRecipe') });
    }
    expect(recipes()).toEqual(before);
  });

  it('pasted ingredients for a page that could not be read are saved with the link', async () => {
    const result = await saveRecipeFromLinkAction({ pasted: {
      title: "Gran's Soup", ingredientsText: '2 carrots\n1 cup stock', stepsText: 'Simmer.', sourceUrl: 'https://blog.example.com/no-recipe',
    } });
    expect(result).toMatchObject({ ok: true, already: false });
    expect(ours()).toEqual([expect.objectContaining({
      name: "Gran's Soup", source_url: 'https://blog.example.com/no-recipe',
      ingredients: [{ name: 'carrots', quantity: '2', unit: '' }, { name: 'stock', quantity: '1', unit: 'cup' }],
      instructions: [{ step: 1, text: 'Simmer.' }],
    })]);
  });

  it('a paste without a name or an ingredient asks for more and writes nothing', async () => {
    const before = structuredClone(recipes());
    expect(await saveRecipeFromLinkAction({ pasted: { title: '', ingredientsText: '2 carrots', sourceUrl: PAGE } }))
      .toEqual({ ok: false, error: msg('actions.recipeLinkPasteNeedsMore') });
    expect(await saveRecipeFromLinkAction({ pasted: { title: 'Soup', ingredientsText: 42, sourceUrl: PAGE } }))
      .toEqual({ ok: false, error: msg('actions.recipeLinkPasteNeedsMore') });
    expect(recipes()).toEqual(before);
  });

  it('the limiter answers before anything is written', async () => {
    harness.limited = true;
    const before = structuredClone(recipes());
    expect(await saveRecipeFromLinkAction({ recipe: RECIPE })).toEqual({ ok: false, error: msg('search.slowDownAMomentAnd') });
    expect(recipes()).toEqual(before);
  });

  it('a signed-out caller is sent to sign in and nothing is written', async () => {
    as(null);
    const before = structuredClone(recipes());
    await expect(saveRecipeFromLinkAction({ recipe: RECIPE })).rejects.toThrow('NEXT_REDIRECT');
    expect(recipes()).toEqual(before);
  });
});
