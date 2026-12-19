'use client';

// Shared sidebar nav primitives used by both the full grouped sidebar (AppShell)
// and the curated Free-tier sidebar — kept here to avoid duplication and any
// circular import between those two components.

import { useEffect, useState } from 'react';
import { IntentLink } from '@/components/ui/intent-link';
import { usePathname } from 'next/navigation';
import { Lock, Sparkles, ChevronDown, MessageCircleMore } from 'lucide-react';
import { type NavItem, isNavItemVisibleToRole } from '@/lib/constants/navigation';
import { featureAccessByTier } from '@/lib/features/tiers';
import type { FeatureTier } from '@/lib/constants/feature-catalog';
import { cn } from '@/lib/utils/cn';
import { useTranslations } from '@/components/i18n/locale-provider';
import { navLabel } from '@/lib/i18n/nav-label';
import { BubalyMark } from '@/components/bubaly-bot/bubaly-mark';
import { useAskBubaly } from '@/components/bubaly-bot/ask-bubaly-provider';
import { BUBALY_HOME_HREF } from '@/lib/navigation/shell-nav';

export function isActive(pathname: string, href: string): boolean {
  if (href === '/dashboard') return pathname === '/dashboard';
  return pathname === href || pathname.startsWith(href + '/');
}

/**
 * Pinned "AI Assistant" entry at the very top of the sidebar (both tiers). A
 * distinct gradient pill linking straight to the full assistant, so the AI
 * layer is always one tap away regardless of plan.
 */
export function AiAssistantNavButton({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations();
  const pathname = usePathname() ?? '';
  const active = isActive(pathname, '/dashboard/assistant');
  return (
    <IntentLink
      href="/dashboard/assistant"
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group flex items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-semibold transition xl:px-4 xl:py-3 xl:text-base',
        active
          ? 'border-brand/40 bg-brand/15 text-brand-text'
          : 'border-border/70 bg-gradient-to-r from-brand/10 to-transparent text-fg hover:border-brand/40 hover:from-brand/20',
      )}
    >
      <Sparkles className={cn('h-5 w-5 shrink-0', active ? 'text-brand-text' : 'text-brand-text/90')} />
      {t('navShared.aiAssistant')}
    </IntentLink>
  );
}

/**
 * Bubaly, first and primary in every sidebar (docs/design/bubaly-bot-home.md).
 * The row goes to Bubaly's home, where the conversation is; the small button at
 * its end asks Bubaly from wherever you are (the sheet, or the home composer
 * when you are already there), the same as Ctrl/Cmd+K.
 */
