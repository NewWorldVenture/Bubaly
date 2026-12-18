import type { Metadata } from 'next';
import Link from 'next/link';
import { AppNotFound } from '@/components/app/app-not-found';
import { Pause, Play } from 'lucide-react';
import { createServiceClient } from '@/lib/supabase/server';
import { getTranslations } from '@/lib/i18n/server';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ErrorState } from '@/components/ui/states';
import { SubmitButton } from '@/components/ui/submit-button';
import { getBot } from '@/lib/marketing-bots/store';
import { isOpenRouterConfigured } from '@/lib/marketing-bots/openrouter';
import { isBotId } from '@/lib/marketing-bots/validate';
import { removeBotAction, runBotNowAction, setBotActiveAction, updateBotAction } from '../actions';
import { BotForm } from '../bot-form';
import { botLabels, utcMinute } from '../labels';

export const dynamic = 'force-dynamic';
// Running the bot calls a model, which can take a minute or more.
export const maxDuration = 300;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('adminMarketingBots.metaTitleBot'), robots: { index: false } };
}

export default async function MarketingBotPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; ran?: string }>;
}) {
  const t = await getTranslations();
  const L = botLabels(t);
  const { id } = await params;
  const query = await searchParams;
  if (!isBotId(id)) return <AppNotFound backHref="/admin/marketing/bots" />;
  const { bot, error } = await getBot(createServiceClient(), id);
  if (error) {
    console.error('[admin-marketing-bots] bot read failed', error);
    return <ErrorState message={t('adminMarketingBots.readFailed')} />;
  }
  if (!bot) return <AppNotFound backHref="/admin/marketing/bots" />;
  const { config, runs, lastReport, pendingBrief } = bot.state;
  const lastRun = runs[0];
  const configured = isOpenRouterConfigured();

  return (
    <div className="space-y-4">
      <Link href="/admin/marketing/bots" className="text-sm text-brand-text hover:underline">{t('adminMarketingBots.backToBots')}</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{config.name}</h2>
          <p className="text-sm text-muted">{L.kind[config.kind]} · {L.cadence[config.cadence]}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={config.active ? 'success' : 'neutral'}>{config.active ? t('adminMarketingBots.active') : t('adminMarketingBots.paused')}</Badge>
          <form action={setBotActiveAction}>
            <input type="hidden" name="id" value={config.id} />
            <input type="hidden" name="active" value={config.active ? 'false' : 'true'} />
            <SubmitButton className="inline-flex h-9 items-center gap-1 rounded-lg bg-elevated px-3 text-sm font-semibold hover:bg-elevated/80">
              {config.active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {config.active ? t('adminMarketingBots.pause') : t('adminMarketingBots.resume')}
            </SubmitButton>
          </form>
          <form action={runBotNowAction}>
            <input type="hidden" name="id" value={config.id} />
            <SubmitButton disabled={!configured} className="inline-flex h-9 items-center gap-1 rounded-lg bg-brand px-3 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50" pendingLabel={t('adminMarketingBots.running')}>
              <Play className="h-3.5 w-3.5" />{t('adminMarketingBots.runNow')}
            </SubmitButton>
          </form>
        </div>
      </div>

      {!configured && <p className="text-sm text-warning">{t('adminMarketingBots.keyMissingBody')}</p>}
      {query.notice === 'created' && <p role="status" className="text-sm text-success">{t('adminMarketingBots.noticeCreated')}</p>}
      {query.notice === 'saved' && <p role="status" className="text-sm text-success">{t('adminMarketingBots.noticeSaved')}</p>}
      {query.ran === 'ok' && lastRun && (
        <p role="status" className="text-sm text-success">
          {t('adminMarketingBots.noticeRanOk', { count: lastRun.drafts })}{' '}
          <Link href="/admin/marketing/bots/review" className="underline">{t('adminMarketingBots.reviewQueue')}</Link>
        </p>
      )}
      {query.ran === 'failed' && lastRun && <p role="alert" className="text-sm text-danger">{t('adminMarketingBots.noticeRanFailed', { reason: lastRun.error ? L.runError[lastRun.error] : L.runStatus.failed })}</p>}
      {query.ran === 'skipped' && <p role="status" className="text-sm text-muted">{t('adminMarketingBots.noticeRanSkipped')}</p>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4">
          {lastReport && (
            <Card>
              <h3 className="font-semibold">{config.kind === 'director' ? t('adminMarketingBots.latestPlanLabel') : t('adminMarketingBots.latestReport')}</h3>
              <div className="mt-2 max-h-96 overflow-y-auto whitespace-pre-wrap text-sm" tabIndex={0} aria-label={t('adminMarketingBots.latestReport')}>{lastReport}</div>
            </Card>
          )}
          {pendingBrief && (
            <Card>
              <h3 className="font-semibold">{t('adminMarketingBots.pendingBrief')}</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{pendingBrief}</p>
            </Card>
          )}
          <Card>
            <h3 className="mb-2 font-semibold">{t('adminMarketingBots.history')}</h3>
            {runs.length === 0 ? (
              <p className="text-sm text-muted">{t('adminMarketingBots.noRuns')}</p>
            ) : (
              <div className="overflow-x-auto" tabIndex={0} aria-label={t('adminMarketingBots.history')}>
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-muted">
                    <tr>
                      <th className="py-1 pr-3 font-medium">{t('adminMarketingBots.colWhen')}</th>
                      <th className="py-1 pr-3 font-medium">{t('adminMarketingBots.colTrigger')}</th>
                      <th className="py-1 pr-3 font-medium">{t('adminMarketingBots.colResult')}</th>
                      <th className="py-1 pr-3 font-medium">{t('adminMarketingBots.colDrafts')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((r) => (
                      <tr key={r.id} className="border-t border-border">
                        <td className="py-1.5 pr-3 whitespace-nowrap">{utcMinute(t, r.startedAt)}</td>
                        <td className="py-1.5 pr-3">{r.trigger === 'schedule' ? t('adminMarketingBots.triggerSchedule') : r.trigger === 'director' ? t('adminMarketingBots.triggerDirector') : t('adminMarketingBots.triggerManual')}</td>
                        <td className="py-1.5 pr-3">{L.runStatus[r.status]}{r.error ? ` · ${L.runError[r.error]}` : ''}</td>
                        <td className="py-1.5 pr-3">{r.drafts}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <h3 className="mb-3 font-semibold">{t('adminMarketingBots.settings')}</h3>
            <BotForm action={updateBotAction} bot={config} />
          </Card>
          <Card>
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-danger">{t('adminMarketingBots.remove')}</summary>
              <form action={removeBotAction} className="mt-3 space-y-2 text-sm">
                <input type="hidden" name="id" value={config.id} />
                <p className="text-muted">{t('adminMarketingBots.removeHelp')}</p>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="confirm" required className="h-4 w-4" />
                  {t('adminMarketingBots.removeConfirm')}
                </label>
                <SubmitButton className="rounded-lg bg-danger px-4 py-2 font-semibold text-danger-fg hover:brightness-95">{t('adminMarketingBots.remove')}</SubmitButton>
              </form>
            </details>
          </Card>
        </div>
      </div>
    </div>
  );
}
