'use client';

// The events this family hosts with linked families, and the invitations it
// received from them. Each opens on its own page.

import Link from 'next/link';
import { CalendarHeart, Inbox } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/states';
import type { HostedEventView, InviteView } from '@/lib/family-os/kin/actions';
import { HOSTED_STATE, INVITE_STATE, useSlotText } from './labels';

const rowCls = 'glass-card flex flex-wrap items-center justify-between gap-3 p-4 transition hover:bg-elevated/60';

export function HostedEventsList({ events }: { events: HostedEventView[] }) {
  const t = useTranslations();
  const slotText = useSlotText();
  return (
    <section aria-labelledby="hosted-events" className="space-y-3">
      <h2 id="hosted-events" className="text-base font-semibold">{t('linkedFamilies.hostingTitle')}</h2>
      {events.length === 0
        ? <EmptyState icon={CalendarHeart} title={t('linkedFamilies.noHosted')} description={t('linkedFamilies.noHostedHint')} />
        : (
          <ul className="space-y-3">
            {events.map((e) => (
              <li key={e.id}>
                <Link href={`/family/linked/events/${e.id}`} className={rowCls}>
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{e.title}</p>
                    <p className="text-xs text-muted">
                      {e.chosen ? slotText(e.chosen) : t('linkedFamilies.timesOffered', { n: e.candidates.length })}
                      {' · '}
                      {e.guests.map((g) => g.label).join(', ')}
                    </p>
                  </div>
                  <Badge tone={HOSTED_STATE[e.state].tone}>{t(HOSTED_STATE[e.state].key)}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

export function InvitesList({ invites }: { invites: InviteView[] }) {
  const t = useTranslations();
  const slotText = useSlotText();
  return (
    <section aria-labelledby="received-invites" className="space-y-3">
      <h2 id="received-invites" className="text-base font-semibold">{t('linkedFamilies.invitesTitle')}</h2>
      {invites.length === 0
        ? <EmptyState icon={Inbox} title={t('linkedFamilies.noInvites')} />
        : (
          <ul className="space-y-3">
            {invites.map((i) => (
              <li key={i.id}>
                <Link href={`/family/linked/events/${i.id}`} className={rowCls}>
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{i.title}</p>
                    <p className="text-xs text-muted">
                      {t('linkedFamilies.fromFamily', { label: i.label })}
                      {i.slot ? ` · ${slotText(i.slot)}` : ''}
                    </p>
                  </div>
                  <Badge tone={INVITE_STATE[i.state].tone}>{t(INVITE_STATE[i.state].key)}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
