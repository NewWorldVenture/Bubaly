// lib/helpers/manage.ts — the two edits a parent makes to a pass that already
// exists: switch it off, and move when it ends (server only).
//
// One write path, two doors. The helpers page (app/(app)/dashboard/helpers/
// actions.ts) and the family access map (lib/access-map/helper-passes.ts)
// both call these, so a pass is revoked or re-timed the same way, with the
// same log row and audit row, whichever screen the parent used.
//
// The caller decides who may ask (a manager of the family: the helpers page
// and the map both check before calling) and passes the caller's OWN client,
// so RLS (can_manage_family) and the guard trigger in
// supabase/migrations/20261218162646_helper_passes.sql have the last word.
// Only the pass's log row goes through the service role, which no client may
// write. Answers are reasons, never text: each door words them itself.

import 'server-only';
import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { createServiceClient } from '@/lib/supabase/server';
import { logAudit } from '@/lib/server/audit';
import { TEMPLATE_SPECS, type HelperTemplate } from './templates';
import { recordHelperEvent } from './server';

type DB = SupabaseClient<Database>;

const HELPERS_PAGE = '/dashboard/helpers';

/**
 * Why a change did not land:
 *   not_found     no such pass in this family (or the caller may not read it)
 *   closed        switched off, or ended by the helper: make a new one
 *   out_of_range  the new end is not after now and the start, or is past the
 *                 longest this kind of pass may run
 *   changed       someone else changed it meanwhile; read it again
 *   failed        the database refused or did not answer (`error` says what)
 */
export type PassChangeRefusal = 'not_found' | 'closed' | 'out_of_range' | 'changed' | 'failed';
export type PassChangeResult = { ok: true } | { ok: false; reason: PassChangeRefusal; error?: unknown };

export type PassChangeContext = { familyId: string; actorId: string };

/** The columns a manager's edit needs. Never the link's hash or the code word. */
export type ManagedPassRow = {
  id: string;
  family_id: string;
  template: HelperTemplate;
  starts_at: string;
  ends_at: string;
  revoked_at: string | null;
  ended_by_helper_at: string | null;
};

const MANAGED_COLUMNS = 'id, family_id, template, starts_at, ends_at, revoked_at, ended_by_helper_at';

/** The pass, read through the caller's own client: a row back proves they manage it. */
export async function readManagedPass(supabase: DB, familyId: string, passId: string) {
  const { data, error } = await supabase
    .from('helper_passes')
    .select(MANAGED_COLUMNS)
    .eq('id', passId)
    .eq('family_id', familyId)
    .maybeSingle();
  return { pass: (data as ManagedPassRow | null) ?? null, error };
}

/** The latest a pass may end: its start plus the longest its kind may run. */
export function latestEnd(pass: Pick<ManagedPassRow, 'template' | 'starts_at'>): number {
  const spec = TEMPLATE_SPECS[pass.template];
  return Date.parse(pass.starts_at) + (spec ? spec.maxMinutes : 0) * 60_000;
}

/**
 * Switch a pass off. One-way: the guard stamps revoked_at with now() and the
 * caller, whatever is sent, and a switched-off pass cannot be changed again.
 */
export async function revokeHelperPass(supabase: DB, ctx: PassChangeContext, passId: string): Promise<PassChangeResult> {
  const { data: rows, error } = await supabase
    .from('helper_passes')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', passId)
    .eq('family_id', ctx.familyId)
    .is('revoked_at', null)
    .select('id, family_id');
  if (error) return { ok: false, reason: 'failed', error };
  if (!rows || rows.length === 0) return { ok: false, reason: 'closed' };
  await recordHelperEvent(createServiceClient(), rows[0], 'revoked');
  await logAudit(supabase, { familyId: ctx.familyId, actorId: ctx.actorId, action: 'helper_pass.revoked', resource: 'helper_passes', resourceId: passId });
  revalidatePath(HELPERS_PAGE);
  return { ok: true };
}

/**
 * Move when a pass ends. `target` picks the new end (epoch ms) from the pass
 * as it is now, or null when there is nothing to move it to (the page's
 * "+1 hour" on a pass already at its longest). The new end must be after now
 * and after the start, and no later than the kind's longest; the update is
 * conditional on the end it read, so two parents editing at once cannot
 * silently overwrite each other.
 */
export async function moveHelperPassEnd(
  supabase: DB,
  ctx: PassChangeContext,
  passId: string,
  target: (pass: ManagedPassRow, now: number) => number | null,
): Promise<PassChangeResult> {
  const { pass, error: readError } = await readManagedPass(supabase, ctx.familyId, passId);
  if (readError) return { ok: false, reason: 'failed', error: readError };
  if (!pass) return { ok: false, reason: 'not_found' };
  if (pass.revoked_at || pass.ended_by_helper_at) return { ok: false, reason: 'closed' };

  const now = Date.now();
  const next = target(pass, now);
  if (next === null || !Number.isFinite(next)) return { ok: false, reason: 'out_of_range' };
  if (next <= now || next <= Date.parse(pass.starts_at) || next > latestEnd(pass)) return { ok: false, reason: 'out_of_range' };
  if (next === Date.parse(pass.ends_at)) return { ok: true };

  const endsAt = new Date(next).toISOString();
  const { data: rows, error: updateError } = await supabase
    .from('helper_passes')
    .update({ ends_at: endsAt })
    .eq('id', pass.id)
    .eq('family_id', ctx.familyId)
    .eq('ends_at', pass.ends_at)
    .is('revoked_at', null)
    .select('id, family_id');
  if (updateError) return { ok: false, reason: 'failed', error: updateError };
  if (!rows || rows.length === 0) return { ok: false, reason: 'changed' };
  await recordHelperEvent(createServiceClient(), rows[0], 'extended', { detail: endsAt });
  await logAudit(supabase, {
    familyId: ctx.familyId, actorId: ctx.actorId, action: 'helper_pass.extended', resource: 'helper_passes', resourceId: pass.id,
    metadata: { ends_at: endsAt },
  });
  revalidatePath(HELPERS_PAGE);
  return { ok: true };
}
