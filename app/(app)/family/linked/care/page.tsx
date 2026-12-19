import type { Metadata } from 'next';
import { getTranslations } from '@/lib/i18n/server';
import { PageHeader } from '@/components/app/page-header';
import { CarePanel } from '@/components/family/linked/care-panel';
import { getCareAction } from '@/lib/family-os/kin/actions';
import { LinkedNav, LinkedUnavailable } from '../linked-chrome';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('linkedFamilies.careTitle') };
}
export const dynamic = 'force-dynamic';

// The consent-only medicine check-in with a linked family. The person it is
// about turns it on (a parent decides for a child or teen) and can turn it off
// at any time; the asker asks for permission, then asks. lib/family-os/kin/care.ts
// decides every step.
export default async function LinkedCarePage() {
  const t = await getTranslations();
  const res = await getCareAction();
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title={t('linkedFamilies.careTitle')} description={t('linkedFamilies.careDescription')} action={<LinkedNav here="care" />} />
      {res.ok ? (
        <CarePanel
          viewer={res.viewer} linked={res.linked} decideFor={res.decideFor} requests={res.requests}
          given={res.given} log={res.log} asking={res.asking}
        />
      ) : <LinkedUnavailable failure={res} />}
    </div>
  );
}
