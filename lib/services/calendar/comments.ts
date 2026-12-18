// lib/services/calendar/comments.ts — short comments on a calendar event.
//
// "I'll drive", "bring shin guards": a few words the whole family sees on the
// event. One service for every writer — the event detail screen's server
// actions and the assistant's calendar tools — so the rules are written once:
//
//   * anyone in the family reads them (the event's own audience);
//   * anyone but a guest adds one, as THEMSELVES (author = the scope's member
//     and account, never an id the caller sends);
//   * the author removes their own, a parent or adult removes anyone's;
//   * nobody edits one.
//
// The database holds the same rules (20261218214500), so a client that skips
// this file is refused there. The service filters `family_id` on every query as
// well, because the assistant's approved runs reach it on the service client,
// where RLS does not apply.
import 'server-only';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import type { Tables } from '@/lib/database.types';
import {
  EVENT_COMMENT_READ_LIMIT,
  canCommentOnEvents,
  canDeleteEventComment,
  eventCommentProblem,
  normalizeEventCommentBody,
  type EventCommentList,
  type EventCommentProblem,
  type EventCommentView,
} from '@/lib/calendar/event-comments';
import { recordActivitySafely } from '../activity';
import { withIdempotency } from '../idempotency';
import { fail, ok, SERVICE_CODES, type ServiceResult, type ServiceScope } from '../types';

export type EventCommentRow = Tables<'event_comments'>;

export type { EventCommentList, EventCommentView };

/** A refusal's machine-readable reason, so a screen can say it in the reader's language. */
export const EVENT_COMMENT_CODES = {
  empty: 'comment_empty',
  tooLong: 'comment_too_long',
} as const;

const PROBLEM_CODE: Record<EventCommentProblem, string> = {
  empty: EVENT_COMMENT_CODES.empty,
  tooLong: EVENT_COMMENT_CODES.tooLong,
};

const COLUMNS = 'id, family_id, event_id, author_member_id, author_id, body, idempotency_key, created_at';

function viewerOf(scope: ServiceScope): { role: string; memberId: string | null } {
  return { role: scope.viewer?.role ?? scope.role, memberId: scope.viewer?.memberId ?? scope.memberId };
}

/** The event, in this family, or a failure that says why not. */
async function readEvent(scope: ServiceScope, eventId: string): Promise<ServiceResult<{ id: string; title: string }>> {
  const id = typeof eventId === 'string' ? eventId.trim() : '';
  if (!id) return fail('Which event is this about?', { code: SERVICE_CODES.invalidInput });
  const { data, error } = await scope.db
    .from('calendar_events')
    .select('id, title')
    .eq('id', id)
    .eq('family_id', scope.familyId)
    .maybeSingle();
  if (error) {
    console.error('[service:calendar] comment event read failed', error);
    return fail(describeDbError(error, 'Could not look up that event.'), { code: SERVICE_CODES.db });
  }
  if (!data) return fail('That event could not be found.', { code: SERVICE_CODES.notFound });
  return ok(data as { id: string; title: string });
}

/** Display names for the authors, read in this family only. */
async function authorNames(scope: ServiceScope, memberIds: string[]): Promise<ServiceResult<Map<string, string>>> {
  const ids = [...new Set(memberIds)];
  if (ids.length === 0) return ok(new Map());
  const { data, error } = await scope.db
    .from('family_members')
    .select('id, display_name')
    .eq('family_id', scope.familyId)
    .in('id', ids);
  if (error) {
    console.error('[service:calendar] comment author read failed', error);
    return fail(describeDbError(error, 'Could not read who wrote these comments.'), { code: SERVICE_CODES.db });
  }
  return ok(new Map((data ?? []).map((m) => [m.id as string, m.display_name as string])));
}

function toView(scope: ServiceScope, row: EventCommentRow, names: Map<string, string>): EventCommentView {
  const viewer = viewerOf(scope);
  return {
    id: row.id,
    eventId: row.event_id,
    body: row.body,
    createdAt: row.created_at,
    authorMemberId: row.author_member_id,
    authorName: row.author_member_id ? names.get(row.author_member_id) ?? null : null,
    mine: Boolean(viewer.memberId) && row.author_member_id === viewer.memberId,
    canDelete: canDeleteEventComment(viewer, row),
  };
}

