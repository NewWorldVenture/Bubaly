'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Plus, Trash2, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { AiInsight } from '@/components/ai/ai-insight';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { useFormat } from '@/components/i18n/use-format';
import { SavingsCoachCard } from '@/components/modules/savings-coach-card';
import { SubscriptionPriceHistoryReview } from '@/components/modules/subscription-price-history-review';
import { usd as usdIn } from '@/lib/finance/splits';
import { projectedNextCharge } from '@/lib/finance/recurring';
import {
  CADENCES, SUB_STATUSES, monthlyCostCents, annualCostCents, summarizeSubscriptions, isStale, wastedMonthlyCents, subscriptionUsage,
  type SubLike,
} from '@/lib/finance/subscriptions';
import type { Tables } from '@/lib/database.types';
import { isManager } from '@/lib/constants/roles';
import {
  candidateAlreadyTracked, subscriptionCandidateDraft, subscriptionReviewContextKey,
  type SubscriptionCandidate, type SubscriptionCandidateResponse, type SubscriptionReviewContext, type TrackedCandidateMatch,
} from '@/lib/finance/subscription-candidates';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { todayInZone } from '@/lib/schedule/zoned';

type Sub = Tables<'subscriptions_tracked'>;

// Stored as the English word (and the cadence and status as their ids); each is
// worded in the reader's language when shown (audit C1-S9-121).
const CATEGORIES = ['Streaming', 'Music', 'Software', 'Gaming', 'News', 'Fitness', 'Cloud', 'Membership', 'Other'];
type Tr = (key: string, params?: Record<string, string | number>) => string;
const categoryLabel = (t: Tr, c: string | null) => CATEGORIES.includes(c ?? 'Other') ? t(`subscriptionsModule.category.${(c ?? 'Other').toLowerCase()}`) : (c as string);
const cadenceLabel = (t: Tr, c: string) => (['weekly', 'monthly', 'quarterly', 'yearly'] as string[]).includes(c) ? t(`subscriptionsModule.cadence.${c}`) : c;
const statusLabel = (t: Tr, st: string) => (['active', 'trial', 'paused', 'canceled'] as string[]).includes(st) ? t(`subscriptionsModule.status.${st}`) : st;
const pricePer = (t: Tr, amount: string, c: string) => (['weekly', 'monthly', 'quarterly', 'yearly'] as string[]).includes(c) ? t(`subscriptionsModule.pricePer.${c}`, { amount }) : `${amount}/${c}`;
const blank = () => ({ id: '', name: '', cost: '', cadence: 'monthly', category: 'Streaming', status: 'active', next_charge: '', last_used: '', note: '' });

export function SubscriptionsModule() {
  const { familyId, userId, selfMember, family } = useApp();
  const context: SubscriptionReviewContext = {
    familyId, userId, memberId: selfMember?.id ?? null, role: selfMember?.role ?? null, active: selfMember?.is_active === true,
  };
  // Remount the entire workspace, including any open Add draft, on access changes.
  return <SubscriptionsWorkspace key={subscriptionReviewContextKey(context)} context={context} timezone={family?.timezone ?? 'UTC'} />;
}

