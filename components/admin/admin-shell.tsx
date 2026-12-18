'use client';

import { IntentLink } from '@/components/ui/intent-link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { useDismissOnEscape } from '@/lib/hooks/use-dismiss-on-escape';
import { ChevronDown, Home, LayoutDashboard, LogOut, Search, ShieldCheck } from 'lucide-react';
import { Logo, LogoMark } from '@/components/brand/logo';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { Avatar } from '@/components/ui/avatar';
import { SignOutButton } from '@/components/auth/sign-out-button';
import { AdminNotificationBell } from '@/components/admin/admin-notification-bell';
import { ADMIN_NAV } from '@/lib/constants/navigation';
import type { AdminNotificationRow } from '@/lib/admin/notifications';
import { cn } from '@/lib/utils/cn';
import { navLabel } from '@/lib/i18n/nav-label';
import { useTranslations } from '@/components/i18n/locale-provider';

function isActive(pathname: string, href: string) {
  if (href === '/admin') return pathname === '/admin';
  return pathname === href || pathname.startsWith(href + '/');
}

function AdminProfile({ name, email }: { name: string; email: string | null }) {
  const t = useTranslations();
  return (
    <div className="sidebar-card">
      <div className="flex items-center gap-3">
        <Avatar name={name} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{name}</p>
          <p className="truncate text-xs text-brand-text">{t('adminShell.superAdministrator')}</p>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">{email}</p>
      <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
        {t('adminShell.fullAccess')}
      </span>
      <IntentLink href="/dashboard/settings" className="mt-3 block w-full rounded-lg border border-border py-2 text-center text-xs font-medium hover:bg-elevated">
        {t('adminShell.viewProfile')}
      </IntentLink>
    </div>
  );
}

