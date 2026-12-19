'use client';

import Link from 'next/link';
import { IntentLink } from '@/components/ui/intent-link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, useTransition, useRef, useCallback } from 'react';
import { useDismissOnEscape } from '@/lib/hooks/use-dismiss-on-escape';
import { ChevronDown, Check, Ellipsis, Gift, Home, Lock, LogOut, Plus, Settings as SettingsIcon, ShieldCheck, Sparkles, UserCog, X } from 'lucide-react';
import { Logo, LogoMark } from '@/components/brand/logo';
import { Avatar } from '@/components/ui/avatar';
import { APP_NAV_GROUPS, type NavItem } from '@/lib/constants/navigation';
import { SHELL_MOBILE_TABS, shellLabel } from '@/lib/navigation/shell-nav';
import { useAskBubaly } from '@/components/bubaly-bot/ask-bubaly-provider';
import { BubalyMark } from '@/components/bubaly-bot/bubaly-mark';
import { isManager, roleLabel } from '@/lib/constants/roles';
import { tierLabelForLevel } from '@/lib/constants/plans';
import { DASHBOARD_VIEWS, dashboardLabel, dashboardIcon, isDashboardView, type DashboardView } from '@/lib/constants/dashboards';
import { cn } from '@/lib/utils/cn';
import { useTranslations } from '@/components/i18n/locale-provider';
import { ActionError, useActionError } from '@/components/ui/action-error';
import { useDialogBehavior } from '@/lib/a11y/use-dialog-behavior';
import { useApp } from './app-context';
import { ThemeSwitch } from './theme-switch';
import { SidebarAccount } from './sidebar-account';
import { isActive, resolveItems, NavEntry, AiAssistantNavButton } from './nav-shared';
import { FreeTierSidebar } from './free-tier-sidebar';
import { LanguageBar } from '@/components/i18n/language-picker';
import { NotificationBell } from './notification-bell';
import { BlogLauncher } from './blog-launcher';
import { UpgradeModal } from './upgrade-modal';
import { QuickCapture } from './quick-capture';
import { OfflineBanner } from './offline-banner';
import { SignOutButton } from '@/components/auth/sign-out-button';
import { MarketplaceNav } from '@/components/marketplace/marketplace-nav';
import { SkipLink } from '@/components/a11y/skip-link';
import { AIOrb } from './ai-orb';
import { CommandBar } from './command-bar';
import { RoleDensity } from './role-density';
import { setActiveFamilyAction } from '@/app/(app)/actions';
import { navLabel } from '@/lib/i18n/nav-label';

/** The top bar's one entry point: "Ask Bubaly or search…". It opens the Ask
 *  Bubaly sheet (or, on Bubaly's home, focuses the composer already there),
 *  the same as Ctrl/Cmd+K. The navigation search that used to live here is one
 *  tap away inside the sheet ("Search pages") and on the "/" key. */
function AskBubalyBar() {
  const t = useTranslations();
  const { open, isOpen } = useAskBubaly();
  // The shortcut hint names the key this keyboard has. Read after mount, so the
  // server's render (always "Ctrl K") and the first client render agree.
  const [mac, setMac] = useState(false);
  useEffect(() => {
    if (typeof navigator !== 'undefined') setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
  }, []);

  return (
    <button
      type="button"
      onClick={() => open()}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      aria-keyshortcuts="Control+K Meta+K"
      className="hidden h-10 w-full max-w-[380px] items-center gap-2.5 rounded-full border border-border/70 bg-surface/40 pl-1.5 pr-2 text-left text-sm text-muted transition hover:border-brand/40 hover:bg-surface/70 hover:text-fg focus-ring md:flex lg:max-w-[440px] xl:h-11"
    >
      <BubalyMark size="sm" still />
      <span className="min-w-0 flex-1 truncate">{t('bubalyShell.askOrSearch')}</span>
      <kbd className="hidden shrink-0 rounded-md border border-border/80 px-1.5 py-0.5 font-sans text-[11px] font-medium text-muted lg:inline">
        {mac ? '⌘K' : 'Ctrl K'}
      </kbd>
    </button>
  );
}