export function BubalyNavButton({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations();
  const pathname = usePathname() ?? '';
  const { open } = useAskBubaly();
  const active = pathname === BUBALY_HOME_HREF;
  return (
    <div
      className={cn(
        'group flex items-center gap-1 rounded-2xl border p-1 pr-1.5 transition',
        active
          ? 'border-brand/40 bg-brand/15'
          : 'border-border/70 bg-gradient-to-r from-brand/10 to-transparent hover:border-brand/40 hover:from-brand/20',
      )}
    >
      <IntentLink
        href={BUBALY_HOME_HREF}
        onClick={onNavigate}
        aria-current={active ? 'page' : undefined}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-1.5 focus-ring coarse:min-h-11"
      >
        <BubalyMark size="md" still />
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-sm font-semibold xl:text-base', active ? 'text-brand-text' : 'text-fg')}>
            {t('bubalyShell.nav.bubaly')}
          </span>
          <span className="block truncate text-xs text-muted">{t('bubalyShell.nav.bubalyHint')}</span>
        </span>
      </IntentLink>
      <button
        type="button"
        onClick={() => { onNavigate?.(); open(); }}
        aria-label={t('bubalyShell.askBubaly')}
        title={t('bubalyShell.askBubaly')}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-elevated hover:text-brand-text focus-ring coarse:min-h-11 coarse:min-w-11"
      >
        <MessageCircleMore className="h-5 w-5" />
      </button>
    </div>
  );
}

/** Visible nav items for a group given the family's plan + admin tier settings.
 *  Items whose feature is Off are dropped; the rest carry a `locked` flag (tier
 *  above the family's plan) + the level required to unlock. `isManager` gates
 *  manager-only (`manage`) destinations out for kids/teens/guests. */
export function resolveItems(
  items: readonly NavItem[],
  featureTiers: Record<string, FeatureTier>,
  planLevel: number,
  isSuperAdmin: boolean,
  isManager = true,
  isGuest = false,
): { item: NavItem; locked: boolean; requiredLevel: 1 | 2 }[] {
  const out: { item: NavItem; locked: boolean; requiredLevel: 1 | 2 }[] = [];
  for (const item of items) {
    if (!isNavItemVisibleToRole(item, { isManager, isSuperAdmin, isGuest })) continue; // manager-only, or withheld from a guest
    const tier = featureTiers[item.href];
    const access = featureAccessByTier(tier, planLevel, isSuperAdmin);
    if (access === 'hidden') continue; // Off → not shown at all
    out.push({ item, locked: access === 'locked', requiredLevel: (tier === 'plus' ? 2 : 1) });
  }
  return out;
}

/** A single sidebar destination. Free items navigate; items above the family's
 *  plan render greyed-out with a lock and open the upgrade prompt on click.
 *  `badge` shows a small unread count (e.g. Messages). */
export function NavEntry({ item, variant, locked, onLocked, badge, displayLabel }: {
  item: NavItem; variant: 'list' | 'grid'; locked: boolean; onLocked: (item: NavItem) => void; badge?: number;
  /** Shown instead of the catalogue's name (the shell's shorter "Lists", "Money"). */
  displayLabel?: string;
}) {
  const t = useTranslations();
  const pathname = usePathname();
  const active = !locked && isActive(pathname, item.href);
  const label = displayLabel ?? navLabel(t, item.label);

  // Expandable group (list variant only): navigates to its own page AND
  // exposes a chevron to reveal its sub-destinations.
  if (item.children && item.children.length > 0 && variant === 'list' && !locked) {
    return <ExpandableNavEntry item={item} displayLabel={displayLabel} badge={badge} />;
  }

  const base = variant === 'grid'
    ? 'flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition coarse:min-h-11'
    : 'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition xl:px-4 xl:py-3 xl:text-base coarse:min-h-11';

  const Badge = badge && badge > 0
    ? <span className="ml-auto grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold text-danger-fg">{badge > 99 ? '99+' : badge}</span>
    : null;

  if (locked) {
    return (
      <button
        type="button"
        onClick={() => onLocked(item)}
        title={t('nav.upgradeToUnlock', { label })}
        className={cn(base, 'text-muted hover:bg-elevated/60 hover:text-fg')}
      >
        <item.icon className="h-5 w-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        <Lock className="h-3.5 w-3.5 shrink-0 opacity-70" />
      </button>
    );
  }

  return (
    <IntentLink
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(base, active ? 'bg-brand/15 text-brand-text shadow-sm' : 'text-muted hover:bg-elevated hover:text-fg')}
    >
      <item.icon className="h-5 w-5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {Badge}
    </IntentLink>
  );
}

/** An expandable parent: the row navigates to its own page; the chevron toggles
 *  a nested list of sub-destinations. Auto-expands when you're on the parent or
 *  any child route. */
function ExpandableNavEntry({ item, displayLabel, badge }: { item: NavItem; displayLabel?: string; badge?: number }) {
  const t = useTranslations();
  const label = displayLabel ?? navLabel(t, item.label);
  const pathname = usePathname() ?? '';
  const parentActive = isActive(pathname, item.href);
  const childActive = (item.children ?? []).some((c) => isActive(pathname, c.href));
  const isUnder = parentActive || childActive;
  const [open, setOpen] = useState(isUnder);

  // Open automatically when navigating into this section.
  useEffect(() => { if (isUnder) setOpen(true); }, [isUnder]);

  const row = 'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition xl:px-4 xl:py-3 xl:text-base';

  return (
    <div>
      <div className={cn(row, 'pr-1', parentActive ? 'bg-brand/15 text-brand-text shadow-sm' : 'text-muted hover:bg-elevated hover:text-fg')}>
        <IntentLink href={item.href} aria-current={parentActive ? 'page' : undefined} className="flex min-w-0 flex-1 items-center gap-3 coarse:min-h-11">
          <item.icon className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {badge && badge > 0 ? <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold text-danger-fg">{badge > 99 ? '99+' : badge}</span> : null}
        </IntentLink>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={t(open ? 'nav.collapseSection' : 'nav.expandSection', { label })}
          aria-expanded={open}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg opacity-70 transition hover:bg-black/10 dark:hover:bg-white/10 coarse:min-h-11 coarse:min-w-11"
        >
          <ChevronDown className={cn('h-4 w-4 transition-transform', open ? 'rotate-180' : '')} />
        </button>
      </div>

      {open && (
        <div className="mb-1 ml-4 mt-0.5 space-y-0.5 border-l border-border/60 pl-2">
          {(item.children ?? []).map((child) => {
            const active = isActive(pathname, child.href);
            return (
              <IntentLink
                key={child.href}
                href={child.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition xl:px-4',
                  active ? 'bg-brand/15 text-brand-text shadow-sm' : 'text-muted hover:bg-elevated hover:text-fg',
                )}
              >
                <child.icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{navLabel(t, child.label)}</span>
              </IntentLink>
            );
          })}
        </div>
      )}
    </div>
  );
}