/** Every comment on one event, oldest first. */
export async function listEventComments(scope: ServiceScope, eventId: string): Promise<ServiceResult<EventCommentList>> {
  const event = await readEvent(scope, eventId);
  if (!event.ok) return event;

  // One more than is shown, so the screen can say there are more.
  const { data, error } = await scope.db
    .from('event_comments')
    .select(COLUMNS)
    .eq('family_id', scope.familyId)
    .eq('event_id', event.data.id)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(EVENT_COMMENT_READ_LIMIT + 1);
  if (error) {
    console.error('[service:calendar] comment read failed', error);
    return fail(describeDbError(error, 'Could not load the comments.'), { code: SERVICE_CODES.db });
  }
  const rows = (data ?? []) as EventCommentRow[];
  const truncated = rows.length > EVENT_COMMENT_READ_LIMIT;
  const shown = truncated ? rows.slice(0, EVENT_COMMENT_READ_LIMIT) : rows;

  const names = await authorNames(scope, shown.flatMap((r) => (r.author_member_id ? [r.author_member_id] : [])));
  if (!names.ok) return names;

  return ok({
    comments: shown.map((row) => toView(scope, row, names.data)),
    canComment: canCommentOnEvents(viewerOf(scope).role),
    truncated,
  });
}

export type AddEventCommentInput = { eventId: string; body: string };

/** Add one comment, as the scope's own member. */
export async function addEventComment(
  scope: ServiceScope,
  input: AddEventCommentInput,
): Promise<ServiceResult<{ comment: EventCommentView; eventTitle: string }>> {
  const body = normalizeEventCommentBody(input.body);
  const problem = eventCommentProblem(body);
  if (problem) {
    return fail(problem === 'empty' ? 'Write a few words first.' : 'That comment is too long.', { code: PROBLEM_CODE[problem] });
  }
  // Whose words these are comes from the scope, never from the caller: a run
  // that could name the author could put words in a sibling's mouth.
  if (!scope.memberId || !scope.userId) {
    return fail('Bubaly could not tell who is commenting, so it did not comment for anyone.', { code: SERVICE_CODES.denied });
  }
  if (!canCommentOnEvents(scope.role)) {
    return fail('A guest can read the comments on an event but not add one.', { code: SERVICE_CODES.denied });
  }

  const event = await readEvent(scope, input.eventId);
  if (!event.ok) return event;
  const memberId = scope.memberId;
  const userId = scope.userId;

  const saved = await withIdempotency<EventCommentRow>(scope, {
    operation: 'calendar.addEventComment',
    input: { eventId: event.data.id, body },
    find: async (key) => {
      const { data, error } = await scope.db
        .from('event_comments')
        .select(COLUMNS)
        .eq('family_id', scope.familyId)
        .eq('idempotency_key', key)
        .maybeSingle();
      if (error) {
        console.error('[service:calendar] comment duplicate probe failed', error);
        return fail(describeDbError(error, 'Could not check for a duplicate comment.'), { code: SERVICE_CODES.db });
      }
      return ok((data ?? null) as EventCommentRow | null);
    },
  }, async (key) => {
    const { data, error } = await scope.db
      .from('event_comments')
      .insert({
        family_id: scope.familyId,
        event_id: event.data.id,
        author_member_id: memberId,
        author_id: userId,
        body,
        idempotency_key: key,
      })
      .select(COLUMNS)
      .single();
    if (error || !data) {
      console.error('[service:calendar] comment write failed', error);
      return fail(describeDbError(error, 'Could not save that comment.'), { code: SERVICE_CODES.db });
    }
    return ok(data as EventCommentRow);
  });
  if (!saved.ok) return saved;

  await recordActivitySafely(scope, {
    agent: 'calendar',
    action: 'create',
    title: `Commented on "${event.data.title}"`,
    href: '/dashboard/calendar',
    memberId,
    resourceId: saved.data.id,
  });

  const names = await authorNames(scope, [memberId]);
  return ok({ comment: toView(scope, saved.data, names.ok ? names.data : new Map()), eventTitle: event.data.title });
}

