'use server';

// "Import from a link" in the recipes module: read a public recipe page, show
// the parent what was found, then save it into the family's vault.
//
// Two calls, on purpose. The preview fetches the page (through the public-URL
// guard, lib/recipes/link-import.ts) and writes nothing; the save takes the
// previewed recipe back, cleans it again as untrusted input and writes it. The
// page is fetched once, and a parent who pasted the ingredients by hand
// because the page had no recipe block saves through the same door.
//
// WHO: every member but a guest. `family_recipes` carries one
// is_family_member() policy (0014/0426) and recipes are a Free feature, as
// saveDiscoveredRecipe's role test records; a guest views the family's things
// and does not add to them (lib/constants/roles.ts), and a guest's session
// aiming this server at outside pages is not something a host signed up for.
// WHERE: the family is always the session's active family, never the input's.
// HOW OFTEN: the durable limiter, keyed on the caller's own id (rate_limit_hit
// requires it), before any outbound request.

import { revalidatePath } from 'next/cache';
import { getTranslations } from '@/lib/i18n/server';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { describeActionError } from '@/lib/supabase/errors';
import { pastedRecipe, sanitizeLinkRecipe, type LinkRecipe } from '@/lib/recipes/from-link';
import { readRecipeFromLink, saveLinkedRecipe, type RecipeLinkFailure } from '@/lib/recipes/link-import';
import type { Tables } from '@/lib/database.types';

export type RecipeLinkPreviewResult =
  | { ok: true; recipe: LinkRecipe }
  | { ok: false; error: string; reason: RecipeLinkFailure | 'refused' | 'busy'; sourceUrl: string | null };

export type RecipeLinkSaveResult =
  | { ok: true; recipe: Tables<'family_recipes'>; already: boolean }
  | { ok: false; error: string };

const FAILURE_KEY: Record<RecipeLinkFailure, string> = {
  invalid_url: 'actions.recipeLinkInvalidUrl',
  unreachable: 'actions.recipeLinkUnreachable',
  not_a_page: 'actions.recipeLinkNotAPage',
  too_large: 'actions.recipeLinkTooLarge',
  no_recipe: 'actions.recipeLinkNoRecipe',
};

const refusesGuest = (role: string) => role === 'guest';

/** Fetch a recipe page and say what is on it. Writes nothing. */
export async function previewRecipeFromLinkAction(input: { url: unknown }): Promise<RecipeLinkPreviewResult> {
  const t = await getTranslations();
  // Outside any try: a signed-out caller is redirected by a throw.
  const ctx = await requireUserContext();
  if (refusesGuest(ctx.active.role)) return { ok: false, error: t('actionRefusal.notAllowed'), reason: 'refused', sourceUrl: null };
  const raw = typeof input?.url === 'string' ? input.url : '';
  if (!raw.trim()) return { ok: false, error: t(FAILURE_KEY.invalid_url), reason: 'invalid_url', sourceUrl: null };

  const limiter = createServiceClient();
  const burst = await enforceRequestRateLimit(limiter, `recipe-link:${ctx.user.id}`, { limit: 10, windowMs: 60_000 });
  const hourly = burst.ok ? await enforceRequestRateLimit(limiter, `recipe-link-hour:${ctx.user.id}`, { limit: 60, windowMs: 60 * 60_000 }) : burst;
  if (!burst.ok || !hourly.ok) return { ok: false, error: t('search.slowDownAMomentAnd'), reason: 'busy', sourceUrl: null };

  const read = await readRecipeFromLink(raw);
  if (read.ok) return { ok: true, recipe: read.recipe };
  return { ok: false, error: t(FAILURE_KEY[read.reason]), reason: read.reason, sourceUrl: read.sourceUrl };
}

/**
 * Save a previewed recipe, or one the parent pasted after the page could not
 * be read. Returns the saved row so the module can add its ingredients to the
 * grocery list through the grocery list's own path.
 */
export async function saveRecipeFromLinkAction(input: {
  recipe?: unknown;
  pasted?: { title?: unknown; ingredientsText?: unknown; stepsText?: unknown; sourceUrl?: unknown };
}): Promise<RecipeLinkSaveResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (refusesGuest(ctx.active.role)) return { ok: false, error: t('actionRefusal.notAllowed') };

  const pasted = input?.pasted;
  const recipe = pasted
    ? pastedRecipe({
      title: typeof pasted.title === 'string' ? pasted.title : '',
      ingredientsText: typeof pasted.ingredientsText === 'string' ? pasted.ingredientsText.slice(0, 20_000) : '',
      stepsText: typeof pasted.stepsText === 'string' ? pasted.stepsText.slice(0, 50_000) : '',
      sourceUrl: typeof pasted.sourceUrl === 'string' ? pasted.sourceUrl : '',
    })
    : sanitizeLinkRecipe(input?.recipe);
  if (!recipe) return { ok: false, error: t(pasted ? 'actions.recipeLinkPasteNeedsMore' : 'actions.couldNotSaveTheRecipe') };

  const limit = await enforceRequestRateLimit(createServiceClient(), `recipe-link-save:${ctx.user.id}`, { limit: 30, windowMs: 60_000 });
  if (!limit.ok) return { ok: false, error: t('search.slowDownAMomentAnd') };

  const supabase = await createServer();
  const saved = await saveLinkedRecipe(supabase, { familyId: ctx.active.familyId, userId: ctx.user.id }, recipe);
  if (!saved.ok) {
    console.error('[recipes/link] save failed', saved.reason, saved.error);
    return {
      ok: false,
      error: saved.reason === 'probe_failed'
        ? t('actions.couldNotCheckYourRecipeVault')
        : describeActionError(saved.error, t('actions.couldNotSaveTheRecipe')),
    };
  }
  revalidatePath('/dashboard/recipes');
  return { ok: true, recipe: saved.recipe, already: saved.already };
}
