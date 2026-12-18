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
import { requireFamilyOs } from '@/lib/family-os/switch';
import { createServer } from '@/lib/supabase/server';
import { getLocaleContext } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/messages';
import { createFormat } from '@/lib/utils/format';
import { dayKeyInTz } from '@/lib/services/scope';
import { isManager, roleLabel } from '@/lib/constants/roles';
import { cn } from '@/lib/utils/cn';
import { HomeAskBar } from '@/components/dashboard/home-ask-bar';
import { BotChat } from '@/components/family-os/bot-chat';
import { ChatScreen } from '@/components/family-os/chat-screen';
import { readBotChatState } from '@/lib/family-os/bot-chat-access';
import { readChiefChatState, type ChiefChatState } from '@/lib/family-os/chief-chat-access';
import { AssistantModule } from '@/components/modules/assistant-module';
import type { BotChatState } from '@/lib/bubaly-runtime/personal-chat';
import { loadFamilyOs } from '@/lib/family-os/load';
import { DASHBOARD_TABS, parseChatPartner, parseTab, type ChatPartner, type DashboardTab } from '@/lib/family-os/dashboard';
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

export default async function FamilyOsPage({ searchParams }: { searchParams: Promise<{ tab?: string; with?: string }> }) {
  const t = await getTranslations();
  const [{ tab: rawTab, with: rawPartner }, ctx, { locale, messages }] = await Promise.all([searchParams, requireFamilyOs(), getLocaleContext()]);
  const tab = parseTab(rawTab);
  const canManage = isManager(ctx.active.role);
  const partner = parseChatPartner(rawPartner, canManage);
  const db = await createServer();
  const [snap, chatState, chiefState] = await Promise.all([
    loadFamilyOs(ctx, db, (key, params) => translate(messages, key, params)),
    tab === 'chat' && partner === 'bot' ? readBotChatState(ctx.active.familyId).catch((): BotChatState => 'unavailable') : null,
    tab === 'chat' && partner === 'chief' ? readChiefChatState(ctx.active.familyId) : null,
  ]);
  // The family's own zone, so a time reads the same wherever the server runs.
  const tz = snap.timezone || ctx.active.family.timezone || 'UTC';
  const base = createFormat(locale.code, (key, params) => translate(messages, key, params), tz);
  const fmt: Fmt = {
    fmtDate: base.fmtDate,
    fmtTime: base.fmtTime,
    fmtTimeAgo: (value) => base.fmtTimeAgo(value),
    dayKeyOf: (iso) => dayKeyInTz(new Date(iso), tz),
    roleName: (role) => roleLabel((key) => translate(messages, key), role),
    t: (key, params) => translate(messages, key, params),
  };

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
              className="focus-ring inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-elevated">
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
                    'focus-ring inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium transition',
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
      {tab === 'chat' && canManage && <ChatPartnerSwitch partner={partner} t={fmt.t} />}
      {tab === 'chat' && chatState && (chatState === 'ready' ? <BotChat /> : <BotChatClosed state={chatState} t={fmt.t} canManage={canManage} />)}
      {tab === 'chat' && chiefState && <ChiefChat state={chiefState} t={fmt.t} />}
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

/** Parents and adults pick who they chat with: their own bot or the Chief of Staff. Other members only ever see their own bot. */
function ChatPartnerSwitch({ partner, t }: { partner: ChatPartner; t: Fmt['t'] }) {
  const options: Array<{ key: ChatPartner; href: string; label: string }> = [
    { key: 'bot', href: '/dashboard/family-os?tab=chat', label: 'botChat.withMyBot' },
    { key: 'chief', href: '/dashboard/family-os?tab=chat&with=chief', label: 'botChat.withChief' },
  ];
  return (
    <nav aria-label={t('botChat.partners')} data-testid="chat-partner-switch">
      <ul className="flex gap-1">
        {options.map((option) => (
          <li key={option.key}>
            <Link
              href={option.href}
              aria-current={option.key === partner ? 'page' : undefined}
              className={cn(
                'focus-ring inline-flex min-h-11 items-center rounded-lg border px-3 text-sm font-medium transition',
                option.key === partner ? 'border-brand bg-brand/10 text-fg' : 'border-border text-muted hover:bg-elevated hover:text-fg',
              )}
            >
              {t(option.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const CHIEF_CLOSED_COPY: Record<Exclude<ChiefChatState, 'ready'>, string> = {
  not_on_plan: 'botChat.chiefNotOnPlan',
  unavailable: 'botChat.chiefUnavailable',
};

/** The Chief of Staff chat: the family assistant, the same one as on the Bubaly assistant page. */
function ChiefChat({ state, t }: { state: ChiefChatState; t: Fmt['t'] }) {
  return (
    <section className="space-y-3" data-testid="chief-chat" data-state={state}>
      {state === 'ready' && <ChatScreen />}
      <div className="rounded-2xl border border-border bg-surface p-4">
        <h3 className="font-semibold">{t('botChat.chiefTitle')}</h3>
        <p className="mt-1 text-sm text-muted">{t(state === 'ready' ? 'botChat.chiefNote' : CHIEF_CLOSED_COPY[state])}</p>
      </div>
      {state === 'ready' && <AssistantModule />}
    </section>
  );
}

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