/** Switch the active family, or throw the reason it did not switch. The action
 *  answers a refusal ({ ok: false }: not signed in, not a member, the preference
 *  would not save) rather than throwing it, and a caller that only watched for
 *  a throw reloaded at /home on the same family and said nothing. */
async function makeFamilyActive(familyId: string, fallback: string): Promise<void> {
  const result = await setActiveFamilyAction(familyId);
  if (!result.ok) throw new Error(result.error || fallback);
}

function FamilySwitcher() {
  const t = useTranslations();
  const { family, families, role, planLevel } = useApp();
  const [open, setOpen] = useState(false);
  useDismissOnEscape(open, () => setOpen(false));
  const [pending, startTransition] = useTransition();
  const { message: switchError, run } = useActionError();

  function switchTo(familyId: string) {
    setOpen(false);
    if (familyId === family.id) return;
    // A throw here used to close the menu and do nothing else: no navigation,
    // no message. Switching household is the one action where "nothing
    // happened" is indistinguishable from "it worked and this is the new one".
    startTransition(async () => {
      if (await run(() => makeFamilyActive(familyId, t('globalError.somethingWentWrong')))) window.location.assign('/home');
    });
  }

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left hover:bg-elevated focus-ring"
        disabled={pending}
      >
        <Avatar name={family.name} size={32} className="rounded-lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{family.name}</p>
          <p className="truncate text-xs text-muted">{roleLabel(t, role)} / {tierLabelForLevel(planLevel)}</p>
        </div>
        <ChevronDown className="h-4 w-4 text-muted" />
      </button>
      <ActionError message={switchError} />
      {open && (
        <>
          {/* Presentational: no content, no name, nothing to focus. It exists so a
              click anywhere dismisses the menu, and its keyboard equivalent is the
              Escape handler above — there is nothing here for a keyboard to land on. */}
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
          <div aria-hidden="true" className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute left-0 right-0 top-full z-20 mt-1 rounded-xl popover-surface p-1 shadow-glass animate-fade-in">
            {families.map((f) => (
              <button
                key={f.familyId}
                onClick={() => switchTo(f.familyId)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-elevated"
              >
                <Avatar name={f.name} size={24} className="rounded-md" />
                <span className="flex-1 truncate">{f.name}</span>
                {f.familyId === family.id && <Check className="h-4 w-4 text-brand-text" />}
              </button>
            ))}
            <Link
              href="/dashboard/settings#families"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-muted hover:bg-elevated"
            >
              <Plus className="h-4 w-4" /> {t('shell.newFamily')}
            </Link>
          </div>
        </>
      )}
    </div>
  );
}

