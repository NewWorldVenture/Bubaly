'use client';

import { useId, useMemo, useRef, useState, useTransition } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { ChevronUp, MessageCircle, Send, Loader2, Sparkles, Filter, Shield, Lightbulb, Bug, Search, X } from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils/cn';
import { labelledGroup } from '@/lib/ui/a11y';
import {
  STATUS_META, FILTERABLE_STATUSES, CATEGORY_META, CATEGORY_ORDER, IMPACT_META, IMPACT_ORDER,
  AUDIENCE_META, AUDIENCE_ORDER, KIND_META, KIND_ORDER, statusMeta, categoryMeta, impactMeta, kindMeta, sortIdeas, searchIdeas,
  isFeedbackStatus, type IdeaRow, type FeedbackSort, type FeedbackStatus, type FeedbackKind,
} from '@/lib/feedback/board';
import { submitIdeaAction, toggleVoteAction, addCommentAction, setIdeaStatusAction } from './actions';
import { FeedbackAttachmentUpload } from './feedback-attachment-upload';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import type { LocaleCode } from '@/lib/i18n/locales';
import { useFormat } from '@/components/i18n/use-format';
import type { Format } from '@/lib/utils/format';

type Comment = { id: string; author_name: string; is_team: boolean; body: string; created_at: string };

/**
 * Delegates to the shared `fmtTimeAgo` (lib/utils/format.ts).
 *
 * It took a locale, which made it LOOK converted — but every rung was an English
 * literal ("just now", "3h ago") and the locale reached only the fallback date. That is the
 * defect the hardcoded-locale scan cannot see, and "it accepts a LocaleCode" is not
 * evidence against it.
 */
const timeAgoWith = (format: Format) => (iso: string): string =>
  format.fmtTimeAgo(iso, { absoluteAfterDays: 30 });

const SORTS: { id: FeedbackSort; label: string }[] = [
  { id: 'top', label: 'Top' }, { id: 'trending', label: 'Trending' }, { id: 'new', label: 'Newest' },
];

