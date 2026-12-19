'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  User, Settings, Users, Bell, Moon, SunMedium, LogOut,
  ChevronRight, ShieldCheck, CreditCard, HeartPulse, Sparkles,
  HelpCircle, Star, LayoutGrid,
} from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils/cn';
import { useApp } from '@/components/app/app-context';
import { SignOutButton } from '@/components/auth/sign-out-button';
import { useTheme } from '@/components/theme/use-theme';
import { resolveTheme } from '@/components/theme/theme-core';
import { roleLabel } from '@/lib/constants/roles';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { safeWebLink } from '@/lib/utils/safe-link';

type Member = Tables<'family_members'>;

export interface ProfileStats {
  points30d: number;
  choresDone30d: number;
  upcoming7d: number;
  milestones: number;
}

interface ProfileModuleProps {
  member: Member;
  userId: string;
  userEmail: string;
  stats?: ProfileStats;
  /** A real store listing for "Rate the app", or null to hide the row (INT-O01). */
  storeListing?: string | null;
}

function Row({
  icon: Icon, label, href, onClick, badge, danger,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  href?: string;
  onClick?: () => void;
  badge?: string;
  danger?: boolean;
}) {
  const inner = (
    <div className={cn(
      'flex items-center gap-3 px-4 py-3.5',
      danger ? 'text-danger' : 'text-fg',
    )}>
      <Icon className="h-5 w-5 shrink-0 text-muted" />
      <span className="flex-1 text-sm font-medium">{label}</span>
      {badge && <span className="rounded-full bg-brand/20 px-2 py-0.5 text-xs font-semibold text-brand-text">{badge}</span>}
      <ChevronRight className="h-4 w-4 text-muted/60" />
    </div>
  );
  // The hover paint is on the focused box, under its inset ring: on the
  // full-size child it covered the ring when a row was hovered and focused.
  if (href) return <Link href={href} className="block transition hover:bg-elevated outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand">{inner}</Link>;
  return <button type="button" onClick={onClick} className="w-full text-left transition hover:bg-elevated outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand">{inner}</button>;
}

function Section({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-2xl border border-border bg-surface/40 divide-y divide-border', className)}>
      {children}
    </div>
  );
}

