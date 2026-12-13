import type { Metadata } from 'next';
import { Bot } from 'lucide-react';
import { requireSuperAdminPage } from '@/lib/auth/super-admin-page';
import { BotHierarchy } from '@/components/bots/bot-hierarchy';
import { getTranslations } from '@/lib/i18n/server';

export const metadata: Metadata = { title: 'Admin · Bubaly Bots', robots: { index: false } };
export const dynamic = 'force-dynamic';

export default async function AdminBubalyBotsPage() {
  await requireSuperAdminPage();
  const t = await getTranslations();

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
          <Bot aria-hidden="true" className="h-6 w-6 shrink-0 text-brand-text" /> Bubaly Bots
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Explore the blueprint for a family’s bot team. This is a role catalog, not an inventory of live bots.
          Editing and recreation are unavailable until the runtime is connected.
        </p>
      </header>

      <BotHierarchy t={t} />
    </div>
  );
}
