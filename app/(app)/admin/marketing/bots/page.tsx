import type { Metadata } from 'next';
import Link from 'next/link';
import { Bot, ClipboardCheck, Play, Plus, Sparkles, Users } from 'lucide-react';
import { createServiceClient } from '@/lib/supabase/server';
import { getTranslations } from '@/lib/i18n/server';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { SubmitButton } from '@/components/ui/submit-button';
import { listBots } from '@/lib/marketing-bots/store';
import { listPendingDrafts } from '@/lib/marketing-bots/review';
import { isModelConfigured } from '@/lib/marketing-bots/openrouter';
import { addStarterTeamAction, runBotNowAction, runTeamNowAction } from './actions';
import { botLabels, utcMinute } from './labels';

export const dynamic = 'force-dynamic';
// A team run calls a model once per bot; the page's actions get the full five minutes.
export const maxDuration = 300;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('adminMarketingBots.metaTitle'), robots: { index: false } };
}

function teamNotice(raw: string | undefined): { ok: number; ran: number; drafts: number; deferred: number } | null {
  const m = /^(\d+)-(\d+)-(\d+)-(\d+)$/.exec(raw ?? '');
  return m ? { ok: Number(m[1]), ran: Number(m[2]), drafts: Number(m[3]), deferred: Number(m[4]) } : null;
}

export default async function MarketingBotsPage({ searchParams }: { searchParams: Promise<{ notice?: string; team?: string }> }) {
  const t = await getTranslations();
  const L = botLabels(t);
  const params = await searchParams;
  const supabase = createServiceClient();
  const [botsRead, draftsRead] = await Promise.all([listBots(supabase), listPendingDrafts(supabase)]);
  if (botsRead.error) {
    console.error('[admin-marketing-bots] bots read failed', botsRead.error);
    return <ErrorState message={t('adminMarketingBots.readFailed')} />;
  }
  const bots = botsRead.bots;
  const pending = draftsRead.error ? null : draftsRead.drafts;
  const pendingByBot = new Map<string, number>();
  for (const d of pending ?? []) if (d.botId) pendingByBot.set(d.botId, (pendingByBot.get(d.botId) ?? 0) + 1);
  const director = bots.find((b) => b.state.config.kind === 'director' && b.state.lastReport);
  const configured = isModelConfigured();
  const team = teamNotice(params.team);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="flex items-center gap-2 text-xl font-bold"><Bot className="h-5 w-5 text-brand-text" />{t('adminMarketingBots.title')}</h2>
          <p className="mt-1 text-sm text-muted">{t('adminMarketingBots.intro')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/marketing/bots/review" className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-elevated px-4 text-sm font-semibold hover:bg-elevated/80 coarse:min-h-11">
            <ClipboardCheck className="h-4 w-4" />
            {pending === null ? t('adminMarketingBots.reviewQueue') : t('adminMarketingBots.reviewQueueCount', { count: pending.length })}
          </Link>
          <Link href="/admin/marketing/bots/new" className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-semibold text-white hover:brightness-95 coarse:min-h-11">
            <Plus className="h-4 w-4" />{t('adminMarketingBots.newBot')}
          </Link>
        </div>
      </div>

      {!configured && (
        <Card className="border-warning/40 bg-warning/10 text-sm">
          <p className="font-semibold">{t('adminMarketingBots.keyMissingTitle')}</p>
          <p className="mt-1 text-muted">{t('adminMarketingBots.keyMissingBody')}</p>
        </Card>
      )}
      <Card className="text-sm">
        <p className="font-semibold">{t('adminMarketingBots.safetyTitle')}</p>
        <p className="mt-1 text-muted">{t('adminMarketingBots.safetyBody')}</p>
      </Card>

      {params.notice === 'starter' && <p role="status" className="text-sm text-success">{t('adminMarketingBots.noticeStarter')}</p>}
      {params.notice === 'removed' && <p role="status" className="text-sm text-success">{t('adminMarketingBots.noticeRemoved')}</p>}
      {team && (
        <p role="status" className="text-sm text-success">
          {t('adminMarketingBots.noticeTeam', { ok: team.ok, ran: team.ran, drafts: team.drafts })}
          {team.deferred > 0 && ` ${t('adminMarketingBots.noticeDeferred', { count: team.deferred })}`}
        </p>
      )}

      {bots.length === 0 ? (
        <Card className="space-y-3">
          <EmptyState icon={Users} title={t('adminMarketingBots.emptyTitle')} description={t('adminMarketingBots.emptyBody')} />
          <form action={addStarterTeamAction} className="flex justify-center">
            <SubmitButton className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:brightness-95" pendingLabel={t('adminMarketingBots.working')}>
              <Sparkles className="h-4 w-4" />{t('adminMarketingBots.addStarterTeam')}
            </SubmitButton>
          </form>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <form action={runTeamNowAction}>
              <SubmitButton disabled={!configured} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50" pendingLabel={t('adminMarketingBots.runningTeam')}>
                <Play className="h-4 w-4" />{t('adminMarketingBots.runTeam')}
              </SubmitButton>
            </form>
            <p className="text-xs text-muted">{t('adminMarketingBots.runTeamHelp')}</p>
          </div>

          {director && (
            <Card>
              <h3 className="font-semibold">{t('adminMarketingBots.latestPlan', { name: director.state.config.name })}</h3>
              <p className="text-xs text-muted">{utcMinute(t, director.state.lastRunAt)}</p>
              <div className="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap text-sm" tabIndex={0} aria-label={t('adminMarketingBots.latestPlanLabel')}>{director.state.lastReport}</div>
            </Card>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {bots.map(({ state }) => {
              const c = state.config;
              const last = state.runs[0];
              const waiting = pendingByBot.get(c.id) ?? 0;
              return (
                <Card key={c.id} className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link href={`/admin/marketing/bots/${c.id}`} className="block truncate font-semibold hover:underline">{c.name}</Link>
                      <p className="text-xs text-muted">{L.kind[c.kind]} · {L.cadence[c.cadence]}</p>
                    </div>
                    <Badge tone={c.active ? 'success' : 'neutral'}>{c.active ? t('adminMarketingBots.active') : t('adminMarketingBots.paused')}</Badge>
                  </div>
                  {c.goal && <p className="line-clamp-2 text-sm text-muted">{c.goal}</p>}
                  <p className="text-xs text-muted">
                    {t('adminMarketingBots.lastRun', { when: utcMinute(t, state.lastRunAt) })}
                    {last && ` · ${L.runStatus[last.status]}`}
                    {last?.error && ` · ${L.runError[last.error]}`}
                  </p>
                  {waiting > 0 && <p className="text-xs font-medium text-brand-text">{t('adminMarketingBots.waitingReview', { count: waiting })}</p>}
                  <div className="mt-auto flex items-center gap-2 pt-1">
                    <form action={runBotNowAction}>
                      <input type="hidden" name="id" value={c.id} />
                      <SubmitButton disabled={!configured} className="inline-flex h-9 items-center gap-1 rounded-lg bg-elevated px-3 text-sm font-semibold hover:bg-elevated/80 disabled:opacity-50" pendingLabel={t('adminMarketingBots.running')}>
                        <Play className="h-3.5 w-3.5" />{t('adminMarketingBots.runNow')}
                      </SubmitButton>
                    </form>
                    <Link href={`/admin/marketing/bots/${c.id}`} className="text-sm text-brand-text hover:underline">{t('adminMarketingBots.open')}</Link>
                  </div>
                </Card>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
