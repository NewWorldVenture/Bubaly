'use client';

// components/helpers/helper-pass-list.tsx — the passes already handed out:
// active, upcoming and over, each with its controls and its log.
//
// What the helper did is the log the server kept (helper_pass_events): when
// they opened the card, what they asked Bubaly and about what, any emergency,
// their shift notes, and the questions they sent the parents, which are
// answered here and appear on the helper's screen within about 20 seconds.

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Clock, Link2, MessageCircleQuestion, Plus, ShieldOff } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils/cn';
import { passState, type PassState } from '@/lib/helpers/pass';
import { TEMPLATE_SPECS } from '@/lib/helpers/templates';
import {
  answerHelperQuestionAction, extendHelperPassAction, revokeHelperPassAction, rotateHelperPassLinkAction,
} from '@/app/(app)/dashboard/helpers/actions';
import { EVENT_LABEL_KEYS, SECTION_LABEL_KEYS, TEMPLATE_LABEL_KEYS, TOPIC_LABEL_KEYS, durationLabel } from '@/components/helpers/labels';
import type { ManagedPass, ManagedPassQuestion, RevealedLink } from '@/components/helpers/helper-pass-manager';
import type { HelperSection } from '@/lib/helpers/templates';
import type { HelperTopic } from '@/lib/helpers/types';

function stateOf(p: ManagedPass, now: Date): PassState {
  return passState({ starts_at: p.startsAt, ends_at: p.endsAt, revoked_at: p.revokedAt, ended_by_helper_at: p.endedByHelperAt }, now);
}

export function HelperPassList({ passes, nowIso, onLink }: { passes: ManagedPass[]; nowIso: string; onLink: (link: RevealedLink) => void }) {
  const t = useTranslations();
  // One clock for the whole list: the server's, so the first render and the
  // hydrating one draw the same groups and the same time left.
  const now = new Date(nowIso);
  const active = passes.filter((p) => stateOf(p, now) === 'active');
  const upcoming = passes.filter((p) => stateOf(p, now) === 'scheduled');
  const over = passes.filter((p) => { const s = stateOf(p, now); return s === 'ended' || s === 'revoked'; });

  if (passes.length === 0) {
    return <p className="rounded-2xl border border-border bg-surface/40 p-4 text-sm text-muted">{t('helpers.noPassesYet')}</p>;
  }

  return (
    <div className="space-y-5">
      {active.length > 0 && <Group title={t('helpers.activeNow')} passes={active} now={now} onLink={onLink} />}
      {upcoming.length > 0 && <Group title={t('helpers.upcoming')} passes={upcoming} now={now} onLink={onLink} />}
      {over.length > 0 && <Group title={t('helpers.ended')} passes={over} now={now} onLink={onLink} />}
    </div>
  );
}

function Group({ title, passes, now, onLink }: { title: string; passes: ManagedPass[]; now: Date; onLink: (link: RevealedLink) => void }) {
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h2>
      <ul className="space-y-3">
        {passes.map((p) => <PassRow key={p.id} pass={p} now={now} onLink={onLink} />)}
      </ul>
    </section>
  );
}

