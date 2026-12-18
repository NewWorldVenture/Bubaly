// /dashboard/family-os — the Family OS dashboard (spec §7): Home, Family
// tree, Family Members, AI Bot Center, Family Calendar and Communications, with one
// "Ask Bubaly anything" input across the top.
//
// Everything on it is read from the family's own data through its RLS client
// (lib/family-os/load.ts). Nothing is sample data, and a section that could
// not be read says so instead of looking empty.
import type { Metadata } from 'next';
import { getTranslations } from '@/lib/i18n/server';
import Link from 'next/link';
import { SlidersHorizontal } from 'lucide-react';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { getLocaleContext } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/messages';
import { createFormat } from '@/lib/utils/format';
import { dayKeyInTz } from '@/lib/services/scope';
import { isManager, roleLabel } from '@/lib/constants/roles';
import { cn } from '@/lib/utils/cn';
import { HomeAskBar } from '@/components/dashboard/home-ask-bar';
import { BotChat } from '@/components/family-os/bot-chat';
import { readBotChatState } from '@/lib/family-os/bot-chat-access';
import type { BotChatState } from '@/lib/bubaly-runtime/personal-chat';
import { loadFamilyOs } from '@/lib/family-os/load';
import { DASHBOARD_TABS, parseTab, type DashboardTab } from '@/lib/family-os/dashboard';
import {
  BotsSection, CalendarSection, CommunicationsSection, FamilyTreeSection, HomeSection, MembersSection, type Fmt,
} from '@/components/family-os/family-os-sections';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.familyOs') };
}
export const dynamic = 'force-dynamic';

const TAB_LABEL: Record<DashboardTab, string> = {
  home: 'familyOs.home',
  chat: 'botChat.tab',
  tree: 'familyTree.tab',
  members: 'familyOs.familyMembers',
  bots: 'familyOs.aiBotCenter',
  calendar: 'familyOs.familyCalendar',
  communications: 'familyOs.communications',
};

export default async function FamilyOsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const t = await getTranslations();
  const [{ tab: rawTab }, ctx, { locale, messages }] = await Promise.all([searchParams, requireUserContext(), getLocaleContext()]);
  const tab = parseTab(rawTab);
  const db = await createServer();
  const [snap, chatState] = await Promise.all([
    loadFamilyOs(ctx, db, (key, params) => translate(messages, key, params)),
    tab === 'chat' ? readBotChatState(ctx.active.familyId).catch((): BotChatState => 'unavailable') : null,
  ]);
  const base = createFormat(locale.code, (key, params) => translate(messages, key, params), snap.timezone);
  const fmt: Fmt = {
    fmtDate: base.fmtDate,
    fmtTime: base.fmtTime,
    fmtTimeAgo: (value) => base.fmtTimeAgo(value),
    dayKeyOf: (iso) => dayKeyInTz(new Date(iso), snap.timezone),
    roleName: (role) => roleLabel((key) => translate(messages, key), role),
    t: (key, params) => translate(messages, key, params),
  };
  const canManage = isManager(ctx.active.role);

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-24" data-testid="family-os">
      <header className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-text">{t('familyOs.bubalyFamilyOs')}</p>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{snap.familyName}</h1>
          </div>
          {canManage && (
            <Link href="/dashboard/family-os/controls"
              className="focus-ring inline-flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-elevated">
              <SlidersHorizontal className="h-4 w-4" aria-hidden />{' '}{t('familyOs.botControls')}</Link>
          )}
        </div>
        <HomeAskBar />
        <nav aria-label={t('familyOs.familyOsSections')} className="-mx-1 overflow-x-auto">
          <ul className="flex min-w-max gap-1 px-1">
            {DASHBOARD_TABS.map((key) => (
              <li key={key}>
                <Link
                  href={key === 'home' ? '/dashboard/family-os' : `/dashboard/family-os?tab=${key}`}
                  aria-current={key === tab ? 'page' : undefined}
                  className={cn(
                    'focus-ring inline-flex min-h-10 items-center rounded-full px-4 text-sm font-medium transition',
                    key === tab ? 'bg-brand text-white' : 'text-muted hover:bg-elevated hover:text-fg',
                  )}
                >
                  {t(TAB_LABEL[key])}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <h2 className="sr-only">{t(TAB_LABEL[tab])}</h2>
      {tab === 'home' && <HomeSection snap={snap} fmt={fmt} />}
      {tab === 'chat' && chatState && (chatState === 'ready' ? <BotChat /> : <BotChatClosed state={chatState} t={fmt.t} canManage={canManage} />)}
      {tab === 'tree' && <FamilyTreeSection snap={snap} fmt={fmt} canManage={canManage} />}
      {tab === 'members' && <MembersSection snap={snap} fmt={fmt} canManage={canManage} />}
      {tab === 'bots' && <BotsSection snap={snap} fmt={fmt} canManage={canManage} />}
      {tab === 'calendar' && <CalendarSection snap={snap} fmt={fmt} />}
      {tab === 'communications' && <CommunicationsSection snap={snap} fmt={fmt} />}
    </div>
  );
}

const CLOSED_COPY: Record<Exclude<BotChatState, 'ready'>, string> = {
  not_offered: 'botChat.notOffered',
  family_off: 'botChat.familyOff',
  not_eligible: 'botChat.notEligible',
  unavailable: 'botChat.unavailable',
};

/** Why the chat is closed, in plain words, and who can open it. */
function BotChatClosed({ state, t, canManage }: { state: Exclude<BotChatState, 'ready'>; t: Fmt['t']; canManage: boolean }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-4 sm:p-6" data-testid="bot-chat-closed" data-state={state}>
      <h3 className="font-semibold">{t('botChat.title')}</h3>
      <p className="mt-2 text-sm text-muted">{t(CLOSED_COPY[state])}</p>
      {state === 'family_off' && <p className="mt-2 text-sm text-muted">{t(canManage ? 'botChat.familyOffParent' : 'botChat.familyOffMember')}</p>}
    </section>
  );
}
