'use client';

// Autonomous Prep Plans — "prepare, don't notify". Coordinated, timed plans for
// what's on the horizon (trips, birthdays, expiring docs), generated from real
// family data by the pure engine + server action. Plans + steps are real Supabase
// rows; checking steps off and dismissing plans persist. 100% Supabase + realtime.
import { useMemo, useState } from 'react';
import { CalendarClock, Sparkles, Check, X, Plane, Cake, FileText, GraduationCap, CalendarDays } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState } from '@/components/ui/states';
import { PageHeader } from '@/components/app/page-header';
import { cn } from '@/lib/utils/cn';
import { generatePrepPlansAction } from '@/app/(app)/dashboard/prep-plans/prep-actions';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { todayInZone } from '@/lib/schedule/zoned';
import { inAppHref } from '@/lib/auth/redirect';

type Plan = Tables<'prep_plans'>;
type Step = Tables<'prep_plan_steps'>;

const KIND_ICON: Record<string, typeof Plane> = {
  trip: Plane, birthday: Cake, doc_expiry: FileText, school_start: GraduationCap, event: CalendarDays,
};
const URGENCY_STYLE: Record<string, string> = {
  now: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
  soon: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  later: 'text-muted border-border',
};
const URGENCY_KEY: Record<string, string> = { now: 'planningModule.urgency.now', soon: 'planningModule.urgency.soon', later: 'planningModule.urgency.later' };

/**
 * Whole calendar days from `todayKey` to `dateStr`, both day KEYS.
 *
 * `todayKey` is a parameter because this module CONSUMES a day key that
 * lib/planning/prep-server.ts now produces in the family's zone, and the two
 * halves have to mean the same day. It used to derive its own "today" as
 * `new Date().toISOString().slice(0, 10)` — the day at GREENWICH — and compare
 * that against `prep_plans.target_date`, a DATE column holding the day on the
 * family's wall. At 18:30 on a Sunday in Los Angeles a plan targeted at that
 * very Sunday rendered as "1 days ago"; at 07:00 in Tokyo a plan for today
 * rendered as "in 1 day" and its open steps looked like they had not started.
 *
 * Both anchors are `T00:00:00Z`, which is zone-free calendar arithmetic on two
 * day keys — not an instant being re-expressed — so the subtraction counts
 * whole days and is unaffected by any DST transition between them.
 */
function daysUntil(dateStr: string, todayKey: string): number {
  const target = new Date(`${dateStr}T00:00:00Z`).getTime();
  const today = new Date(`${todayKey}T00:00:00Z`).getTime();
  return Math.round((target - today) / 86_400_000);
}

