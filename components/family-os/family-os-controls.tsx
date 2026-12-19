'use client';

// The interactive half of Family OS → Bot controls. Every button calls an
// action that already owns its table (settings/ai-actions, dashboard/trust) or
// the one new action for pausing a specialist bot. After a change the page is
// re-read from the server, so what shows is what was saved, not a guess.
import { useState, useTransition } from 'react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useRouter } from 'next/navigation';
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { useFormat } from '@/components/i18n/use-format';
import { AGENT_STATE_LABEL, type AgentState } from '@/lib/family-os/agents';
import { saveAISettingsAction, forgetAiMemoryAction, clearAiMemoryAction } from '@/app/(app)/dashboard/settings/ai-actions';
import { setPermissionGrantAction, revokeDelegationAction } from '@/app/(app)/dashboard/trust/actions';
import { setAgentPausedAction } from '@/app/(app)/dashboard/family-os/controls/actions';

type Loaded<T> = ({ ok: true } & T) | { ok: false; error: string };

// One alias per loaded card, so the i18n scanner doesn't read the text between
// two generics as copy.
type LoadedBubaly = Loaded<{ enabled: boolean; memoryEnabled: boolean }>;
type LoadedGrants = Loaded<{ items: { id: string; memberId: string; memberName: string; domain: string; domainLabel: string; capability: string; capabilityLabel: string; effect: 'allow' | 'deny' }[] }>;
type LoadedDelegations = Loaded<{ items: { id: string; from: string; to: string; areas: string; reason: string | null; expiresAt: string }[] }>;
type LoadedMemory = Loaded<{ items: { id: string; kind: 'fact' | 'suggestion'; label: string; value: string; category: string }[] }>;

export type ControlsData = {
  bubaly: LoadedBubaly;
  agents: { key: string; name: string; areas: string; state: AgentState }[];
  grants: LoadedGrants;
  delegations: LoadedDelegations;
  memory: LoadedMemory;
};

const STATE_TONE: Record<AgentState, 'success' | 'warning' | 'neutral' | 'danger'> = {
  active: 'success', limited: 'warning', paused: 'neutral', off: 'danger',
};

type Outcome = { ok: true; message?: string } | { ok: false; error: string };

/** The trust actions return `{ ok: boolean; error?: string }`. */
async function strict(p: Promise<{ ok: boolean; error?: string }>, fallback: string): Promise<Outcome> {
  const r = await p;
  return r.ok ? { ok: true } : { ok: false, error: r.error ?? fallback };
}

function useRun(t: (key: string, params?: Record<string, string | number>) => string) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const run = (id: string, fn: () => Promise<Outcome>, success: string) => {
    setBusy(id);
    start(async () => {
      try {
        const res = await fn();
        if (res.ok) {
          toast.success(res.message ?? success);
          router.refresh();
        } else {
          toast.error(res.error);
        }
      } catch {
        toast.error(t('familyOsControls.didNotGoThrough'));
      } finally {
        setBusy(null);
      }
    });
  };
  return { run, busyId: pending ? busy : null };
}

function LoadError({ message }: { message: string }) {
  return <p role="alert" className="text-sm text-danger">{message}</p>;
}

