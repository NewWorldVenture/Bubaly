'use client';

// What this member's own Chief of Staff told them about linked families:
// a poll arrived, a family RSVPed, someone asked about a medicine check-in.
// Written by the family's own Chief of Staff; nothing here left the app.

import { Bell } from 'lucide-react';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import type { NoticeView } from '@/lib/family-os/kin/actions';

export function NoticesList({ notices }: { notices: NoticeView[] }) {
  const t = useTranslations();
  const { fmtTimeAgo } = useFormat();
  return (
    <section aria-labelledby="linked-notices" className="space-y-3">
      <h2 id="linked-notices" className="flex items-center gap-2 text-base font-semibold">
        <Bell className="h-4 w-4" aria-hidden /> {t('linkedFamilies.noticesTitle')}
      </h2>
      {notices.length === 0
        ? <p className="text-sm text-muted">{t('linkedFamilies.noNotices')}</p>
        : (
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {notices.map((n) => (
              <li key={n.id} className="space-y-0.5 p-3">
                <p className="whitespace-pre-line text-sm">{n.body}</p>
                <p className="text-xs text-muted"><time dateTime={n.at} suppressHydrationWarning>{fmtTimeAgo(n.at)}</time></p>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
