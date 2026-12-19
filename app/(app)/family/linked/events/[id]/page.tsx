import type { Metadata } from 'next';
import Link from 'next/link';
import { AppNotFound } from '@/components/app/app-not-found';
import { ArrowLeft } from 'lucide-react';
import { getTranslations } from '@/lib/i18n/server';
import { PageHeader } from '@/components/app/page-header';
import { GuestInvite } from '@/components/family/linked/guest-invite';
import { HostEvent } from '@/components/family/linked/host-event';
import { getLinkedEventAction } from '@/lib/family-os/kin/actions';
import { LinkedUnavailable } from '../../linked-chrome';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('linkedFamilies.eventsTitle') };
}
export const dynamic = 'force-dynamic';

// One shared event: the host's view if this family hosts it, the guest's view
// if this family was invited. An id that is neither is not found, whoever's it is.
export default async function LinkedEventPage({ params }: { params: Promise<{ id: string }> }) {
  const t = await getTranslations();
  const { id } = await params;
  const res = await getLinkedEventAction(id);
  if (!res.ok && res.reason === 'invalid') return <AppNotFound backHref="/family/linked/events" />;
  if (res.ok && res.kind === 'not_found') return <AppNotFound backHref="/family/linked/events" />;
  const back = (
    <Link href="/family/linked/events" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-text hover:underline">
      <ArrowLeft className="h-4 w-4" aria-hidden /> {t('linkedFamilies.backToEvents')}
    </Link>
  );
  if (!res.ok) return <div className="mx-auto max-w-4xl space-y-4">{back}<LinkedUnavailable failure={res} /></div>;
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {back}
      {res.kind === 'host' && (
        <>
          <PageHeader title={res.event.title} description={t('linkedFamilies.youreHosting')} />
          <HostEvent event={res.event} viewer={res.viewer} />
        </>
      )}
      {res.kind === 'guest' && (
        <>
          <PageHeader title={res.invite.title} description={t('linkedFamilies.invitedBy', { name: res.invite.hostName })} />
          <GuestInvite invite={res.invite} members={res.members} viewer={res.viewer} />
        </>
      )}
    </div>
  );
}
