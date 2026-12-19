'use client';

import { useMemo, useState } from 'react';
import { Vote, Plus, Trash2, Check, Trophy, Lock, Plane, Sparkles, Wallet, MapPin, AlertTriangle, Leaf } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { AiInsight } from '@/components/ai/ai-insight';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { datetimeLocalToInstant } from '@/lib/time/datetime-local';
import { readAllByIdAsQuery } from '@/lib/supabase/read-all';
import { tallyPoll, voterCount, memberSelections, isPollClosed, type VoteLike, type OptionLike } from '@/lib/voting/polls';
import { facilitateConsensus, budgetCapForCategory, type ConsensusOption } from '@/lib/voting/consensus';
import { WhyThis } from '@/components/ai/why-this';
import { explainConsensus } from '@/lib/ai/explanation';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { formatCents } from '@/lib/wallet/ledger';
import { isManager } from '@/lib/constants/roles';
import { deletePollAction, setPollStatusAction } from '@/app/(app)/dashboard/voting/actions';

type Poll = Tables<'family_polls'>;
type Option = Tables<'family_poll_options'>;
type VoteRow = Tables<'family_poll_votes'>;
type BudgetRow = Pick<Tables<'budgets'>, 'category' | 'amount'>;
type VacationLite = { id: string; title: string };

type OptionDraft = { label: string; cost: string; travel: string; tags: string };
const blankOption = (): OptionDraft => ({ label: '', cost: '', travel: '', tags: '' });
const blank = () => ({
  question: '', description: '', kind: 'single', vacation_id: '', closes_at: '',
  decision_category: 'general', budget: '', required_tags: '',
  options: [blankOption(), blankOption()],
});
type Form = ReturnType<typeof blank>;

// Stored as the id; the reader sees its label (audit C1-S9-127).
const CATEGORIES = ['general', 'meal', 'vacation', 'shopping', 'activity'];
const categoryLabel = (tr: (key: string) => string, c: string) => CATEGORIES.includes(c) ? tr(`votingModule.category.${c}`) : c;

const parseTags = (s: string): string[] =>
  s.split(',').map((t) => t.trim()).filter(Boolean);
// family_polls.budget_cents, family_poll_options.cost_cents and budgets.amount
// have no currency column, and the forms take dollars ("Cost $", "Budget cap ($)"),
// so the money is USD. The reader's locale decides only where the symbol goes and
// how the digits group (I18N-003).
const CURRENCY = 'USD';
/**
 * Every option and vote the family has, read in id order to the end. The tally,
 * "N voted", the consensus and the member's own selections are all SUMS over
 * these rows; an unpaged read hands back an arbitrary 1,000 once a family's
 * history passes that, which understated the newest poll and could drop the
 * member's own vote (so tapping it inserted a duplicate instead of removing
 * it). Past this ceiling the read fails and the page says so, rather than
 * counting a prefix.
 */
const POLL_ROWS_MAX = 50_000;

