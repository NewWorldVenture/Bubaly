// components/app/free-tier-sidebar.tsx in the Bubaly shell: Bubaly first, the
// short everyday set, then a collapsible "More" holding the member's other pins
// and the shortcuts, then All Services. The real component with simulated hooks
// (as tests/a-sidebar-layout-we-could-not-read-is-not-one-we-may-overwrite.test.ts);
// each entry is a stub that shows what the sidebar asked it to draw.
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => unknown)[], pathname: '/home',
  app: { familyId: 'fam-1', userId: 'user-1', unreadMessages: 3, role: 'parent', isSuperAdmin: false, planLevel: 2, featureTiers: {} as Record<string, string> } }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (fn: unknown) => fn,
  useId: () => 'more-list',
  useRef: (initial: unknown) => {
    const index = mocks.cursor++;
    if (!(index in mocks.slots)) mocks.slots[index] = { current: initial };
    return mocks.slots[index];
  },
  useState: (initial: unknown) => {
    const index = mocks.cursor++;
    if (!(index in mocks.slots)) mocks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [mocks.slots[index], (value: unknown) => { mocks.slots[index] = typeof value === 'function' ? value(mocks.slots[index]) : value; }];
  },
  useEffect: (effect: () => unknown, deps: unknown[]) => {
    const index = mocks.cursor++;
    const previous = mocks.slots[index] as unknown[] | undefined;
    if (!previous || deps.some((value, i) => !Object.is(value, previous[i]))) mocks.effects.push(effect);
    mocks.slots[index] = deps;
  },
}));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('@/app/(app)/dashboard/navigation-actions', () => ({
  loadSidebarPrefs: () => Promise.resolve({ nav: null, children: null, error: null }),
  saveSidebarNavAction: () => Promise.resolve({ ok: true }),
}));
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ success: () => undefined, error: () => undefined }) }));
vi.mock('@/components/i18n/locale-provider', async () => {
  const { SOURCE_MESSAGES, translate } = await import('@/lib/i18n/messages');
  return { useTranslations: () => (key: string, vars?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, vars) };
});
vi.mock('@/lib/supabase/client', () => {
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'is', 'neq', 'not']) query[method] = () => query;
  query.then = (resolve: (value: unknown) => unknown) => resolve({ count: 3 });
  const channel: Record<string, unknown> = {};
  channel.on = () => channel;
  channel.subscribe = () => channel;
  return { createClient: () => ({ from: () => query, channel: () => channel, removeChannel: () => undefined }) };
});
vi.mock('@/components/app/app-context', () => ({ useApp: () => mocks.app }));
vi.mock('@/components/services/service-tooltip', () => ({ ServiceTooltip: () => null, useServiceDescriptions: () => ({}) }));
vi.mock('@/components/app/nav-shared', async (original) => {
  const { createElement: el } = await import('react');
  return {
    ...await original<typeof import('@/components/app/nav-shared')>(),
    NavEntry: (props: { item: { href: string; label: string }; locked: boolean; displayLabel?: string; badge?: number }) =>
      el('nav-entry', { href: props.item.href, label: props.displayLabel ?? props.item.label, locked: props.locked, badge: props.badge }),
    BubalyNavButton: () => el('bubaly-entry'),
  };
});
vi.mock('@/components/app/sidebar-account', () => ({ SidebarAccount: () => null }));
vi.mock('@/components/ui/modal', () => ({ Modal: () => null }));

const { FreeTierSidebar } = await import('@/components/app/free-tier-sidebar');

type Node = ReactElement<Record<string, unknown>>;
const nodes = (node: ReactNode): Node[] => (Array.isArray(node) ? node.flatMap(nodes)
  : isValidElement<Record<string, unknown>>(node) ? [node, ...nodes(node.props.children as ReactNode)] : []);
const text = (node: ReactNode): string => (Array.isArray(node) ? node.map(text).join('')
  : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : typeof node === 'string' ? node : '');

function render(props: { moreDefaultOpen?: boolean } = {}) {
  for (let pass = 0; pass < 10; pass++) {
    mocks.cursor = 0;
    const tree = (FreeTierSidebar as (p: unknown) => ReactNode)({ onLocked: () => undefined, ...props });
    const effects = mocks.effects.splice(0);
    if (!effects.length) return tree;
    effects.forEach((effect) => effect());
  }
  throw new Error('effects did not settle');
}
/** Expand the function components the sidebar draws (the stubs above), one level. */
const flat = (tree: ReactNode): Node[] => nodes(tree).map((n) => (typeof n.type === 'function' && n.type !== FreeTierSidebar
  ? (nodes((n.type as (p: unknown) => ReactNode)(n.props))[0] ?? n) : n));
