'use client';

// The curated desktop sidebar (used by every account). A calm primary list of
// the member's pinned destinations, an "All Services" launcher to the full
// catalog where ANY service in the member's plan can be ⭐-pinned to the rail
// (individually, or all-at-once with "Pin all in my plan"), and a Settings /
// Help footer. Pins ARE the sidebar list: they persist to Supabase
// (user_preferences.notification_prefs.sidebarNav) so the rail follows the
// member across devices, with localStorage as an offline cache.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Star, ListPlus, ListX, Lock, RotateCcw, ChevronDown, Ellipsis } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
  SIDEBAR_FOOTER_NAV, ALL_SERVICES_ICON, APP_NAV_GROUPS,
  ALL_SERVICES_BY_HREF, ALL_SERVICES_KEYS, DEFAULT_SIDEBAR_NAV_KEYS,
  NAV_CHILD_KEYS_BY_PARENT, isNavItemVisibleToRole, type NavItem,
} from '@/lib/constants/navigation';
import { isManager } from '@/lib/constants/roles';
import { featureAccessByTier } from '@/lib/features/tiers';
import {
  resolveNavKeys, sanitizeNavKeys, resolveChildKeys, sanitizeChildMap,
  addNavKeys, removeNavKeys,
  SIDEBAR_NAV_STORAGE_KEY, SIDEBAR_NAV_CHILDREN_STORAGE_KEY, SIDEBAR_NAV_EVENT,
  type NavChildMap,
} from '@/lib/navigation/customize';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { ServiceTooltip, useServiceDescriptions } from '@/components/services/service-tooltip';
import { cn } from '@/lib/utils/cn';
import { loadSidebarPrefs, saveSidebarNavAction } from '@/app/(app)/dashboard/navigation-actions';
import { useApp } from './app-context';
import { resolveItems, NavEntry, BubalyNavButton, isActive } from './nav-shared';
import { composeShellSidebar, shellLabel } from '@/lib/navigation/shell-nav';
import { SidebarAccount } from './sidebar-account';
import { useTranslations } from '@/components/i18n/locale-provider';
import { navLabel } from '@/lib/i18n/nav-label';
import { ownChannel } from '@/lib/realtime/own-channel';

/**
 * Live unread-messages count for the sidebar badge. Seeds from the server
 * snapshot, then keeps it current: refetches on any `family_messages` change
 * (realtime) and whenever the tab regains focus (robust even if the table
 * isn't in the realtime publication — e.g. after the user reads messages).
 */
