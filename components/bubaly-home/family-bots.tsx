'use client';

// The family around the conversation: the family's Chief of Staff first (the
// bot that works across the family), then each member. Whether another
// member's own bot is set up is not readable here, so a tile never claims one:
// tapping it asks Bubaly about that person, in the conversation above.
import Link from 'next/link';
import { Compass, Plus, Sparkles } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { useTranslations } from '@/components/i18n/locale-provider';
import type { HomeMember } from '@/lib/bubaly-home/compose';
import { cn } from '@/lib/utils/cn';
import { askBubalyOnHome } from './ask';

export function FamilyBots({
  members, canInvite, className, headingId = 'bubaly-home-family',
}: {
  members: HomeMember[];
  canInvite: boolean;
  className?: string;
  headingId?: string;
}) {
  const t = useTranslations();
  return (
    <section aria-labelledby={headingId} className={cn('min-w-0', className)}>
      <h2 id={headingId} className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
        <Sparkles className="h-4 w-4 text-brand-text" aria-hidden /> {t('bubalyHome.family.title')}
      </h2>
      <ul className="space-y-1">
        <li>
          <button
            type="button"
            onClick={() => askBubalyOnHome(t('bubalyHome.family.chiefPrompt'))}
            className="flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-left transition hover:bg-elevated/60 focus-ring"
          >
            <span className="ai-orb grid h-10 w-10 shrink-0 place-items-center" aria-hidden>
              <Compass className="h-4 w-4 text-brand-text" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{t('bubalyHome.family.chiefName')}</span>
              <span className="block truncate text-xs text-muted">{t('bubalyHome.family.chiefRole')}</span>
            </span>
          </button>
        </li>
        {members.map((m) => {
          const prompt = m.isMe ? t('bubalyHome.family.mePrompt') : t('bubalyHome.family.askAboutPrompt', { name: m.name });
          return (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => askBubalyOnHome(prompt)}
                className="flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-left transition hover:bg-elevated/60 focus-ring"
              >
                <Avatar name={m.name} color={m.color} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{m.isMe ? t('bubalyHome.family.you', { name: m.name }) : m.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {m.isMe ? t('bubalyHome.family.askMe') : t('bubalyHome.family.askAbout', { name: m.name })}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {canInvite && (
        <Link href="/dashboard/settings#members" className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-xs font-semibold text-muted transition hover:text-brand-text focus-ring">
          <Plus className="h-3.5 w-3.5" aria-hidden /> {t('bubalyHome.family.invite')}
        </Link>
      )}
    </section>
  );
}