export function AdminShell({
  children,
  adminName,
  adminEmail,
  pendingInviteCount,
  unreadCount = 0,
  notifications = [],
  dataWarnings = [],
  credentialFault = null,
}: {
  children: React.ReactNode;
  adminName: string;
  adminEmail: string | null;
  /** null when its read failed: the bell says so instead of counting it as 0. */
  pendingInviteCount: number | null;
  /** Every unread notification, counted; null when the count failed. */
  unreadCount?: number | null;
  /** The newest few, listed; null when the read failed. */
  notifications?: AdminNotificationRow[] | null;
  dataWarnings?: string[];
  credentialFault?: string | null;
}) {
  const t = useTranslations();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  useDismissOnEscape(menuOpen, () => setMenuOpen(false));

  return (
    <div className="min-h-dvh lg:flex">
      {/* Desktop sidebar */}
      <aside className="hidden w-sidebar shrink-0 flex-col border-r border-border/60 bg-surface/30 lg:flex">
        <div className="px-5 py-5">
          <Logo href="/home" />
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
          {ADMIN_NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <IntentLink
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                  active ? 'bg-brand/15 text-brand-text shadow-sm' : 'text-muted hover:bg-elevated hover:text-fg',
                )}
              >
                <item.icon className="h-5 w-5 shrink-0" />
                {navLabel(t, item.label)}
              </IntentLink>
            );
          })}
        </nav>
        <div className="space-y-3 px-3 pb-4">
          <div className="space-y-1.5">
            <IntentLink href="/dashboard/briefing" className="flex min-h-6 items-center gap-1.5 px-1 text-xs text-muted hover:text-fg">
              <LayoutDashboard className="h-3.5 w-3.5" /> {t('adminShell.goToParentDashboard')}
            </IntentLink>
            <IntentLink href="/dashboard" className="flex min-h-6 items-center gap-1.5 px-1 text-xs text-muted hover:text-fg">
              <Home className="h-3.5 w-3.5" /> {t('adminShell.goToFamilyDashboard')}
            </IntentLink>
          </div>
          <AdminProfile name={adminName} email={adminEmail} />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="app-topbar sticky top-0 z-30 flex items-center gap-3 border-b border-border/60 bg-bg/85 px-4 backdrop-blur-xl sm:gap-4 sm:px-6">
          <IntentLink href="/home" aria-label={t('nav.home')} className="lg:hidden">
            <LogoMark className="h-9 w-16" />
          </IntentLink>
          <span className="hidden items-center gap-1 rounded-full border border-brand/25 bg-brand/10 px-2.5 py-0.5 text-xs font-medium text-brand-text sm:inline-flex">
            <ShieldCheck className="h-3.5 w-3.5" /> {t('adminShell.superAdmin')}
          </span>
          <form action="/admin/users" method="GET" className="hidden flex-1 max-w-md md:flex">
            <label className="flex h-10 w-full items-center gap-2 rounded-xl border border-border bg-surface/40 px-3 text-muted focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 focus-within:ring-offset-bg">
              <Search className="h-4 w-4 shrink-0" />
              <input
                name="q"
                placeholder={t('adminShell.searchUsersFamiliesSettings')}
                className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-muted"
              />
            </label>
          </form>
          <div className="flex-1 md:hidden" />
          <ThemeToggle />
          <AdminNotificationBell notifications={notifications} pendingInviteCount={pendingInviteCount} unreadCount={unreadCount} />
          <div className="relative">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="flex items-center gap-2 rounded-full pl-1 pr-2 hover:bg-elevated focus-ring"
              aria-label={t('nav.accountMenu')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <Avatar name={adminName} size={32} />
              <span className="hidden text-sm font-medium sm:inline">{adminName.split(' ')[0]}</span>
              <ChevronDown className="h-4 w-4 text-muted" />
            </button>
            {menuOpen && (
              <>
                {/* Presentational: no content, no name, nothing to focus. A click anywhere
              dismisses the menu; the keyboard path is Escape, bound above. */}
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
          <div aria-hidden="true" className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 top-full z-20 mt-2 w-56 rounded-xl popover-surface p-1 shadow-glass animate-fade-in">
                  <IntentLink href="/dashboard/briefing" onClick={() => setMenuOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-elevated">
                    <LayoutDashboard className="h-4 w-4" /> {t('adminShell.goToParentDashboard')}
                  </IntentLink>
                  <IntentLink href="/dashboard" onClick={() => setMenuOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-elevated">
                    <Home className="h-4 w-4" /> {t('adminShell.goToFamilyDashboard')}
                  </IntentLink>
                  <div className="my-1 h-px bg-border" />
                  <SignOutButton className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-danger hover:bg-elevated">
                    <LogOut className="h-4 w-4" /> {t('adminShell.signOut')}
                  </SignOutButton>
                </div>
              </>
            )}
          </div>
        </header>

        {/* Mobile nav: horizontal tab bar (sidebar is desktop-only) */}
        <div className="border-b border-border/60 px-4 py-2 lg:hidden">
          <div className="tab-bar">
            {ADMIN_NAV.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <IntentLink key={item.href} href={item.href} className={cn('tab-item', active ? 'tab-item-active' : 'tab-item-inactive')}>
                  {navLabel(t, item.label)}
                </IntentLink>
              );
            })}
          </div>
        </div>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {/* Above the content, not below it: when the service-role key is
              rejected most admin pages render nothing but their own generic
              "could not load" state, so an explanation placed underneath sits
              below an empty page and reads as unrelated. This is the cause of
              every one of those, and it is the only thing on screen worth
              acting on. */}
          {credentialFault && (
            <div
              role="alert"
              className="mx-auto mb-5 max-w-6xl rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger"
            >
              <p className="font-semibold">{t('adminCredential.heading')}</p>
              <p className="mt-1 text-xs leading-relaxed text-danger/90">{credentialFault}</p>
            </div>
          )}
          <div className="mx-auto max-w-6xl">{children}</div>
          {dataWarnings.length > 0 && (
            <div
              role="status"
              aria-label={t('adminShell.adminDataHealth')}
              className="mx-auto mt-5 max-w-6xl rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
            >
              <p className="font-semibold">{t('adminShell.someAdminDataIsTemporarilyUnavailable')}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {dataWarnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
