// components/app/nav-shared.tsx — the sidebar's building blocks, mounted by the
// full sidebar (components/app/app-shell.tsx), the Free-tier sidebar
// (components/app/free-tier-sidebar.tsx) and the services hub categories
// (components/services/service-category.tsx):
//   - AiAssistantNavButton: the pinned "Bubaly Bot" link to the assistant;
//   - NavEntry: one destination, a link, or a lock button above the family's plan;
//   - ExpandableNavEntry (through NavEntry): a section link with a chevron that
//     reveals its sub-destinations.
// None of them writes anything; the boundaries mocked are the router's
// pathname and next/link. The real IntentLink, navLabel and catalogue run.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const route = vi.hoisted(() => ({ pathname: '/home' }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

const { AiAssistantNavButton, NavEntry } = await import('@/components/app/nav-shared');
const { PRIMARY_NAV } = await import('@/lib/constants/navigation');
type NavItem = (typeof PRIMARY_NAV)[number];

const item = (href: string): NavItem => {
  const found = PRIMARY_NAV.find((entry) => entry.href === href);
  if (!found) throw new Error(`no primary nav item ${href}`);
  return found;
};
const home = item('/home');
const meals = item('/dashboard/meals');

function entry(props: { item: NavItem; variant: 'list' | 'grid'; locked: boolean; onLocked?: (item: NavItem) => void; badge?: number }) {
  return render(h.hooks, createElement(NavEntry, { onLocked: () => {}, ...props }));
}
const links = (tree: unknown) => nodes(tree as Node).filter((node) => node.type === 'a');

beforeEach(() => {
  resetHookSlots(h.hooks);
  route.pathname = '/home';
});

describe('the pinned assistant link', () => {
  it('CONTROL-91BB8620D6CA links to the assistant, closes the drawer on tap and marks itself current only on assistant pages', async () => {
    const onNavigate = vi.fn();
    route.pathname = '/dashboard/assistant/thread-7';
    let tree = render(h.hooks, createElement(AiAssistantNavButton, { onNavigate }));
    expect(links(tree)).toHaveLength(1);
    const bot = byName(tree, 'Bubaly Bot', 'a');
    expect(bot.props.href).toBe('/dashboard/assistant');
    expect(bot.props['aria-current']).toBe('page');
    expect(String(bot.props.className)).toContain('bg-brand/15');
    // It prefetches on intent, not on sight.
    expect(bot.props.prefetch).toBe(false);

    expect(onNavigate).not.toHaveBeenCalled();
    await click(bot);
    expect(onNavigate).toHaveBeenCalledTimes(1);

    resetHookSlots(h.hooks);
    route.pathname = '/dashboard/assistants-are-not-this';
    tree = render(h.hooks, createElement(AiAssistantNavButton, { onNavigate }));
    const elsewhere = byName(tree, 'Bubaly Bot', 'a');
    expect(elsewhere.props['aria-current']).toBeUndefined();
    expect(String(elsewhere.props.className)).not.toContain('bg-brand/15');
  });
});

describe('a destination above the family plan', () => {
  it('CONTROL-985A017AA8EF is a named lock button that opens the upgrade prompt for that item instead of navigating', async () => {
    const onLocked = vi.fn();
    const tree = entry({ item: home, variant: 'grid', locked: true, onLocked });
    expect(links(tree)).toHaveLength(0);
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const lock = byName(tree, 'Home', 'button');
    expect(lock).toBe(buttons[0]);
    expect(lock.props.type).toBe('button');
    expect(lock.props.title).toBe('Home — upgrade to unlock');

    expect(onLocked).not.toHaveBeenCalled();
    await click(lock);
    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(onLocked).toHaveBeenCalledWith(home);
  });

  it('a locked section shows the lock button, not the expandable section', () => {
    const tree = entry({ item: meals, variant: 'list', locked: true });
    expect(links(tree)).toHaveLength(0);
    expect(allByName(tree, /^(Expand|Collapse) /)).toHaveLength(0);
    expect(byName(tree, 'Meals', 'button').props.title).toBe('Meals — upgrade to unlock');
  });
});

