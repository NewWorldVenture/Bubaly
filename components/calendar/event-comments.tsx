'use client';

// components/calendar/event-comments.tsx — the comments on one event, on the
// event detail surface: "I'll drive", "bring shin guards". Everyone in the
// family reads them; anyone but a guest adds one; the author or a parent or
// adult removes one. The server decides each of those
// (lib/services/calendar/comments.ts) and says so per comment (`canDelete`)
// and per reader (`canComment`); this screen only draws what it was told.
//
// READ BOUNDARY: a failed read renders a retryable error, never "No comments
// yet" — that line is a claim, and one drawn over a read that never came back
// would be false.
//
// `askConfirm` comes from the modal that hosts this, so removing a comment asks
// through the same confirm the event's own Delete does.

import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, Trash2 } from 'lucide-react';
import {
  addEventCommentAction, deleteEventCommentAction, listEventCommentsAction,
} from '@/app/(app)/dashboard/calendar/comment-actions';
import { EVENT_COMMENT_MAX_LENGTH, eventCommentProblem, normalizeEventCommentBody, type EventCommentList } from '@/lib/calendar/event-comments';
import type { Confirm } from '@/components/ui/confirm';
import { ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { newSubmissionId } from '@/lib/utils/submission-id';
import { cn } from '@/lib/utils/cn';

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: EventCommentList };

export function EventComments({ eventId, askConfirm }: { eventId: string; askConfirm: Confirm }) {
  const t = useTranslations();
  const format = useFormat();
  const { error: toastError } = useToast();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  // One id per comment being written: a double-tapped Send writes one comment.
  const submission = useRef<string | null>(null);

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const res = await listEventCommentsAction({ eventId });
      setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', message: res.error });
    } catch {
      setState({ status: 'error', message: t('eventComments.couldNotLoad') });
    }
  }, [eventId, t]);

  useEffect(() => { void load(); }, [load]);

  const body = normalizeEventCommentBody(draft);
  const problem = eventCommentProblem(body);
  const length = [...body].length;

  async function send() {
    if (sending || problem) return;
    setSending(true);
    submission.current ??= newSubmissionId();
    try {
      const res = await addEventCommentAction({ eventId, body, submissionId: submission.current });
      if (!res.ok) { toastError(res.error); return; }
      submission.current = null;
      setDraft('');
      setState((prev) => prev.status === 'ready'
        ? { status: 'ready', data: { ...prev.data, comments: [...prev.data.comments.filter((c) => c.id !== res.comment.id), res.comment] } }
        : prev);
    } catch {
      toastError(t('eventComments.couldNotSave'));
    } finally {
      setSending(false);
    }
  }

  async function removeComment(commentId: string) {
    if (removingId) return;
    if (!(await askConfirm({ title: t('eventComments.removeQ'), body: t('confirm.cannotBeUndone') }))) return;
    setRemovingId(commentId);
    try {
      const res = await deleteEventCommentAction({ commentId });
      if (!res.ok) { toastError(res.error); return; }
      setState((prev) => prev.status === 'ready'
        ? { status: 'ready', data: { ...prev.data, comments: prev.data.comments.filter((c) => c.id !== commentId) } }
        : prev);
    } catch {
      toastError(t('eventComments.couldNotRemove'));
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <section aria-label={t('eventComments.title')} className="space-y-2">
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
        <MessageSquare className="h-3.5 w-3.5" aria-hidden /> {t('eventComments.title')}
      </p>

      {state.status === 'loading' && <p className="text-sm text-muted" role="status">{t('eventComments.loading')}</p>}
      {state.status === 'error' && <ErrorState message={state.message} onRetry={() => void load()} />}

      {state.status === 'ready' && (
        <>
          {state.data.comments.length === 0
            ? <p className="text-sm text-muted">{t('eventComments.none')}</p>
            : (
              <ul className="space-y-1.5">
                {state.data.comments.map((c) => (
                  <li key={c.id} className="flex items-start gap-2 rounded-xl border border-border px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-muted">
                        <span className="font-semibold text-fg">{c.authorName ?? t('eventComments.formerMember')}</span>
                        {' · '}
                        <time dateTime={c.createdAt}>{format.fmtDateTime(c.createdAt)}</time>
                      </p>
                      <p className="whitespace-pre-wrap break-words text-sm">{c.body}</p>
                    </div>
                    {c.canDelete && (
                      <button
                        type="button"
                        onClick={() => void removeComment(c.id)}
                        disabled={removingId === c.id}
                        aria-label={t('eventComments.remove')}
                        title={t('eventComments.remove')}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted transition hover:text-danger disabled:opacity-60"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          {state.data.truncated && <p className="text-xs text-muted">{t('eventComments.showingOldest')}</p>}

          {state.data.canComment ? (
            <form
              className="space-y-1.5"
              onSubmit={(e) => { e.preventDefault(); void send(); }}
            >
              <label htmlFor={`event-comment-${eventId}`} className="sr-only">{t('eventComments.addLabel')}</label>
              <textarea
                id={`event-comment-${eventId}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={EVENT_COMMENT_MAX_LENGTH}
                rows={2}
                placeholder={t('eventComments.placeholder')}
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              />
              <div className="flex items-center justify-between gap-2">
                <span className={cn('text-xs', problem === 'tooLong' ? 'text-danger' : 'text-muted')}>
                  {t('eventComments.count', { count: length, max: EVENT_COMMENT_MAX_LENGTH })}
                </span>
                <button
                  type="submit"
                  disabled={sending || problem !== null}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold transition hover:bg-elevated disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden /> {sending ? t('eventComments.sending') : t('eventComments.send')}
                </button>
              </div>
            </form>
          ) : (
            <p className="text-xs text-muted">{t('eventComments.guestReadOnly')}</p>
          )}
        </>
      )}
    </section>
  );
}
