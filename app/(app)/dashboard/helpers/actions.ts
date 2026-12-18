'use server';

// app/(app)/dashboard/helpers/actions.ts — a parent's half of helper passes.
//
// A pass is a parent's to make, extend, revoke and re-link, and the database
// says so too (supabase/migrations/20261218160000_helper_passes.sql: RLS on
// can_manage_family plus guard triggers). Every action here checks the role
// first anyway, so a teen gets a sentence instead of a 42501, and writes
// through the caller's own client, so RLS is the boundary. Two writes go
// through the service role because no client may make them: the pass's log
// (helper_pass_events) and a new link (token_hash) — each only after the
// caller's own client has read the pass back, which proves they manage it.
//
// The link itself is shown ONCE. Only its hash is stored; the token is in the
// answer to the action that made it and nowhere else. Nothing here logs it.

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { getTranslations } from '@/lib/i18n/server';
import { isManager } from '@/lib/constants/roles';
import { logAudit } from '@/lib/server/audit';
import { describeActionError } from '@/lib/supabase/errors';
import { HELPER_TEMPLATES, TEMPLATE_SPECS, clampMinutes, resolveSections } from '@/lib/helpers/templates';
import { passPath, passState } from '@/lib/helpers/pass';
import { newPassToken } from '@/lib/helpers/token';
import { recordHelperEvent } from '@/lib/helpers/server';

const PAGE = '/dashboard/helpers';

/** Roles whose members a helper may look after. */
const CHILD_ROLES = new Set(['teen', 'child']);

export type HelperActionResult = { ok: true } | { ok: false; error: string };
export type HelperLinkResult = { ok: true; passId: string; path: string } | { ok: false; error: string };

async function managerContext() {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return { t, ctx: null, error: t('helpers.onlyParentsCanManage') } as const;
  return { t, ctx, error: null } as const;
}

const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : null));

const createSchema = z.object({
  template: z.enum(HELPER_TEMPLATES),
  helperName: z.string().trim().min(1).max(80),
  phone: optionalText(40),
  email: z.union([z.literal(''), z.string().trim().email().max(150)]).optional().transform((v) => (v ? v : null)),
  memberIds: z.array(z.string().guid()).max(20).default([]),
  sections: z.array(z.string().max(40)).max(20).default([]),
  /** ISO instant; omitted or in the past means now. */
  startsAt: z.string().datetime({ offset: true }).optional(),
  minutes: z.number().int().positive().max(60 * 24 * 60),
  codeWord: optionalText(40),
  parentNote: optionalText(1000),
}).strict();

/** The furthest ahead a pass may be made to start. */
const MAX_START_AHEAD_MS = 60 * 24 * 60 * 60_000;

export async function createHelperPassAction(input: z.input<typeof createSchema>): Promise<HelperLinkResult> {
  const { t, ctx, error } = await managerContext();
  if (!ctx) return { ok: false, error };
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: t('helpers.checkTheForm') };
  const v = parsed.data;
  const familyId = ctx.active.familyId;
  const supabase = await createServer();

  // Only the family's own active children and teens, whatever the form sent.
  let coveredIds: string[] = [];
  if (TEMPLATE_SPECS[v.template].caresForChildren && v.memberIds.length > 0) {
    const { data: members, error: membersError } = await supabase
      .from('family_members')
      .select('id, role')
      .eq('family_id', familyId)
      .eq('is_active', true)
      .in('id', v.memberIds);
    if (membersError) return { ok: false, error: describeActionError(membersError, t('helpers.couldNotCreate')) };
    coveredIds = (members ?? []).filter((m) => CHILD_ROLES.has(m.role)).map((m) => m.id);
  }

  const sections = resolveSections(v.template, v.sections, coveredIds.length);
  const minutes = clampMinutes(v.template, v.minutes);
  const now = Date.now();
  const requestedStart = v.startsAt ? Date.parse(v.startsAt) : now;
  if (requestedStart > now + MAX_START_AHEAD_MS) return { ok: false, error: t('helpers.startTooFarAhead') };
  const start = new Date(Math.max(requestedStart, now));
  const end = new Date(start.getTime() + minutes * 60_000);
  const contact = [v.phone, v.email].filter(Boolean).join(' · ').slice(0, 200) || null;

  const { token, hash } = newPassToken();
  const { data: row, error: insertError } = await supabase
    .from('helper_passes')
    .insert({
      family_id: familyId,
      template: v.template,
      helper_name: v.helperName,
      helper_contact: contact,
      covered_member_ids: coveredIds,
      sections,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      token_hash: hash,
      code_word: v.codeWord,
      parent_note: v.parentNote,
    })
    .select('id, family_id')
    .single();
  if (insertError || !row) {
    console.error('[helpers] pass not created', { code: (insertError as { code?: string } | null)?.code });
    return { ok: false, error: describeActionError(insertError, t('helpers.couldNotCreate')) };
  }

  await recordHelperEvent(createServiceClient(), row, 'created', { topic: v.template, detail: sections.join(',') });
  await logAudit(supabase, {
    familyId, actorId: ctx.user.id, action: 'helper_pass.created', resource: 'helper_passes', resourceId: row.id,
    metadata: { template: v.template, sections, minutes, covered: coveredIds.length },
  });
  revalidatePath(PAGE);
  return { ok: true, passId: row.id, path: passPath(token) };
}

