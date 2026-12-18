'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, CheckCircle2, Loader2, ChevronDown, Trophy, X } from 'lucide-react';
import { PageHeader } from '@/components/app/page-header';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { useApp } from '@/components/app/app-context';
import { isManager } from '@/lib/constants/roles';
import { cn } from '@/lib/utils/cn';
import {
  DOMAIN_LABEL, DOMAIN_ICON, ageFromBirthday, suggestMilestones, independenceLevel,
  type IndependenceDomain,
} from '@/lib/independence/progression';
import { startMilestoneAction, achieveMilestoneAction, skipMilestoneAction } from '@/app/(app)/dashboard/independence/actions';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';

type Kid = { id: string; display_name: string; role: string; birthday: string | null; color: string | null };
type Row = Tables<'independence_milestones'>;

const DEFAULT_AGE = 10;   // no birthday on file → mid-ladder, parent can still pick anything

export function IndependenceModule({ kids, rows }: { kids: Kid[]; rows: Row[] }) {
  const t = useTranslations();
  // The date follows the reader, not the browser: toLocaleDateString() with no
  // argument takes whatever the machine reports (I18N-002).
  const { fmtDate } = useFormat();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const askConfirm = useConfirm();
  // The ladder is a parent's to move: the actions refuse anyone else, so a
  // child or teen reading their own progress is not handed buttons that can
  // only answer "Only a parent can move the ladder."
  const { role } = useApp();
  const canMove = isManager(role);
  const [pending, startTransition] = useTransition();
  const [selectedKid, setSelectedKid] = useState<string | null>(kids[0]?.id ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);

  const kid = kids.find(k => k.id === selectedKid) ?? null;
  const age = kid ? (ageFromBirthday(kid.birthday) ?? DEFAULT_AGE) : DEFAULT_AGE;

  const kidRows = useMemo(() => rows.filter(r => r.member_id === selectedKid), [rows, selectedKid]);
  const achievedTitles = useMemo(
    () => new Set(kidRows.filter(r => r.status === 'achieved').map(r => r.title)), [kidRows]);
  // Every rung already on this child's ladder, skipped ones included: Skip
  // promises "it won't be suggested again", and leaving skipped titles out of
  // this set put the rung straight back among the suggestions.
  const trackedTitles = useMemo(
    () => new Set(kidRows.map(r => r.title)), [kidRows]);

  const level = useMemo(() => independenceLevel(age, achievedTitles), [age, achievedTitles]);
  const suggestions = useMemo(() => suggestMilestones(age, trackedTitles), [age, trackedTitles]);
  const inProgress = kidRows.filter(r => r.status === 'in_progress' || r.status === 'suggested');
  const achieved = kidRows.filter(r => r.status === 'achieved');

  function run(fn: () => Promise<{ ok: boolean } & { error?: string; code?: string }>, key: string, okMsg: string) {
    setBusy(key);
    startTransition(async () => {
      const res = await fn();
      setBusy(null);
      if (!res.ok) {
        toastError(res.error ?? 'Something went wrong');
        // Start on a rung already on the ladder added nothing: this page is
        // behind, so it is brought up to date rather than left offering Start.
        if (res.code === 'alreadyOnLadder') router.refresh();
        return;
      }
      success(okMsg);
      router.refresh();
    });
  }

  if (kids.length === 0) {
    return (
      <div className="module-page">
        <PageHeader title={t('independence.independence')} description={t('independenceModule.responsibilitiesThatGrowAsYour')} />
        <div className="rounded-2xl border border-border bg-surface/30 p-8 text-center">
          <p className="text-sm text-muted">
            {t('independence.addAChildOrTeenTo')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="module-page">
      <PageHeader
        title={t('independence.independence')}
        description={t('independenceModule.anAgeBasedLadderOf')}
      />

      {/* Kid switcher */}
      <div className="mb-4 flex gap-2 overflow-x-auto no-scrollbar">
        {kids.map(k => (
          <button key={k.id} onClick={() => setSelectedKid(k.id)}
            className={cn('flex-shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition',
              selectedKid === k.id ? 'bg-brand text-brand-fg' : 'bg-surface text-muted hover:text-fg')}>
            {k.display_name}
          </button>
        ))}
      </div>

      {kid && (
        <>
          {/* Level card */}
          <div className="mb-4 flex items-center gap-4 rounded-2xl border border-brand/20 bg-gradient-to-br from-brand/10 to-transparent p-4">
            <div className="relative grid h-16 w-16 flex-shrink-0 place-items-center">
              <svg viewBox="0 0 36 36" className="h-16 w-16 -rotate-90">
                <circle cx="18" cy="18" r="15.5" fill="none" strokeWidth="3" className="stroke-elevated" />
                <circle cx="18" cy="18" r="15.5" fill="none" strokeWidth="3" strokeLinecap="round"
                  className="stroke-brand" strokeDasharray={`${level.pct * 0.974} 100`} />
              </svg>
              <span className="absolute text-sm font-bold">{level.pct}%</span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">
                {t('independence.level')} {level.level} · {level.label}
                {ageFromBirthday(kid.birthday) === null && (
                  <span className="ml-2 text-[10px] font-semibold text-muted">{t('independence.addABirthdayForAgeTuned')}</span>
                )}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                {level.achievedCount} of {level.eligibleCount} {t('independence.ageAppropriateSkillsAchieved')}
              </p>
              <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-brand-text">
                <Sparkles className="h-3.5 w-3.5" /> {t('independence.nextUnlock')} {level.nextUnlock}
              </p>
            </div>
          </div>

          {/* In progress */}
          {inProgress.length > 0 && (
            <section className="mb-4 rounded-2xl border border-border bg-surface/30 p-4">
              <h2 className="mb-3 text-sm font-bold">{t('independence.workingOnNow')}</h2>
              <div className="space-y-2">
                {inProgress.map(r => (
                  <div key={r.id} className="flex items-center gap-3 rounded-xl border border-border bg-elevated/50 p-3">
                    <span className="text-xl">{DOMAIN_ICON[r.domain as IndependenceDomain] ?? '⭐'}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">{r.title}</p>
                      {r.description && <p className="mt-0.5 text-xs text-muted">{r.description}</p>}
                    </div>
                    {canMove && <div className="flex flex-shrink-0 items-center gap-1.5">
                      <button
                        onClick={() => run(() => achieveMilestoneAction(r.id), 'ach-' + r.id, `${kid.display_name} achieved “${r.title}” 🎉`)}
                        disabled={pending}
                        className="rounded-lg bg-emerald-500/15 px-3 py-2 text-xs font-bold text-emerald-400 transition hover:bg-emerald-500/25 disabled:opacity-50">
                        {busy === 'ach-' + r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Achieved!'}
                      </button>
                      <button
                        onClick={async () => {
                          // A skipped rung leaves the page for good: it is not
                          // listed and never suggested again, so ask first.
                          if (!(await askConfirm({
                            title: t('independenceModule.skipNamed', { name: r.title }),
                            body: t('independenceModule.skipCannotBeUndone'),
                            confirmLabel: t('independenceModule.skip'),
                          }))) return;
                          run(() => skipMilestoneAction(r.id), 'skip-' + r.id, 'Skipped — it won’t be suggested again.');
                        }}
                        disabled={pending}
                        aria-label={t('itemAction.skip', { name: r.title })}
                        className="rounded-lg p-2 text-muted transition hover:text-fg disabled:opacity-50">
                        {busy === 'skip-' + r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                      </button>
                    </div>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Suggestions */}
          <section className="mb-4 rounded-2xl border border-border bg-surface/30 p-4">
            <h2 className="mb-1 flex items-center gap-2 text-sm font-bold">
              <Sparkles className="h-4 w-4 text-brand-text" /> {t('independence.readyFor')} {kid.display_name} (age {age})
            </h2>
            <p className="mb-3 text-xs text-muted">{t('independence.ageMatchedSkillsToStartNext')}</p>
            <div className="space-y-2">
              {(showAllSuggestions ? suggestions : suggestions.slice(0, 6)).map(m => (
                <div key={m.title} className="flex items-center gap-3 rounded-xl border border-border bg-elevated/50 p-3">
                  <span className="text-xl">{DOMAIN_ICON[m.domain]}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      {m.title}
                      <span className="ml-2 rounded-full bg-surface px-2 py-0.5 text-[10px] font-semibold text-muted">
                        {DOMAIN_LABEL[m.domain]} · {m.ageBand}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-muted">{m.description}</p>
                  </div>
                  {canMove && <button
                    onClick={() => run(() => startMilestoneAction(kid.id, m.title), 'start-' + m.title, `Added “${m.title}” to ${kid.display_name}'s ladder.`)}
                    disabled={pending}
                    className="flex-shrink-0 rounded-lg bg-brand px-3 py-2 text-xs font-bold text-brand-fg transition hover:brightness-95 disabled:opacity-50">
                    {busy === 'start-' + m.title ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Start'}
                  </button>}
                </div>
              ))}
              {suggestions.length === 0 && (
                <p className="py-4 text-center text-sm text-muted">
                  {t('independence.everyAgeAppropriateSkillIsOn')}
                </p>
              )}
            </div>
            {suggestions.length > 6 && (
              <button onClick={() => setShowAllSuggestions(v => !v)}
                className="mt-3 flex w-full items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold text-muted transition hover:text-fg">
                {showAllSuggestions ? t('listToggle.showFewer') : t('listToggle.showAll', { n: suggestions.length })}
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', showAllSuggestions && 'rotate-180')} />
              </button>
            )}
          </section>

          {/* Achieved */}
          <section className="rounded-2xl border border-border bg-surface/30 p-4">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold">
              <Trophy className="h-4 w-4 text-amber-400" /> {t('independence.achieved')}{achieved.length})
            </h2>
            {achieved.length === 0 ? (
              <p className="py-3 text-center text-sm text-muted">{t('independence.noBadgesYetStartASkill')}</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {achieved.map(r => (
                  <div key={r.id} className="flex items-start gap-2.5 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-400" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{r.title}</p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {DOMAIN_LABEL[r.domain as IndependenceDomain] ?? r.domain}
                        {r.achieved_at && <> · {fmtDate(r.achieved_at, 'P')}</>}
                        {r.evidence && <> · {r.evidence}</>}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
