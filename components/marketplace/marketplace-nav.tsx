'use client';

// The Marketplace rail — it REPLACES the global bubaly sidebar body on marketplace
// routes (rendered by AppShell inside the same <aside>, so the Bubaly logo + the
// global top header stay). Per the design + owner decisions:
//   • Home returns to the bubaly landing (/dashboard), not a marketplace home.
//   • Messages routes to the ONE bubaly Messages surface (/dashboard/messages) —
//     the marketplace has no separate inbox.
//   • Verifications routes to Trust & Permissions (the existing trust surface).
//   • "Post an Item" + "Your Trust Score" pin to the bottom, as in the design.

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import {
  Store, Home, Sparkles, Search, HelpCircle, Clock, Package, ShoppingBag,
  Gift, Repeat, FolderHeart, Users, Building2, ListChecks, MessageCircle,
  Receipt, Star, Heart, ShieldCheck, Plus, BellRing, Activity, MessageSquare, UserCheck, HeartHandshake, Gavel, Handshake, LayoutDashboard, Tag,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { SidebarTrustScore } from './sidebar-trust-score';
import { useTranslations } from '@/components/i18n/locale-provider';
import { navLabel } from '@/lib/i18n/nav-label';

const BASE = '/marketplace';

type Item = { href: string; label: string; icon: typeof Store; exact?: boolean; kind?: string };

const ITEMS: Item[] = [
  { href: BASE, label: 'Marketplace Home', icon: Store, exact: true },
  { href: '/dashboard', label: 'Bubaly Home', icon: Home },
  { href: '/dashboard/assistant', label: 'AI Assistant', icon: Sparkles },
  { href: `${BASE}/browse`, label: 'Browse', icon: Search, exact: true },
  { href: `${BASE}/browse?kind=wanted`, label: 'Requests', icon: HelpCircle, kind: 'wanted' },
  { href: `${BASE}/browse?kind=rent`, label: 'Rentals', icon: Clock, kind: 'rent' },
  { href: `${BASE}/browse?kind=borrow`, label: 'Borrow & Lend', icon: Package, kind: 'borrow' },
  { href: `${BASE}/browse?kind=sell`, label: 'Buy & Sell', icon: ShoppingBag, kind: 'sell' },
  { href: `${BASE}/auctions`, label: 'Live Auctions', icon: Gavel },
  { href: `${BASE}/deals`, label: 'Deals', icon: Tag },
  { href: `${BASE}/browse?kind=donate`, label: 'Donate', icon: Gift, kind: 'donate' },
  { href: `${BASE}/browse?kind=swap`, label: 'Swap', icon: Repeat, kind: 'swap' },
  { href: `${BASE}/community`, label: 'Community', icon: HeartHandshake },
  { href: `${BASE}/collections`, label: 'Collections', icon: FolderHeart },
  { href: `${BASE}/creators`, label: 'Creators', icon: Users },
  { href: `${BASE}/following`, label: 'Following', icon: UserCheck },
  { href: `${BASE}/insights`, label: 'Pulse', icon: Activity },
  { href: `${BASE}/selling`, label: 'Selling', icon: LayoutDashboard },
  { href: `${BASE}/store`, label: 'My Store', icon: Building2 },
  { href: `${BASE}/store#listings`, label: 'My Listings', icon: ListChecks },
  { href: '/dashboard/messages', label: 'Messages', icon: MessageCircle },
  { href: `${BASE}/questions`, label: 'Questions', icon: MessageSquare },
  { href: `${BASE}/negotiations`, label: 'Offers', icon: Handshake },
  { href: `${BASE}/orders`, label: 'Orders', icon: Receipt },
  { href: `${BASE}/reviews`, label: 'Reviews', icon: Star },
  { href: `${BASE}/saved`, label: 'Saved', icon: Heart },
  { href: `${BASE}/alerts`, label: 'Alerts', icon: BellRing },
  { href: '/dashboard/trust', label: 'Verifications', icon: ShieldCheck },
];

const EXTERNAL = new Set(['/dashboard', '/dashboard/assistant', '/dashboard/messages', '/dashboard/trust']);

function NavList() {
  const t = useTranslations();
  const pathname = usePathname();
  const params = useSearchParams();
  const activeKind = pathname === `${BASE}/browse` ? params.get('kind') : null;

  const isActive = (it: Item): boolean => {
    const [path] = it.href.split(/[?#]/);
    // An in-page anchor (My Listings on My Store): the route cannot see the
    // hash, so the page belongs to the section that owns it, not to both.
    if (it.href.includes('#')) return false;
    if (it.kind) return path === pathname && activeKind === it.kind;
    if (it.exact) return pathname === path && (path !== `${BASE}/browse` || !activeKind);
    if (EXTERNAL.has(path)) return pathname === path;
    return pathname.startsWith(path);
  };

  return (
    <nav aria-label={t('marketplaceNav.marketplaceSections')} className="space-y-0.5">
      {ITEMS.map((it) => {
        const Icon = it.icon;
        const active = isActive(it);
        return (
          <Link
            key={it.label}
            href={it.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition',
              active ? 'bg-brand/10 font-medium text-brand-text' : 'text-muted hover:bg-elevated hover:text-fg',
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="truncate">{navLabel(t, it.label)}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function MarketplaceNav() {
  const t = useTranslations();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <Suspense fallback={null}>
          <NavList />
        </Suspense>
      </div>
      <div className="space-y-3 border-t border-border/60 px-3 py-3">
        <Link
          href={`${BASE}/browse?post=1`}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-3 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-95"
        >
          <Plus className="h-4 w-4" /> {t('marketplaceNav.postAnItem')}
        </Link>
        <p className="text-center text-[11px] text-muted">{t('marketplaceNav.sellRentLendBorrowAmpMore')}</p>
        <SidebarTrustScore />
      </div>
    </div>
  );
}