export function SubscriptionsWorkspace({ context, timezone = 'UTC' }: { context: SubscriptionReviewContext; timezone?: string }) {
  const { fmtDate } = useFormat();
  // The family's day, for where each charge falls now (lib/finance/recurring.ts).
  const todayKey = todayInZone(timezone);
  const t = useTranslations();
  // Money follows the reader; the currency stays the money's own.
  const locale = useLocale();
  const usd = (cents: number) => usdIn(cents, locale.code);
  const { familyId, userId } = context;
  const { success, error: toastError } = useToast();

  const { data: subs, loading, error, refresh } = useRealtimeQuery<Sub>({
    table: 'subscriptions_tracked', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('subscriptions_tracked').select('*').eq('family_id', familyId).order('status').order('name'),
  });

  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const [candidateDraft, setCandidateDraft] = useState(false);
  const [priceHistoryDraft, setPriceHistoryDraft] = useState<string | null>(null);
  const all = useMemo(() => subs ?? [], [subs]);
  const stats = useMemo(() => summarizeSubscriptions(all as SubLike[]), [all]);
  // Recorded use is a DATE on the family's wall: counted from the family's day
  // (lib/finance/subscriptions.ts), not from this instant at Greenwich.
  const usageNow = todayKey;
  const reviewMonthly = wastedMonthlyCents(all as SubLike[], 60, usageNow);

  async function save(e: React.FormEvent) {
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
      // A nameless save used to do nothing and say nothing.
      if (!form.name.trim()) return toastError(t('actions.nameIsRequired'));
      const row = {
        name: form.name.trim(),
        cost_cents: Math.round(parseFloat(form.cost || '0') * 100),
        cadence: form.cadence,
        category: form.category,
        status: form.status,
        next_charge: form.next_charge || null,
        last_used: form.last_used || null,
        note: form.note.trim() || null,
      };
      const supabase = createClient();
      // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-81.
      const { data: saved, error } = form.id
        ? await supabase.from('subscriptions_tracked').update(row).eq('id', form.id).eq('family_id', familyId).select('id')
        : await supabase.from('subscriptions_tracked').insert({ ...row, family_id: familyId, created_by: userId }).select('id');
      if (error) return toastError(describeDbError(error));
      if (wroteNoRows(saved)) return toastError(t('errors.thatChangeWasNotSaved'));
      success(form.id ? 'Updated' : 'Added');
      setForm(null);
      await refresh();
    } finally {
      setSaving(false);
    }
  }

  // `subscriptions_tracked` is not in the realtime publication
  // (lib/realtime/published-tables.ts): no event will ever redraw this list, so
  // each write below re-reads it. Without that the row a parent just added,
  // canceled or deleted stayed exactly as it was until the page was reloaded.
  async function markUsed(id: string) {
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-81.
    const { data: updated, error } = await createClient().from('subscriptions_tracked').update({ last_used: todayInZone(timezone) }).eq('id', id).eq('family_id', familyId).select('id');
    if (error) toastError(describeDbError(error)); else if (wroteNoRows(updated)) toastError(t('errors.thatChangeWasNotSaved')); else { success(t('subscriptionsModule.markedUsedToday')); await refresh(); }
  }
  async function setStatus(id: string, status: string) {
    const { data: updated2, error } = await createClient().from('subscriptions_tracked').update({ status }).eq('id', id).eq('family_id', familyId).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(updated2)) toastError(t('errors.thatChangeWasNotSaved'));
    else await refresh();
  }
  async function remove(id: string) {
    if (!confirm(t('subscriptionsModule.deleteThisSubscription'))) return;
    const { data: removed, error } = await createClient().from('subscriptions_tracked').delete().eq('id', id).eq('family_id', familyId).select('id');
    if (error) toastError(describeDbError(error)); else if (wroteNoRows(removed)) toastError(t('errors.thatChangeWasNotSaved')); else { success(t('subscriptionsModule.deleted')); await refresh(); }
  }
  function edit(s: Sub, observedCostCents?: number, evidence?: string) {
    setCandidateDraft(false);
    setPriceHistoryDraft(evidence ?? null);
    setForm({ id: s.id, name: s.name, cost: ((observedCostCents ?? s.cost_cents) / 100).toString(), cadence: s.cadence, category: s.category ?? 'Other', status: s.status, next_charge: s.next_charge ?? '', last_used: s.last_used ?? '', note: s.note ?? '' });
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={t('subscriptionsModule.couldNotLoadSubscriptionsRefresh')} onRetry={refresh} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-base font-semibold"><RefreshCw className="h-4 w-4 text-brand-text" /> {t('subscriptions.subscriptionTracking')}</h1>
        <div className="flex items-center gap-2">
          <AiInsight kind="subscriptions" />
          <Button onClick={() => { setCandidateDraft(false); setPriceHistoryDraft(null); setForm(blank()); }}><Plus className="h-4 w-4" /> {t('subscriptions.addSubscription')}</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-border bg-surface/40 p-4"><p className="text-xs text-muted">{t('subscriptions.active')}</p><p className="text-xl font-bold">{stats.active}</p></div>
        <div className="rounded-2xl border border-border bg-surface/40 p-4"><p className="text-xs text-muted">{t('subscriptions.monthly')}</p><p className="text-xl font-bold">{usd(stats.monthlyCents)}</p></div>
        <div className="rounded-2xl border border-border bg-surface/40 p-4"><p className="text-xs text-muted">{t('subscriptions.annual')}</p><p className="text-xl font-bold">{usd(stats.annualCents)}</p></div>
        <div className="rounded-2xl border border-border bg-surface/40 p-4"><p className="text-xs text-muted">{t('subscriptions.usageReviewMo')}</p><p className={`text-xl font-bold ${reviewMonthly > 0 ? 'text-amber-500' : ''}`}>{usd(reviewMonthly)}</p></div>
      </div>

      <SavingsCoachCard />

      <SubscriptionCandidateReview key={subscriptionReviewContextKey(context)} context={context} tracked={all} onPrefill={(candidate) => {
        setCandidateDraft(true);
        setPriceHistoryDraft(null);
        setForm({ ...blank(), ...subscriptionCandidateDraft(candidate) });
      }} />

      {reviewMonthly > 0 && (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <p>{t('subscriptions.subscriptionsTotaling')} <strong>{t('subscriptionsModule.pricePer.monthly', { amount: usd(reviewMonthly) })}</strong>{' '}{t('subscriptionsModule.haveRecordedUseMoreThan')}</p>
        </div>
      )}

      <div className="space-y-2">
        {all.length === 0 ? (
          <EmptyState icon={RefreshCw} title={t('subscriptions.noSubscriptionsTracked')} description={t('subscriptionsModule.addStreamingAppsAndMemberships')} />
        ) : all.map((s) => {
          // Where the charge falls today: the stored date is a hand-typed anchor
          // nobody rolls, so shown as written it named a day already gone.
          const nextOn = projectedNextCharge(s.next_charge, s.cadence, todayKey);
          const usage = subscriptionUsage(s, usageNow);
          const stale = isStale(s as SubLike, 60, usageNow);
          const canceled = s.status === 'canceled';
          return (
            <div key={s.id} className="flex flex-col items-start justify-between gap-3 rounded-xl border border-border bg-surface/40 p-3 sm:flex-row">
              <div className="min-w-0 w-full">
                <p className={`font-medium ${canceled ? 'text-muted line-through' : ''}`}>
                  {s.name} <span className="text-muted">· {pricePer(t, usd(s.cost_cents), s.cadence)}</span>
                  {stale && !canceled && <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-500"><AlertTriangle className="h-3 w-3" /> {t('subscriptions.reviewUsage')}</span>}
                  {s.status === 'trial' && <span className="ml-2 rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] text-blue-400">{statusLabel(t, 'trial')}</span>}
                </p>
                <p className="text-xs text-muted">
                  {categoryLabel(t, s.category)} · {t('subscriptionsModule.pricePer.monthly', { amount: usd(monthlyCostCents(s.cost_cents, s.cadence)) })} · {t('subscriptionsModule.pricePer.yearly', { amount: usd(annualCostCents(s.cost_cents, s.cadence)) })}
                  {nextOn ? ` · ${t('subscriptionsModule.nextOn', { date: fmtDate(nextOn) })}` : ''}
                  {' · '}{usage.state === 'recorded' ? t('subscriptionsModule.usage.recorded', { date: fmtDate(usage.lastUsed) })
                    : usage.state === 'unknown' ? t('subscriptionsModule.usage.unknown')
                      : usage.state === 'future' ? t('subscriptionsModule.usage.future')
                        : t('subscriptionsModule.usage.invalid')}
                </p>
                <SubscriptionPriceHistoryReview
                  key={JSON.stringify([subscriptionReviewContextKey(context), s.id, s.name, s.cost_cents, s.cadence, s.note, s.status, s.last_used, s.next_charge, s.category])}
                  context={context}
                  subscription={{ id: s.id, name: s.name, costCents: s.cost_cents, cadence: s.cadence, note: s.note }}
                  onPrefill={(charge) => edit(s, charge.amountCents, t('subscriptions.prefillNote', { amount: (charge.amountCents / 100).toFixed(2), date: charge.date, id: charge.recordId }))}
                />
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs">
                {!canceled && <button onClick={() => markUsed(s.id)} className="inline-flex items-center gap-1 text-muted hover:text-success" title={t('subscriptions.markUsedToday')}><CheckCircle2 className="h-4 w-4" /></button>}
                <button onClick={() => setStatus(s.id, canceled ? 'active' : 'canceled')} className="text-muted hover:text-fg hover:underline">{canceled ? 'Reactivate' : 'Cancel'}</button>
                <button onClick={() => edit(s)} className="text-muted hover:text-fg hover:underline">{t('subscriptions.edit')}</button>
                <button onClick={() => remove(s.id)} className="text-muted hover:text-danger" aria-label={t('subscriptions.delete')}><Trash2 className="h-4 w-4" /></button>
              </div>
            </div>
          );
        })}
      </div>

      {form && (
        <Modal open onClose={() => setForm(null)} title={form.id ? t('dialogTitle.editSubscription') : t('dialogTitle.addSubscription')}
          description={candidateDraft ? 'This draft comes from recorded expenses. Confirm the name, USD cost, cadence and status, then Save. Usage and the next charge are still unknown.' : priceHistoryDraft ?? undefined}>
          <form onSubmit={save} className="space-y-3">
            <Field label={t('subscriptions.name')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('subscriptions.netflixSpotify')} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('subscriptions.cost')}>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" min="0" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />}</Field>
              <Field label={t('subscriptions.billing')}>{(id) => <Select id={id} value={form.cadence} onChange={(e) => setForm({ ...form, cadence: e.target.value })}>{CADENCES.map((c) => <option key={c} value={c}>{cadenceLabel(t, c)}</option>)}</Select>}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('subscriptions.category')}>{(id) => <Select id={id} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(t, c)}</option>)}</Select>}</Field>
              <Field label={t('subscriptions.status')}>{(id) => <Select id={id} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{SUB_STATUSES.map((c) => <option key={c} value={c}>{statusLabel(t, c)}</option>)}</Select>}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('subscriptions.nextCharge')}>{(id) => <Input id={id} type="date" value={form.next_charge} onChange={(e) => setForm({ ...form, next_charge: e.target.value })} />}</Field>
              <Field label={t('subscriptions.lastUsed')} hint={t('subscriptionsModule.lastUsedHint')}>{(id) => <Input id={id} type="date" value={form.last_used} onChange={(e) => setForm({ ...form, last_used: e.target.value })} />}</Field>
            </div>
            <Field label={t('subscriptions.note')}>{(id) => <Textarea id={id} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />}</Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>{t('subscriptions.cancel')}</Button>
              <Button type="submit" loading={saving}>{candidateDraft ? 'Save subscription' : form.id ? 'Save' : 'Add'}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export function SubscriptionCandidateReview({ context, tracked, onPrefill }: {
  context: SubscriptionReviewContext; tracked: readonly TrackedCandidateMatch[]; onPrefill: (candidate: SubscriptionCandidate) => void;
}) {
  const t = useTranslations();
  const contextKey = subscriptionReviewContextKey(context);
  const canReview = !!context.userId && !!context.memberId && context.active && isManager(context.role);
  const [review, setReview] = useState<{ contextKey: string; generation: number; loading: boolean; result: SubscriptionCandidateResponse | null; error: string | null }>({ contextKey, generation: 0, loading: false, result: null, error: null });
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const currentContext = useRef(contextKey);
  currentContext.current = contextKey;
  useEffect(() => () => {
    generation.current += 1;
    request.current?.abort();
  }, [contextKey]);
  const visibleReview = review.contextKey === contextKey ? review : { contextKey, generation: generation.current, loading: false, result: null, error: null };

  async function load() {
    if (!canReview || visibleReview.loading) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const scan = ++generation.current;
    const isCurrent = () => !controller.signal.aborted && generation.current === scan && currentContext.current === contextKey;
    setReview({ contextKey, generation: scan, loading: true, result: null, error: null });
    try {
      const response = await fetch('/api/subscriptions/candidates', { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
      if (!isCurrent()) return;
      const result = await response.json() as SubscriptionCandidateResponse & { error?: string };
      if (!isCurrent()) return;
      if (!response.ok) throw new Error(result.error || 'Recorded expenses could not be reviewed. Try again.');
      if (result.familyId !== context.familyId || !result.context || subscriptionReviewContextKey(result.context) !== contextKey
        || !Array.isArray(result.candidates) || !result.window
        || result.candidates.some((candidate) => candidate.currency !== 'USD' || !Array.isArray(candidate.evidence))) {
        throw new Error('The review did not match the current account or family. Refresh and try again.');
      }
      setReview({ contextKey, generation: scan, loading: false, result, error: null });
    } catch (error) {
      if (isCurrent()) setReview({ contextKey, generation: scan, loading: false, result: null, error: error instanceof Error ? error.message : 'Recorded expenses could not be reviewed. Try again.' });
    }
  }

  const candidates = canReview ? visibleReview.result?.candidates.filter((candidate) => !candidateAlreadyTracked(candidate, tracked)) ?? [] : [];
  return (
    <section aria-label={t('subscriptions.recurringExpenseCandidates')} className="space-y-3 rounded-2xl border border-border bg-surface/40 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h4 className="font-semibold">{t('subscriptions.reviewRecurringExpenses')}</h4>
          <p className="text-sm text-muted">{t('subscriptions.lookForThreeOrMoreMatching')}</p>
          <p className="mt-1 text-xs text-muted">{t('subscriptionsModule.onlyExpensesLinkedToAccessible')}</p>
        </div>
        <Button type="button" disabled={!canReview || visibleReview.loading} onClick={() => { void load(); }}>{visibleReview.loading ? 'Reviewing...' : visibleReview.result || visibleReview.error ? 'Refresh candidates' : 'Find candidates'}</Button>
      </div>
      {!canReview && <p className="text-sm text-muted">{t('subscriptions.aCurrentParentOrAdultMembership')}</p>}
      {visibleReview.loading && <p role="status" className="text-sm text-muted">{t('subscriptions.readingAuthorizedRecordedExpenses')}</p>}
      {visibleReview.error && <p role="alert" className="text-sm text-danger">{visibleReview.error}</p>}
      {canReview && visibleReview.result && (
        <div className="space-y-3">
          <p role="status" className="text-xs text-muted">{t('subscriptions.reviewed')} {visibleReview.result.recordsRead} {t('subscriptions.recordedExpensesFrom')} {visibleReview.result.window.from} to {visibleReview.result.window.to}.
            {visibleReview.result.limited ? ` ${t('subscriptions.historyLimited')}` : ''}
            {visibleReview.result.unsupportedCurrencyRecords > 0 ? ` ${visibleReview.result.unsupportedCurrencyRecords === 1 ? t('subscriptions.excludedOne') : t('subscriptions.excludedMany', { n: visibleReview.result.unsupportedCurrencyRecords })}` : ''}
          </p>
          {candidates.length === 0 ? <p className="text-sm text-muted">{t('subscriptions.noNewCandidatesMeetTheseConservative')}</p> : candidates.map((candidate) => (
            <details key={candidate.id} className="rounded-xl border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium focus-visible:outline focus-visible:outline-2">{t('subscriptions.reviewEvidence')} {candidate.name} - USD {(candidate.amountCents / 100).toFixed(2)}{t('subscriptions.approximately')} {candidate.cadence}</summary>
              <div className="mt-3 space-y-3 text-sm">
                <p>{candidate.explanation}</p>
                <p className="text-muted">{t('subscriptions.observedWindow')} {candidate.observed.from} to {candidate.observed.to}.</p>
                <ul aria-label={t('subscriptions.expenseEvidenceFor', { name: candidate.name })} className="space-y-2">
                  {candidate.evidence.map((item) => <li key={item.recordId} className="break-words text-xs text-muted"><time dateTime={item.date}>{item.date}</time> - USD {(item.amountCents / 100).toFixed(2)} - <code className="break-all">transactions/{item.recordId}</code></li>)}
                </ul>
                <p className="text-xs text-muted">{t('subscriptions.useThisEvidenceToPreFill')}</p>
                <Button type="button" onClick={() => {
                  if (currentContext.current === contextKey && generation.current === visibleReview.generation && request.current?.signal.aborted !== true) onPrefill(candidate);
                }}>{t('subscriptions.useInAddForm')}</Button>
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
