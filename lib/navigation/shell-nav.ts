import {
  Calendar, CheckSquare, ListChecks, MessageCircle, Users, CreditCard, Sparkles, Plus, Inbox, LayoutGrid, Search,
} from 'lucide-react';
import {
  ALL_SERVICES_CATALOG, APP_NAV_GROUPS, DASHBOARD_NAV, MOBILE_TABS, SIDEBAR_FOOTER_NAV, type NavItem,
} from '@/lib/constants/navigation';
import { navLabel } from '@/lib/i18n/nav-label';

/**
 * The signed-in frame's own navigation, Bubaly first (docs/design/bubaly-bot-home.md).
 *
 * The sidebar opens on Bubaly (/home, where the conversation lives), then a SHORT
 * fixed set of everyday places, then everything else under "More": the member's
 * own pinned layout (lib/constants/navigation.ts PRIMARY_NAV, customisable), a few
 * shortcuts that used to be bottom tabs, and the All Services catalogue. Nothing
 * is deleted: every destination the old frame offered is still one or two taps
 * away, and tests/the-shell-keeps-every-destination-reachable.test.ts holds that.
 *
 * `label` stays the English identifier from navigation.ts (so `navLabel` finds
 * its existing translation); `labelKey`, when set, is a `bubalyShell.*` key shown
 * instead, for the few names the redesign shortens ("Lists", "Money").
 */
export type ShellNavItem = NavItem & { labelKey?: string };

/** Bubaly's own entry: the conversation home. Drawn as the primary pill. */
export const BUBALY_HOME_HREF = '/home';

/**
 * The short primary set under Bubaly. Feature tiers, plan locks and role
 * visibility apply exactly as for any other entry (resolveItems in nav-shared).
 * Money is manager-only, as the money pages themselves are.
 */
export const SHELL_PRIMARY_NAV: ShellNavItem[] = [
  { href: '/dashboard/calendar', label: 'Calendar', icon: Calendar },
  { href: '/dashboard/todos', label: 'Tasks', labelKey: 'bubalyShell.nav.lists', icon: ListChecks },
  { href: '/dashboard/chores', label: 'Chores', icon: CheckSquare },
  { href: '/dashboard/messages', label: 'Messages', icon: MessageCircle },
  { href: '/dashboard/family', label: 'Family', icon: Users },
  { href: '/dashboard/billing', label: 'Finances', labelKey: 'bubalyShell.nav.money', icon: CreditCard, manage: true },
];

/**
 * Shortcuts inside "More" for places that used to be fixed chrome (the old AI
 * Assistant pill and the old Assistant / Capture / Inbox / Services bottom tabs)
 * and are not otherwise in the sidebar. Search is here too: the top bar's search
 * box became "Ask Bubaly or search".
 */
export const SHELL_MORE_LINKS: ShellNavItem[] = [
  { href: '/dashboard/assistant', label: 'AI Assistant', labelKey: 'bubalyShell.more.classicAssistant', icon: Sparkles },
  { href: '/capture', label: 'Capture', icon: Plus },
  { href: '/dashboard/inbox', label: 'Inbox', icon: Inbox },
  { href: '/dashboard/search', label: 'Search', labelKey: 'bubalyShell.more.search', icon: Search },
  { href: '/services', label: 'Services', icon: LayoutGrid },
];

/** Phone bottom tabs either side of the raised Bubaly button: Home, Calendar | Bubaly | Lists, More. */
export const SHELL_MOBILE_TABS: ShellNavItem[] = MOBILE_TABS.map((item) =>
  item.href === '/dashboard/todos' ? { ...item, labelKey: 'bubalyShell.nav.lists' } : item,
);

/** Hrefs the fixed shell chrome already shows, so the pinned list under More does not repeat them. */
export const SHELL_FIXED_HREFS: ReadonlySet<string> = new Set([
  BUBALY_HOME_HREF,
  ...SHELL_PRIMARY_NAV.map((i) => i.href),
]);

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** What an entry is called in the reader's language. */
export function shellLabel(t: Translate, item: Pick<ShellNavItem, 'label' | 'labelKey'>): string {
  return item.labelKey ? t(item.labelKey) : navLabel(t, item.label);
}

/** Every navigable item the app names, children included, for route → label lookups. */
type LabelledRoute = { href: string; label: string; labelKey?: string };
const LABELLED_ROUTES: LabelledRoute[] = (() => {
  const out: LabelledRoute[] = [];
  const add = (item: ShellNavItem) => {
    const href = item.href.split(/[?#]/)[0];
    out.push({ href, label: item.label, labelKey: item.labelKey });
    for (const child of item.children ?? []) add(child);
  };
  for (const item of ALL_SERVICES_CATALOG) add(item);
  for (const group of APP_NAV_GROUPS) for (const item of group.items) add(item);
  for (const item of [...SIDEBAR_FOOTER_NAV, ...SHELL_MORE_LINKS, ...SHELL_PRIMARY_NAV]) add(item);
  // The dashboards share one path; the plain one names it.
  add(DASHBOARD_NAV[0]);
  return out;
})();

/**
 * The nav entry naming the page at `pathname` (the longest matching route), or
 * null on Bubaly's own home and on pages the navigation does not name. The Ask
 * Bubaly sheet passes its label, translated with shellLabel, as the
 * conversation's `pageContext`, so "what's left here?" asked from Calendar is
 * about the calendar.
 *
 * Later entries win a tie on the same path, so the shell's own wording (Lists,
 * Money) beats the catalogue's (Tasks, Finances).
 */
export function pageContextFor(pathname: string | null | undefined): Pick<ShellNavItem, 'href' | 'label' | 'labelKey'> | null {
  if (!pathname || pathname === BUBALY_HOME_HREF) return null;
  let best: LabelledRoute | null = null;
  for (const route of LABELLED_ROUTES) {
    const hit = pathname === route.href || (route.href !== '/' && pathname.startsWith(`${route.href}/`));
    if (hit && (!best || route.href.length >= best.href.length)) best = route;
  }
  return best;
}

/**
 * Lay the member's pinned sidebar (resolved NavItems, in their order) out the
 * Bubaly way, before plan and role gating:
 *   primary    the fixed short set; where the member's pins hold the same place
 *              (e.g. Family or Finances with their sub-pages, as customised),
 *              that version is used so its sub-pages stay in reach
 *   pinnedRest every other pin, in the member's order, shown under More
 *   shortcuts  SHELL_MORE_LINKS, shown under More
 */
export function composeShellSidebar(pinned: readonly NavItem[]): {
  primary: ShellNavItem[];
  pinnedRest: NavItem[];
  shortcuts: ShellNavItem[];
} {
  const byHref = new Map(pinned.map((item) => [item.href, item]));
  const primary = SHELL_PRIMARY_NAV.map((fixed): ShellNavItem => {
    const own = byHref.get(fixed.href);
    return own ? { ...own, labelKey: fixed.labelKey, manage: fixed.manage ?? own.manage } : fixed;
  });
  const pinnedRest = pinned.filter((item) => !SHELL_FIXED_HREFS.has(item.href));
  const shown = new Set([...SHELL_FIXED_HREFS, ...pinnedRest.map((i) => i.href)]);
  const shortcuts = SHELL_MORE_LINKS.filter((item) => !shown.has(item.href));
  return { primary, pinnedRest, shortcuts };
}
