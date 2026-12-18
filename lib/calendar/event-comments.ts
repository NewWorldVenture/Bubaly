// lib/calendar/event-comments.ts — the rules for a comment on a calendar event,
// shared by the server (lib/services/calendar/comments.ts), the server actions
// and the event detail screen. Pure: no database, no 'server-only', so the
// screen can say the same thing the server enforces.
//
// The database enforces each of these too (supabase/migrations/
// 20261218214500_a_family_member_comments_on_an_event.sql); these copies exist
// so a refusal is a sentence on the screen rather than a database error.

/** The longest comment, in characters, after trimming. The table's CHECK says the same. */
export const EVENT_COMMENT_MAX_LENGTH = 500;

/** How many comments one event shows, oldest first. */
export const EVENT_COMMENT_READ_LIMIT = 200;

export type EventCommentProblem = 'empty' | 'tooLong';

/** One comment as a reader sees it: who said it, when, and whether this reader may remove it. */
export type EventCommentView = {
  id: string;
  eventId: string;
  body: string;
  createdAt: string;
  authorMemberId: string | null;
  /** The author's name in the family, or null once they have left it. */
  authorName: string | null;
  mine: boolean;
  canDelete: boolean;
};

export type EventCommentList = {
  comments: EventCommentView[];
  /** Whether this reader may add one (everyone but a guest). */
  canComment: boolean;
  /** True when the event has more comments than one read returns. */
  truncated: boolean;
};

/**
 * The text as it is stored: trimmed at both ends, inner line breaks kept,
 * Windows line endings folded so the length counts what a reader sees.
 */
export function normalizeEventCommentBody(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').trim() : '';
}

/** Why this text cannot be stored, or null when it can. Counts characters, not UTF-16 units. */
export function eventCommentProblem(body: string): EventCommentProblem | null {
  const length = [...body].length;
  if (length === 0) return 'empty';
  if (length > EVENT_COMMENT_MAX_LENGTH) return 'tooLong';
  return null;
}

/**
 * Who may comment: any member of the family but a guest, as on the calendar
 * itself (0464). A child adding to the family's calendar is the feature, so a
 * child comments too.
 */
export function canCommentOnEvents(role: string | null | undefined): boolean {
  return typeof role === 'string' && role.length > 0 && role !== 'guest' && role !== 'system';
}

/** Who may remove a comment: its author, or a parent or adult of the family. */
export function canDeleteEventComment(
  viewer: { role: string | null | undefined; memberId: string | null | undefined },
  comment: { author_member_id: string | null },
): boolean {
  if (viewer.role === 'parent' || viewer.role === 'adult') return true;
  if (viewer.role === 'guest') return false;
  return Boolean(viewer.memberId) && comment.author_member_id === viewer.memberId;
}