export function ProfileModule({ member, userEmail, stats, storeListing = null }: ProfileModuleProps) {
  // Stored configuration, so it reaches window.open only as a checked web link.
  const storeHref = safeWebLink(storeListing);
  const t = useTranslations();
  const { family, role, isSuperAdmin } = useApp();
  const { theme, setTheme } = useTheme();
  // The switch shows the theme in force, not a copy taken on the first render:
  // useTheme reads the saved choice in an effect, so a copy kept the 'dark'
  // default and showed a saved light theme as on. 'system' resolves against
  // the device, read once mounted so the server and first client render agree.
  const [prefersLight, setPrefersLight] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    setPrefersLight(mq.matches);
    const onChange = () => setPrefersLight(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const isDark = resolveTheme(theme, prefersLight) === 'dark';

  function toggleTheme() {
    setTheme(isDark ? 'light' : 'dark');
  }

  const name = member.display_name ?? userEmail.split('@')[0];

  return (
    <div className="mx-auto max-w-lg space-y-6 pb-32 pt-4">
      {/* Avatar + name */}
      <div className="flex flex-col items-center gap-3 pt-4">
        <Avatar name={name} color={member.color ?? undefined} size={80} className="rounded-full ring-4 ring-brand/20" />
        <div className="text-center">
          <h1 className="text-xl font-bold">{name}</h1>
          <p className="text-sm text-muted">{userEmail}</p>
          <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-brand/10 px-3 py-0.5 text-xs font-semibold text-brand-text">
            <Users className="h-3 w-3" />
            {family.name} · {roleLabel(t, role)}
          </p>
        </div>
      </div>

      {/* My month at a glance — real contribution, not vanity numbers */}
      {stats && (
        <div className="grid grid-cols-4 gap-2">
          {[
            { value: stats.points30d, label: t('profileModule.stat.points30d'), emoji: '⭐' },
            { value: stats.choresDone30d, label: t('profileModule.stat.choresDone'), emoji: '✅' },
            { value: stats.upcoming7d, label: t('profileModule.stat.thisWeek'), emoji: '📅' },
            { value: stats.milestones, label: t('profileModule.stat.milestones'), emoji: '🏆' },
          ].map(s => (
            <div key={s.label} className="flex flex-col items-center gap-0.5 rounded-2xl border border-border bg-surface/40 px-1 py-3 text-center">
              <span className="text-base leading-none">{s.emoji}</span>
              <span className="text-lg font-bold leading-tight">{s.value}</span>
              <span className="text-[10px] leading-tight text-muted">{s.label}</span>
            </div>
          ))}
        </div>
      )}

      {/* Account */}
      <div>
        <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('profile.account')}</p>
        <Section>
          <Row icon={User} label={t('profile.editProfile')} href="/dashboard/settings#profile" />
          <Row icon={Bell} label={t('profile.notifications')} href="/dashboard/settings#notifications" />
          <Row icon={CreditCard} label={t('profile.subscriptionBilling')} href="/dashboard/billing" />
          {isSuperAdmin && (
            <Row icon={ShieldCheck} label={t('profile.siteAdmin')} href="/admin" badge={t('profileModule.admin')} />
          )}
        </Section>
      </div>

      {/* Family */}
      <div>
        <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('profile.family')}</p>
        <Section>
          <Row icon={Users} label={t('profile.familyMembers')} href="/dashboard/settings#members" />
          <Row icon={HeartPulse} label={t('profile.healthMedical')} href="/dashboard/health" />
        </Section>
      </div>

      {/* App */}
      <div>
        <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted">App</p>
        <Section>
          {/* The site admin console: its layout sends anyone else to /dashboard. */}
          {isSuperAdmin && (
            <Row icon={Sparkles} label={t('profile.aiEngine')} href="/admin/ai" />
          )}
          <Row icon={LayoutGrid} label={t('profile.more')} href="/dashboard/more" />
          <Row icon={Settings} label={t('profile.allSettings')} href="/dashboard/settings" />
          <div className="flex items-center gap-3 px-4 py-3.5">
            {isDark ? <Moon className="h-5 w-5 shrink-0 text-muted" /> : <SunMedium className="h-5 w-5 shrink-0 text-muted" />}
            <span className="flex-1 text-sm font-medium">{isDark ? 'Dark Mode' : 'Light Mode'}</span>
            <button
              type="button"
              role="switch"
              aria-checked={isDark}
              aria-label={t('profile.darkMode')}
              onClick={toggleTheme}
              className={cn(
                'relative h-6 w-11 rounded-full transition-colors coarse:min-h-11',
                isDark ? 'bg-brand' : 'bg-border',
              )}
            >
              <span className={cn(
                'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform',
                isDark ? 'translate-x-5' : 'translate-x-0.5',
              )} />
            </button>
          </div>
          <Row icon={HelpCircle} label={t('profile.helpSupport')} href="/dashboard/settings#support" />
          {/* Shown only once a real store listing is configured (INT-O01, the
              owner's decision): it opened the App Store's front page, which
              lists no Bubaly app. noopener, as INT-L01 requires. */}
          {storeHref && (
            <Row icon={Star} label={t('profile.rateTheApp')} onClick={() => window.open(storeHref, '_blank', 'noopener,noreferrer')} />
          )}
        </Section>
      </div>

      {/* Sign out */}
      <Section>
        <SignOutButton className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-medium text-danger transition hover:bg-elevated">
          <LogOut className="h-5 w-5 shrink-0 text-danger" />
          {t('profile.signOut')}
        </SignOutButton>
      </Section>
    </div>
  );
}