const moreToggle = (tree: ReactNode) => nodes(tree).find((n) => n.type === 'button' && n.props['aria-controls'] === 'more-list')!;
const moreList = (tree: ReactNode) => nodes(tree).find((n) => n.props.id === 'more-list')!;
const entries = (node: ReactNode) => flat(node).filter((n) => n.type === 'nav-entry').map((n) => n.props.href as string);

let storage: Map<string, string>;
beforeEach(() => {
  mocks.slots = []; mocks.cursor = 0; mocks.effects = []; mocks.pathname = '/home';
  mocks.app.role = 'parent'; mocks.app.featureTiers = {};
  storage = new Map();
  vi.stubGlobal('window', {
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    dispatchEvent: () => true, addEventListener: () => undefined, removeEventListener: () => undefined,
  });
  vi.stubGlobal('document', { addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' });
});
afterEach(() => vi.unstubAllGlobals());

describe('the sidebar puts Bubaly first', () => {
  it('draws Bubaly, then the everyday set (Messages with its unread badge), then More, then All Services', () => {
    const tree = render();
    const order = flat(tree).filter((n) => n.type === 'bubaly-entry' || n.type === 'nav-entry' || n === moreToggle(tree) || (n.type === 'button' && text(n).includes('All Services')));
    expect(order[0].type).toBe('bubaly-entry');
    const primary = entries(nodes(tree).find((n) => n.type === 'div' && String(n.props.className) === 'space-y-0.5'));
    expect(primary).toEqual(['/dashboard/calendar', '/dashboard/todos', '/dashboard/chores', '/dashboard/messages', '/dashboard/family', '/dashboard/billing']);
    const labels = flat(tree).filter((n) => n.type === 'nav-entry' && primary.includes(n.props.href as string)).map((n) => n.props.label);
    expect(labels.slice(0, 6)).toEqual(['Calendar', 'Lists', 'Chores', 'Messages', 'Family', 'Money']);
    expect(flat(tree).find((n) => n.props.href === '/dashboard/messages')!.props.badge).toBe(3);
    expect(text(moreToggle(tree))).toBe('More');
  });

  it('keeps More closed by default, and opening it shows the other pins and the shortcuts; the choice is remembered', () => {
    let tree = render();
    expect(moreToggle(tree).props['aria-expanded']).toBe(false);
    expect(moreList(tree).props.hidden).toBe(true);
    const inside = entries(moreList(tree));
    // The default layout's other pins, then the shortcuts that replaced the old chrome.
    expect(inside).toEqual(expect.arrayContaining(['/dashboard/family-os', '/dashboard/meals', '/wallet', '/dashboard/assistant', '/capture', '/dashboard/inbox', '/services', '/dashboard/search']));
    expect(inside).not.toContain('/home');
    expect(inside).not.toContain('/dashboard/calendar');

    (moreToggle(tree).props.onClick as () => void)();
    tree = render();
    expect(moreToggle(tree).props['aria-expanded']).toBe(true);
    expect(moreList(tree).props.hidden).toBe(false);
    expect(storage.get('bubaly.sidebar.moreOpen')).toBe('1');

    // A new sidebar on this browser opens it the way it was left.
    mocks.slots = [];
    expect(moreList(render()).props.hidden).toBe(false);
  });

  it('opens More by itself on a page that lives inside it', () => {
    mocks.pathname = '/dashboard/meals/plan';
    expect(moreList(render()).props.hidden).toBe(false);
  });

  it('opens More from the start in the phone drawer', () => {
    expect(moreList(render({ moreDefaultOpen: true })).props.hidden).toBe(false);
  });

  it('hides Money from a child and drops an everyday entry whose feature is Off', () => {
    mocks.app.role = 'kid';
    mocks.app.featureTiers = { '/dashboard/chores': 'off' };
    const tree = render();
    const primary = entries(nodes(tree).find((n) => n.type === 'div' && String(n.props.className) === 'space-y-0.5'));
    expect(primary).not.toContain('/dashboard/billing');
    expect(primary).not.toContain('/dashboard/chores');
    expect(primary).toContain('/dashboard/calendar');
  });
});

