// components/social/admin-subnav.tsx — the tab strip at the top of the four
// super-admin social console pages (overview, providers, audit, usage). It is
// an async server component: each page passes its own route as `active`. Its
// one control is the per-tab Link: a named link to a console route, shown in
// the brand colours when it is the page the visitor is on. It writes nothing
// and checks no role itself: every page that mounts it gates on super admin.
//
// The real AdminSocialSubnav, rendered with tests/helpers/module-harness.tsx.
import { existsSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES, translate } = await import('@/lib/i18n/messages');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params) };
});

const { AdminSocialSubnav } = await import('@/components/social/admin-subnav');

const TABS: [label: string, href: string, page: string][] = [
  ['Overview', '/admin/social', 'app/(app)/admin/social/page.tsx'],
  ['Providers', '/admin/social/providers', 'app/(app)/admin/social/providers/page.tsx'],
  ['Audit', '/admin/social/audit', 'app/(app)/admin/social/audit/page.tsx'],
  ['Usage', '/admin/social/usage', 'app/(app)/admin/social/usage/page.tsx'],
];

async function strip(active: string) {
  resetHookSlots(h.hooks);
  return render(h.hooks, await AdminSocialSubnav({ active }));
}
type Tree = Awaited<ReturnType<typeof strip>>;
const links = (tree: Tree) => nodes(tree).filter((node) => node.type === 'a');
const isActiveLook = (link: Node) => String(link.props.className).includes('bg-brand text-brand-fg');

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the admin social subnav', () => {
  it('is a named navigation landmark holding one link per social console page', async () => {
    const tree = await strip('/admin/social');
    const landmark = nodes(tree).find((node) => node.type === 'nav');
    expect(landmark?.props['aria-label']).toBe('Admin social sections');
    expect(links(tree)).toHaveLength(TABS.length);
    expect(links(tree).map((link) => text(link))).toEqual(TABS.map(([label]) => label));
    expect(text(tree)).not.toContain('adminSubnav.');
  });

  it('CONTROL-30969B32C425 each tab link is named, goes to its console page, and is the one highlighted once followed', async () => {
    expect(TABS).toHaveLength(4);
    for (const [label, href, page] of TABS) {
      // Before following it: the visitor is on a different console page.
      const elsewhere = href === '/admin/social/audit' ? '/admin/social/usage' : '/admin/social/audit';
      const before = await strip(elsewhere);
      const link = byName(before, label, 'a');
      expect(link.props.href).toBe(href);
      expect(isActiveLook(link)).toBe(false);
      expect(String(link.props.className)).toContain('text-muted');

      // The route the link names is a real page, and that page mounts the
      // strip with its own route as the active tab.
      expect(existsSync(page)).toBe(true);
      expect(readFileSync(page, 'utf8')).toContain(`<AdminSocialSubnav active="${href}" />`);

      // Following it lands on that page: this tab, and only this tab, is highlighted.
      const after = await strip(link.props.href as string);
      const now = byName(after, label, 'a');
      expect(now.props.href).toBe(href);
      expect(isActiveLook(now)).toBe(true);
      expect(links(after).filter(isActiveLook)).toEqual([now]);
    }
  });

  it('highlights no tab when the active route is not one the strip lists', async () => {
    const tree = await strip('/admin/social/somewhere-else');
    expect(links(tree)).toHaveLength(TABS.length);
    expect(links(tree).filter(isActiveLook)).toHaveLength(0);
  });
});