export function FamilyOsControls({ data }: { data: ControlsData }) {
  const t = useTranslations();
  const { run, busyId } = useRun(t);
  const confirm = useConfirm();
  const { fmtDate } = useFormat();

  return (
    <div className="space-y-6">
      {/* Bubaly as a whole */}
      <Card>
        <CardHeader>
          <CardTitle>{t('familyOsControls.bubalyChiefOfStaff')}</CardTitle>
          <CardDescription>{t('familyOsControls.turningBubalyOffStopsEvery')}</CardDescription>
        </CardHeader>
        {data.bubaly.ok ? (
          <div className="flex flex-wrap items-center gap-3 px-6 pb-6">
            <Badge tone={data.bubaly.enabled ? 'success' : 'danger'}>{data.bubaly.enabled ? t('familyOsControls.on') : t('familyOsControls.off')}</Badge>
            <Button
              size="sm"
              variant={data.bubaly.enabled ? 'danger' : 'primary'}
              loading={busyId === 'bubaly'}
              disabled={busyId !== null}
              data-testid="toggle-bubaly"
              onClick={async () => {
                const turningOff = (data.bubaly as { enabled: boolean }).enabled;
                if (turningOff && !(await confirm({ title: t('familyOsControls.turnOffEveryBubalyBot'), body: t('familyOsControls.noBotWillTakeAny'), confirmLabel: t('familyOsControls.turnOff') }))) return;
                run('bubaly', async () => {
                  const r = await saveAISettingsAction({ enabled: !turningOff });
                  return r.ok ? { ok: true } : r;
                }, turningOff ? t('familyOsControls.bubalyIsOff') : t('familyOsControls.bubalyIsBackOn'));
              }}
            >
              {data.bubaly.enabled ? t('familyOsControls.turnOffAllBots') : t('familyOsControls.turnBubalyOn')}
            </Button>
          </div>
        ) : (
          <div className="px-6 pb-6"><LoadError message={data.bubaly.error} /></div>
        )}
      </Card>

      {/* Specialist bots */}
      <Card>
        <CardHeader>
          <CardTitle>{t('familyOsControls.pauseABot')}</CardTitle>
          <CardDescription>{t('familyOsControls.aPausedBotCanStill')}</CardDescription>
        </CardHeader>
        <ul className="divide-y divide-border px-6 pb-4" data-testid="agent-controls">
          {data.agents.length === 0 && <li className="py-3 text-sm text-muted">{t('familyOsControls.botSettingsCouldNotBe')}</li>}
          {data.agents.map((a) => {
            const paused = a.state === 'paused';
            return (
              <li key={a.key} className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid={`agent-${a.key}`}>
                <div className="min-w-0">
                  <p className="font-medium">{a.name}</p>
                  <p className="text-xs text-muted">{a.areas}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={STATE_TONE[a.state]}>{t(AGENT_STATE_LABEL[a.state])}</Badge>
                  {a.state !== 'off' && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyId === `agent:${a.key}`}
                      disabled={busyId !== null}
                      onClick={() => run(`agent:${a.key}`, () => setAgentPausedAction({ agentKey: a.key, paused: !paused }), paused ? t('familyOsControls.agentBackOn', { name: a.name }) : t('familyOsControls.agentPaused', { name: a.name }))}
                    >
                      {paused ? t('familyOsControls.resume') : t('familyOsControls.pause')}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      {/* Permissions */}
      <Card>
        <CardHeader>
          <CardTitle>{t('familyOsControls.revokePermissions')}</CardTitle>
          <CardDescription>{t('familyOsControls.specialPermissionsGivenToOne')}</CardDescription>
        </CardHeader>
        <div className="space-y-4 px-6 pb-6">
          {data.grants.ok ? (
            data.grants.items.length === 0 ? (
              <p className="text-sm text-muted">{t('familyOsControls.noOneHasASpecial')}</p>
            ) : (
              <ul className="divide-y divide-border" data-testid="grant-controls">
                {data.grants.items.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <p className="text-sm">
                      <span className="font-medium">{g.memberName}</span>{' '}
                      {t(g.effect === 'allow' ? 'familyOsControls.grantAllow' : 'familyOsControls.grantDeny', { capability: g.capabilityLabel, domain: g.domainLabel })}
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyId === `grant:${g.id}`}
                      disabled={busyId !== null}
                      onClick={() => run(`grant:${g.id}`, () => strict(setPermissionGrantAction({ memberId: g.memberId, domain: g.domain, capability: g.capability, effect: 'clear' }), t('familyOsControls.didNotGoThrough')), t('familyOsControls.permissionRemoved', { name: g.memberName }))}
                    >{t('familyOsControls.revoke')}</Button>
                  </li>
                ))}
              </ul>
            )
          ) : <LoadError message={data.grants.error} />}

          {data.delegations.ok ? (
            data.delegations.items.length === 0 ? (
              <p className="text-sm text-muted">{t('familyOsControls.noOneIsSharingAccess')}</p>
            ) : (
              <ul className="divide-y divide-border" data-testid="delegation-controls">
                {data.delegations.items.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0 text-sm">
                      <p>{t('familyOsControls.sharesWith', { from: d.from, areas: d.areas || t('familyOsControls.access'), to: d.to })}</p>
                      <p className="text-xs text-muted">{t('familyOsControls.untilDate', { date: fmtDate(d.expiresAt) })}{d.reason ? ` · ${d.reason}` : ''}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyId === `del:${d.id}`}
                      disabled={busyId !== null}
                      onClick={() => run(`del:${d.id}`, () => strict(revokeDelegationAction({ id: d.id }), t('familyOsControls.didNotGoThrough')), t('familyOsControls.accessRevoked', { to: d.to, from: d.from }))}
                    >{t('familyOsControls.revoke')}</Button>
                  </li>
                ))}
              </ul>
            )
          ) : <LoadError message={data.delegations.error} />}
        </div>
      </Card>

      {/* Memory */}
      <Card>
        <CardHeader>
          <CardTitle>{t('familyOsControls.whatBubalyRemembers')}</CardTitle>
          <CardDescription>{t('familyOsControls.thingsBubalyLearnedAboutYour')}</CardDescription>
        </CardHeader>
        <div className="space-y-4 px-6 pb-6">
          {data.bubaly.ok && (
            <div className="flex flex-wrap items-center gap-3">
              <Badge tone={data.bubaly.memoryEnabled ? 'success' : 'neutral'}>{data.bubaly.memoryEnabled ? t('familyOsControls.learningIsOn') : t('familyOsControls.learningIsOff')}</Badge>
              <Button
                size="sm"
                variant="outline"
                loading={busyId === 'memory-toggle'}
                disabled={busyId !== null}
                onClick={() => {
                  const next = !(data.bubaly as { memoryEnabled: boolean }).memoryEnabled;
                  run('memory-toggle', async () => {
                    const r = await saveAISettingsAction({ memoryEnabled: next });
                    return r.ok ? { ok: true } : r;
                  }, next ? t('familyOsControls.willRemember') : t('familyOsControls.willStopLearning'));
                }}
              >
                {data.bubaly.memoryEnabled ? t('familyOsControls.stopLearning') : t('familyOsControls.startLearning')}
              </Button>
            </div>
          )}
          {data.memory.ok ? (
            data.memory.items.length === 0 ? (
              <p className="text-sm text-muted">{t('familyOsControls.bubalyHasNotSavedAnything')}</p>
            ) : (
              <>
                <ul className="divide-y divide-border" data-testid="memory-controls">
                  {data.memory.items.map((m) => (
                    <li key={`${m.kind}:${m.id}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0 text-sm">
                        <p><span className="font-medium">{m.label}</span>: {m.value}</p>
                        <p className="text-xs text-muted">{m.category}{m.kind === 'suggestion' ? ` · ${t('familyOsControls.waitingForYourOk')}` : ''}</p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        loading={busyId === `mem:${m.id}`}
                        disabled={busyId !== null}
                        onClick={() => run(`mem:${m.id}`, () => forgetAiMemoryAction({ id: m.id, kind: m.kind }), t('familyOsControls.deletedOne'))}
                      >{t('familyOsControls.delete')}</Button>
                    </li>
                  ))}
                </ul>
                <Button
                  size="sm"
                  variant="danger"
                  loading={busyId === 'memory-clear'}
                  disabled={busyId !== null}
                  data-testid="clear-memory"
                  onClick={async () => {
                    if (!(await confirm({ title: t('familyOsControls.deleteEverythingBubalyLearned2'), body: t('familyOsControls.thisCannotBeUndoneThings'), confirmLabel: t('familyOsControls.deleteAll') }))) return;
                    run('memory-clear', async () => {
                      const r = await clearAiMemoryAction();
                      return r.ok ? { ok: true, message: t('familyOsControls.deletedCount', { count: r.facts + r.suggestions }) } : r;
                    }, t('familyOsControls.deleted'));
                  }}
                >{t('familyOsControls.deleteEverythingBubalyLearned')}</Button>
              </>
            )
          ) : <LoadError message={data.memory.error} />}
        </div>
      </Card>
    </div>
  );
}