function UserMenu() {
  const t = useTranslations();
  const { userEmail, selfMember, isSuperAdmin, role, defaultDashboard, family, families } = useApp();
  const [open, setOpen] = useState(false);
  useDismissOnEscape(open, () => setOpen(false));
  const [switching, startSwitch] = useTransition();
  const { message: switchFamilyError, run: runSwitch } = useActionError();
  const name = selfMember?.display_name ?? userEmail ?? 'You';

  function switchFamily(familyId: string) {
    setOpen(false);
    if (familyId === family.id) return;
    startSwitch(async () => {
      const switched = await runSwitch(() => makeFamilyActive(familyId, t('globalError.somethingWentWrong')));
      if (switched) window.location.assign('/home');
      // The message is drawn inside this menu, which the click just closed.
      else setOpen(true);
    });
  }

  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Which dashboard the user is currently looking at (only meaningful on /dashboard).
  const onDashboard = pathname === '/dashboard';
  const viewParam = searchParams.get('view');
  const currentView: DashboardView = isDashboardView(viewParam) ? viewParam : defaultDashboard;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center rounded-full focus-ring"
        aria-label={t('nav.accountMenu')}
      >
        <Avatar name={name} color={selfMember?.color} size={36} className="sm:h-10 sm:w-10" />
      </button>
      {open && (
        <>
          {/* Presentational: no content, no name, nothing to focus. It exists so a
              click anywhere dismisses the menu, and its keyboard equivalent is the
              Escape handler above — there is nothing here for a keyboard to land on. */}
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
          <div aria-hidden="true" className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full z-20 mt-2 w-60 rounded-xl popover-surface p-1 shadow-glass animate-fade-in">
            <div className="px-3 py-2">
              <p className="truncate text-sm font-medium">{name}</p>
              <p className="truncate text-xs text-muted">{userEmail}</p>
            </div>
            <div className="my-1 h-px bg-border" />
            <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{t('nav.dashboard')}</p>
            {/* Home is the default post-login landing. */}
            <Link
              href="/home"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-elevated"
            >
              <Home className="h-4 w-4 text-muted" />
              <span className="flex-1 truncate">{t('nav.home')}</span>
              <span className="text-[10px] font-semibold uppercase text-muted">{t('shell.default')}</span>
              {pathname === '/home' && <Check className="h-4 w-4 text-brand-text" />}
            </Link>
            {DASHBOARD_VIEWS.map((view) => {
              const Icon = dashboardIcon[view];
              const active = onDashboard && currentView === view;
              return (
                <Link
                  key={view}
                  href={view === defaultDashboard ? '/dashboard' : `/dashboard?view=${view}`}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-elevated"
                >
                  <Icon className="h-4 w-4 text-muted" />
                  <span className="flex-1 truncate">{navLabel(t, dashboardLabel(view, role))}</span>
                  {active && <Check className="h-4 w-4 text-brand-text" />}
                </Link>
              );
            })}
            <div className="my-1 h-px bg-border" />
            {families.length > 1 && (
              <>
                <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{t('nav.family')}</p>
                {families.map((f) => (
                  <button
                    key={f.familyId}
                    onClick={() => switchFamily(f.familyId)}
                    disabled={switching}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-elevated disabled:opacity-50"
                  >
                    <Avatar name={f.name} size={20} className="rounded-md" />
                    <span className="flex-1 truncate">{f.name}</span>
                    {f.familyId === family.id && <Check className="h-4 w-4 text-brand-text" />}
                  </button>
                ))}
                <ActionError message={switchFamilyError} />
                <Link href="/dashboard/settings#families" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted hover:bg-elevated">
                  <Plus className="h-4 w-4" /> {t('shell.newFamily')}
                </Link>
                <div className="my-1 h-px bg-border" />
              </>
            )}
            {isSuperAdmin && (
              <Link href="/admin" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-brand-text hover:bg-elevated">
                <ShieldCheck className="h-4 w-4" /> {t('shell.siteAdmin')}
              </Link>
            )}
            <Link href="/dashboard/profile" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-elevated">
              <UserCog className="h-4 w-4" /> {t('shell.profile')}
            </Link>
            <Link href="/dashboard/settings" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-elevated">
              <SettingsIcon className="h-4 w-4" /> {t('shell.settings')}
            </Link>
            <div className="my-1 h-px bg-border" />
            <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{t('shell.theme')}</p>
            <div className="px-2 pb-1">
              <ThemeSwitch />
            </div>
            <div className="my-1 h-px bg-border" />
            <SignOutButton className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-danger hover:bg-elevated">
              <LogOut className="h-4 w-4" /> {t('shell.signOut')}
            </SignOutButton>
          </div>
        </>
      )}
    </div>
  );
}

/** The two dashboards (personal + family Command Center), rendered role-aware
 *  at the top of the sidebar with view-aware active highlighting. */