export function VotingModule() {
  const { fmtDateTime } = useFormat();
  const clock = useFamilyClock();
  const tr = useTranslations();
  const locale = useLocale();
  const money = (cents: number) => formatCents(cents, CURRENCY, locale.code);
  const { familyId, userId, selfMember, role } = useApp();
  const { success, error: toastError } = useToast();
  const meId = selfMember?.id ?? null;

  const { data: polls, loading: pollsLoading, error: pollsError, refresh: refreshPolls } = useRealtimeQuery<Poll>({
    table: 'family_polls', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('family_polls').select('*').eq('family_id', familyId).order('created_at', { ascending: false }),
  });
  const { data: options, loading: optionsLoading, error: optionsError, refresh: refreshOptions } = useRealtimeQuery<Option>({
    table: 'family_poll_options', familyId, deps: [familyId],
    fetcher: (sb) => readAllByIdAsQuery<Option>((after, limit) => {
      let q = sb.from('family_poll_options').select('*').eq('family_id', familyId);
      if (after) q = q.gt('id', after);
      return q.order('id').limit(limit);
    }, { max: POLL_ROWS_MAX }),
  });
  const { data: votes, loading: votesLoading, error: votesError, refresh: refreshVotes } = useRealtimeQuery<VoteRow>({
    table: 'family_poll_votes', familyId, deps: [familyId],
    fetcher: (sb) => readAllByIdAsQuery<VoteRow>((after, limit) => {
      let q = sb.from('family_poll_votes').select('*').eq('family_id', familyId);
      if (after) q = q.gt('id', after);
      return q.order('id').limit(limit);
    }, { max: POLL_ROWS_MAX }),
  });
  const { data: vacations, loading: vacationsLoading, error: vacationsError, refresh: refreshVacations } = useRealtimeQuery<VacationLite>({
    table: 'vacations', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('vacations').select('id, title').eq('family_id', familyId).order('created_at', { ascending: false }),
  });
  // Reasoning context: the family's real budgets fund the consensus when a poll
  // has a spending category but no explicit cap.
  const { data: budgets, loading: budgetsLoading, error: budgetsError, refresh: refreshBudgets } = useRealtimeQuery<BudgetRow>({
    table: 'budgets', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('budgets').select('category, amount').eq('family_id', familyId),
  });

  const loading = pollsLoading || optionsLoading || votesLoading || vacationsLoading || budgetsLoading;
  const error = pollsError || optionsError || votesError || vacationsError || budgetsError;
  const refresh = () => { void refreshPolls(); void refreshOptions(); void refreshVotes(); void refreshVacations(); void refreshBudgets(); };

  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<Form | null>(null);
  const optionsByPoll = useMemo(() => {
    const m = new Map<string, Option[]>();
    for (const o of options ?? []) { const a = m.get(o.poll_id) ?? []; a.push(o); m.set(o.poll_id, a); }
    return m;
  }, [options]);
  const votesByPoll = useMemo(() => {
    const m = new Map<string, VoteRow[]>();
    for (const v of votes ?? []) { const a = m.get(v.poll_id) ?? []; a.push(v); m.set(v.poll_id, a); }
    return m;
  }, [votes]);
  const vacationName = (id: string | null) => (id ? (vacations ?? []).find((v) => v.id === id)?.title ?? null : null);

  async function createPoll(e: React.FormEvent) {
    e.preventDefault();
    // A pending button AND a re-entrance guard. The guard is not redundant:
    // `disabled` covers the click, this covers the ENTER KEY, which submits the
    // form without touching the button at all.
    //
    // preventDefault() stays ABOVE it. Returning before it on the second submit
    // would hand the form to the browser's own native submission — a full page
    // navigation — which is worse than the double insert this exists to stop.
    if (saving) return;
    setSaving(true);
    try {
      if (!form) return;
      // Said out loud: a blank (or all-spaces) question used to return here in
      // silence, so "Create poll" looked like a button that did nothing.
      if (!form.question.trim()) return toastError(tr('votingModule.addAQuestion'));
      const opts = form.options.filter((o) => o.label.trim());
      if (opts.length < 2) return toastError(tr('votingModule.addAtLeastTwoOptions'));
      // The deadline is typed on the FAMILY's clock. `new Date(value)` read it
      // in the device's zone, so a New York family's 8:00 PM set from a phone
      // in Los Angeles closed the poll at 11:00 PM Eastern (TIME-003).
      const closesAt = form.closes_at ? datetimeLocalToInstant(form.closes_at, clock.timeZone) : null;
      if (form.closes_at && !closesAt) return toastError(tr('errors.thatTimeIsNotOnTheFamilysClock'));
      const supabase = createClient();
      const { data: poll, error } = await supabase.from('family_polls').insert({
        family_id: familyId,
        vacation_id: form.vacation_id || null,
        question: form.question.trim(),
        description: form.description.trim() || null,
        kind: form.kind,
        decision_category: form.decision_category,
        budget_cents: form.budget ? Math.round(Number(form.budget) * 100) : null,
        required_tags: parseTags(form.required_tags),
        closes_at: closesAt,
        created_by: userId,
      }).select('id').single();
      if (error || !poll) return toastError(describeDbError(error, tr('votingModule.couldNotCreate')));
      const { error: oErr } = await supabase.from('family_poll_options').insert(
        opts.map((o, i) => ({
          family_id: familyId, poll_id: poll.id, label: o.label.trim(), sort: i,
          cost_cents: o.cost.trim() ? Math.round(Number(o.cost) * 100) : null,
          travel_minutes: o.travel.trim() ? Math.round(Number(o.travel)) : null,
          tags: parseTags(o.tags),
        })),
      );
      if (oErr) {
        // The poll row is already committed. Left in place it showed as a poll
        // nobody could vote on, and pressing Create again (the form stays open)
        // added a second one. Take it back before reporting, and confirm that
        // it went.
        const { data: rolledBack, error: rollbackError } = await supabase.from('family_polls')
          .delete().eq('id', poll.id).eq('family_id', familyId).select('id');
        if (rollbackError || wroteNoRows(rolledBack)) {
          console.error('[voting] could not remove a poll whose options failed', { pollId: poll.id, error: rollbackError ?? 'no rows deleted' });
        }
        return toastError(describeDbError(oErr));
      }
      // None of the three poll tables is in the realtime publication
      // (lib/realtime/published-tables.ts), so nothing else brings the new poll
      // to this screen: "Poll created" used to sit over a list without it until
      // a reload. Options first, so the poll never shows with none to tap.
      await refreshOptions();
      await refreshPolls();
      success(tr('votingModule.pollCreated'));
      setForm(null);
    } finally {
      setSaving(false);
    }
  }

  async function vote(poll: Poll, optionId: string) {
    if (!meId) return toastError(tr('votingModule.joinTheFamilyAsA'));
    // `closed` on the button is worked out when the page rendered, and nothing
    // re-renders it at `closes_at`: a page opened at 7:55 still took a vote at
    // 8:05 on a poll that closed at 8:00. Asked again at the tap.
    if (isPollClosed(poll.status, poll.closes_at, new Date())) return toastError(tr('votingModule.thisPollIsClosed'));
    const supabase = createClient();
    // And asked of the DATABASE, not only of this screen: family_polls is not
    // in the realtime publication, so a poll a parent closed on another phone
    // still reads 'open' here until a reload, and nothing in the database
    // refuses a vote on a closed poll. Read its status and deadline now; a read
    // that fails writes nothing.
    const { data: current, error: currentError } = await supabase.from('family_polls')
      .select('status, closes_at').eq('id', poll.id).eq('family_id', familyId).maybeSingle();
    if (currentError || !current) return toastError(describeDbError(currentError, tr('errors.thatChangeWasNotSaved')));
    if (isPollClosed(current.status, current.closes_at, new Date())) {
      toastError(tr('votingModule.thisPollIsClosed'));
      void refreshPolls();
      return;
    }
    const pollVotes = votesByPoll.get(poll.id) ?? [];
    const mine = memberSelections(pollVotes as VoteLike[], meId);
    // These two are keyed by member and option, not by id, and are left
    // unconfirmed on purpose: un-voting a vote that is already gone, or
    // clearing a prior single-choice vote that is not there, is the ordinary
    // case, and the insert below is what the member sees. Audit C1-S9-81.
    // The votes on screen arrive by realtime and can be a moment behind: a
    // second tap before the first vote arrived used to insert again and say
    // "That already exists", and the vote did not change (B11, P-26). So the
    // list is re-read after every write, a single-choice poll clears by poll
    // and member rather than by what the screen shows, and a duplicate insert
    // is the vote the member asked for, already there.
    try {
      if (mine.has(optionId)) {
        const { error: unErr } = await supabase.from('family_poll_votes').delete().eq('option_id', optionId).eq('member_id', meId).eq('family_id', familyId);
        if (unErr) toastError(describeDbError(unErr));
        return;
      }
      if (poll.kind === 'single') {
        // Clear the prior selection first; if this fails, do NOT insert or the
        // single-choice poll ends up with two votes for this member. None to
        // clear is the ordinary answer. Audit C1-S9-81.
        const { error: clearErr } = await supabase.from('family_poll_votes').delete().eq('poll_id', poll.id).eq('member_id', meId).eq('family_id', familyId);
        if (clearErr) return toastError(describeDbError(clearErr));
      }
      // Unconfirmed like the two deletes above: an insert either inserts or
      // errors. Audit C1-S9-81.
      const { error } = await supabase.from('family_poll_votes').insert({ family_id: familyId, poll_id: poll.id, option_id: optionId, member_id: meId });
      if (error && error.code !== '23505') toastError(describeDbError(error));
    } finally {
      void refreshVotes();
    }
  }

  // A poll is run — closed, reopened, removed — by the person who asked it or
  // by a parent or another adult, and only through the checked server actions
  // (app/(app)/dashboard/voting/actions.ts). Written from here, any member
  // could close or delete anyone's poll; RLS on family_polls still allows it
  // (the database half needs a schema change).
  const mayRun = (poll: Poll) => isManager(role) || (!!poll.created_by && poll.created_by === userId);

  async function setStatus(poll: Poll, status: 'open' | 'closed') {
    // The action clears a past deadline on a reopen and confirms the row it
    // changed (Audit C1-S9-81).
    try {
      const result = await setPollStatusAction(poll.id, status);
      if (!result.ok) toastError(result.error);
    } catch (cause) {
      toastError(describeDbError(cause));
    } finally {
      // family_polls is not in the realtime publication: the screen re-reads,
      // so its own Close takes effect here without a reload.
      void refreshPolls();
    }
  }
  async function remove(id: string) {
    if (!confirm(tr('votingModule.deleteThisPoll'))) return;
    try {
      const result = await deletePollAction(id);
      if (!result.ok) toastError(result.error); else success(tr('votingModule.deleted'));
    } catch (cause) {
      toastError(describeDbError(cause));
    } finally {
      void refreshPolls();
    }
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={tr('votingModule.couldNotLoadFamilyVoting')} onRetry={refresh} />;
  const all = polls ?? [];
  const budgetRows = budgets ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-base font-semibold"><Vote className="h-4 w-4 text-brand-text" /> {tr('voting.groupVoting')}</h1>
          <p className="mt-0.5 text-xs text-muted">{tr('voting.theFamilyVotesBubalyWeighsIt')}</p>
        </div>
        <div className="flex items-center gap-2">
          <AiInsight kind="votes" iconOnly />
          <Button onClick={() => setForm(blank())}><Plus className="h-4 w-4" /> {tr('voting.newPoll')}</Button>
        </div>
      </div>

      {all.length === 0 ? (
        <EmptyState icon={Vote} title={tr('voting.noPollsYet')} description={tr('votingModule.createAPollToMake')} />
      ) : all.map((p) => {
        const opts = (optionsByPoll.get(p.id) ?? []) as Option[];
        const pollVotes = (votesByPoll.get(p.id) ?? []) as VoteRow[];
        const tally = tallyPoll(opts as OptionLike[], pollVotes as VoteLike[]);
        const mine = meId ? memberSelections(pollVotes as VoteLike[], meId) : new Set<string>();
        const closed = isPollClosed(p.status, p.closes_at);
        const vac = vacationName(p.vacation_id);

        // ── AI facilitation ────────────────────────────────────────────────
        const budgetCents = typeof p.budget_cents === 'number'
          ? p.budget_cents
          : budgetCapForCategory(p.decision_category, budgetRows);
        const requiredTags = p.required_tags ?? [];
        const consensusOptions: ConsensusOption[] = opts.map((o) => ({
          id: o.id, label: o.label,
          votes: pollVotes.filter((v) => v.option_id === o.id).length,
          costCents: o.cost_cents ?? undefined,
          travelMinutes: o.travel_minutes ?? undefined,
          tags: o.tags ?? [],
        }));
        const consensus = facilitateConsensus(consensusOptions, {
          budgetCents: budgetCents ?? undefined,
          requiredTags,
        }, locale.code, tr);
        const rankById = new Map(consensus.ranked.map((r) => [r.id, r]));
        const hasMetrics = opts.some((o) => o.cost_cents != null || o.travel_minutes != null || (o.tags ?? []).length > 0);
        const facilitated = hasMetrics || typeof budgetCents === 'number' || requiredTags.length > 0;

        return (
          <div key={p.id} className="rounded-2xl border border-border bg-surface/40 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">{p.question}</p>
                  {p.decision_category !== 'general' && (
                    <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted">{categoryLabel(tr, p.decision_category)}</span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {p.kind === 'multi' ? 'Multiple choice' : 'Single choice'} · {voterCount(pollVotes as VoteLike[])} voted
                  {vac ? <> · <Plane className="inline h-3 w-3" /> {vac}</> : ''}
                  {/* A wallet, not a dollar-sign icon: the formatted amount already
                      carries its symbol where the reader's locale puts it, and a
                      "$" glyph in front would print it twice ("$ 2.768,50 $"). */}
                  {typeof budgetCents === 'number' ? <> · <Wallet className="inline h-3 w-3" /> {p.budget_cents == null
                    ? tr('voting.budgetFromYourBudget', { amount: money(budgetCents) })
                    : tr('voting.budgetAmount', { amount: money(budgetCents) })}</> : ''}
                  {requiredTags.length > 0 ? <> · <Leaf className="inline h-3 w-3" /> {requiredTags.join(', ')}</> : ''}
                  {p.closes_at ? ` · closes ${fmtDateTime(p.closes_at)}` : ''}
                  {closed && <span className="ml-1 inline-flex items-center gap-1 text-amber-500"><Lock className="h-3 w-3" /> closed</span>}
                </p>
                {p.description && <p className="mt-1 text-sm text-muted">{p.description}</p>}
              </div>
              {mayRun(p) && (
                <div className="flex shrink-0 items-center gap-2 text-xs">
                  <button onClick={() => setStatus(p, closed ? 'open' : 'closed')} className="text-muted hover:text-fg hover:underline">{closed ? 'Reopen' : 'Close'}</button>
                  <button onClick={() => remove(p.id)} className="text-muted hover:text-danger" aria-label={tr('voting.delete')}><Trash2 className="h-4 w-4" /></button>
                </div>
              )}
            </div>

            {/* AI consensus */}
            {facilitated && consensus.recommendation && (
              <div className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                <div className="flex items-center gap-2 text-sm">
                  <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>
                    {tr('voting.bubalyRecommends')} <strong>{consensus.recommendation.label}</strong> — {consensus.recommendation.rationale}
                  </span>
                </div>
                {consensus.totalVotes > 0 && (
                  <p className="mt-1 pl-6 text-xs text-emerald-300/80">
                    {consensus.consensusLevel >= 0.6 ? 'Strong agreement' : consensus.consensusLevel >= 0.4 ? 'Leaning one way' : 'Split vote'} · {consensus.totalVotes} vote{consensus.totalVotes === 1 ? '' : 's'} cast
                  </p>
                )}
                <div className="mt-2 pl-6">
                  <WhyThis
                    surface="voting" refId={p.id} refKind={p.decision_category}
                    explanation={explainConsensus({
                      label: consensus.recommendation.label,
                      rationale: consensus.recommendation.rationale,
                      votes: consensus.recommendation.votes,
                      votePct: consensus.recommendation.votePct,
                      blendedScore: consensus.recommendation.blendedScore,
                      totalVotes: consensus.totalVotes,
                      consensusLevel: consensus.consensusLevel,
                      budgetCents: budgetCents ?? null,
                    }, locale.code, tr)}
                  />
                </div>
              </div>
            )}
            {facilitated && consensus.conflicts.map((c, i) => (
              <div key={i} className="mt-2 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>{c}</span>
              </div>
            ))}

            <div className="mt-3 space-y-2">
              {tally.map((t) => {
                const selected = mine.has(t.optionId);
                const opt = opts.find((o) => o.id === t.optionId);
                const rank = rankById.get(t.optionId);
                const isRec = consensus.recommendation?.id === t.optionId;
                return (
                  <button
                    key={t.optionId}
                    onClick={() => !closed && vote(p, t.optionId)}
                    disabled={closed}
                    className={cn(
                      'relative block w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-sm transition',
                      selected ? 'border-brand' : rank && !rank.feasible ? 'border-rose-500/40' : isRec ? 'border-emerald-500/40' : 'border-border',
                      closed ? 'cursor-default' : 'hover:border-brand/60',
                    )}
                  >
                    <span className="absolute inset-y-0 left-0 bg-brand/10" style={{ width: `${t.pct}%` }} aria-hidden />
                    <span className="relative flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        {selected && <Check className="h-3.5 w-3.5 text-brand-text" />}
                        {isRec && <Sparkles className="h-3.5 w-3.5 text-emerald-400" />}
                        {t.leading && t.count > 0 && <Trophy className="h-3.5 w-3.5 text-amber-500" />}
                        {t.label}
                      </span>
                      <span className="text-muted">{t.count} · {t.pct}%</span>
                    </span>
                    {facilitated && (opt?.cost_cents != null || opt?.travel_minutes != null || (opt?.tags?.length ?? 0) > 0 || (rank && !rank.feasible)) && (
                      <span className="relative mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                        {opt?.cost_cents != null && <span className="inline-flex items-center gap-1"><Wallet className="h-3 w-3" />{money(opt.cost_cents)}</span>}
                        {opt?.travel_minutes != null && <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{opt.travel_minutes}m</span>}
                        {(opt?.tags ?? []).map((tag) => <span key={tag} className="rounded-full bg-muted/10 px-1.5 py-0.5">{tag}</span>)}
                        {rank && !rank.feasible && <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-1.5 py-0.5 text-rose-300">{rank.violations[0]}</span>}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {!meId && <p className="mt-2 text-xs text-muted">{tr('voting.youNeedAFamilyMemberProfile')}</p>}
          </div>
        );
      })}

      {form && (
        <Modal open onClose={() => setForm(null)} title={tr('voting.newPoll')}>
          <form onSubmit={createPoll} className="space-y-3">
            <Field label={tr('voting.question')}>{(id) => <Input id={id} required value={form.question} onChange={(e) => setForm({ ...form, question: e.target.value })} placeholder={tr('voting.whereShouldWeGoThisSummer')} />}</Field>
            <Field label={tr('voting.descriptionOptional')}>{(id) => <Textarea id={id} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('voting.category')}>{(id) => <Select id={id} value={form.decision_category} onChange={(e) => setForm({ ...form, decision_category: e.target.value })}>{CATEGORIES.map((v) => <option key={v} value={v}>{categoryLabel(tr, v)}</option>)}</Select>}</Field>
              <Field label={tr('voting.type')}>{(id) => <Select id={id} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="single">{tr('voting.singleChoice')}</option><option value="multi">{tr('voting.multipleChoice')}</option></Select>}</Field>
              <Field label={tr('voting.budgetCapOptional')}>{(id) => <Input id={id} type="number" inputMode="decimal" min="0" step="0.01" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} placeholder={tr('voting.usesYourBudgetIfBlank')} />}</Field>
              <Field label={tr('voting.closesOptional')}>{(id) => <Input id={id} type="datetime-local" value={form.closes_at} onChange={(e) => setForm({ ...form, closes_at: e.target.value })} />}</Field>
            </div>
            <Field label={tr('voting.requiredTagsOptionalCommaSeparated')}>{(id) => <Input id={id} value={form.required_tags} onChange={(e) => setForm({ ...form, required_tags: e.target.value })} placeholder={tr('voting.vegetarianGlutenFree')} />}</Field>
            {(vacations ?? []).length > 0 && (
              <Field label={tr('voting.linkToATripOptional')}>{(id) => <Select id={id} value={form.vacation_id} onChange={(e) => setForm({ ...form, vacation_id: e.target.value })}><option value="">{tr('voting.none')}</option>{(vacations ?? []).map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}</Select>}</Field>
            )}
            <Field label={tr('voting.options')}>
              {() => (
                <div className="space-y-2">
                  {form.options.map((opt, i) => (
                    <div key={i} className="rounded-lg border border-border p-2">
                      <div className="flex gap-2">
                        <Input value={opt.label} onChange={(e) => { const o = [...form.options]; o[i] = { ...o[i], label: e.target.value }; setForm({ ...form, options: o }); }} placeholder={tr('voting.optionN', { n: i + 1 })} />
                        {form.options.length > 2 && <button type="button" onClick={() => setForm({ ...form, options: form.options.filter((_, j) => j !== i) })} className="text-muted hover:text-danger" aria-label={tr('voting.removeOption')}><Trash2 className="h-4 w-4" /></button>}
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        <Input type="number" inputMode="decimal" min="0" step="0.01" value={opt.cost} onChange={(e) => { const o = [...form.options]; o[i] = { ...o[i], cost: e.target.value }; setForm({ ...form, options: o }); }} placeholder={tr('voting.cost')} aria-label={tr('voting.optionNCost', { n: i + 1 })} />
                        <Input type="number" min="0" max="2147483647" value={opt.travel} onChange={(e) => { const o = [...form.options]; o[i] = { ...o[i], travel: e.target.value }; setForm({ ...form, options: o }); }} placeholder={tr('voting.travelMin')} aria-label={tr('voting.optionNTravel', { n: i + 1 })} />
                        <Input value={opt.tags} onChange={(e) => { const o = [...form.options]; o[i] = { ...o[i], tags: e.target.value }; setForm({ ...form, options: o }); }} placeholder="tags" aria-label={tr('voting.optionNTags', { n: i + 1 })} />
                      </div>
                    </div>
                  ))}
                  <button type="button" onClick={() => setForm({ ...form, options: [...form.options, blankOption()] })} className="text-xs font-semibold text-brand-text">{tr('voting.addOption')}</button>
                </div>
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>{tr('voting.cancel')}</Button>
              <Button type="submit" loading={saving}>{tr('voting.createPoll')}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
