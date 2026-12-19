'use server';

// app/(app)/dashboard/migrate/paste-actions.ts — save what "Paste anything"
// sorted, after the parent ticked what to keep.
//
// The browser ran lib/migrate/paste.ts and shows its proposal; nothing it sends
// back is trusted. Every item is validated again here with a strict schema
// (an event must carry the day or instant the sorter read from the text — the
// server never fills one in), the family is the caller's ACTIVE one and must be
// the one the page was opened for, only a parent or another adult may add, and
// the writes go through the family-scoped services every other surface uses —
// calendar.createEvent, tasks.createTodo and groceries.addItems — so tenancy,
// the to-do and shopping list get-or-create and the activity feed behave
// exactly as they do for a family typing the same things.
//
// Duplicate-safe on purpose. One request id per FAMILY for this surface: the
// services key each write on (request id, operation, title and day/instant), so
// pasting the same schedule again — or pressing Save twice after a timeout —
// finds the row the first save wrote instead of adding a second. Groceries are
// already de-duplicated by addItems against the items still to buy. Each item
// comes back as added, already there, or failed, never folded into one count.
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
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
import { PASTE_MAX_ITEMS, PASTE_MAX_TITLE, type PastedKind, type PasteSaveItem } from '@/lib/migrate/paste';

export type PasteItemStatus = 'added' | 'already' | 'failed';
export type PasteItemResult = { index: number; kind: PastedKind; title: string; status: PasteItemStatus; error?: string };
export type PasteSaveResult =
  | { ok: true; results: PasteItemResult[]; added: number; already: number; failed: number }
  | { ok: false; error: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** An instant WITH its zone. A zone-less time is refused: the browser's clock is not the family's. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
const title = z.string().max(PASTE_MAX_TITLE * 2).transform(clean).pipe(z.string().min(1).max(PASTE_MAX_TITLE));
const day = z.string().regex(DAY).refine((v) => Number.isFinite(Date.parse(`${v}T00:00:00Z`)));
const instant = z.string().max(40).regex(INSTANT).refine((v) => Number.isFinite(Date.parse(v)));

const eventSchema = z.union([
  z.object({ kind: z.literal('event'), title, allDay: z.literal(true), day }).strict(),
  z.object({ kind: z.literal('event'), title, allDay: z.literal(false), startsAt: instant }).strict(),
]);
const taskSchema = z.object({ kind: z.literal('task'), title, day: day.nullable() }).strict();
const grocerySchema = z.object({
  kind: z.literal('grocery'), title,
  quantity: z.string().max(40).transform(clean).nullable(),
}).strict();
const anyItem = z.union([eventSchema, taskSchema, grocerySchema]);

const requestSchema = z.object({
  familyId: z.string().guid(),
  items: z.array(anyItem).min(1).max(PASTE_MAX_ITEMS),
});

/** A paste is one press; a retry or two is fine, a script is not. */
const SAVES_PER_WINDOW = 10;
const SAVE_WINDOW_MS = 10 * 60_000;
/** A row the key found that was written before this call began is one an earlier save made. */
const EARLIER_MARGIN_MS = 2_000;

export async function savePastedItems(input: { familyId: string; items: PasteSaveItem[] }): Promise<PasteSaveResult> {
  const t = await getTranslations();
  const request = requestSchema.safeParse(input);
  if (!request.success) return { ok: false, error: t('migratePaste.couldNotRead') };

  let ctx: Awaited<ReturnType<typeof getUserContext>>;
  try {
    ctx = await getUserContext();
  } catch (error) {
    console.error('[migrate/paste] context read failed', error);
    return { ok: false, error: t('migratePaste.couldNotSave') };
  }
  if (!ctx || 'needsFamily' in ctx) return { ok: false, error: t('actions.notSignedIn') };
  if (ctx.active.familyId !== request.data.familyId) return { ok: false, error: t('migratePaste.familyChanged') };
  if (!isManager(ctx.active.role)) return { ok: false, error: t('migratePaste.onlyAParent') };

  const supabase = await createServer();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user || auth.user.id !== ctx.user.id) return { ok: false, error: t('actions.notSignedIn') };

  const limited = await enforceRequestRateLimit(supabase, `migrate:paste:${ctx.user.id}`, { limit: SAVES_PER_WINDOW, windowMs: SAVE_WINDOW_MS });
  if (!limited.ok) return { ok: false, error: t('migratePaste.tooManyTries') };

  const scope = scopeFromUserContext(ctx, supabase, {
    requestId: makeKey(['migrate.paste', ctx.active.familyId]),
  });
  const startedAt = Date.now();
  const earlier = (row: { created_at?: string | null }) => {
    const at = row.created_at ? Date.parse(row.created_at) : Number.NaN;
    return Number.isFinite(at) && at < startedAt - EARLIER_MARGIN_MS;
  };

  const results: PasteItemResult[] = [];
  const groceries: { index: number; name: string; quantity: string | null }[] = [];
  const failed = (index: number, kind: PastedKind, name: string, error: string): PasteItemResult =>
    ({ index, kind, title: name, status: 'failed', error });

  for (const [index, item] of request.data.items.entries()) {
    if (item.kind === 'grocery') { groceries.push({ index, name: item.title, quantity: item.quantity || null }); continue; }
    try {
      const saved = item.kind === 'event'
        ? await createEvent(scope, item.allDay
          ? { title: item.title, startsAt: `${item.day}T00:00:00Z`, allDay: true }
          : { title: item.title, startsAt: new Date(item.startsAt).toISOString(), allDay: false })
        : await createTodo(scope, { title: item.title, dueDate: item.day });
      results.push(saved.ok
        ? { index, kind: item.kind, title: item.title, status: earlier(saved.data) ? 'already' : 'added' }
        : failed(index, item.kind, item.title, saved.error));
    } catch (error) {
      console.error('[migrate/paste] item create threw', { kind: item.kind, error });
      results.push(failed(index, item.kind, item.title, t('migratePaste.itemFailed')));
    }
  }

  if (groceries.length > 0) {
    try {
      const saved = await addItems(scope, { items: groceries.map(({ name, quantity }) => ({ name, quantity })) });
      if (!saved.ok) {
        for (const g of groceries) results.push(failed(g.index, 'grocery', g.name, saved.error));
      } else {
        // addItems skips a name still to buy on the list (or repeated in this
        // request) and names it in `skipped`. Each is counted off once.
        const added = saved.data.added.map((row) => normalizeName(row.name));
        const skipped = saved.data.skipped.map((name) => normalizeName(name));
        for (const g of groceries) {
          const key = normalizeName(g.name);
          const addedAt = added.indexOf(key);
          const skippedAt = addedAt < 0 ? skipped.indexOf(key) : -1;
          if (addedAt >= 0) { added.splice(addedAt, 1); results.push({ index: g.index, kind: 'grocery', title: g.name, status: 'added' }); }
          else if (skippedAt >= 0) { skipped.splice(skippedAt, 1); results.push({ index: g.index, kind: 'grocery', title: g.name, status: 'already' }); }
          else results.push(failed(g.index, 'grocery', g.name, t('migratePaste.itemFailed')));
        }
      }
    } catch (error) {
      console.error('[migrate/paste] grocery add threw', error);
      for (const g of groceries) results.push(failed(g.index, 'grocery', g.name, t('migratePaste.itemFailed')));
    }
  }

  results.sort((a, b) => a.index - b.index);
  revalidatePath('/dashboard/calendar');
  revalidatePath('/dashboard/grocery');
  return {
    ok: true,
    results,
    added: results.filter((r) => r.status === 'added').length,
    already: results.filter((r) => r.status === 'already').length,
    failed: results.filter((r) => r.status === 'failed').length,
  };
}
