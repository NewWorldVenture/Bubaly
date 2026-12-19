import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from '@/lib/i18n/server';
import { Card } from '@/components/ui/card';
import { createBotAction } from '../actions';
import { BotForm } from '../bot-form';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('adminMarketingBots.metaTitleNew'), robots: { index: false } };
}

export default async function NewMarketingBotPage() {
  const t = await getTranslations();
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href="/admin/marketing/bots" className="text-sm text-brand-text hover:underline">{t('adminMarketingBots.backToBots')}</Link>
      <div>
        <h2 className="text-xl font-bold">{t('adminMarketingBots.newBot')}</h2>
        <p className="mt-1 text-sm text-muted">{t('adminMarketingBots.newIntro')}</p>
      </div>
      <Card>
        <BotForm action={createBotAction} bot={null} />
      </Card>
    </div>
  );
}
