import type { Metadata } from 'next';
import Link from 'next/link';
import { Check, ClipboardCheck, X } from 'lucide-react';
import { createServiceClient } from '@/lib/supabase/server';
import { getTranslations } from '@/lib/i18n/server';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { SubmitButton } from '@/components/ui/submit-button';
import { CHANNEL_PAGE, listPendingDrafts } from '@/lib/marketing-bots/review';
import { approveDraftAction, discardDraftAction } from '../actions';
import { botLabels, utcMinute } from '../labels';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('adminMarketingBots.metaTitleReview'), robots: { index: false } };
}

export default async function MarketingBotReviewPage() {
  const t = await getTranslations();
  const L = botLabels(t);
  const { drafts, error } = await listPendingDrafts(createServiceClient());
  if (error) {
    console.error('[admin-marketing-bots] review read failed', error);
    return <ErrorState message={t('adminMarketingBots.reviewReadFailed')} />;
  }

  return (
    <div className="space-y-4">
      <Link href="/admin/marketing/bots" className="text-sm text-brand-text hover:underline">{t('adminMarketingBots.backToBots')}</Link>
      <div className="max-w-2xl">
        <h2 className="flex items-center gap-2 text-xl font-bold"><ClipboardCheck className="h-5 w-5 text-brand-text" />{t('adminMarketingBots.reviewTitle')}</h2>
        <p className="mt-1 text-sm text-muted">{t('adminMarketingBots.reviewIntro')}</p>
      </div>

      {drafts.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title={t('adminMarketingBots.reviewEmptyTitle')} description={t('adminMarketingBots.reviewEmptyBody')} />
      ) : (
        <div className="space-y-3">
          {drafts.map((d) => (
            <Card key={`${d.table}:${d.id}`} className="space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">{d.title}</p>
                  <p className="text-xs text-muted">
                    {t('adminMarketingBots.draftBy', { bot: d.botName ?? t('adminMarketingBots.unknownBot'), when: utcMinute(t, d.createdAt) })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="brand">{L.table[d.table]}</Badge>
                  {d.platform && <Badge className="capitalize">{d.platform}</Badge>}
                </div>
              </div>
              {d.detail && <p className="text-sm text-muted">{d.detail}</p>}
              {d.suggestedDailyBudgetCents !== null && (
                <p className="text-sm">{t('adminMarketingBots.suggestedBudget', { amount: (d.suggestedDailyBudgetCents / 100).toFixed(2) })}</p>
              )}
              <details className="text-sm">
                <summary className="cursor-pointer text-xs text-muted hover:text-fg">{t('adminMarketingBots.readDraft')}</summary>
                <div className="mt-2 max-h-96 overflow-y-auto whitespace-pre-wrap rounded-lg bg-surface/60 p-3" tabIndex={0} aria-label={t('adminMarketingBots.readDraft')}>{d.body}</div>
              </details>
              <div className="flex flex-wrap items-center gap-2">
                <form action={approveDraftAction}>
                  <input type="hidden" name="table" value={d.table} />
                  <input type="hidden" name="draft_id" value={d.id} />
                  <SubmitButton className="inline-flex h-9 items-center gap-1 rounded-lg bg-brand px-3 text-sm font-semibold text-white hover:brightness-95">
                    <Check className="h-3.5 w-3.5" />{t('adminMarketingBots.approve')}
                  </SubmitButton>
                </form>
                <form action={discardDraftAction}>
                  <input type="hidden" name="table" value={d.table} />
                  <input type="hidden" name="draft_id" value={d.id} />
                  <SubmitButton className="inline-flex h-9 items-center gap-1 rounded-lg bg-elevated px-3 text-sm font-semibold hover:bg-elevated/80">
                    <X className="h-3.5 w-3.5" />{t('adminMarketingBots.discard')}
                  </SubmitButton>
                </form>
                <Link href={CHANNEL_PAGE[d.table]} className="text-sm text-brand-text hover:underline">{t('adminMarketingBots.openChannel', { channel: L.table[d.table] })}</Link>
              </div>
              <p className="text-xs text-muted">{d.table === 'ad' ? t('adminMarketingBots.approveAdHelp') : d.table === 'content' ? t('adminMarketingBots.approveContentHelp') : t('adminMarketingBots.approveSendHelp')}</p>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
