'use server';

// app/onboarding/try-preview-actions.ts — add the homepage preview's items to
// the family that was just set up.
//
// The Done step reads the preview from the browser (lib/onboarding/try-preview)
// and sends back the items the parent kept ticked. Nothing about that request
// is trusted: the items are validated again here with the same strict schema,
// the family is the caller's ACTIVE one and must be the one the Done step names,
// only a parent or another adult may add them, and the writes go through the
// family-scoped services every other surface uses — calendar.createEvent,
// tasks.createTodo and groceries.addItems — so tenancy, the to-do list and
// shopping list get-or-create, and the activity feed behave exactly as they do
// for a family adding the same things by hand.
//
// Money is never moved: there is no payment kind, and an event that talks about
// money arrives as a to-do (lib/onboarding/try-preview looksLikeMoney).
//
// Each item gets its own result. A partial failure is reported item by item,
// never folded into "added", so the Done step can say exactly what is missing.
import { z } from 'zod';
import { createServer } from '@/lib/supabase/server';
import { getUserContext } from '@/lib/supabase/auth';
import { getTranslations } from '@/lib/i18n/server';
import { isManager } from '@/lib/constants/roles';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { scopeFromUserContext } from '@/lib/services/scope';
import { createEvent } from '@/lib/services/calendar';
import { createTodo } from '@/lib/services/tasks';
import { addItems } from '@/lib/services/groceries';
import { normalizeName } from '@/lib/groceries/normalize-name';
import { makeKey } from '@/lib/services/idempotency';
import { mapTryPreviewItem, parseTryPreviewItems, TRY_PREVIEW_MAX_ITEMS, type TryPreviewKind } from '@/lib/onboarding/try-preview';

export type TryPreviewItemStatus = 'added' | 'already' | 'failed';

export type TryPreviewItemResult = {
  /** Position in the request's `items`. */
  index: number;
  /** What it was created as — an event about money comes back as a 'task'. */
  kind: TryPreviewKind;
  title: string;
  status: TryPreviewItemStatus;
  error?: string;
};

export type TryPreviewAddResult =
  | { ok: true; data: { results: TryPreviewItemResult[]; added: number; failed: number } }
  | { ok: false; error: string };

const requestSchema = z.object({
  familyId: z.string().guid(),
  savedAt: z.string().min(1).max(40),
  items: z.array(z.unknown()).min(1).max(TRY_PREVIEW_MAX_ITEMS),
});

/** At most this many adds per account per window: a Done step needs one, a retry or two. */
const ADDS_PER_WINDOW = 5;
const ADD_WINDOW_MS = 10 * 60_000;

export async function addTryPreviewItemsAction(input: { familyId: string; savedAt: string; items: unknown[] }): Promise<TryPreviewAddResult> {
  const t = await getTranslations();
  const request = requestSchema.safeParse(input);
  if (!request.success) return { ok: false, error: t('onboardingTryPreview.couldNotRead') };
  const items = parseTryPreviewItems(request.data.items);
  if (!items) return { ok: false, error: t('onboardingTryPreview.couldNotRead') };

  let ctx: Awaited<ReturnType<typeof getUserContext>>;
  try {
    ctx = await getUserContext();
  } catch (error) {
    console.error('[onboarding/try-preview] context read failed', error);
    return { ok: false, error: t('onboardingTryPreview.couldNotAdd') };
  }
  if (!ctx || 'needsFamily' in ctx) return { ok: false, error: t('actions.notSignedIn') };
  if (ctx.active.familyId !== request.data.familyId) return { ok: false, error: t('onboardingWizard.contextChanged') };
  if (!isManager(ctx.active.role)) return { ok: false, error: t('onboardingTryPreview.onlyAParent') };

  const supabase = await createServer();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user || auth.user.id !== ctx.user.id) return { ok: false, error: t('actions.notSignedIn') };

  const limited = await enforceRequestRateLimit(supabase, `onboarding:try-preview:${ctx.user.id}`, { limit: ADDS_PER_WINDOW, windowMs: ADD_WINDOW_MS });
  if (!limited.ok) return { ok: false, error: t('onboardingTryPreview.tooManyTries') };

  // One request id per saved preview: pressing Add again after a timeout finds
  // the rows the first press wrote (lib/services/idempotency) instead of adding
  // each event and to-do twice. A preview saved later is a new request.
  const scope = scopeFromUserContext(ctx, supabase, {
    requestId: makeKey(['onboarding.tryPreview', ctx.user.id, request.data.savedAt]),
  });

  const results: TryPreviewItemResult[] = [];
  const groceries: { index: number; name: string; quantity: string | null }[] = [];
  const failed = (index: number, kind: TryPreviewKind, title: string, error: string): TryPreviewItemResult =>
    ({ index, kind, title, status: 'failed', error });

  for (const [index, item] of items.entries()) {
    const create = mapTryPreviewItem(item, scope.tz);
    if (create.kind === 'grocery') { groceries.push({ index, name: create.name, quantity: create.quantity }); continue; }
    try {
      const saved = create.kind === 'event'
        ? await createEvent(scope, { title: create.title, startsAt: create.startsAt, allDay: create.allDay })
        : await createTodo(scope, { title: create.title, dueDate: create.dueDate });
      results.push(saved.ok
        ? { index, kind: create.kind, title: create.title, status: 'added' }
        : failed(index, create.kind, create.title, saved.error));
    } catch (error) {
      console.error('[onboarding/try-preview] item create threw', { kind: create.kind, error });
      results.push(failed(index, create.kind, create.title, t('onboardingTryPreview.itemFailed')));
    }
  }

  if (groceries.length > 0) {
    try {
      const saved = await addItems(scope, { items: groceries.map(({ name, quantity }) => ({ name, quantity })) });
      if (!saved.ok) {
        for (const g of groceries) results.push(failed(g.index, 'grocery', g.name, saved.error));
      } else {
        // addItems skips a name already open on the list (or repeated in this
        // request) and returns it in `skipped`; everything else is in `added`.
        // Each is counted off once, so two "Milk" lines read as one added and
        // one already there rather than both added.
        const added = saved.data.added.map((row) => normalizeName(row.name));
        const skipped = saved.data.skipped.map((name) => normalizeName(name));
        for (const g of groceries) {
          const key = normalizeName(g.name);
          const addedAt = added.indexOf(key);
          const skippedAt = addedAt < 0 ? skipped.indexOf(key) : -1;
          if (addedAt >= 0) { added.splice(addedAt, 1); results.push({ index: g.index, kind: 'grocery', title: g.name, status: 'added' }); }
          else if (skippedAt >= 0) { skipped.splice(skippedAt, 1); results.push({ index: g.index, kind: 'grocery', title: g.name, status: 'already' }); }
          else results.push(failed(g.index, 'grocery', g.name, t('onboardingTryPreview.itemFailed')));
        }
      }
    } catch (error) {
      console.error('[onboarding/try-preview] grocery add threw', error);
      for (const g of groceries) results.push(failed(g.index, 'grocery', g.name, t('onboardingTryPreview.itemFailed')));
    }
  }

  results.sort((a, b) => a.index - b.index);
  return {
    ok: true,
    data: {
      results,
      added: results.filter((r) => r.status === 'added').length,
      failed: results.filter((r) => r.status === 'failed').length,
    },
  };
}
