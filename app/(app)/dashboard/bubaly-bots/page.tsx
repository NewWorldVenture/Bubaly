import type { Metadata } from 'next';
import { Bot } from 'lucide-react';
import { BotHierarchy } from '@/components/bots/bot-hierarchy';
import { isAdmin } from '@/lib/constants/roles';
import { getTranslations } from '@/lib/i18n/server';
import { requireUserContext } from '@/lib/supabase/auth';

export const metadata: Metadata = { title: 'Bubaly Bots', robots: { index: false } };
export const dynamic = 'force-dynamic';

export default async function FamilyBubalyBotsPage() {
  const { active } = await requireUserContext();
  const t = await getTranslations();
  return (
    <div className="module-page mx-auto max-w-5xl space-y-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
          <Bot aria-hidden="true" className="h-6 w-6 shrink-0 text-brand-text" /> Bubaly Bots
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          This is the role catalog, not an inventory of bots assigned to your family.
        </p>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          {isAdmin(active.role)
            ? 'Chief of Staff settings are not connected yet.'
            : 'Only a Family Administrator can manage the Chief of Staff.'}
        </p>
      </header>
      <BotHierarchy t={t} />
    </div>
  );
}