function PassRow({ pass, now, onLink }: { pass: ManagedPass; now: Date; onLink: (link: RevealedLink) => void }) {
  const t = useTranslations();
  const { fmtDateTime, fmtTimeAgo } = useFormat();
  const { error: toastError, success: toastSuccess } = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const state = stateOf(pass, now);
  const open = state === 'active' || state === 'scheduled';
  const minutesLeft = Math.max(0, Math.floor((Date.parse(pass.endsAt) - now.getTime()) / 60_000));
  const ceiling = Date.parse(pass.startsAt) + TEMPLATE_SPECS[pass.template].maxMinutes * 60_000;
  const atCeiling = Date.parse(pass.endsAt) >= ceiling;
  const waiting = pass.questions.filter((q) => !q.answer);
  const emergencies = pass.events.filter((e) => e.kind === 'emergency');

  function run(work: () => Promise<{ ok: boolean; error?: string }>, done: string) {
    startTransition(async () => {
      const res = await work();
      if (!res.ok) { toastError(res.error ?? t('helpers.somethingWentWrong')); return; }
      toastSuccess(done);
      router.refresh();
    });
  }

  async function revoke() {
    if (!(await confirm({ title: t('helpers.revokeConfirmTitle', { name: pass.helperName }), body: t('helpers.revokeConfirmBody'), confirmLabel: t('helpers.revokeNow') }))) return;
    run(() => revokeHelperPassAction(pass.id), t('helpers.revoked'));
  }

  async function rotate() {
    if (!(await confirm({ title: t('helpers.rotateConfirmTitle'), body: t('helpers.rotateConfirmBody'), confirmLabel: t('helpers.newLink'), destructive: false }))) return;
    startTransition(async () => {
      const res = await rotateHelperPassLinkAction(pass.id);
      if (!res.ok) { toastError(res.error); return; }
      onLink({ path: res.path, helperName: pass.helperName, phone: null });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      router.refresh();
    });
  }

  return (
    <li className={cn('rounded-2xl border bg-surface/30 p-4', emergencies.length > 0 && open ? 'border-red-500/60' : 'border-border')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold">
            {pass.helperName} <span className="font-normal text-muted">· {t(TEMPLATE_LABEL_KEYS[pass.template])}</span>
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {t('helpers.window', { start: fmtDateTime(pass.startsAt), end: fmtDateTime(pass.endsAt) })}
          </p>
          {pass.children.length > 0 && <p className="mt-0.5 text-xs text-muted">{t('helpers.lookingAfter', { names: pass.children.join(', ') })}</p>}
          <p className="mt-0.5 text-xs text-muted">
            {pass.sections.map((s) => (SECTION_LABEL_KEYS[s as HelperSection] ? t(SECTION_LABEL_KEYS[s as HelperSection]) : s)).join(', ')}
          </p>
          {pass.helperContact && <p className="mt-0.5 text-xs text-muted">{pass.helperContact}</p>}
        </div>
        <StateBadge state={state} minutesLeft={minutesLeft} />
      </div>

      <p className="mt-2 text-xs text-muted" suppressHydrationWarning>
        {pass.lastOpenedAt ? t('helpers.lastOpened', { when: fmtTimeAgo(pass.lastOpenedAt) }) : t('helpers.notOpenedYet')}
      </p>

      {emergencies.length > 0 && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-red-500/10 p-2 text-xs font-semibold text-red-600 dark:text-red-400" suppressHydrationWarning>
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden />
          {t('helpers.emergencyLogged', { count: emergencies.length, when: fmtTimeAgo(emergencies[0].at) })}
        </p>
      )}

      {open && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={pending || atCeiling} onClick={() => run(() => extendHelperPassAction({ passId: pass.id, minutes: 60 }), t('helpers.extended'))}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> {t('helpers.extendHour')}
          </Button>
          <Button type="button" size="sm" variant="secondary" disabled={pending || atCeiling} onClick={() => run(() => extendHelperPassAction({ passId: pass.id, minutes: 1440 }), t('helpers.extended'))}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> {t('helpers.extendDay')}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={rotate}>
            <Link2 className="h-3.5 w-3.5" aria-hidden /> {t('helpers.newLink')}
          </Button>
          <Button type="button" size="sm" variant="danger" disabled={pending} onClick={revoke}>
            <ShieldOff className="h-3.5 w-3.5" aria-hidden /> {t('helpers.revokeNow')}
          </Button>
        </div>
      )}
      {open && atCeiling && (
        <p className="mt-1 text-[11px] text-muted">{t('helpers.atCeiling', { length: durationLabel(t, TEMPLATE_SPECS[pass.template].maxMinutes) })}</p>
      )}

      {waiting.length > 0 && (
        <div className="mt-3 space-y-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold"><MessageCircleQuestion className="h-3.5 w-3.5" aria-hidden /> {t('helpers.questionsWaiting', { count: waiting.length })}</p>
          {waiting.map((q) => <AnswerBox key={q.id} question={q} />)}
        </div>
      )}

      {(pass.events.length > 0 || pass.questions.length > waiting.length) && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-semibold text-brand-text">{t('helpers.activity', { count: pass.events.length })}</summary>
          <ul className="mt-2 space-y-1.5 border-l border-border pl-3 text-xs">
            {pass.events.map((e) => (
              <li key={e.id} className={cn((e.kind === 'emergency' || e.kind === 'child_concern') && 'font-semibold text-red-600 dark:text-red-400')}>
                <span className="text-muted">{fmtDateTime(e.at)}</span>{' '}
                {t(EVENT_LABEL_KEYS[e.kind] ?? 'helpers.eventOther')}
                {e.topic && (e.kind === 'asked' || e.kind === 'emergency') && TOPIC_LABEL_KEYS[e.topic as HelperTopic] && (
                  <span className="ml-1 rounded bg-surface px-1.5 py-0.5 text-[10px]">{t(TOPIC_LABEL_KEYS[e.topic as HelperTopic])}</span>
                )}
                {e.detail && (e.kind === 'asked' || e.kind === 'emergency' || e.kind === 'note' || e.kind === 'forwarded' || e.kind === 'child_concern') && (
                  <span className="block text-muted">“{e.detail}”</span>
                )}
              </li>
            ))}
            {pass.questions.filter((q) => q.answer).map((q) => (
              <li key={q.id}>
                <span className="text-muted">{fmtDateTime(q.answeredAt ?? q.createdAt)}</span>{' '}
                {t('helpers.youAnswered', { question: q.question, answer: q.answer ?? '' })}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function StateBadge({ state, minutesLeft }: { state: PassState; minutesLeft: number }) {
  const t = useTranslations();
  const label = state === 'active'
    ? t('helpers.leftBadge', { length: minutesLeft >= 60 ? durationLabel(t, Math.floor(minutesLeft / 60) * 60) : durationLabel(t, Math.max(1, minutesLeft)) })
    : state === 'scheduled' ? t('helpers.stateScheduled')
      : state === 'revoked' ? t('helpers.stateRevoked') : t('helpers.stateEnded');
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold',
      state === 'active' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
        : state === 'scheduled' ? 'bg-brand/15 text-brand-text' : 'bg-surface text-muted')}>
      <Clock className="h-3 w-3" aria-hidden /> {label}
    </span>
  );
}

function AnswerBox({ question }: { question: ManagedPassQuestion }) {
  const t = useTranslations();
  const { fmtTimeAgo } = useFormat();
  const { error: toastError, success: toastSuccess } = useToast();
  const router = useRouter();
  const [answer, setAnswer] = useState('');
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = answer.trim();
    if (!text) return;
    startTransition(async () => {
      const res = await answerHelperQuestionAction({ questionId: question.id, answer: text });
      if (!res.ok) { toastError(res.error); return; }
      toastSuccess(t('helpers.answerSent'));
      setAnswer('');
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
      <p className="text-sm font-medium">{question.question}</p>
      <p className="text-[11px] text-muted" suppressHydrationWarning>{fmtTimeAgo(question.createdAt)}</p>
      <div className="mt-2 flex gap-2">
        <label htmlFor={`answer-${question.id}`} className="sr-only">{t('helpers.yourAnswer')}</label>
        <input
          id={`answer-${question.id}`}
          value={answer}
          onChange={(e) => setAnswer(e.target.value.slice(0, 1000))}
          maxLength={1000}
          placeholder={t('helpers.yourAnswer')}
          className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm focus:border-brand focus:outline-none"
        />
        <Button type="submit" size="sm" loading={pending} disabled={!answer.trim()}>{t('helpers.sendAnswer')}</Button>
      </div>
    </form>
  );
}