const idSchema = z.string().guid();

/** The pass, read through the caller's own client: a row back proves they manage it. */
async function readOwnPass(supabase: Awaited<ReturnType<typeof createServer>>, familyId: string, passId: string) {
  return supabase
    .from('helper_passes')
    .select('id, family_id, template, helper_name, starts_at, ends_at, revoked_at, ended_by_helper_at')
    .eq('id', passId)
    .eq('family_id', familyId)
    .maybeSingle();
}

export async function revokeHelperPassAction(passId: string): Promise<HelperActionResult> {
  const { t, ctx, error } = await managerContext();
  if (!ctx) return { ok: false, error };
  if (!idSchema.safeParse(passId).success) return { ok: false, error: t('helpers.passNotFound') };
  const supabase = await createServer();
  const familyId = ctx.active.familyId;
  // The guard stamps revoked_at with now() and the caller, whatever is sent.
  const { data: rows, error: updateError } = await supabase
    .from('helper_passes')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', passId)
    .eq('family_id', familyId)
    .is('revoked_at', null)
    .select('id, family_id');
  if (updateError) return { ok: false, error: describeActionError(updateError, t('helpers.couldNotRevoke')) };
  if (!rows || rows.length === 0) return { ok: false, error: t('helpers.alreadyRevoked') };
  await recordHelperEvent(createServiceClient(), rows[0], 'revoked');
  await logAudit(supabase, { familyId, actorId: ctx.user.id, action: 'helper_pass.revoked', resource: 'helper_passes', resourceId: passId });
  revalidatePath(PAGE);
  return { ok: true };
}

const extendSchema = z.object({ passId: z.string().guid(), minutes: z.union([z.literal(60), z.literal(1440)]) }).strict();

export async function extendHelperPassAction(input: z.input<typeof extendSchema>): Promise<HelperActionResult> {
  const { t, ctx, error } = await managerContext();
  if (!ctx) return { ok: false, error };
  const parsed = extendSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: t('helpers.passNotFound') };
  const supabase = await createServer();
  const familyId = ctx.active.familyId;
  const { data: pass, error: readError } = await readOwnPass(supabase, familyId, parsed.data.passId);
  if (readError) return { ok: false, error: describeActionError(readError, t('helpers.couldNotExtend')) };
  if (!pass) return { ok: false, error: t('helpers.passNotFound') };
  if (pass.revoked_at || pass.ended_by_helper_at) return { ok: false, error: t('helpers.cannotExtendClosed') };

  const now = Date.now();
  const ceiling = Date.parse(pass.starts_at) + TEMPLATE_SPECS[pass.template].maxMinutes * 60_000;
  const from = Math.max(Date.parse(pass.ends_at), now);
  const next = Math.min(from + parsed.data.minutes * 60_000, ceiling);
  if (next <= Date.parse(pass.ends_at) || next <= now) return { ok: false, error: t('helpers.alreadyAtLongest') };

  const { data: rows, error: updateError } = await supabase
    .from('helper_passes')
    .update({ ends_at: new Date(next).toISOString() })
    .eq('id', pass.id)
    .eq('family_id', familyId)
    .eq('ends_at', pass.ends_at)
    .is('revoked_at', null)
    .select('id, family_id');
  if (updateError) return { ok: false, error: describeActionError(updateError, t('helpers.couldNotExtend')) };
  if (!rows || rows.length === 0) return { ok: false, error: t('helpers.changedMeanwhile') };
  await recordHelperEvent(createServiceClient(), rows[0], 'extended', { detail: new Date(next).toISOString() });
  await logAudit(supabase, {
    familyId, actorId: ctx.user.id, action: 'helper_pass.extended', resource: 'helper_passes', resourceId: pass.id,
    metadata: { ends_at: new Date(next).toISOString() },
  });
  revalidatePath(PAGE);
  return { ok: true };
}

