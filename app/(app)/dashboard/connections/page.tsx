import Link from 'next/link';
import { CalendarDays, Link2, Mail } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from '@/lib/i18n/server';
import { requireUserContext } from '@/lib/supabase/auth';
import { ConnectionsModule } from '@/components/modules/connections-module';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.connections') };
}

export default async function ConnectionsPage() {
  const ctx = await requireUserContext();
  const t = await getTranslations();
  const choices = [
    { href: '/dashboard/linked-accounts', label: t('linkedAccounts.navLabel'), Icon: Link2 },
    { href: '/dashboard/sync/accounts', label: t('dashboardSync.sync'), Icon: CalendarDays },
    ...(ctx.active.role !== 'guest'
      ? [{ href: '/dashboard/contact-center', label: t('contactCenter.familyEmailAddress'), Icon: Mail }]
      : []),
  ];
  return (
    <>
      <nav aria-label={t('navLabel.connections')} className="mx-auto flex w-full max-w-6xl flex-wrap gap-3 px-4 pt-4 sm:px-6">
        {choices.map(({ href, label, Icon }) => (
          <Link key={href} href={href} className="focus-ring inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-fg hover:bg-elevated">
            <Icon aria-hidden="true" className="h-4 w-4 text-brand-text" />
            {label}
          </Link>
        ))}
      </nav>
      <ConnectionsModule />
    </>
  );
}
