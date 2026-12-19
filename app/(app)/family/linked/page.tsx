import type { Metadata } from 'next';
import { getTranslations } from '@/lib/i18n/server';
import { PageHeader } from '@/components/app/page-header';
import { LinksPanel } from '@/components/family/linked/links-panel';
import { NoticesList } from '@/components/family/linked/notices-list';
import { getLinkedFamiliesAction } from '@/lib/family-os/kin/actions';
import { LinkedNav, LinkedUnavailable } from './linked-chrome';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.linkedFamilies') };
}
export const dynamic = 'force-dynamic';

// Linked families: this family's links to other families' Chiefs of Staff,
// what it shares with each, and what its own Chief of Staff told the viewer
// about them. Only parents and adults link, change sharing or end a link
// (lib/family-os/kin/links.ts decides); everyone sees their own notices.
export default async function LinkedFamiliesPage() {
  const t = await getTranslations();
  const res = await getLinkedFamiliesAction();
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title={t('navLabel.linkedFamilies')} description={t('linkedFamilies.pageDescription')} action={<LinkedNav here="links" />} />
      {res.ok ? (
        <>
          <LinksPanel viewer={res.viewer} links={res.links} />
          <NoticesList notices={res.notices} />
        </>
      ) : <LinkedUnavailable failure={res} />}
    </div>
  );
}