export function PlanningModule({ tz }: { tz: string }) {
  const t = useTranslations();
  const { familyId } = useApp();
  const { success, error: toastError } = useToast();
  const askConfirm = useConfirm();
  // The family's own day, resolved once per render. `lib/schedule/zoned.ts` is
  // used rather than the identical arithmetic in `lib/services/scope.ts`
  // because that one imports 'server-only' and this is a client component.
  const todayKey = todayInZone(tz);

  const { data: plans, loading: plansLoading, error: plansError, refresh: refreshPlans } = useRealtimeQuery<Plan>({
    table: 'prep_plans', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('prep_plans').select('*').eq('family_id', familyId).eq('status', 'active').order('target_date'),
  });
  const { data: steps, loading: stepsLoading, error: stepsError, refresh: refreshSteps } = useRealtimeQuery<Step>({
    table: 'prep_plan_steps', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('prep_plan_steps').select('*').eq('family_id', familyId).order('sort_order'),
  });
  const loading = plansLoading || stepsLoading;
  const error = plansError || stepsError;
  const refresh = () => { void refreshPlans(); void refreshSteps(); };

  const stepsByPlan = useMemo(() => {
    const m = new Map<string, Step[]>();
    for (const s of steps ?? []) (m.get(s.plan_id) ?? m.set(s.plan_id, []).get(s.plan_id)!).push(s);
    return m;
  }, [steps]);

  const [generating, setGenerating] = useState(false);
  // Neither prep table is in the realtime publication (lib/realtime/published-tables.ts),
  // so no channel re-reads them: every write below re-reads what it changed, or
  // the page keeps showing the old rows until a reload.
  async function generate() {
    setGenerating(true);
    let res: Awaited<ReturnType<typeof generatePrepPlansAction>>;
    try {
      res = await generatePrepPlansAction();
    } catch {
      // A dropped request used to leave both buttons on "Looking ahead…" for good.
      toastError(t('planningModule.couldNotGenerate'));
      return;
    } finally {
      setGenerating(false);
    }
    if (!res.ok) { toastError(res.error ?? t('planningModule.couldNotGenerate')); return; }
    await Promise.all([refreshPlans(), refreshSteps()]);
    if (res.plans === 0) { toastError(t('planningModule.nothingOnTheHorizonYet')); return; }
    success(res.plans === 1 ? t('planning.prepPlanReadyOne', { count: res.plans ?? 0 }) : t('planning.prepPlansReadyMany', { count: res.plans ?? 0 }));
  }

  async function toggleStep(step: Step) {
    const sb = createClient();
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-85.
    const { data: updated, error } = await sb.from('prep_plan_steps').update({ is_done: !step.is_done }).eq('id', step.id).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(updated)) toastError(t('errors.thatChangeWasNotSaved'));
    else await refreshSteps();
  }
  // A dismissed plan is never generated again and the page has no undo, so it asks first.
  async function dismiss(plan: Plan) {
    if (!(await askConfirm({
      title: t('planningModule.dismissPlanQ', { name: plan.title }),
      body: t('planningModule.dismissPlanBody'),
      confirmLabel: t('planning.dismissPlan'),
    }))) return;
    const sb = createClient();
    const { data: updated2, error } = await sb.from('prep_plans').update({ status: 'dismissed' }).eq('id', plan.id).select('id');
    if (error) { toastError(describeDbError(error)); return; }
    if (wroteNoRows(updated2)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    await refreshPlans();
    success(t('planningModule.planDismissed'));
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('planning.prepPlans')}
        description={t('planningModule.theAiLooksAheadAnd')}
        action={<Button onClick={generate} disabled={generating}><Sparkles className="size-4" /> {generating ? 'Looking ahead…' : 'Generate plans'}</Button>}
      />

      {loading ? (
        <SkeletonList count={4} />
      ) : error ? (
        <ErrorState message={t('planningModule.couldNotLoadPrepPlans')} onRetry={refresh} />
      ) : (plans ?? []).length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center">
          <CalendarClock className="mx-auto mb-3 size-8 text-muted" />
          <h3 className="mb-1 text-base font-semibold">{t('planning.nothingToPrepYet')}</h3>
          <p className="mx-auto mb-4 max-w-md text-sm text-muted">{t('planningModule.addATripABirthday')}</p>
          <Button onClick={generate} disabled={generating}><Sparkles className="size-4" /> {generating ? 'Looking ahead…' : 'Generate plans'}</Button>
        </div>
      ) : (
        <div className="space-y-3">
          {(plans ?? []).map((p) => {
            const Icon = KIND_ICON[p.signal_kind] ?? CalendarDays;
            const planSteps = stepsByPlan.get(p.id) ?? [];
            const done = planSteps.filter((s) => s.is_done).length;
            const d = daysUntil(p.target_date, todayKey);
            return (
              <div key={p.id} className="rounded-xl border border-border bg-surface/40 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="flex size-9 items-center justify-center rounded-lg bg-muted/10"><Icon className="size-4" /></span>
                    <div>
                      <h3 className="font-semibold">{p.title}</h3>
                      <p className="text-xs text-muted">
                        {d === 0 ? 'today' : d > 0 ? `in ${d} day${d === 1 ? '' : 's'}` : `${-d} day${d === -1 ? '' : 's'} ago`}
                        {planSteps.length > 0 && ` · ${done}/${planSteps.length} done`}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={cn('rounded-full border px-2 py-0.5 text-[10px]', URGENCY_STYLE[p.urgency] ?? URGENCY_STYLE.later)}>{URGENCY_KEY[p.urgency] ? t(URGENCY_KEY[p.urgency]) : p.urgency}</span>
                    <button onClick={() => dismiss(p)} className="rounded-full p-1 text-muted hover:bg-muted/10" aria-label={t('planning.dismissPlan')}><X className="size-4" /></button>
                  </div>
                </div>
                {planSteps.length > 0 && (
                  <ul className="mt-3 space-y-1.5 border-t border-border pt-3">
                    {planSteps.map((s) => (
                      <li key={s.id} className="flex items-center gap-2.5 text-sm">
                        <button
                          onClick={() => toggleStep(s)}
                          className={cn('flex size-5 shrink-0 items-center justify-center rounded border', s.is_done ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300' : 'border-border')}
                          aria-label={s.is_done ? t('uiText.markNotDone') : t('uiText.markDone')}
                        >
                          {s.is_done && <Check className="size-3.5" />}
                        </button>
                        <a href={inAppHref(s.href) ?? '#'} className={cn('flex-1 hover:underline', s.is_done && 'text-muted line-through')}>{s.label}</a>
                        {s.due_date && <span className="text-[11px] text-muted">by {s.due_date.slice(5)}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