function useLiveUnread(initial: number, familyId: string, userId: string): number {
  const [count, setCount] = useState(initial);
  const channelId = useId();
  useEffect(() => { setCount(initial); }, [initial]);

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    const refetch = async () => {
      const { count: c } = await supabase
        .from('family_messages')
        .select('id', { count: 'exact', head: true })
        .eq('family_id', familyId).is('deleted_at', null)
        .neq('sender_id', userId).not('read_by', 'cs', `{${userId}}`);
      if (active && typeof c === 'number') setCount(c);
    };
    const channel = ownChannel(supabase, `unread-msgs:${familyId}:${channelId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'family_messages', filter: `family_id=eq.${familyId}` }, () => { void refetch(); })
      .subscribe();
    const onVis = () => { if (document.visibilityState === 'visible') void refetch(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      active = false;
      void supabase.removeChannel(channel);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [familyId, userId, channelId]);

  return count;
}

function readCachedChildMap(): NavChildMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SIDEBAR_NAV_CHILDREN_STORAGE_KEY);
    if (raw) return sanitizeChildMap(JSON.parse(raw), NAV_CHILD_KEYS_BY_PARENT);
  } catch { /* ignore */ }
  return {};
}

/**
 * The member's pinned sidebar destinations (raw keys), the resolved NavItems to
 * render, and a `persist` that saves a new pin list everywhere at once:
 * optimistic state → localStorage cache → same-tab broadcast (so the mobile
 * drawer's sidebar updates live) → Supabase (source of truth). Resolves against
 * the FULL cross-tier catalog so a member can pin higher-tier modules their plan
 * unlocks; payment-tier gating happens at render.
 */
function useSidebarNav() {
  const t = useTranslations();
  const [keys, setKeysState] = useState<string[]>(() => {
    if (typeof window === 'undefined') return DEFAULT_SIDEBAR_NAV_KEYS;
    try {
      const raw = window.localStorage.getItem(SIDEBAR_NAV_STORAGE_KEY);
      if (raw) {
        const cached = sanitizeNavKeys(JSON.parse(raw), ALL_SERVICES_KEYS);
        if (cached.length) return cached;
      }
    } catch { /* ignore */ }
    return DEFAULT_SIDEBAR_NAV_KEYS;
  });
  const [childMap, setChildMap] = useState<NavChildMap>(readCachedChildMap);
  // `loaded` is the write gate. The seed above is a localStorage CACHE — and on a
  // cold cache it is DEFAULT_SIDEBAR_NAV_KEYS, which looks exactly like "this
  // member never customized anything". A save replaces sidebarNav wholesale
  // (lib/services/navigation saveSidebarNavigation), so until the authoritative
  // read lands we must not write: a failed read (or a slow one the member clicks
  // through) would otherwise persist a defaults-derived list over their real
  // layout. Fail closed and say so, exactly as Settings › Navigation Choices does.
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const networkRetries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Supabase is authoritative — reconcile once on mount (and on an explicit retry).
  useEffect(() => {
    let active = true;
    loadSidebarPrefs().then(({ nav, children, error }) => {
      if (!active) return;
      // A read we could not do is not an empty layout: close the write gate
      // (a failed re-read un-confirms whatever an earlier read established,
      // as in Settings) and surface the failure.
      if (error) { setLoadError(true); setLoaded(false); return; }
      networkRetries.current = 0;
      setLoadError(false);
      if (nav != null) {
        const clean = resolveNavKeys(nav, DEFAULT_SIDEBAR_NAV_KEYS, ALL_SERVICES_KEYS);
        setKeysState(clean);
        try { window.localStorage.setItem(SIDEBAR_NAV_STORAGE_KEY, JSON.stringify(clean)); } catch { /* ignore */ }
      }
      if (children != null) {
        const clean = sanitizeChildMap(children, NAV_CHILD_KEYS_BY_PARENT);
        setChildMap(clean);
        try { window.localStorage.setItem(SIDEBAR_NAV_CHILDREN_STORAGE_KEY, JSON.stringify(clean)); } catch { /* ignore */ }
      }
      // `nav == null` with no error is the legitimate "nothing saved yet" case —
      // authoritative, and writable.
      setLoaded(true);
    }).catch((err) => {
      // A server action the router cancelled (a client redirect landing while
      // the read was in flight, e.g. /dashboard/vacations/<id> → /overview)
      // rejects with a network TypeError while this sidebar stays mounted.
      // That is not a read that failed: try again shortly, twice, before
      // saying so. Anything else, or a third network failure, is reported.
      if (active && err instanceof TypeError && networkRetries.current < 2) {
        networkRetries.current += 1;
        retryTimer.current = setTimeout(() => setReload((value) => value + 1), 800 * networkRetries.current);
        return;
      }
      console.error('[sidebar] preference read failed', err);
      if (active) { setLoadError(true); setLoaded(false); }
    });
    return () => { active = false; if (retryTimer.current) clearTimeout(retryTimer.current); };
  }, [reload]);

  const retryLoad = useCallback(() => { networkRetries.current = 0; setLoadError(false); setReload((value) => value + 1); }, []);

  // Live update when a layout change is broadcast in this tab (Settings editor
  // saving, or the other FreeTierSidebar instance pinning).
  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<{ nav: string[]; children: NavChildMap }>).detail;
      if (detail?.nav) setKeysState(resolveNavKeys(detail.nav, DEFAULT_SIDEBAR_NAV_KEYS, ALL_SERVICES_KEYS));
      if (detail?.children) setChildMap(sanitizeChildMap(detail.children, NAV_CHILD_KEYS_BY_PARENT));
    };
    window.addEventListener(SIDEBAR_NAV_EVENT, onChange);
    return () => window.removeEventListener(SIDEBAR_NAV_EVENT, onChange);
  }, []);

  /** Save a new pin list: optimistic + cache + broadcast + Supabase. */
  const persist = useCallback((next: string[]): Promise<{ ok: boolean; error?: string }> => {
    if (!loaded) return Promise.resolve({ ok: false, error: t('outcomeDiscovery.navigationUnavailable') });
    const clean = sanitizeNavKeys(next, ALL_SERVICES_KEYS);
    setKeysState(clean);
    try { window.localStorage.setItem(SIDEBAR_NAV_STORAGE_KEY, JSON.stringify(clean)); } catch { /* ignore */ }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(SIDEBAR_NAV_EVENT, { detail: { nav: clean, children: childMap } }));
    }
    return saveSidebarNavAction({ keys: clean });
  }, [childMap, loaded, t]);

  /** Reset the whole sidebar to the plan default — top-level keys AND every
   *  group's sub-page layout — matching the Settings › Navigation Choices reset. */
  const resetToDefault = useCallback((): Promise<{ ok: boolean; error?: string }> => {
    if (!loaded) return Promise.resolve({ ok: false, error: t('outcomeDiscovery.navigationUnavailable') });
    const clean = [...DEFAULT_SIDEBAR_NAV_KEYS];
    setKeysState(clean);
    setChildMap({});
    try {
      window.localStorage.setItem(SIDEBAR_NAV_STORAGE_KEY, JSON.stringify(clean));
      window.localStorage.setItem(SIDEBAR_NAV_CHILDREN_STORAGE_KEY, JSON.stringify({}));
    } catch { /* ignore */ }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(SIDEBAR_NAV_EVENT, { detail: { nav: clean, children: {} } }));
    }
    return saveSidebarNavAction({ keys: clean, children: {} });
  }, [loaded, t]);

  const items = useMemo(
    () => resolveNavKeys(keys, DEFAULT_SIDEBAR_NAV_KEYS, ALL_SERVICES_KEYS)
      .map((href) => ALL_SERVICES_BY_HREF.get(href))
      .filter((i): i is NavItem => Boolean(i))
      .map((item) => {
        const childCatalog = item.children;
        if (!childCatalog || childCatalog.length === 0) return item;
        const byHref = new Map(childCatalog.map((c) => [c.href, c]));
        const children = resolveChildKeys(childMap, item.href, childCatalog.map((c) => c.href))
          .map((h) => byHref.get(h))
          .filter((c): c is NavItem => Boolean(c));
        return { ...item, children };
      }),
    [keys, childMap],
  );

  return { items, keys, childMap, persist, resetToDefault, loaded, loadError, retryLoad };
}

/** Full catalog of every module, grouped + plan-gated, with ⭐ pin toggles and a
 *  "Pin all in my plan" / "Unpin all" header for the member's tier. */
function AllServicesModal({ open, onClose, onLocked, pinned, onTogglePin, onPinAll, onUnpinAll, onReset, isDefault, busy }: {
  open: boolean; onClose: () => void; onLocked: (item: NavItem) => void;
  pinned: Set<string>; onTogglePin: (href: string) => void;
  onPinAll: (hrefs: string[]) => void; onUnpinAll: (hrefs: string[]) => void;
  onReset: () => void; isDefault: boolean; busy: boolean;
}) {
  const t = useTranslations();
  const { planLevel, isSuperAdmin, featureTiers, role } = useApp();
  const manager = isManager(role);
  const descriptions = useServiceDescriptions();

  // Every service the member's plan unlocks, across all groups (deduped).
  const inTierHrefs = useMemo(() => {
    const set = new Set<string>();
    for (const group of APP_NAV_GROUPS) {
      for (const { item, locked } of resolveItems(group.items, featureTiers, planLevel, isSuperAdmin, manager, role === 'guest')) {
        if (!locked && ALL_SERVICES_BY_HREF.has(item.href)) set.add(item.href);
      }
    }
    return [...set];
  }, [featureTiers, planLevel, isSuperAdmin, manager, role]);

  const allPinned = inTierHrefs.length > 0 && inTierHrefs.every((h) => pinned.has(h));

  if (!open) return null;
  return (
    <Modal open onClose={onClose} title={t('freeTierSidebar.allServices')} className="sm:max-w-2xl lg:max-w-3xl">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-3">
        <p className="text-xs text-muted">
          <Star className="mr-0.5 inline h-3 w-3 -translate-y-px fill-brand text-brand-text" /> {t('freeTierSidebar.pinsAServiceToYourSidebar')} <span className="font-semibold text-fg">{inTierHrefs.length}</span> {t('freeTierSidebar.inYourPlan')}
        </p>
        <div className="flex gap-2">
          <button
            type="button" disabled={busy || inTierHrefs.length === 0}
            onClick={() => onPinAll(inTierHrefs)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-brand-fg transition hover:brightness-95 disabled:opacity-50"
          >
            <ListPlus className="h-3.5 w-3.5" /> {t('freeTierSidebar.pinAllInMyPlan')}
          </button>
          <button
            type="button" disabled={busy || !inTierHrefs.some((h) => pinned.has(h))}
            onClick={() => onUnpinAll(inTierHrefs)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted transition hover:bg-elevated hover:text-fg disabled:opacity-50"
          >
            <ListX className="h-3.5 w-3.5" /> {allPinned ? 'Unpin all' : 'Unpin these'}
          </button>
          <button
            type="button" disabled={busy || isDefault}
            onClick={onReset}
            title={t('freeTierSidebar.resetYourSidebarToYourPlans')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted transition hover:bg-elevated hover:text-fg disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" /> {t('freeTierSidebar.reset')}
          </button>
        </div>
      </div>

      <div className="max-h-[68vh] space-y-6 overflow-y-auto pr-0.5">
        {APP_NAV_GROUPS.map((group) => {
          const resolved = resolveItems(group.items, featureTiers, planLevel, isSuperAdmin, manager, role === 'guest');
          if (resolved.length === 0) return null;
          return (
            <section key={group.title} className="space-y-2">
              <div className="flex items-baseline gap-2 px-0.5">
                <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">{navLabel(t, group.title)}</h3>
                <span className="h-px flex-1 bg-border/50" aria-hidden />
                <span className="text-[10px] font-semibold tabular-nums text-muted">{resolved.length}</span>
              </div>
              {/* Mobile-first: 2 roomy columns, 3 from sm. Labels wrap to 2 lines
                  (no more cut-off names); the pin star sits in a reserved lane so
                  it never overlaps the label. */}
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {resolved.map(({ item, locked }) => {
                  const pinnable = !locked && ALL_SERVICES_BY_HREF.has(item.href);
                  const isPinned = pinnable && pinned.has(item.href);
                  const inner = (
                    <>
                      <item.icon className={cn('h-5 w-5 shrink-0', locked ? 'text-muted' : 'text-fg/80')} />
                      <span className={cn('min-w-0 flex-1 text-left text-[13px] font-medium leading-tight line-clamp-2',
                        locked ? 'text-muted' : 'text-fg')}>{navLabel(t, item.label)}</span>
                      {locked && <Lock className="h-3.5 w-3.5 shrink-0 text-muted" />}
                    </>
                  );
                  return (
                    <ServiceTooltip key={item.href} label={navLabel(t, item.label)} description={descriptions[item.href] ?? ''}>
                      <div className={cn(
                        'group relative flex items-stretch rounded-xl border border-transparent transition',
                        'hover:border-border hover:bg-elevated/50',
                      )}>
                        {locked ? (
                          <button
                            type="button" onClick={() => onLocked(item)}
                            title={t('nav.upgradeToUnlock', { label: navLabel(t, item.label) })}
                            className={cn('flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left', pinnable && 'pr-8')}
                          >
                            {inner}
                          </button>
                        ) : (
                          <Link
                            href={item.href} onClick={onClose}
                            className={cn('flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-2', pinnable && 'pr-8')}
                          >
                            {inner}
                          </Link>
                        )}
                        {pinnable && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={(e) => { e.stopPropagation(); onTogglePin(item.href); }}
                            aria-label={t(isPinned ? 'nav.unpinFromSidebar' : 'nav.pinToSidebar', { label: navLabel(t, item.label) })}
                            aria-pressed={isPinned}
                            title={t(isPinned ? 'nav.unpinTitle' : 'nav.pinTitle')}
                            className="absolute right-1 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-muted transition hover:bg-elevated hover:text-brand-text disabled:opacity-50 coarse:min-h-11 coarse:min-w-11"
                          >
                            <Star className={cn('h-4 w-4', isPinned && 'fill-brand text-brand-text')} />
                          </button>
                        )}
                      </div>
                    </ServiceTooltip>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}

/** Remembers whether the member left "More" open, per browser. */
const MORE_OPEN_STORAGE_KEY = 'bubaly.sidebar.moreOpen';

export function FreeTierSidebar({ onLocked, moreDefaultOpen = false }: {
  onLocked: (item: NavItem) => void;
  /** Open "More" from the start (the phone drawer, which the More tab opens). */
  moreDefaultOpen?: boolean;
}) {
  const t = useTranslations();
  const pathname = usePathname() ?? '';
  const moreId = useId();
  const { familyId, userId, unreadMessages, role, isSuperAdmin, planLevel, featureTiers } = useApp();
  const { error: toastError, success } = useToast();
  const [allOpen, setAllOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const liveUnread = useLiveUnread(unreadMessages, familyId, userId);
  const { items: sidebarNav, keys, childMap, persist, resetToDefault, loaded, loadError, retryLoad } = useSidebarNav();
  const manager = isManager(role);

  // Already on the plan default? (same top-level keys + no sub-page overrides.)
  const isDefaultLayout = useMemo(
    () => keys.length === DEFAULT_SIDEBAR_NAV_KEYS.length
      && keys.every((k, i) => k === DEFAULT_SIDEBAR_NAV_KEYS[i])
      && Object.keys(childMap).length === 0,
    [keys, childMap],
  );

  // Render list: role-visible, payment-tier-gated (a pinned above-plan module
  // renders locked with the upgrade prompt, never as a dead link). Hidden/off
  // modules are dropped entirely.
  //
  // Bubaly first (lib/navigation/shell-nav.ts): a short fixed primary set, then
  // the member's other pins and a few shortcuts under "More". The gating is the
  // same for all three.
  const gate = useCallback((items: readonly NavItem[]) => items
    .filter((item) => isNavItemVisibleToRole(item, { isManager: manager, isSuperAdmin, isGuest: role === 'guest' }))
    .map((item) => {
      const access = featureAccessByTier(featureTiers[item.href], planLevel, isSuperAdmin);
      const children = item.children?.filter((c) => isNavItemVisibleToRole(c, { isManager: manager, isSuperAdmin, isGuest: role === 'guest' }));
      return { item: children ? { ...item, children } : item, locked: access === 'locked', hidden: access === 'hidden' };
    })
    .filter((x) => !x.hidden), [manager, role, isSuperAdmin, planLevel, featureTiers]);

  const layout = useMemo(() => composeShellSidebar(sidebarNav), [sidebarNav]);
  const primaryNav = useMemo(() => gate(layout.primary), [gate, layout]);
  const pinnedNav = useMemo(() => gate(layout.pinnedRest), [gate, layout]);
  const shortcutNav = useMemo(() => gate(layout.shortcuts), [gate, layout]);

  // "More" opens by itself when the page on screen is one of its entries, so
  // the highlighted row is never hidden; otherwise it stays as the member left it.
  const [moreOpen, setMoreOpen] = useState(moreDefaultOpen);
  const insideMore = useMemo(
    () => [...pinnedNav, ...shortcutNav].some(({ item }) =>
      isActive(pathname, item.href) || (item.children ?? []).some((c) => isActive(pathname, c.href))),
    [pinnedNav, shortcutNav, pathname],
  );
  useEffect(() => {
    if (moreDefaultOpen) return;
    try { if (window.localStorage.getItem(MORE_OPEN_STORAGE_KEY) === '1') setMoreOpen(true); } catch { /* ignore */ }
  }, [moreDefaultOpen]);
  useEffect(() => { if (insideMore) setMoreOpen(true); }, [insideMore]);
  const toggleMore = useCallback(() => {
    setMoreOpen((was) => {
      const next = !was;
      if (!moreDefaultOpen) {
        try { window.localStorage.setItem(MORE_OPEN_STORAGE_KEY, next ? '1' : '0'); } catch { /* ignore */ }
      }
      return next;
    });
  }, [moreDefaultOpen]);

  const pinnedSet = useMemo(() => new Set(keys), [keys]);

  const save = useCallback(async (next: string[], okMsg?: string) => {
    setBusy(true);
    const prev = keys;
    const res = await persist(next);
    setBusy(false);
    if (!res.ok) { void persist(prev); toastError(res.error ?? 'Could not update your sidebar.'); return; }
    if (okMsg) success(okMsg);
  }, [keys, persist, toastError, success]);

  const togglePin = useCallback((href: string) => {
    const next = keys.includes(href) ? removeNavKeys(keys, [href]) : addNavKeys(keys, [href], ALL_SERVICES_KEYS);
    void save(next);
  }, [keys, save]);

  const pinAll = useCallback((hrefs: string[]) => {
    void save(addNavKeys(keys, hrefs, ALL_SERVICES_KEYS), hrefs.length === 1 ? t('freeTierSidebar.pinnedOne') : t('freeTierSidebar.pinnedMany', { n: hrefs.length }));
  }, [keys, save, t]);

  const unpinAll = useCallback((hrefs: string[]) => {
    void save(removeNavKeys(keys, hrefs), 'Unpinned those services.');
  }, [keys, save]);

  const reset = useCallback(async () => {
    if (isDefaultLayout) return;
    setBusy(true);
    const res = await resetToDefault();
    setBusy(false);
    if (!res.ok) { toastError(res.error ?? 'Could not reset your sidebar.'); return; }
    success(t('freeTierSidebar.sidebarResetToYourPlan'));
  }, [isDefaultLayout, resetToDefault, toastError, success, t]);

  return (
    <>
      <nav className="flex flex-1 flex-col overflow-y-auto px-3 pb-4 xl:px-4">
        {/* Bubaly — first, and the way in to everything else */}
        <div className="mb-3">
          <BubalyNavButton />
        </div>

        {/* The short everyday set */}
        <div className="space-y-0.5">
          {primaryNav.map(({ item, locked }) => (
            <NavEntry
              key={item.href}
              item={item}
              variant="list"
              locked={locked}
              onLocked={onLocked}
              displayLabel={shellLabel(t, item)}
              badge={item.href === '/dashboard/messages' ? liveUnread : undefined}
            />
          ))}
        </div>

        <div className="my-3 border-t border-border/50" />

        {/* More: the member's other pins, then shortcuts. Collapsible. */}
        <button
          type="button"
          onClick={toggleMore}
          aria-expanded={moreOpen}
          aria-controls={moreId}
          className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted transition hover:bg-elevated hover:text-fg focus-ring coarse:min-h-11 xl:px-4 xl:py-3 xl:text-base"
        >
          <Ellipsis className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">{t('bubalyShell.nav.more')}</span>
          <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none', moreOpen && 'rotate-180')} />
        </button>
        <div id={moreId} hidden={!moreOpen} className="mt-1 space-y-3 pl-1">
          {pinnedNav.length > 0 && (
            <div className="space-y-0.5">
              <p className="px-3 pb-0.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted xl:px-4">{t('bubalyShell.more.pinned')}</p>
              {pinnedNav.map(({ item, locked }) => (
                <NavEntry key={item.href} item={item} variant="list" locked={locked} onLocked={onLocked} />
              ))}
            </div>
          )}
          {shortcutNav.length > 0 && (
            <div className="space-y-0.5">
              <p className="px-3 pb-0.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted xl:px-4">{t('bubalyShell.more.shortcuts')}</p>
              {shortcutNav.map(({ item, locked }) => (
                <NavEntry key={item.href} item={item} variant="list" locked={locked} onLocked={onLocked} displayLabel={shellLabel(t, item)} />
              ))}
            </div>
          )}
        </div>

        {/* The full catalogue, where any service in the plan can be pinned */}
        <button
          onClick={() => setAllOpen(true)}
          className="mt-0.5 flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted transition hover:bg-elevated hover:text-fg coarse:min-h-11 xl:px-4 xl:py-3 xl:text-base"
        >
          <ALL_SERVICES_ICON className="h-5 w-5 shrink-0" />
          {t('freeTierSidebar.allServices')}
        </button>

        {/* A layout we could not read is not a layout we may overwrite. The list
            above stays as read-only links (the cached layout, or on a cold cache
            the plan default — resolveNavKeys never leaves the rail blank) so the
            member can still get around; this line is what stops that fallback
            passing for their own saved layout, and every write stays blocked. */}
        {loadError && (
          <p role="alert" className="mt-2 px-3 text-xs text-danger xl:px-4">
            {t('outcomeDiscovery.navigationUnavailable')}{' '}
            <button type="button" onClick={retryLoad} className="underline">{t('outcomeDiscovery.refresh')}</button>
          </p>
        )}

        {/* Push the footer to the bottom */}
        <div className="flex-1" />

        {/* Settings + Help, always reachable */}
        <div className="space-y-0.5 border-t border-border/50 pt-3">
          {SIDEBAR_FOOTER_NAV.map((item) => (
            <NavEntry key={item.href} item={item} variant="list" locked={false} onLocked={onLocked} />
          ))}
        </div>

        {/* Account details + theme toggle */}
        <div className="mt-3">
          <SidebarAccount />
        </div>
      </nav>

      <AllServicesModal
        open={allOpen}
        onClose={() => setAllOpen(false)}
        onLocked={(i) => { setAllOpen(false); onLocked(i); }}
        pinned={pinnedSet}
        onTogglePin={togglePin}
        onPinAll={pinAll}
        onUnpinAll={unpinAll}
        onReset={reset}
        isDefault={isDefaultLayout}
        busy={busy || !loaded}
      />
    </>
  );
}