/**
 * A new link for the same pass. The old link stops working the moment this
 * lands (its hash is replaced), so this is also what a parent does when a link
 * went to the wrong person. Written by the service role — the guard keeps
 * token_hash away from every client — after the caller's own client has read
 * the pass back.
 */
export async function rotateHelperPassLinkAction(passId: string): Promise<HelperLinkResult> {
  const { t, ctx, error } = await managerContext();
  if (!ctx) return { ok: false, error };
  if (!idSchema.safeParse(passId).success) return { ok: false, error: t('helpers.passNotFound') };
  const supabase = await createServer();
  const familyId = ctx.active.familyId;
  const { data: pass, error: readError } = await readOwnPass(supabase, familyId, passId);
  if (readError) return { ok: false, error: describeActionError(readError, t('helpers.couldNotRotate')) };
  if (!pass) return { ok: false, error: t('helpers.passNotFound') };
  const state = passState(pass);
  if (state === 'revoked' || state === 'ended') return { ok: false, error: t('helpers.cannotRotateClosed') };

  const { token, hash } = newPassToken();
  const service = createServiceClient();
  const { data: rows, error: updateError } = await service
    .from('helper_passes')
    .update({ token_hash: hash })
    .eq('id', pass.id)
    .eq('family_id', familyId)
    .is('revoked_at', null)
    .select('id, family_id');
  if (updateError) {
    console.error('[helpers] link not rotated', { code: (updateError as { code?: string }).code });
    return { ok: false, error: t('helpers.couldNotRotate') };
  }
  if (!rows || rows.length === 0) return { ok: false, error: t('helpers.changedMeanwhile') };
  await recordHelperEvent(service, rows[0], 'link_rotated');
  await logAudit(supabase, { familyId, actorId: ctx.user.id, action: 'helper_pass.link_rotated', resource: 'helper_passes', resourceId: pass.id });
  revalidatePath(PAGE);
  return { ok: true, passId: pass.id, path: passPath(token) };
}

const answerSchema = z.object({ questionId: z.string().guid(), answer: z.string().trim().min(1).max(1000) }).strict();

export async function answerHelperQuestionAction(input: z.input<typeof answerSchema>): Promise<HelperActionResult> {
  const { t, ctx, error } = await managerContext();
  if (!ctx) return { ok: false, error };
  const parsed = answerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: t('helpers.writeAnAnswer') };
  const supabase = await createServer();
  const familyId = ctx.active.familyId;
  // The guard stamps answered_by and answered_at; only the answer is sent.
  const { data: rows, error: updateError } = await supabase
    .from('helper_pass_questions')
    .update({ answer: parsed.data.answer })
    .eq('id', parsed.data.questionId)
    .eq('family_id', familyId)
    .select('id, pass_id');
  if (updateError) return { ok: false, error: describeActionError(updateError, t('helpers.couldNotAnswer')) };
  if (!rows || rows.length === 0) return { ok: false, error: t('helpers.questionNotFound') };
  await logAudit(supabase, {
    familyId, actorId: ctx.user.id, action: 'helper_pass.answered', resource: 'helper_pass_questions', resourceId: parsed.data.questionId,
  });
  revalidatePath(PAGE);
  return { ok: true };
}
