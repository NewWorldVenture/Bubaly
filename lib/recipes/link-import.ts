// lib/recipes/link-import.ts — fetch a recipe page a parent pasted, and save what it says.
//
// THE FETCH IS A URL A USER CHOSE, which makes it the textbook server-side
// request forgery setup. It goes through `fetchPublicText`, the repo's guard
// for exactly this (tests/user-urls-are-fetched-through-the-guard.test.ts):
// the host is resolved and every address it resolves to must be public, the
// connection is pinned to the address that was checked (no DNS rebinding),
// every redirect is re-validated, credentials in the URL are refused, the body
// is capped at RECIPE_PAGE_MAX_BYTES and the whole exchange has one deadline.
// There is no other `fetch` in this file, and there must not be.
//
// The page is read for its schema.org Recipe and nothing else
// (lib/recipes/from-link.ts). No model call: the structured data is already
// there, and a page that has none gets an honest "paste the ingredients
// instead" rather than a guess.
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Tables } from '@/lib/database.types';
import { fetchPublicText, type PublicUrlLookup } from '@/lib/server/public-calendar-fetch';
import { canonicalRecipeUrl, extractRecipeFromHtml, linkRecipeToNormalized, type LinkRecipe } from '@/lib/recipes/from-link';

type Json = Database['public']['Tables']['family_recipes']['Insert']['ingredients'];
type RecipeRow = Tables<'family_recipes'>;

/** Big recipe pages run to a megabyte or two of markup; the recipe block is a few kilobytes of it. */
export const RECIPE_PAGE_MAX_BYTES = 3_000_000;

export type RecipeLinkFailure = 'invalid_url' | 'unreachable' | 'not_a_page' | 'too_large' | 'no_recipe';

export type RecipeLinkRead =
  | { ok: true; recipe: LinkRecipe }
  | { ok: false; reason: RecipeLinkFailure; sourceUrl: string | null };

export type RecipeLinkDeps = {
  /** Test seams only. Production passes neither and gets the pinned, guarded fetch. */
  fetchImpl?: typeof fetch;
  lookup?: PublicUrlLookup;
};

const HTML_TYPES = /^(?:text\/html|application\/xhtml\+xml)\b/i;

/** Fetch one recipe page through the public-URL guard and read its recipe. */
export async function readRecipeFromLink(raw: string, deps: RecipeLinkDeps = {}): Promise<RecipeLinkRead> {
  const url = canonicalRecipeUrl(raw);
  if (!url) return { ok: false, reason: 'invalid_url', sourceUrl: null };

  const fetched = await fetchPublicText(url, {
    maxBytes: RECIPE_PAGE_MAX_BYTES,
    label: 'Recipe page',
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; Bubaly-RecipeImport/1.0; +https://www.bubaly.com)',
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
    },
  }, deps.fetchImpl, deps.lookup);

  if (!fetched.ok) {
    // 400 is the guard refusing the address (private, internal, unresolvable);
    // a family is told the page could not be opened either way, and is never
    // told which internal address it tried to reach.
    return { ok: false, reason: fetched.status === 413 ? 'too_large' : 'unreachable', sourceUrl: url };
  }
  const finalUrl = canonicalRecipeUrl(fetched.url) ?? url;
  const contentType = (fetched.contentType ?? '').trim();
  if (contentType ? !HTML_TYPES.test(contentType) : !fetched.text.trimStart().startsWith('<')) {
    return { ok: false, reason: 'not_a_page', sourceUrl: finalUrl };
  }
  const recipe = extractRecipeFromHtml(fetched.text, finalUrl);
  return recipe ? { ok: true, recipe } : { ok: false, reason: 'no_recipe', sourceUrl: finalUrl };
}

export type SaveLinkedRecipeResult =
  | { ok: true; recipe: RecipeRow; already: boolean }
  | { ok: false; reason: 'probe_failed' | 'insert_failed'; error: unknown };

/**
 * Save a link recipe into the family's vault, once.
 *
 * The duplicate key is (family, 'web', canonical page URL), the same partial
 * unique index 0349 keeps for provider recipes, so pasting a page twice finds
 * the first copy. The probe and the insert are both scoped to `familyId`,
 * which the CALLER takes from the session, never from the request: another
 * family's copy of the same page is not "already saved" here.
 */
export async function saveLinkedRecipe(
  db: SupabaseClient<Database>,
  owner: { familyId: string; userId: string | null },
  recipe: LinkRecipe,
): Promise<SaveLinkedRecipeResult> {
  const normalized = linkRecipeToNormalized(recipe);
  const probe = () => db
    .from('family_recipes')
    .select('*')
    .eq('family_id', owner.familyId)
    .eq('source_provider', normalized.sourceProvider)
    .eq('source_recipe_id', normalized.sourceRecipeId)
    // `.limit(1)` for the reason saveDiscoveredRecipe gives: a duplicate pair
    // must read as "already saved", not as a probe error for ever.
    .limit(1)
    .maybeSingle();

  // A probe that fails is fatal, never a fall-through to insert
  // (lib/services/idempotency.ts): a duplicate is worse than "try again".
  const { data: existing, error: probeError } = await probe();
  if (probeError) return { ok: false, reason: 'probe_failed', error: probeError };
  if (existing) return { ok: true, recipe: existing, already: true };

  const { data, error } = await db
    .from('family_recipes')
    .insert({
      family_id: owner.familyId,
      created_by: owner.userId,
      name: normalized.name,
      description: normalized.description,
      category: normalized.category,
      cuisine: normalized.cuisine,
      servings: recipe.servings ?? 4,
      prep_time_mins: recipe.prepMins,
      cook_time_mins: recipe.cookMins,
      photo_url: normalized.photoUrl,
      tags: normalized.tags,
      ingredients: normalized.ingredients as unknown as Json,
      instructions: normalized.instructions as unknown as Json,
      source_url: normalized.sourceUrl,
      source_provider: normalized.sourceProvider,
      source_recipe_id: normalized.sourceRecipeId,
      attribution: normalized.attribution,
      license_notes: normalized.licenseNotes,
      imported_at: new Date().toISOString(),
      raw_payload: normalized.raw as Json,
    })
    .select('*')
    .single();

  if (error || !data) {
    // Losing a concurrent save to 0349's unique index: the winner's row is the answer.
    if (error?.code === '23505') {
      const { data: raced, error: racedError } = await probe();
      if (!racedError && raced) return { ok: true, recipe: raced, already: true };
    }
    return { ok: false, reason: 'insert_failed', error };
  }
  return { ok: true, recipe: data, already: false };
}
