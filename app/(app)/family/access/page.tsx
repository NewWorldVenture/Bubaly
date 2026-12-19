import type { Metadata } from 'next';
import Link from 'next/link';
import { Bot, Link2, UsersRound } from 'lucide-react';
import { getTranslations } from '@/lib/i18n/server';
import { PageHeader } from '@/components/app/page-header';
import { AccessMap } from '@/components/family/access-map';
import { getAccessMapAction } from '@/app/(app)/family/access-actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.accessMap') };
}
export const dynamic = 'force-dynamic';

// The family access map: who can reach the family, on three rings around its
// Chief of Staff, each editable by a parent from right here. Every source of
// access is a provider (lib/access-map/providers.ts); one that cannot be read
// is named as unavailable and the rest still draw, so this page never fails
// because one of them did.
export default async function FamilyAccessPage() {
  const t = await getTranslations();
  const res = await getAccessMapAction();
  const linkCls = 'inline-flex items-center gap-1.5 rounded-xl border border-border px-3.5 py-2 text-sm font-semibold hover:bg-elevated';

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('navLabel.accessMap')}
        description={res.viewer.canEdit ? t('accessMap.pageDescription') : t('accessMap.pageDescriptionReadOnly')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/family/members" className={linkCls}>
              <UsersRound className="h-4 w-4" aria-hidden /> {t('navLabel.familyMembers')}
            </Link>
            <Link href="/family/bots" className={linkCls}>
              <Bot className="h-4 w-4" aria-hidden /> {t('navLabel.familyBots')}
            </Link>
            <Link href="/family/linked" className={linkCls}>
              <Link2 className="h-4 w-4" aria-hidden /> {t('navLabel.linkedFamilies')}
            </Link>
          </div>
        }
      />
      <AccessMap viewer={res.viewer} nodes={res.nodes} unavailable={res.unavailable} supplied={res.supplied} />
    </div>
  );
}