/** Remove one comment: the author's own, or anyone's for a parent or adult. */
export async function deleteEventComment(scope: ServiceScope, commentId: string): Promise<ServiceResult<{ id: string; eventId: string }>> {
  const id = typeof commentId === 'string' ? commentId.trim() : '';
  if (!id) return fail('Which comment?', { code: SERVICE_CODES.invalidInput });

  const { data: row, error: readError } = await scope.db
    .from('event_comments')
    .select('id, event_id, author_member_id')
    .eq('id', id)
    .eq('family_id', scope.familyId)
    .maybeSingle();
  if (readError) {
    console.error('[service:calendar] comment read before delete failed', readError);
    return fail(describeDbError(readError, 'Could not look up that comment.'), { code: SERVICE_CODES.db });
  }
  if (!row) return fail('That comment is already gone.', { code: SERVICE_CODES.notFound });
  if (!canDeleteEventComment({ role: scope.role, memberId: scope.memberId }, row as { author_member_id: string | null })) {
    return fail('Only the person who wrote a comment, or a parent or adult, can remove it.', { code: SERVICE_CODES.denied });
  }

  // `.select('id')` reads back what was actually removed: a delete RLS filters
  // away answers `error: null` with no rows, and that is not a deletion
  // (tests/a-filtered-delete-is-not-a-deletion.test.ts).
  const { data, error } = await scope.db
    .from('event_comments')
    .delete()
    .eq('id', id)
    .eq('family_id', scope.familyId)
    .select('id');
  if (error) {
    console.error('[service:calendar] comment delete failed', error);
    return fail(describeDbError(error, 'Could not remove that comment.'), { code: SERVICE_CODES.db });
  }
  if (wroteNoRows(data)) return fail('That comment could not be removed.', { code: SERVICE_CODES.denied });

  await recordActivitySafely(scope, {
    agent: 'calendar',
    action: 'delete',
    title: 'Removed a comment from an event',
    href: '/dashboard/calendar',
    memberId: scope.memberId,
    resourceId: id,
  });
  return ok({ id, eventId: (row as { event_id: string }).event_id });
}

/** How many comments the export reads; PostgREST's own ceiling on one response is 1,000. */
export const EXPORT_COMMENT_LIMIT = 1000;

export type ExportedEventComment = Pick<EventCommentRow, 'id' | 'event_id' | 'author_member_id' | 'body' | 'created_at'>;

/**
 * The comments on a set of events, for the family export's calendar section,
 * oldest first. One read of the family's newest comments (a list of 200 event
 * ids in the address would be most of a URL's length), kept to the exported
 * events. `capped` says the read came back full, so the file can say it may be
 * missing older ones rather than claiming to be complete.
 */
export async function listCommentsForEvents(
  scope: ServiceScope,
  eventIds: readonly string[],
): Promise<ServiceResult<{ comments: ExportedEventComment[]; capped: boolean }>> {
  const wanted = new Set(eventIds.filter((id) => typeof id === 'string' && id.length > 0));
  if (wanted.size === 0) return ok({ comments: [], capped: false });
  const { data, error } = await scope.db
    .from('event_comments')
    .select('id, event_id, author_member_id, body, created_at')
    .eq('family_id', scope.familyId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(EXPORT_COMMENT_LIMIT);
  if (error) {
    console.error('[service:calendar] export comment read failed', error);
    return fail(describeDbError(error, 'Could not read the event comments.'), { code: SERVICE_CODES.db });
  }
  const rows = (data ?? []) as ExportedEventComment[];
  return ok({
    comments: rows.filter((row) => wanted.has(row.event_id)).reverse(),
    capped: rows.length >= EXPORT_COMMENT_LIMIT,
  });
}
