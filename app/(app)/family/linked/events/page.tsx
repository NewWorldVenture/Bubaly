import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from '@/lib/i18n/server';
import { PageHeader } from '@/components/app/page-header';
import { HostedEventsList, InvitesList } from '@/components/family/linked/events-list';
import { PlanEventForm } from '@/components/family/linked/plan-event-form';
import { getLinkedEventsAction } from '@/lib/family-os/kin/actions';
import { LinkedNav, LinkedUnavailable } from '../linked-chrome';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('linkedFamilies.eventsTitle') };
}
export const dynamic = 'force-dynamic';

// Events with linked families: plan one (a parent or adult), the events this
// family hosts, and the invitations it received.
export default async function LinkedEventsPage() {
  const t = await getTranslations();
  const res = await getLinkedEventsAction();
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title={t('linkedFamilies.eventsTitle')} description={t('linkedFamilies.eventsDescription')} action={<LinkedNav here="events" />} />
      {!res.ok ? <LinkedUnavailable failure={res} /> : (
        <>
          {res.viewer.isManager && (res.linked.length > 0
            ? <PlanEventForm linked={res.linked} />
            : (
              <p className="rounded-xl border border-border p-4 text-sm text-muted">
                {t('linkedFamilies.linkBeforePlanning')}{' '}
                <Link href="/family/linked" className="font-semibold text-brand-text hover:underline">{t('linkedFamilies.goLink')}</Link>
              </p>
            ))}
          <InvitesList invites={res.invites} />
          <HostedEventsList events={res.hosted} />
        </>
      )}
    </div>
  );
}
