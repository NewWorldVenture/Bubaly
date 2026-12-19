// The Bubaly shell (lib/navigation/shell-nav.ts) puts Bubaly first, a short
// everyday set under it and everything else under "More". Simplifying the
// chrome must not lose a single place: every destination the old frame offered
// (the AI Assistant pill, the member's pinned sidebar with its sub-pages, the
// All Services catalogue, the footer and the five old bottom tabs) is still in
// the new frame, gated exactly as before.
import { describe, expect, it } from 'vitest';
import {
  APP_NAV_GROUPS, DEFAULT_SIDEBAR_NAV_KEYS, PRIMARY_NAV, SIDEBAR_FOOTER_NAV, ALL_SERVICES_BY_HREF, type NavItem,
} from '@/lib/constants/navigation';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import {
  BUBALY_HOME_HREF, SHELL_MOBILE_TABS, SHELL_MORE_LINKS, SHELL_PRIMARY_NAV, composeShellSidebar, pageContextFor, shellLabel,
} from '@/lib/navigation/shell-nav';
import { isNavItemVisibleToRole } from '@/lib/constants/navigation';

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const withChildren = (items: readonly NavItem[]): string[] => items.flatMap((i) => [i.href, ...withChildren(i.children ?? [])]);
const resolve = (keys: readonly string[]) => keys.map((k) => ALL_SERVICES_BY_HREF.get(k)).filter((i): i is NavItem => Boolean(i));

/** What the old frame reached, before the redesign. */
const OLD_MOBILE_TABS = ['/home', '/dashboard/assistant', '/capture', '/dashboard/inbox', '/services'];
const OLD = new Set([
  '/dashboard/assistant', // the pinned AI Assistant pill
  ...withChildren(PRIMARY_NAV), // the default pinned sidebar
  ...APP_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href)), // All Services
  ...SIDEBAR_FOOTER_NAV.map((i) => i.href),
  ...OLD_MOBILE_TABS,
]);

/** What the new frame reaches for a member with this pinned layout. */
function reachable(pins: readonly string[]): Set<string> {
  const { primary, pinnedRest, shortcuts } = composeShellSidebar(resolve(pins));
  return new Set([
    BUBALY_HOME_HREF,
    ...withChildren(primary), ...withChildren(pinnedRest), ...withChildren(shortcuts),
    ...APP_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href)), // All Services stays
    ...SIDEBAR_FOOTER_NAV.map((i) => i.href),
    ...SHELL_MOBILE_TABS.map((i) => i.href),
  ]);
}

describe('the Bubaly shell keeps every destination reachable', () => {
  it('reaches everything the old frame reached, on the default layout', () => {
    const now = reachable(DEFAULT_SIDEBAR_NAV_KEYS);
    expect([...OLD].filter((href) => !now.has(href))).toEqual([]);
  });

  it('keeps the old bottom tabs and the old assistant pill one tap inside More', () => {
    const { pinnedRest, shortcuts } = composeShellSidebar(resolve(DEFAULT_SIDEBAR_NAV_KEYS));
    const more = new Set(withChildren([...pinnedRest, ...shortcuts]));
    for (const href of ['/dashboard/assistant', '/capture', '/dashboard/inbox', '/services']) expect(more.has(href), href).toBe(true);
  });

  it('keeps every pin of a customised layout, sub-pages included, and never shows a pin twice', () => {
    const pins = ['/dashboard/pantry', '/dashboard/family', '/wallet', '/dashboard/family-cfo', '/home'];
    const { primary, pinnedRest } = composeShellSidebar(resolve(pins));
    const now = reachable(pins);
    for (const href of withChildren(resolve(pins))) expect(now.has(href), href).toBe(true);
    // Family is in the primary set, and keeps the sub-pages the member's pin carries.
    const family = primary.find((i) => i.href === '/dashboard/family')!;
    expect(family.children?.map((c) => c.href)).toEqual(ALL_SERVICES_BY_HREF.get('/dashboard/family')!.children!.map((c) => c.href));
    // Home and Family are fixed chrome now; the rest stay under More in the member's order.
    expect(pinnedRest.map((i) => i.href)).toEqual(['/dashboard/pantry', '/wallet', '/dashboard/family-cfo']);
  });

  it('a shortcut already pinned by the member is not listed twice', () => {
    const { pinnedRest, shortcuts } = composeShellSidebar(resolve(['/dashboard/inbox']));
    expect(pinnedRest.map((i) => i.href)).toEqual(['/dashboard/inbox']);
    expect(shortcuts.map((i) => i.href)).toEqual(SHELL_MORE_LINKS.map((i) => i.href).filter((h) => h !== '/dashboard/inbox'));
  });

  it('the primary set is short, opens on Calendar, and keeps Money for managers', () => {
    expect(SHELL_PRIMARY_NAV.map((i) => shellLabel(t, i))).toEqual(['Calendar', 'Lists', 'Chores', 'Messages', 'Family', 'Money']);
    const kid = SHELL_PRIMARY_NAV.filter((i) => isNavItemVisibleToRole(i, { isManager: false }));
    expect(kid.map((i) => i.href)).not.toContain('/dashboard/billing');
    // A manager-only flag survives the member's own pinned version of the page.
    const { primary } = composeShellSidebar(resolve(DEFAULT_SIDEBAR_NAV_KEYS));
    expect(primary.find((i) => i.href === '/dashboard/billing')!.manage).toBe(true);
  });

  it('the phone tabs are Home, Calendar and Lists', () => {
    expect(SHELL_MOBILE_TABS.map((i) => [i.href, shellLabel(t, i)])).toEqual([
      ['/home', 'Home'], ['/dashboard/calendar', 'Calendar'], ['/dashboard/todos', 'Lists'],
    ]);
  });

  it('every shell label has an English entry', () => {
    for (const item of [...SHELL_PRIMARY_NAV, ...SHELL_MORE_LINKS, ...SHELL_MOBILE_TABS]) {
      const label = shellLabel(t, item);
      expect(label.startsWith('navLabel.') || label.startsWith('bubalyShell.'), `${item.href}: ${label}`).toBe(false);
    }
  });
});

describe('the page Ask Bubaly is opened from', () => {
  it.each([
    ['/dashboard/calendar', 'Calendar'],
    ['/dashboard/calendar/2026-12-19', 'Calendar'],
    ['/dashboard/todos', 'Lists'],
    ['/dashboard/billing', 'Money'],
    ['/dashboard/budgets', 'Budget Planner'],
    ['/dashboard/family/check-in', 'Check In'],
    ['/dashboard/settings', 'Settings'],
    ['/dashboard', 'Parent Dashboard'],
  ])('%s reads as %s', (path, label) => {
    const item = pageContextFor(path);
    expect(item && shellLabel(t, item)).toBe(label);
  });

  it('is nothing on Bubaly\u2019s own home or on a page the navigation does not name', () => {
    expect(pageContextFor('/home')).toBeNull();
    expect(pageContextFor('/nowhere-at-all')).toBeNull();
    expect(pageContextFor(null)).toBeNull();
  });
});
