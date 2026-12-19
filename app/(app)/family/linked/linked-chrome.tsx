// What every linked-families page shares: the links between its three screens,
// and what a page shows instead of itself when it cannot be used. The family OS
// switch being off is a state of the family, not an error, so it reads as a
// plain note rather than a 404 or a red box.
import Link from 'next/link';
import { CalendarHeart, HeartPulse, Link2, Network, PowerOff } from 'lucide-react';
import { getTranslations } from '@/lib/i18n/server';
import { EmptyState, ErrorState } from '@/components/ui/states';
import type { KinFailure } from '@/lib/family-os/kin/actions';

const linkCls = 'inline-flex items-center gap-1.5 rounded-xl border border-border px-3.5 py-2 text-sm font-semibold hover:bg-elevated';

export async function LinkedNav({ here }: { here: 'links' | 'events' | 'care' }) {
  const t = await getTranslations();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {here !== 'links' && (
        <Link href="/family/linked" className={linkCls}><Link2 className="h-4 w-4" aria-hidden /> {t('navLabel.linkedFamilies')}</Link>
      )}
      {here !== 'events' && (
        <Link href="/family/linked/events" className={linkCls}><CalendarHeart className="h-4 w-4" aria-hidden /> {t('linkedFamilies.eventsNav')}</Link>
      )}
      {here !== 'care' && (
        <Link href="/family/linked/care" className={linkCls}><HeartPulse className="h-4 w-4" aria-hidden /> {t('linkedFamilies.careNav')}</Link>
      )}
      {here === 'links' && (
        <Link href="/family/access" className={linkCls}><Network className="h-4 w-4" aria-hidden /> {t('navLabel.accessMap')}</Link>
      )}
    </div>
  );
}

export async function LinkedUnavailable({ failure }: { failure: KinFailure }) {
  const t = await getTranslations();
  if (failure.reason === 'switch_off') {
    return <EmptyState icon={PowerOff} title={t('linkedFamilies.switchOffTitle')} description={t('linkedFamilies.switchOffBody')} />;
  }
  return <ErrorState message={failure.reason === 'refused' ? failure.message : t('linkedFamilies.unavailable')} />;
}