function SidebarDashboardLinks() {
  const t = useTranslations();
  const { role, defaultDashboard } = useApp();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const onDashboard = pathname === '/dashboard';
  const viewParam = searchParams.get('view');
  const currentView: DashboardView = isDashboardView(viewParam) ? viewParam : defaultDashboard;

  return (
    <>
      {DASHBOARD_VIEWS.map((view) => {
        const Icon = dashboardIcon[view];
        const active = onDashboard && currentView === view;
        return (
          <IntentLink
            key={view}
            href={view === defaultDashboard ? '/dashboard' : `/dashboard?view=${view}`}
            className={cn(
              'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition xl:px-4 xl:py-3 xl:text-base',
              active ? 'bg-brand/15 text-brand-text shadow-sm' : 'text-muted hover:bg-elevated hover:text-fg',
            )}
          >
            <Icon className="h-5 w-5 shrink-0" />
            {navLabel(t, dashboardLabel(view, role))}
          </IntentLink>
        );
      })}
    </>
  );
}

/** Grouped, plan-gated sidebar navigation. */
function SidebarNav({ onLocked }: { onLocked: (item: NavItem) => void }) {
  const t = useTranslations();
  const { planLevel, isSuperAdmin, featureTiers, role } = useApp();
  const manager = isManager(role);
  return (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4 xl:px-4">
      {/* AI Assistant — pinned at the very top */}
      <AiAssistantNavButton />
      {APP_NAV_GROUPS.map((group) => {
        const resolved = resolveItems(group.items, featureTiers, planLevel, isSuperAdmin, manager, role === 'guest');
        const isSuggested = group.title === 'Suggested';
        // Drop a group whose every feature is Off (the Suggested group always
        // keeps the two dashboard links, so it never disappears).
        if (resolved.length === 0 && !isSuggested) return null;
        return (
          <div key={group.title} className="space-y-1">
            <p className="px-2 pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
              {navLabel(t, group.title)}
            </p>
            {isSuggested && <SidebarDashboardLinks />}
            {group.layout === 'grid' ? (
              <div className="grid grid-cols-2 gap-1">
                {resolved.map(({ item, locked }) => (
                  <NavEntry key={item.href} item={item} variant="grid" locked={locked} onLocked={onLocked} />
                ))}
              </div>
            ) : (
              <div className="space-y-0.5">
                {resolved.map(({ item, locked }) => (
                  <NavEntry key={item.href} item={item} variant="list" locked={locked} onLocked={onLocked} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

/** The sidebar navigation body, shared by the desktop rail and the mobile drawer.
 *  Every account — free, paid, and super-admin — gets the SAME curated,
 *  customizable accordion sidebar so the left navigation is identical for
 *  everyone (super-admins still reach /admin via the top-bar account menu). */
function SidebarBody({ onLocked, moreDefaultOpen }: { onLocked: (item: NavItem) => void; moreDefaultOpen?: boolean }) {
  return <FreeTierSidebar onLocked={onLocked} moreDefaultOpen={moreDefaultOpen} />;
}

/** The tabs drawn left of the raised Bubaly button; the rest go to its right. */
const LEFT_TABS = new Set(['/home', '/dashboard/calendar']);

/** One bottom tab: icon over a 12px label, at least 44px tall. */
const TAB_CLASS = 'relative flex min-h-11 flex-1 flex-col items-center justify-end gap-0.5 pb-1 pt-2 text-xs font-medium transition';

export function AppShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations();
  const pathname = usePathname();
  const { planLevel, isSuperAdmin, featureTiers, role } = useApp();
  const [upgradeFor, setUpgradeFor] = useState<NavItem | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // On marketplace routes the left rail becomes the Marketplace rail (the design's
  // AI-first marketplace), replacing the global nav BODY — the Bubaly logo + top
  // header stay, so there's ONE rail, not two.
  const onMarketplace = pathname === '/marketplace' || pathname.startsWith('/marketplace/');
  const askBubaly = useAskBubaly();
  // Phone tab bar: Home, Calendar | raised Bubaly | Lists, More. A tab whose
  // feature is Off drops out; the Bubaly button and More are always there.
  const mobileTabs = resolveItems(SHELL_MOBILE_TABS, featureTiers, planLevel, isSuperAdmin, isManager(role), role === 'guest');
  const leftTabs = mobileTabs.filter(({ item }) => LEFT_TABS.has(item.href));
  const rightTabs = mobileTabs.filter(({ item }) => !LEFT_TABS.has(item.href));
  const upgradeLevel: 1 | 2 = upgradeFor
    ? (featureTiers[upgradeFor.href] === 'plus' ? 2 : 1)
    : 1;

  function renderTab({ item, locked }: { item: NavItem; locked: boolean }) {
    const active = !locked && isActive(pathname, item.href);
    const tabClass = cn(TAB_CLASS, locked ? 'text-muted' : active ? 'text-brand-text' : 'text-muted');
    const inner = (
      <>
        <item.icon className={cn('h-6 w-6', active && 'scale-110 motion-reduce:transform-none')} />
        {shellLabel(t, item)}
        {locked && <Lock className="absolute right-1/2 top-1.5 h-3 w-3 translate-x-3" />}
      </>
    );
    return locked ? (
      <button key={item.href} type="button" onClick={() => setUpgradeFor(item)} className={tabClass}>
        {inner}
      </button>
    ) : (
      <IntentLink key={item.href} href={item.href} aria-current={active ? 'page' : undefined} className={tabClass}>
        {inner}
      </IntentLink>
    );
  }

  // Close the mobile nav drawer whenever the route changes.
  useEffect(() => { setMobileNavOpen(false); }, [pathname]);

  // The drawer declares `aria-modal="true"`, so Tab must not walk out of it into
  // the page it claims is inert. Focus enters on open and returns to the menu
  // button on close.
  const mobileNavRef = useRef<HTMLDivElement>(null);
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);
  useDialogBehavior(mobileNavRef, mobileNavOpen, { onClose: closeMobileNav });

  return (
    <>
      {/* Role-tailored display density (kids bigger/roomier, parents default). */}
      <RoleDensity />
    <div className="min-h-dvh bg-bg text-fg lg:flex">
      <SkipLink />
      {/* Desktop sidebar — global nav, or the Marketplace rail on /marketplace.
          Sticky and one screen tall, so it stays put while a long page
          scrolls; its nav scrolls inside it. */}
      <aside className="hidden w-sidebar shrink-0 flex-col border-r border-border/60 bg-surface/30 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:self-start">
        <div className="px-5 py-5 xl:px-7 xl:py-7">
          <Logo href="/home" markVariant="home" />
        </div>
        {onMarketplace ? <MarketplaceNav /> : <SidebarBody onLocked={setUpgradeFor} />}
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <OfflineBanner />
        {/* Top bar — .app-topbar bakes in safe-area top + horizontal insets so
            it never sits under the Dynamic Island / notch (black-translucent). */}
        <header className="app-topbar sticky top-0 z-30 flex items-center gap-3 border-b border-border/60 bg-bg/85 backdrop-blur-xl sm:gap-5">
          {/* The phone's menu is the More tab in the bottom bar; the top bar
              keeps only the logo, Ask Bubaly and the account cluster. */}
          <IntentLink href="/home" aria-label={t('nav.home')} className="lg:hidden">
            <LogoMark className="h-8 w-14 sm:h-9 sm:w-16" variant="home" />
          </IntentLink>
          <div className="flex min-w-0 flex-1 justify-center md:px-4">
            <AskBubalyBar />
          </div>
          <BlogLauncher />
          <IntentLink href="/feedback" aria-label={t('shell.shareIdea')} title={t('shell.shareIdea')} className="hidden h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-elevated hover:text-fg md:inline-flex coarse:min-h-11 coarse:min-w-11">
            <Gift className="h-5 w-5" />
          </IntentLink>
          <NotificationBell />
          <UserMenu />
        </header>

        <main id="main-content" className="app-main flex-1 pb-24 pt-4 sm:pt-6 lg:pb-8">
          <div className="mx-auto max-w-[1480px]">{children}</div>
          {/* Bottom of the signed-in page, the same place every other layout
              keeps it. In flow, so it clears the fixed tab bar with the rest of
              the content rather than hovering above it. */}
          <div className="mx-auto mt-10 flex max-w-[1480px] justify-start px-4">
            <LanguageBar />
          </div>
        </main>
      </div>

      <QuickCapture />
      <CommandBar />
      <AIOrb />

      {/* Mobile nav drawer, opened by the More tab — the full sidebar (Bubaly,
          the everyday set, More already open, All Services) on a slide-over, so
          a phone reaches everything beyond the bottom tabs. Closes on
          navigation (route-change effect above). */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="overlay-scrim absolute inset-0 backdrop-blur-sm animate-fade-in" onClick={() => setMobileNavOpen(false)} aria-hidden />
          <div
            ref={mobileNavRef}
            tabIndex={-1}
            className="absolute inset-y-0 left-0 flex w-[300px] max-w-[86%] flex-col border-r border-border/60 bg-surface animate-slide-in-left"
            style={{ paddingTop: 'var(--safe-top)', paddingLeft: 'var(--safe-left)', paddingBottom: 'var(--safe-bottom)' }}
            role="dialog"
            aria-modal="true"
            aria-label={t('nav.navigationMenu')}
          >
            <div className="flex items-center justify-between px-4 py-4">
              <Logo href="/home" markVariant="home" />
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label={t('nav.closeMenu')}
                className="grid h-9 w-9 place-items-center rounded-lg text-muted transition hover:bg-elevated hover:text-fg coarse:min-h-11 coarse:min-w-11"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {onMarketplace
              ? <MarketplaceNav />
              : <SidebarBody moreDefaultOpen onLocked={(item) => { setMobileNavOpen(false); setUpgradeFor(item); }} />}
          </div>
        </div>
      )}

      {/* Mobile bottom tabs: Home, Calendar | raised Bubaly | Lists, More.
          safe-bottom clears the home indicator; safe-x keeps the end tabs off a
          landscape notch. */}
      <nav className="safe-bottom safe-x fixed inset-x-0 bottom-0 z-40 border-t border-border/60 bg-bg/90 backdrop-blur-xl lg:hidden">
        <div className="mx-auto flex max-w-lg items-end justify-around px-1">
          {leftTabs.map(renderTab)}
          {/* The centre: ask Bubaly from anywhere (on Bubaly's home it focuses
              the composer there). Replaces the floating orb and capture buttons
              on phones; capture is one tap inside the sheet. */}
          <button
            type="button"
            onClick={() => askBubaly.open()}
            aria-label={t('bubalyShell.askBubaly')}
            aria-haspopup="dialog"
            aria-expanded={askBubaly.isOpen}
            className="relative -mt-5 grid h-14 w-14 shrink-0 place-items-center rounded-full bg-brand text-white shadow-lg shadow-brand/30 ring-4 ring-bg transition hover:scale-105 active:scale-95 focus-ring motion-reduce:transform-none"
          >
            <Sparkles className="h-6 w-6" />
          </button>
          {rightTabs.map(renderTab)}
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={mobileNavOpen}
            className={cn(TAB_CLASS, mobileNavOpen ? 'text-brand-text' : 'text-muted')}
          >
            <Ellipsis className="h-6 w-6" />
            {t('bubalyShell.nav.more')}
          </button>
        </div>
      </nav>

      <UpgradeModal
        open={upgradeFor !== null}
        onClose={() => setUpgradeFor(null)}
        featureLabel={upgradeFor ? navLabel(t, upgradeFor.label) : undefined}
        requiredLevel={upgradeLevel}
      />
    </div>
    </>
  );
}

