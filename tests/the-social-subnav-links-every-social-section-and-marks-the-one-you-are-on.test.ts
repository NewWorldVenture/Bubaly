// components/social/subnav.tsx — the scrollable tab strip under the heading of
// every /dashboard/social page. app/(app)/dashboard/social/layout.tsx hands it
// the sections the viewer's social role may see. Its one control is the
// per-section Link: a named link to a social route, marked as the current page
// (aria-current and the brand colours) when the visitor is on that route or on
// a page beneath it. It writes nothing; the layout and each page do the gating.
//
// The real SocialSubnav, rendered with tests/helpers/module-harness.tsx.
import { existsSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ pathname: '/dashboard/social' }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { SocialSubnav } = await import('@/components/social/subnav');

// [what the layout passes as `label`, what the strip shows, the route]
const SECTIONS: [string, string, string][] = [
  ['Overview', 'Overview', '/dashboard/social'],
  ['Feed', 'Feed', '/dashboard/social/feed'],
  ['Content Studio', 'Content Studio', '/dashboard/social/content-studio'],
  ['Posts', 'Posts', '/dashboard/social/posts'],
  ['Calendar', 'Calendar', '/dashboard/social/calendar'],
  ['Analytics', 'Analytics', '/dashboard/social/analytics'],
  ['Inbox', 'Inbox', '/dashboard/social/inbox'],
  ['Media', 'Media', '/dashboard/social/media-library'],
  ['Accounts', 'Accounts', '/dashboard/social/accounts'],
  ['Settings', 'Settings', '/dashboard/social/settings'],
];
const ITEMS = SECTIONS.map(([label, , href]) => ({ href, label }));

function strip(pathname: string, items = ITEMS) {
  nav.pathname = pathname;
  resetHookSlots(h.hooks);
  return render(h.hooks, createElement(SocialSubnav, { items }));
}
const links = (tree: ReturnType<typeof strip>) => nodes(tree).filter((node) => node.type === 'a');
const current = (tree: ReturnType<typeof strip>) => links(tree).filter((link) => link.props['aria-current'] === 'page');
const isActiveLook = (link: Node) => String(link.props.className).includes('bg-brand text-brand-fg');

beforeEach(() => { nav.pathname = '/dashboard/social'; });

describe('the social subnav', () => {
  it('is given, by the social layout, exactly the sections this test follows', () => {
    const layout = readFileSync('app/(app)/dashboard/social/layout.tsx', 'utf8');
    const declared = [...layout.matchAll(/\{ href: '([^']+)', label: '([^']+)'/g)].map((match) => [match[2], match[1]]);
    expect(declared).toEqual(SECTIONS.map(([label, , href]) => [label, href]));
    expect(layout).toContain('<SocialSubnav items={sections} />');
  });

  it('is a named navigation landmark holding one translated link per section', () => {
    const tree = strip('/dashboard/social');
    const landmark = nodes(tree).find((node) => node.type === 'nav');
    expect(landmark?.props['aria-label']).toBe('Social sections');
    expect(links(tree)).toHaveLength(SECTIONS.length);
    expect(links(tree).map((link) => text(link))).toEqual(SECTIONS.map(([, shown]) => shown));
    expect(text(tree)).not.toContain('navLabel.');
    expect(text(tree)).not.toContain('subnav.');
  });

  it('CONTROL-91067F04DB41 each section link is named, goes to its social route, and becomes the current page once followed', () => {
    expect(SECTIONS).toHaveLength(10);
    for (const [, shown, href] of SECTIONS) {
      // Before following it: the visitor is on a different social page.
      const elsewhere = href === '/dashboard/social/feed' ? '/dashboard/social/inbox' : '/dashboard/social/feed';
      const before = strip(elsewhere);
      const link = byName(before, shown, 'a');
      expect(link.props.href).toBe(href);
      expect(link.props['aria-current']).toBeUndefined();
      expect(isActiveLook(link)).toBe(false);
      expect(String(link.props.className)).toContain('text-muted');
      expect(String(link.props.className)).toContain('focus-ring');
      // The route the link names is a real page.
      expect(existsSync(`app/(app)${href}/page.tsx`)).toBe(true);

      // Following it lands on that route: this section, and only this one, is current.
      const after = strip(link.props.href as string);
      const now = byName(after, shown, 'a');
      expect(now.props['aria-current']).toBe('page');
      expect(isActiveLook(now)).toBe(true);
      expect(current(after)).toEqual([now]);
      expect(links(after).filter(isActiveLook)).toHaveLength(1);
    }
  });

  it('keeps a section current on the pages beneath it, without also lighting Overview', () => {
    const below: [string, string][] = [
      ['/dashboard/social/posts/post-1', 'Posts'],
      ['/dashboard/social/content-studio/new', 'Content Studio'],
      ['/dashboard/social/accounts/connect', 'Accounts'],
    ];
    for (const [pathname, shown] of below) {
      expect(existsSync(`app/(app)${pathname.replace('post-1', '[id]')}/page.tsx`)).toBe(true);
      const tree = strip(pathname);
      expect(current(tree).map((link) => text(link))).toEqual([shown]);
      expect(links(tree).filter(isActiveLook).map((link) => text(link))).toEqual([shown]);
    }
  });

  it('marks no section current on a social page the strip does not list', () => {
    const tree = strip('/dashboard/social/scheduled');
    expect(existsSync('app/(app)/dashboard/social/scheduled/page.tsx')).toBe(true);
    expect(links(tree)).toHaveLength(SECTIONS.length);
    expect(current(tree)).toHaveLength(0);
    expect(links(tree).filter(isActiveLook)).toHaveLength(0);
  });

  it('shows only the sections it is handed, so a role without the pipeline sees no link to it', () => {
    const allowed = ITEMS.filter((item) => ['Overview', 'Feed', 'Inbox'].includes(item.label));
    expect(allowed).toHaveLength(3);
    const tree = strip('/dashboard/social/inbox', allowed);
    expect(links(tree).map((link) => link.props.href)).toEqual(['/dashboard/social', '/dashboard/social/feed', '/dashboard/social/inbox']);
    expect(current(tree).map((link) => text(link))).toEqual(['Inbox']);
    expect(text(tree)).not.toContain('Posts');
  });
});
