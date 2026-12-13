import Link from 'next/link';
import { AssistantModule } from '@/components/modules/assistant-module';
import { getTranslations } from '@/lib/i18n/server';
import { navLabel } from '@/lib/i18n/nav-label';
import { BOT_FIRST_LEGACY_VIEW } from '@/lib/dashboard/bot-first-home';

export async function BotFirstHome({ legacyBase }: { legacyBase: '/home' | '/dashboard' }) {
  const t = await getTranslations();
  const links = [
    ['/dashboard/agents', t('navLabel.familyAssistant')],
    ['/dashboard/activity', navLabel(t, 'Activity Feed')],
    ['/services', navLabel(t, 'All Services')],
    ['/dashboard/settings', navLabel(t, 'Settings')],
    [legacyBase + '?view=' + BOT_FIRST_LEGACY_VIEW, t('dashboard.home')],
  ] as const;
  return (
    <div data-testid="bot-first-home" className="mx-auto flex min-w-0 max-w-6xl flex-col gap-4 pb-28">
      <h1 className="sr-only">{t('navShared.aiAssistant')}</h1>
      <AssistantModule embeddedHome />
      <nav aria-label={t('dashboard.home')}>
        <ul className="flex flex-wrap gap-2">
          {links.map(([href, label]) => (
            <li key={href}>
              <Link href={href} className="focus-ring inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm font-medium text-fg hover:bg-elevated">{label}</Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
