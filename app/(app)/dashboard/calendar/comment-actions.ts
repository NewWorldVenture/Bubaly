'use server';

// Comments on a calendar event, from the event detail screen.
//
// These add nothing of their own beyond the boundary a browser call needs:
// zod on the input, a rate limit, and the session's own family, member and role
// (never ids the browser sends). The rules live in the service
// (lib/services/calendar/comments.ts), which the assistant's tools share, and in
// the table's policies (20261218214500). Every refusal comes back as a sentence
// in the reader's language.
import { z } from 'zod';
import { getTranslations } from '@/lib/i18n/server';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { rateLimit } from '@/lib/server/rate-limit';
import { scopeFromUserContext } from '@/lib/services/scope';
import { SERVICE_CODES } from '@/lib/services/types';
import { makeKey } from '@/lib/services/idempotency';
import { isSubmissionId } from '@/lib/utils/submission-id';
import { EVENT_COMMENT_MAX_LENGTH, type EventCommentList, type EventCommentView } from '@/lib/calendar/event-comments';
import { EVENT_COMMENT_CODES, addEventComment, deleteEventComment, listEventComments } from '@/lib/services/calendar/comments';

export type EventCommentsResult = { ok: true; data: EventCommentList } | { ok: false; error: string };
export type AddEventCommentResult = { ok: true; comment: EventCommentView } | { ok: false; error: string };
export type DeleteEventCommentResult = { ok: true; id: string } | { ok: false; error: string };

const listSchema = z.object({ eventId: z.string().guid() });
// The text is checked for length by the service after trimming; this cap only
// stops a megabyte from being parsed at all.
const addSchema = z.object({
  eventId: z.string().guid(),
  body: z.string().max(EVENT_COMMENT_MAX_LENGTH * 4),
  submissionId: z.string().optional(),
});
const deleteSchema = z.object({ commentId: z.string().guid() });

/** Per person, and per family, so one tapping thumb cannot fill an event. */
function tooOften(kind: 'add' | 'delete', userId: string, familyId: string): boolean {
  const perPerson = kind === 'add' ? 20 : 30;
  return !rateLimit(`event-comment-${kind}:${userId}`, { limit: perPerson, windowMs: 60_000 }).ok
    || !rateLimit(`event-comment-${kind}-family:${familyId}`, { limit: 200, windowMs: 10 * 60_000 }).ok;
}

type T = Awaited<ReturnType<typeof getTranslations>>;

/** The service's refusal, said in the reader's language. */
function refusal(t: T, code: string | undefined, fallbackKey: string): string {
  switch (code) {
    case EVENT_COMMENT_CODES.empty: return t('eventComments.writeSomethingFirst');
    case EVENT_COMMENT_CODES.tooLong: return t('eventComments.tooLong', { max: EVENT_COMMENT_MAX_LENGTH });
    case SERVICE_CODES.denied: return t('eventComments.notAllowed');
    case SERVICE_CODES.notFound: return t('eventComments.notFound');
    default: return t(fallbackKey);
  }
}

/**
 * Session and scope. Outside each action's `try`: `requireUserContext` sends a
 * signed-out caller to /login by throwing a redirect, which must not be caught.
 */
async function commentScope(extra?: { idempotencyKey?: string | null }) {
  const ctx = await requireUserContext();
  const supabase = await createServer();
  return { ctx, scope: scopeFromUserContext(ctx, supabase, extra) };
}

export async function listEventCommentsAction(input: z.input<typeof listSchema>): Promise<EventCommentsResult> {
  const t = await getTranslations();
  const parsed = listSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: t('eventComments.notFound') };
  const { scope } = await commentScope();
  try {
    const res = await listEventComments(scope, parsed.data.eventId);
    return res.ok ? { ok: true, data: res.data } : { ok: false, error: refusal(t, res.code, 'eventComments.couldNotLoad') };
  } catch (err) {
    console.error('[event-comments] list failed', err);
    return { ok: false, error: t('eventComments.couldNotLoad') };
  }
}

export async function addEventCommentAction(input: z.input<typeof addSchema>): Promise<AddEventCommentResult> {
  const t = await getTranslations();
  const parsed = addSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: typeof input?.body === 'string' && input.body.length > EVENT_COMMENT_MAX_LENGTH * 4
      ? t('eventComments.tooLong', { max: EVENT_COMMENT_MAX_LENGTH })
      : t('eventComments.couldNotSave') };
  }
  const ctx = await requireUserContext();
  // A guest reads the comments and does not add one (0464's rule for the calendar).
  if (ctx.active.role === 'guest') return { ok: false, error: t('eventComments.notAllowed') };
  if (tooOften('add', ctx.user.id, ctx.active.familyId)) return { ok: false, error: t('eventComments.slowDown') };
  // A double-tapped Send carries one submission id, so it writes one comment.
  const key = isSubmissionId(parsed.data.submissionId)
    ? makeKey(['calendar.addEventComment', ctx.active.familyId, parsed.data.submissionId])
    : null;
  const supabase = await createServer();
  const scope = scopeFromUserContext(ctx, supabase, { idempotencyKey: key });
  try {
    const res = await addEventComment(scope, { eventId: parsed.data.eventId, body: parsed.data.body });
    if (!res.ok) return { ok: false, error: refusal(t, res.code, 'eventComments.couldNotSave') };
    return { ok: true, comment: res.data.comment };
  } catch (err) {
    console.error('[event-comments] add failed', err);
    return { ok: false, error: t('eventComments.couldNotSave') };
  }
}

export async function deleteEventCommentAction(input: z.input<typeof deleteSchema>): Promise<DeleteEventCommentResult> {
  const t = await getTranslations();
  const parsed = deleteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: t('eventComments.notFound') };
  const { ctx, scope } = await commentScope();
  if (ctx.active.role === 'guest') return { ok: false, error: t('eventComments.notAllowed') };
  if (tooOften('delete', ctx.user.id, ctx.active.familyId)) return { ok: false, error: t('eventComments.slowDown') };
  try {
    const res = await deleteEventComment(scope, parsed.data.commentId);
    return res.ok ? { ok: true, id: res.data.id } : { ok: false, error: refusal(t, res.code, 'eventComments.couldNotRemove') };
  } catch (err) {
    console.error('[event-comments] delete failed', err);
    return { ok: false, error: t('eventComments.couldNotRemove') };
  }
}
