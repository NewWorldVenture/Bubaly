// components/marketplace/marketplace-nav.tsx — the rail AppShell shows in place
// of the global sidebar on marketplace routes. Its controls are the section
// links (one per destination, the one in view highlighted) and the pinned
// "Post an Item" link, which opens the post modal on the browse page.
//
// The real MarketplaceNav (and the real SidebarTrustScore under it), rendered
// with tests/helpers/module-harness.tsx. Only the route hooks, next/link and the
// trust-score server action are module boundaries here.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const route = vi.hoisted(() => ({ pathname: '/marketplace', search: '' }));
const action = vi.hoisted(() => ({ readTrustScoreInputsAction: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(route.search),
}));
vi.mock('@/app/(app)/marketplace/actions', () => action);

const { MarketplaceNav } = await import('@/components/marketplace/marketplace-nav');

// Every destination in the rail, in order, as the reader sees it.
const SECTIONS: [string, string][] = [
  ['Marketplace Home', '/marketplace'],
  ['Bubaly Home', '/dashboard'],
  // navLabel.aiAssistant: the assistant is shown under its product name.
  ['Bubaly Bot', '/dashboard/assistant'],
  ['Browse', '/marketplace/browse'],
  ['Requests', '/marketplace/browse?kind=wanted'],
  ['Rentals', '/marketplace/browse?kind=rent'],
  ['Borrow & Lend', '/marketplace/browse?kind=borrow'],
  ['Buy & Sell', '/marketplace/browse?kind=sell'],
  ['Live Auctions', '/marketplace/auctions'],
  ['Deals', '/marketplace/deals'],
  ['Donate', '/marketplace/browse?kind=donate'],
  ['Swap', '/marketplace/browse?kind=swap'],
  ['Community', '/marketplace/community'],
  ['Collections', '/marketplace/collections'],
  ['Creators', '/marketplace/creators'],
  ['Following', '/marketplace/following'],
  ['Pulse', '/marketplace/insights'],
  ['Selling', '/marketplace/selling'],
  ['My Store', '/marketplace/store'],
  ['My Listings', '/marketplace/store#listings'],
  ['Messages', '/dashboard/messages'],
  ['Questions', '/marketplace/questions'],
  ['Offers', '/marketplace/negotiations'],
  ['Orders', '/marketplace/orders'],
  ['Reviews', '/marketplace/reviews'],
  ['Saved', '/marketplace/saved'],
  ['Alerts', '/marketplace/alerts'],
  ['Verifications', '/dashboard/trust'],
];

async function rail(pathname: string, search = '') {
  route.pathname = pathname;
  route.search = search;
  render(h.hooks, createElement(MarketplaceNav));
  await settle();
  return render(h.hooks, createElement(MarketplaceNav));
}

const sectionNav = (tree: ReturnType<typeof render>) => {
  const navs = nodes(tree).filter((node) => node.type === 'nav');
  expect(navs).toHaveLength(1);
  expect(navs[0].props['aria-label']).toBe('Marketplace sections');
  return navs[0];
};
const sectionLinks = (tree: ReturnType<typeof render>) => nodes(sectionNav(tree)).filter((node) => node.type === 'a');
const highlighted = (link: Node) => String(link.props.className).includes('bg-brand/10');
const highlightedNames = (tree: ReturnType<typeof render>) => sectionLinks(tree).filter(highlighted).map((link) => text(link).trim());

beforeEach(() => {
  resetHookSlots(h.hooks);
  action.readTrustScoreInputsAction.mockReset().mockResolvedValue({
    ok: true, memberId: 'member-1', ratingsReceived: [5, 4], ordersCompleted: 3, listingsPosted: 2,
  });
});

describe('the marketplace rail', () => {
  it('CONTROL-C24F3F77AC31 each section link is named in the reader language and goes to its own route', async () => {
    const tree = await rail('/marketplace/orders');
    const links = sectionLinks(tree);
    expect(links.map((link) => [text(link).trim(), link.props.href])).toEqual(SECTIONS);
    // No catalogue key leaks as a label.
    expect(links.map((link) => text(link))).not.toContainEqual(expect.stringContaining('navLabel.'));
    // Each link resolves to a route that exists.
    for (const [, href] of SECTIONS) {
      const path = href.split(/[?#]/)[0];
      expect(existsSync(`app/(app)${path}/page.tsx`), path).toBe(true);
    }
    // A member following "Orders" reaches the orders page.
    expect(byName(sectionNav(tree), 'Orders', 'a').props.href).toBe('/marketplace/orders');
  });

  it('CONTROL-C24F3F77AC31 the section link for the page in view is the one highlighted', async () => {
    expect(highlightedNames(await rail('/marketplace'))).toEqual(['Marketplace Home']);
    resetHookSlots(h.hooks);
    expect(highlightedNames(await rail('/marketplace/browse'))).toEqual(['Browse']);
    resetHookSlots(h.hooks);
    // A kind filter highlights its own section, not the plain Browse link.
    expect(highlightedNames(await rail('/marketplace/browse', 'kind=rent'))).toEqual(['Rentals']);
    resetHookSlots(h.hooks);
    expect(highlightedNames(await rail('/marketplace/browse', 'kind=swap'))).toEqual(['Swap']);
    resetHookSlots(h.hooks);
    // A nested page highlights its section.
    expect(highlightedNames(await rail('/marketplace/orders/abc'))).toEqual(['Orders']);
    resetHookSlots(h.hooks);
    // The shared bubaly surfaces highlight only on their own page.
    expect(highlightedNames(await rail('/dashboard/messages'))).toEqual(['Messages']);
    resetHookSlots(h.hooks);
    const store = sectionLinks(await rail('/marketplace/store'));
    expect(highlighted(store.find((link) => text(link).trim() === 'My Store')!)).toBe(true);
  });

  it('CONTROL-C24F3F77AC31 only one section is marked as the page in view, and it says so to assistive tech', async () => {
    // My Listings is an anchor on the My Store page; the route cannot see the
    // hash, so the page is My Store's alone, not both.
    const store = await rail('/marketplace/store');
    expect(highlightedNames(store)).toEqual(['My Store']);
    const current = sectionLinks(store).filter((link) => link.props['aria-current'] === 'page');
    expect(current.map((link) => text(link).trim())).toEqual(['My Store']);
    resetHookSlots(h.hooks);
    const rentals = await rail('/marketplace/browse', 'kind=rent');
    expect(sectionLinks(rentals).filter((link) => link.props['aria-current'] === 'page').map((link) => text(link).trim())).toEqual(['Rentals']);
    expect(byName(sectionNav(rentals), 'Browse', 'a').props['aria-current']).toBeUndefined();
  });

  it('CONTROL-00E65114B76D the Post an Item link opens the post modal on the browse page', async () => {
    const tree = await rail('/marketplace/deals');
    const post = byName(tree, 'Post an Item', 'a');
    expect(post.props.href).toBe('/marketplace/browse?post=1');
    // It sits outside the section list, pinned below it.
    expect(nodes(sectionNav(tree))).not.toContain(post);
    expect(text(tree)).toContain('Sell, rent, lend, borrow & more');
    // The browse page reads ?post=1 to open its post modal.
    expect(existsSync('app/(app)/marketplace/browse/page.tsx')).toBe(true);
    // The trust card under it shows the member's live score.
    expect(action.readTrustScoreInputsAction).toHaveBeenCalledTimes(1);
    expect(text(tree)).toContain('Your Trust Score');
    expect(text(tree)).toContain('2 items listed');
  });
});