describe('an open destination', () => {
  it('CONTROL-0CBB50BE147D links to its page, highlights while you are on it and shows its unread badge', () => {
    route.pathname = '/home';
    let tree = entry({ item: home, variant: 'list', locked: false, badge: 120 });
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(links(tree)).toHaveLength(1);
    const link = links(tree)[0];
    expect(link.props.href).toBe('/home');
    expect(text(link)).toBe('Home99+');
    expect(String(link.props.className)).toContain('bg-brand/15');
    expect(link.props.prefetch).toBe(false);

    resetHookSlots(h.hooks);
    route.pathname = '/dashboard/calendar';
    tree = entry({ item: home, variant: 'grid', locked: false, badge: 3 });
    const away = links(tree)[0];
    expect(away.props.href).toBe('/home');
    expect(text(away)).toBe('Home3');
    expect(String(away.props.className)).not.toContain('bg-brand/15');

    resetHookSlots(h.hooks);
    tree = entry({ item: home, variant: 'grid', locked: false, badge: 0 });
    expect(text(links(tree)[0])).toBe('Home');
  });
});

describe('an expandable section', () => {
  it('CONTROL-972C8766D8DE its own row links to the section page and highlights while on it', () => {
    route.pathname = '/dashboard/meals';
    const tree = entry({ item: meals, variant: 'list', locked: false });
    const section = byName(tree, 'Meals', 'a');
    expect(section.props.href).toBe('/dashboard/meals');
    // The highlighted row is the section link's own row.
    const row = nodes(tree).find((node) => node.type === 'div' && nodes(node.props.children as Node).includes(section) && String(node.props.className).includes('pr-1'));
    expect(row).toBeDefined();
    expect(String(row!.props.className)).toContain('bg-brand/15');
  });

  it('CONTROL-C4685F252CFE the chevron is named for its section, reveals the sub-destinations and hides them again', async () => {
    route.pathname = '/home';
    const view = () => entry({ item: meals, variant: 'list', locked: false });
    let tree = view();
    // Away from the section it starts collapsed: only the section link.
    expect(links(tree).map((a) => a.props.href)).toEqual(['/dashboard/meals']);
    const expand = byName(tree, 'Expand Meals', 'button');
    expect(expand.props.type).toBe('button');
    expect(expand.props['aria-expanded']).toBe(false);

    await click(expand);
    tree = view();
    const collapse = byName(tree, 'Collapse Meals', 'button');
    expect(collapse.props['aria-expanded']).toBe(true);
    expect(allByName(tree, 'Expand Meals')).toHaveLength(0);
    const children = meals.children!;
    expect(children.length).toBeGreaterThan(1);
    expect(links(tree).map((a) => a.props.href)).toEqual(['/dashboard/meals', ...children.map((c) => c.href)]);
    expect(byName(tree, 'Recipes', 'a').props.href).toBe('/dashboard/recipes');

    await click(collapse);
    tree = view();
    expect(byName(tree, 'Expand Meals', 'button').props['aria-expanded']).toBe(false);
    expect(links(tree).map((a) => a.props.href)).toEqual(['/dashboard/meals']);
  });

  it('CONTROL-11650BCAD480 a sub-destination links to its page, and the one you are on opens the section and is marked current', () => {
    route.pathname = '/dashboard/grocery/list-4';
    const tree = entry({ item: meals, variant: 'list', locked: false });
    // On a child route the section opens by itself.
    expect(byName(tree, 'Collapse Meals', 'button').props['aria-expanded']).toBe(true);
    const grocery = byName(tree, 'Grocery List', 'a');
    expect(grocery.props.href).toBe('/dashboard/grocery');
    expect(grocery.props['aria-current']).toBe('page');
    expect(String(grocery.props.className)).toContain('bg-brand/15');
    const recipes = byName(tree, 'Recipes', 'a');
    expect(recipes.props.href).toBe('/dashboard/recipes');
    expect(recipes.props['aria-current']).toBeUndefined();
    expect(String(recipes.props.className)).not.toContain('bg-brand/15');
    // Only one sub-destination is current.
    expect(links(tree).filter((a) => a.props['aria-current'] === 'page')).toHaveLength(1);
  });

  it('the grid variant shows a section as a plain link with no chevron', () => {
    const tree = entry({ item: meals, variant: 'grid', locked: false });
    expect(links(tree).map((a) => a.props.href)).toEqual(['/dashboard/meals']);
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
  });
});
