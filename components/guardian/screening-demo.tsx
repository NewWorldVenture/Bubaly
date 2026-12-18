// components/guardian/screening-demo.tsx — the Guardian screening demo, drawn.
//
// A server component: it renders the runs the page computed and holds no state.
// Every word of chrome comes through `t`; the callers' own words and the
// invented family's names are scenario data (lib/guardian/demo-scenarios.ts).

import { Phone, MessageSquare, Mail, FlaskConical, Bot, Users } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { DemoMember, DemoMemberId, DemoRun } from '@/lib/guardian/demo-scenarios';
import type { ScreeningChannel } from '@/lib/guardian/handoff';

type Translate = (key: string, params?: Record<string, string | number>) => string;

const CHANNEL_ICON: Record<ScreeningChannel, typeof Phone> = { call: Phone, text: MessageSquare, email: Mail };
const CHANNEL_KEY: Record<ScreeningChannel, string> = {
  call: 'guardianDemo.channelCall',
  text: 'guardianDemo.channelText',
  email: 'guardianDemo.channelEmail',
};
const ROLE_KEY: Record<string, string> = {
  parent: 'guardianDemo.roleParent',
  teen: 'guardianDemo.roleTeen',
  child: 'guardianDemo.roleChild',
};

/** The outcome's tone: red for a scam stopped or an emergency, amber for a parent, purple otherwise. */
function tone(run: DemoRun): string {
  const k = run.outcome.kind;
  if (k === 'emergency' || (k === 'end' && run.outcome.reason === 'scam')) return 'border-red-500/30 bg-red-500/5';
  if (k === 'connect_parent') return 'border-amber-500/30 bg-amber-500/5';
  if (k === 'direct' || k === 'connect_member') return 'border-emerald-500/30 bg-emerald-500/5';
  return 'border-purple-500/30 bg-purple-500/5';
}

export function ScreeningDemo({ runs, family, t }: { runs: DemoRun[]; family: readonly DemoMember[]; t: Translate }) {
  const nameOf = (id: DemoMemberId) => family.find((m) => m.id === id)?.name ?? id;

  return (
    <div className="space-y-6">
      <div role="note" className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
        <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
        <div className="space-y-1">
          <p className="font-semibold text-amber-500">{t('guardianDemo.simulatedTitle')}</p>
          <p className="text-sm text-muted">{t('guardianDemo.simulatedBody')}</p>
          <p className="text-sm text-muted">{t('guardianDemo.scriptedNote')}</p>
        </div>
      </div>

      <section className="rounded-2xl border border-border bg-surface/40 p-4 space-y-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-muted uppercase tracking-wide">
          <Users className="h-4 w-4" />
          {t('guardianDemo.familyHeading')}
        </h2>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {family.map((m) => (
            <li key={m.id} className="rounded-xl border border-border bg-elevated px-3 py-2">
              <p className="text-sm font-medium">
                {m.name} <span className="text-xs text-muted">· {t(ROLE_KEY[m.role] ?? 'guardianDemo.roleParent')}</span>
              </p>
              <p className="text-xs text-muted">
                {t(m.knownReachDirectly ? 'guardianDemo.toggleOn' : 'guardianDemo.toggleOff')}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <ol className="space-y-3">
        {runs.map((run) => {
          const Icon = CHANNEL_ICON[run.scenario.channel];
          return (
            <li key={run.scenario.id} className="rounded-2xl border border-border bg-surface/40 p-4 space-y-3">
              <div className="flex items-start gap-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-elevated" title={t(CHANNEL_KEY[run.scenario.channel])}>
                  <Icon className="h-4 w-4 text-purple-400" aria-hidden />
                  <span className="sr-only">{t(CHANNEL_KEY[run.scenario.channel])}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{t(run.scenario.titleKey)}</p>
                  <p className="text-xs text-muted">
                    {t('guardianDemo.forMember', { name: run.member.name })}
                    {' · '}
                    {t('guardianDemo.fromSender', { from: run.scenario.from.name })}{' '}
                    <span className="font-mono">{run.scenario.from.address}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {t(run.knownContact ? 'guardianDemo.knownContact' : 'guardianDemo.unknownSender')}
                    {run.scenario.channel === 'call' && run.scenario.forwardedFromMember && (
                      <>{' · '}{t('guardianDemo.forwarded', { name: run.member.name })}</>
                    )}
                  </p>
                </div>
              </div>

              {run.scenario.transcript.length > 0 && !run.skipsBot ? (
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-muted">{t('guardianDemo.whatTheySaid')}</p>
                  <blockquote className="space-y-1 border-l-2 border-border pl-3 text-sm italic">
                    {run.scenario.transcript.map((line, i) => <p key={i}>{line}</p>)}
                  </blockquote>
                </div>
              ) : (
                <p className="text-xs text-muted">{t('guardianDemo.botNeverHeard')}</p>
              )}

              {run.verdict && run.scam && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                  <span className={cn(run.scam.isScam && 'font-semibold text-red-400')}>
                    {t(run.scam.isScam ? 'guardianDemo.scamCheckScam' : 'guardianDemo.scamCheck', { score: run.scam.confidence })}
                  </span>
                  <span title={t('guardianDemo.scriptedVerdict')}>
                    {t('guardianDemo.intentLabel')}: <code className="rounded bg-surface px-1">{run.verdict.intent}</code>
                  </span>
                  <span title={t('guardianDemo.scriptedVerdict')}>
                    {t('guardianDemo.urgencyLabel')}: <code className="rounded bg-surface px-1">{run.verdict.urgency}</code>
                  </span>
                  <span title={t('guardianDemo.scriptedVerdict')}>
                    {t('guardianDemo.needsParentLabel')}: {t(run.verdict.needsParent ? 'guardianDemo.yes' : 'guardianDemo.no')}
                  </span>
                  <span className="w-full text-[11px] italic">{t('guardianDemo.scriptedVerdict')}</span>
                </div>
              )}

              <div className={cn('rounded-xl border p-3 space-y-1', tone(run))}>
                <p className="flex items-center gap-1.5 text-xs font-semibold text-muted">
                  <Bot className="h-3.5 w-3.5" />
                  {t('guardianDemo.whatHappened')}
                </p>
                <p className="text-sm">{run.outcomeLine}</p>
                {run.chiefOfStaffNote && (
                  <div className="pt-1">
                    <p className="text-xs font-semibold text-muted">{t('guardianDemo.noteToChiefOfStaff')}</p>
                    <p className="text-sm italic">{run.chiefOfStaffNote}</p>
                  </div>
                )}
                <p className="pt-1 text-xs text-muted">
                  {t('guardianDemo.whoWasTold')}:{' '}
                  {run.told.length ? run.told.map(nameOf).join(', ') : t('guardianDemo.nobody')}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