// ── Share-your-idea form (inline card) ───────────────────────────────────────
function ShareIdeaForm({ userId, onCreated }: { userId: string; onCreated: (idea: IdeaRow) => void }) {
  const t = useTranslations();
  const { success, error } = useToast();
  const [kind, setKind] = useState<FeedbackKind>('idea');
  const [title, setTitle] = useState('');
  const [problem, setProblem] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState('other');
  const [impact, setImpact] = useState('helpful');
  const [audience, setAudience] = useState('me');
  const [imageUrl, setImageUrl] = useState('');
  const [pending, start] = useTransition();
  const [submitUncertain, setSubmitUncertain] = useState(false);
  const isBug = kind === 'bug';

  function reset() {
    setSubmitUncertain(false);
    setKind('idea'); setTitle(''); setProblem(''); setBody('');
    setCategory('other'); setImpact('helpful'); setAudience('me'); setImageUrl('');
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      let res: Awaited<ReturnType<typeof submitIdeaAction>>;
      try {
        res = await submitIdeaAction({ title, problem, body, category, impact, audience, kind, imageUrl });
      } catch (cause) {
        unstable_rethrow(cause);
        // A missing acknowledgement cannot tell us whether the write committed.
        setSubmitUncertain(true);
        return;
      }
      if (!res.ok || !res.id) { error(res.error ?? (isBug ? t('feedback.couldNotSubmitBug') : t('feedback.couldNotSubmitIdea'))); return; }
      onCreated({
        id: res.id, title: title.trim(), problem: problem.trim() || null, body: body.trim() || null,
        category, impact, audience, kind, status: 'under_review', admin_note: null, image_url: imageUrl.trim() || null,
        author_name: 'You', vote_count: 1, comment_count: 0, pinned: false, created_at: new Date().toISOString(),
      });
      success(isBug ? 'Thanks! The team has been notified. 🐛' : 'Thanks! Your idea is on the board. 💡');
      reset();
    });
  }

  const field = 'w-full rounded-xl border border-border bg-bg px-3 py-2.5 text-sm outline-none transition focus:border-brand';
  const label = 'mb-1.5 block text-xs font-semibold text-muted';
  // Every caption in this form was a styled <label> pointing at nothing: read
  // aloud on its own, then silence when focus reached the control it named. The
  // names all already exist on screen, so this is wiring, not copy — the two
  // rows that are not single controls (the idea/bug buttons, the uploader) get
  // `labelledGroup`, which points a group at the caption already above it.
  const uid = useId();
  const kindId = `${uid}kind`;
  const titleId = `${uid}title`;
  const problemId = `${uid}problem`;
  const bodyId = `${uid}body`;
  const categoryId = `${uid}category`;
  const impactId = `${uid}impact`;
  const audienceId = `${uid}audience`;
  const attachmentId = `${uid}attachment`;

  return (
    <form onSubmit={submit} className="space-y-4">
      {submitUncertain && <p role="alert" className="text-sm text-muted">{t('quickCapture.saveUncertain')}</p>}
      {/* Idea vs Bug — routes to the right list on the tracker + tunes the copy */}
      <div>
        {/* A <span>, not a <label>: this names a PAIR of buttons, and a label
            is for one control. `labelledGroup` points the group at it. */}
        <span id={kindId} className={label}>{t('feedbackFeedbackBoard.whatAreYouSharing')}</span>
        <div {...labelledGroup(kindId)} className="grid grid-cols-2 gap-2">
          {(['idea', 'bug'] as FeedbackKind[]).map((k) => {
            const active = kind === k;
            const Icon = k === 'bug' ? Bug : Lightbulb;
            return (
              <button
                key={k} type="button" onClick={() => setKind(k)} aria-pressed={active}
                className={cn(
                  'flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition',
                  active ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:bg-elevated',
                )}
              >
                <Icon className="h-4 w-4 shrink-0" /> {KIND_META[k].emoji} {k === 'bug' ? 'Report a bug' : 'Suggest an idea'}
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <label htmlFor={titleId} className={label}>{t('feedbackFeedbackBoard.title')}</label>
        <input id={titleId} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} autoFocus
          placeholder={isBug ? t('uiText.aShortSummaryOfWhatSBroken') : t('uiText.aQuickMemorableSummary')} className={field} />
      </div>
      <div>
        <label htmlFor={problemId} className={label}>{isBug ? 'What’s wrong? Steps to reproduce' : 'What problem would this solve?'}</label>
        <input id={problemId} value={problem} onChange={(e) => setProblem(e.target.value)} maxLength={2000}
          placeholder={isBug ? t('uiText.whenITapXYHappensInstead') : t('uiText.todayIStruggleWith')} className={field} />
      </div>
      <div>
        <label htmlFor={bodyId} className={label}>{isBug ? 'Any other details' : 'Your idea'}</label>
        <textarea id={bodyId} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={4}
          placeholder={isBug ? t('uiText.deviceWhatYouExpectedAnythingElseThat') : t('uiText.describeHowItMightWorkEvenA')} className={cn(field, 'resize-y')} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={categoryId} className={label}>{t('feedbackFeedbackBoard.category')}</label>
          <select id={categoryId} value={category} onChange={(e) => setCategory(e.target.value)} className={field}>
            {CATEGORY_ORDER.map((c) => <option key={c} value={c}>{CATEGORY_META[c].emoji} {CATEGORY_META[c].label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={impactId} className={label}>{t('feedbackFeedbackBoard.impact')}</label>
          <select id={impactId} value={impact} onChange={(e) => setImpact(e.target.value)} className={field}>
            {IMPACT_ORDER.map((i) => <option key={i} value={i}>{IMPACT_META[i].label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={audienceId} className={label}>{t('feedbackFeedbackBoard.forYouOrOthers')}</label>
          <select id={audienceId} value={audience} onChange={(e) => setAudience(e.target.value)} className={field}>
            {AUDIENCE_ORDER.map((a) => <option key={a} value={a}>{AUDIENCE_META[a].label}</option>)}
          </select>
        </div>
      </div>
      <div>
        <span id={attachmentId} className={label}>{t('feedbackFeedbackBoard.addAnImageOrFile')}</span>
        <div {...labelledGroup(attachmentId)}>
          <FeedbackAttachmentUpload value={imageUrl} onChange={setImageUrl} userId={userId} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 pt-1">
        <span className="text-xs text-muted">{t('feedbackFeedbackBoard.allFieldsOptionalExceptATitle')}</span>
        <div className="flex gap-2">
          <button type="button" onClick={reset} disabled={pending} className="rounded-xl border border-border px-4 py-2 text-sm font-semibold hover:bg-elevated disabled:opacity-50">{t('feedbackFeedbackBoard.cancel')}</button>
          <button type="submit" disabled={pending || !title.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : isBug ? <Bug className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />} {isBug ? 'Submit bug report' : 'Submit idea'}
          </button>
        </div>
      </div>
    </form>
  );
}

// ── Comment thread (lazy-loaded on expand) ───────────────────────────────────
function CommentThread({ ideaId }: { ideaId: string }) {
  const timeAgo = timeAgoWith(useFormat());
  const t = useTranslations();
  const { error } = useToast();
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [draft, setDraft] = useState('');
  const [pending, start] = useTransition();

  async function load() {
    setLoading(true);
    try {
      const { createClient } = await import('@/lib/supabase/client');
      const sb = createClient();
      const { data, error: readErr } = await sb.from('feedback_comments')
        .select('id, author_name, is_team, body, created_at').eq('idea_id', ideaId).order('created_at', { ascending: true }).limit(200);
      // Don't render a failed read as an empty discussion. Set [] so the reload
      // guard below doesn't loop, but flag the error so we show a retry instead.
      if (readErr) { setLoadError(true); setComments([]); return; }
      setLoadError(false);
      setComments((data ?? []) as Comment[]);
    } finally { setLoading(false); }
  }
  if (comments === null && !loading) void load();

  function post(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    start(async () => {
      const res = await addCommentAction({ ideaId, body });
      if (!res.ok) { error(res.error ?? 'Could not post your comment.'); return; }
      setDraft('');
      await load();
    });
  }

  return (
    <div className="mt-3 border-t border-border/60 pt-3">
      {loading && <p className="py-2 text-center text-xs text-muted">{t('feedbackFeedbackBoard.loadingDiscussion')}</p>}
      {loadError && !loading && (
        <p className="py-2 text-center text-xs text-danger">
          {t('feedbackFeedbackBoard.couldntLoadTheDiscussion')}{' '}
          <button
            type="button"
            onClick={() => { setLoadError(false); setComments(null); }}
            className="font-medium underline"
          >
            {t('feedbackFeedbackBoard.retry')}
          </button>
        </p>
      )}
      <div className="space-y-2.5">
        {(comments ?? []).map((c) => (
          <div key={c.id} className="flex gap-2.5">
            <span className={cn('mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-bold',
              c.is_team ? 'bg-brand/20 text-brand-text' : 'bg-elevated text-muted')}>
              {c.is_team ? <Shield className="h-3.5 w-3.5" /> : c.author_name.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs">
                <span className={cn('font-semibold', c.is_team && 'text-brand-text')}>{c.author_name}</span>
                {c.is_team && <span className="ml-1.5 rounded bg-brand/15 px-1.5 py-0.5 text-[10px] font-semibold text-brand-text">{t('feedbackBoard.team')}</span>}
                <span className="ml-1.5 text-muted" suppressHydrationWarning>{timeAgo(c.created_at)}</span>
              </p>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">{c.body}</p>
            </div>
          </div>
        ))}
        {comments !== null && comments.length === 0 && !loading && (
          <p className="py-1 text-xs text-muted">{t('feedbackFeedbackBoard.noCommentsYetStartTheConversation')}</p>
        )}
      </div>
      <form onSubmit={post} className="mt-3 flex items-center gap-2">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={2000}
          placeholder={t('feedbackFeedbackBoard.addAComment')} className="h-9 flex-1 rounded-lg border border-border bg-bg px-3 text-sm outline-none focus:border-brand" />
        <button type="submit" disabled={pending || !draft.trim()} aria-label={t('feedbackFeedbackBoard.postFeedback')}
          className="inline-flex h-9 min-w-9 items-center justify-center gap-1 rounded-lg bg-brand px-3 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50 coarse:min-h-11 coarse:min-w-11">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );
}

// ── Admin roadmap control ────────────────────────────────────────────────────
function StatusControl({ idea, onChanged }: { idea: IdeaRow; onChanged: (status: FeedbackStatus) => void }) {
  const t = useTranslations();
  const { success, error } = useToast();
  const [pending, start] = useTransition();
  return (
    <select
      aria-label={t('feedbackFeedbackBoard.setIdeaStatus')}
      value={isFeedbackStatus(idea.status) ? idea.status : 'under_review'}
      disabled={pending}
      onChange={(e) => {
        const status = e.target.value;
        start(async () => {
          const res = await setIdeaStatusAction({ ideaId: idea.id, status });
          if (!res.ok) { error(res.error ?? 'Could not update status.'); return; }
          if (isFeedbackStatus(status)) { onChanged(status); success(t('feedbackBoard.roadmapUpdated')); }
        });
      }}
      className="rounded-lg border border-border bg-bg px-2 py-1 text-[11px] font-semibold outline-none focus:border-brand"
    >
      {FILTERABLE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
    </select>
  );
}

// ── One idea row ─────────────────────────────────────────────────────────────
function IdeaCard({ idea, voted, votesUnavailable, onVote, isSuperAdmin, onStatus }: {
  idea: IdeaRow; voted: boolean;
  /** The member's votes could not be read, so no pill may claim a state or toggle one. */
  votesUnavailable: boolean;
  /** What the action answered: whether the member's vote now stands, and the idea's count. */
  onVote: (voted: boolean, count: number | undefined) => void;
  isSuperAdmin: boolean; onStatus: (s: FeedbackStatus) => void;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [voting, start] = useTransition();
  const { error } = useToast();
  const meta = statusMeta(idea.status);
  const cat = categoryMeta(idea.category);
  const imp = impactMeta(idea.impact);

  function vote() {
    start(async () => {
      const res = await toggleVoteAction(idea.id);
      if (!res.ok) { error(res.error ?? 'Could not record your vote.'); return; }
      // The action re-read the database: its answer is the vote's state, not
      // the opposite of what this card believed before the tap.
      onVote(res.voted === true, res.count);
    });
  }

  return (
    <article className="rounded-2xl border border-border bg-surface/40 p-4 transition hover:border-border sm:p-5">
      <div className="flex gap-4">
        {/* Upvote pill */}
        <button
          type="button" onClick={vote} disabled={voting || votesUnavailable} aria-pressed={votesUnavailable ? undefined : voted}
          className={cn(
            'flex h-16 w-14 shrink-0 flex-col items-center justify-center rounded-xl border text-center transition',
            voted ? 'border-brand bg-brand/10 text-brand-text' : 'border-border bg-bg text-muted hover:border-brand/50 hover:text-brand-text',
          )}
        >
          {voting ? <Loader2 className="h-4 w-4 animate-spin" /> : <ChevronUp className={cn('h-5 w-5', voted && 'scale-110')} />}
          <span className="text-sm font-black tabular-nums">{idea.vote_count}</span>
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold sm:text-base">
              {idea.kind === 'bug' && (
                <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide', kindMeta('bug').tone)}>
                  {t('feedbackFeedbackBoard.bug')}
                </span>
              )}
              {idea.title}
            </h3>
            <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold', meta.badge)}>
              <span className={cn('h-1.5 w-1.5 rounded-full', meta.dot)} /> {meta.label}
            </span>
          </div>
          {(idea.body || idea.problem) && (
            <p className="mt-1 line-clamp-2 text-sm text-muted">{idea.body || idea.problem}</p>
          )}
          {idea.admin_note && (
            <p className="mt-2 rounded-lg border border-brand/25 bg-brand/5 px-3 py-1.5 text-xs text-brand-text">
              <span className="font-semibold">{t('feedbackFeedbackBoard.teamNote')}</span> {idea.admin_note}
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className="rounded-full bg-elevated px-2 py-0.5 font-medium">{cat.emoji} {cat.label}</span>
            <span className="rounded-full bg-elevated px-2 py-0.5 font-medium">{imp.label}</span>
            <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 hover:text-brand-text">
              <MessageCircle className="h-3.5 w-3.5" /> {idea.comment_count} {idea.comment_count === 1 ? 'comment' : 'comments'}
            </button>
            <span className="text-muted">{t('feedbackFeedbackBoard.by')} {idea.author_name}</span>
            {isSuperAdmin && <span className="ml-auto"><StatusControl idea={idea} onChanged={onStatus} /></span>}
          </div>
          {open && <CommentThread ideaId={idea.id} />}
        </div>
      </div>
    </article>
  );
}

// ── The board ────────────────────────────────────────────────────────────────
export function FeedbackBoard({ initialIdeas, totalIdeas = null, votedIds, votesUnavailable = false, userId, isSuperAdmin }: {
  initialIdeas: IdeaRow[];
  /** Every idea on the board, counted; null when the count could not be read. `initialIdeas` is the top 400 at most. */
  totalIdeas?: number | null;
  votedIds: string[];
  /** The votes read failed on the server: voting is paused and no pill claims a state. */
  votesUnavailable?: boolean; userId: string; isSuperAdmin: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale().code;
  const [ideas, setIdeas] = useState<IdeaRow[]>(initialIdeas);
  const [voted, setVoted] = useState<string[]>(votedIds);
  const [sort, setSort] = useState<FeedbackSort>('top');
  const [statusFilter, setStatusFilter] = useState<FeedbackStatus | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [kindFilter, setKindFilter] = useState<FeedbackKind | 'all'>('all');
  const [search, setSearch] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  const visible = useMemo(() => {
    const filtered = ideas.filter((i) =>
      (statusFilter === 'all' || i.status === statusFilter) &&
      (categoryFilter === 'all' || i.category === categoryFilter) &&
      (kindFilter === 'all' || (i.kind ?? 'idea') === kindFilter));
    return sortIdeas(searchIdeas(filtered, search), sort);
  }, [ideas, sort, statusFilter, categoryFilter, kindFilter, search]);

  // A filter/search is narrowing the list when fewer than all ideas show.
  const isFiltered = statusFilter !== 'all' || categoryFilter !== 'all' || kindFilter !== 'all' || search.trim() !== '';

  function handleVote(ideaId: string, nowVoted: boolean, count: number | undefined) {
    setVoted((prev) => (nowVoted ? (prev.includes(ideaId) ? prev : [...prev, ideaId]) : prev.filter((id) => id !== ideaId)));
    setIdeas((prev) => prev.map((i) => i.id === ideaId
      ? { ...i, vote_count: typeof count === 'number' ? count : Math.max(0, i.vote_count + (nowVoted ? 1 : -1)) }
      : i));
  }
  function handleStatus(ideaId: string, status: FeedbackStatus) {
    setIdeas((prev) => prev.map((i) => i.id === ideaId ? { ...i, status } : i));
  }
  function handleCreated(idea: IdeaRow) {
    setIdeas((prev) => [idea, ...prev]);
    setVoted((prev) => [...prev, idea.id]); // your own idea starts self-voted
  }

  const pill = (active: boolean) => cn(
    'rounded-full border px-3 py-1 text-xs font-semibold transition',
    active ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:border-brand/40 hover:text-fg',
  );

  return (
    <>
      {/* Share your idea — the primary inline submission card. */}
      <section className="rounded-2xl border border-border bg-surface/40 p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand/15 text-brand-text"><Lightbulb className="h-5 w-5" /></span>
          <div>
            <h2 className="text-base font-bold sm:text-lg">{t('feedbackFeedbackBoard.shareYourIdea')}</h2>
            <p className="text-xs text-muted">{t('feedbackFeedbackBoard.smallIdeasBigImpact')}</p>
          </div>
        </div>
        <ShareIdeaForm userId={userId} onCreated={handleCreated} />
      </section>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-bold sm:text-xl">{t('feedbackFeedbackBoard.popularIdeas')}</h2>
        <span className="rounded-full bg-elevated px-2 py-0.5 text-xs font-semibold text-muted tabular-nums">
          {isFiltered ? `${visible.length} of ${ideas.length}` : ideas.length}
        </span>
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('feedbackFeedbackBoard.searchIdeas')}
            aria-label={t('feedbackFeedbackBoard.searchIdeas')}
            className="h-9 w-full rounded-lg border border-border bg-bg pl-9 pr-8 text-sm outline-none transition focus:border-brand"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} aria-label={t('feedbackFeedbackBoard.clearSearch')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-fg">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Sort + filters */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="mr-1 inline-flex rounded-xl border border-border bg-surface/40 p-0.5">
          {SORTS.map((s) => (
            <button key={s.id} onClick={() => setSort(s.id)}
              className={cn('rounded-lg px-3 py-1.5 text-xs font-semibold transition', sort === s.id ? 'bg-brand text-white' : 'text-muted hover:text-fg')}>
              {s.label}
            </button>
          ))}
        </div>
        <Filter className="h-4 w-4 text-muted" />
        <button onClick={() => setStatusFilter('all')} className={pill(statusFilter === 'all')}>{t('feedbackFeedbackBoard.allStatus')}</button>
        {FILTERABLE_STATUSES.map((s) => (
          <button key={s} onClick={() => setStatusFilter(s)} className={pill(statusFilter === s)}>{STATUS_META[s].label}</button>
        ))}
        <span className="mx-1 h-4 w-px bg-border" aria-hidden />
        <button onClick={() => setKindFilter('all')} className={pill(kindFilter === 'all')}>{t('feedbackFeedbackBoard.allTypes')}</button>
        {KIND_ORDER.map((k) => (
          <button key={k} onClick={() => setKindFilter(k)} className={pill(kindFilter === k)}>{KIND_META[k].emoji} {KIND_META[k].label}</button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button onClick={() => setCategoryFilter('all')} className={pill(categoryFilter === 'all')}>{t('feedbackFeedbackBoard.allCategories')}</button>
        {CATEGORY_ORDER.map((c) => (
          <button key={c} onClick={() => setCategoryFilter(c)} className={pill(categoryFilter === c)}>{CATEGORY_META[c].emoji} {CATEGORY_META[c].label}</button>
        ))}
      </div>

      {totalIdeas !== null && totalIdeas > initialIdeas.length && (
        <p className="mt-4 text-xs text-muted">{t('feedbackFeedbackBoard.theBoardListsTheTop', { shown: initialIdeas.length.toLocaleString(locale), total: totalIdeas.toLocaleString(locale) })}</p>
      )}

      {votesUnavailable && (
        <p role="status" className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/5 px-4 py-2 text-xs text-amber-600">{t('feedbackFeedbackBoard.yourVotesCouldNotBeRead')}</p>
      )}

      {/* List */}
      <div ref={listRef} className="mt-5 space-y-3">
        {visible.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border py-16 text-center">
            <p className="text-sm font-semibold">{t('feedbackFeedbackBoard.noIdeasMatchTheseFilters')}</p>
            <p className="mt-1 text-xs text-muted">{t('feedbackFeedbackBoard.tryClearingAFilterOrAdd')}</p>
            <button
              onClick={() => { setStatusFilter('all'); setCategoryFilter('all'); setKindFilter('all'); setSearch(''); }}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-border px-4 py-2 text-sm font-semibold hover:bg-elevated">
              {t('feedbackFeedbackBoard.clearFilters')}
            </button>
          </div>
        ) : visible.map((idea) => (
          <IdeaCard key={idea.id} idea={idea} voted={voted.includes(idea.id)} votesUnavailable={votesUnavailable}
            onVote={(nowVoted, count) => handleVote(idea.id, nowVoted, count)} isSuperAdmin={isSuperAdmin}
            onStatus={(s) => handleStatus(idea.id, s)} />
        ))}
      </div>
    </>
  );
}
