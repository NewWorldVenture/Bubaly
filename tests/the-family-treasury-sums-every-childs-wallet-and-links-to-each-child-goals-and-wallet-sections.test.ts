// components/wallet/treasury-view.tsx — the Family Treasury page a parent or
// adult reads at /wallet/treasury. It writes nothing: its controls are links —
// one row per child wallet into that child's wallet page, "View all goals"
// under the goals summary, and four quick links into the wallet sections.
//
// The real TreasuryView (and its real ChildRow, StatCard, MiniSplitBar and
// TrendChart), rendered with tests/helpers/module-harness.tsx. Only the module
// boundaries are stubbed: the locale provider (the real en-US catalogue),
// next/link (a plain <a>), next/navigation's pathname for the wallet subnav,
// and the page-header / avatar presentational stubs.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ usePathname: () => '/wallet/treasury' }));

const { TreasuryView } = await import('@/components/wallet/treasury-view');
type Child = Parameters<typeof TreasuryView>[0]['wallets'][number];

const AVA: Child = {
  id: 'cw-ava-7f3a', name: 'Ava', color: '#38bdf8', total: 6000,
  buckets: { spend: 3000, save: 2000, give: 1000, invest: 0, goal: 0 },
  activeGoals: 1, goalSavedCents: 1500, goalTargetCents: 6000, monthlyIn: 2500, monthlyOut: 500,
};
const BEN: Child = {
  id: 'cw-ben-91c2', name: 'Ben', color: null, total: 4000,
  buckets: { spend: 4000, save: 0, give: 0, invest: 0, goal: 0 },
  activeGoals: 0, goalSavedCents: 0, goalTargetCents: 0, monthlyIn: 0, monthlyOut: 0,
};

const TREND = [
  { label: 'Jul', credits: 0, debits: 0 }, { label: 'Aug', credits: 1000, debits: 200 },
  { label: 'Sep', credits: 0, debits: 0 }, { label: 'Oct', credits: 0, debits: 0 },
  { label: 'Nov', credits: 0, debits: 0 }, { label: 'Dec', credits: 2500, debits: 500 },
];

function page(over: Partial<Parameters<typeof TreasuryView>[0]> = {}) {
  return render(h.hooks, createElement(TreasuryView, {
    familyTotal: 10000, wallets: [AVA, BEN], thisMonthIn: 2500, thisMonthOut: 500,
    totalGoalSaved: 1500, totalGoalTargets: 6000, totalActiveGoals: 1, trend: TREND, canManage: true,
    ...over,
  }));
}

/** The <a> elements inside the main content, outside the wallet subnav. */
function contentLinks(tree: ReturnType<typeof page>): Node[] {
  const nav = nodes(tree).find((node) => node.type === 'nav');
  const inNav = new Set(nav ? nodes(nav) : []);
  return nodes(tree).filter((node) => node.type === 'a' && !inNav.has(node));
}

const routeFor = (href: string) => `app/(app)${href}/page.tsx`;

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the family treasury', () => {
  it('CONTROL-D990A4DE826A each child row is one link, named with that child, into that child\'s own wallet page', () => {
    const tree = page();
    // Reachable: the treasury heading and the family total.
    expect(text(tree)).toContain('Family Treasury');
    expect(text(tree)).toContain('$100');

    const rows = contentLinks(tree).filter((a) => String(a.props.href).startsWith('/wallet/children/'));
    expect(rows).toHaveLength(2);
    const [ava, ben] = rows;
    // Each row goes to ITS child wallet, by the child_wallets id the page passes.
    expect(ava.props.href).toBe('/wallet/children/cw-ava-7f3a');
    expect(ben.props.href).toBe('/wallet/children/cw-ben-91c2');
    expect(ava.props.href).not.toBe(ben.props.href);
    // The dynamic route the row points at exists (the old /wallet/wallets/<id> did not).
    expect(existsSync('app/(app)/wallet/children/[childId]/page.tsx')).toBe(true);
    expect(existsSync('app/(app)/wallet/wallets')).toBe(false);

    // The accessible name (the link's own text) carries the child's name and
    // what the row says about them.
    const avaName = text(ava);
    expect(avaName).toContain('Ava');
    expect(avaName).toContain('$60');
    expect(avaName).toContain('60% of family');
    expect(avaName).toContain('25% to goal');
    expect(avaName).toContain('+$25 this month');
    const benName = text(ben);
    expect(benName).toContain('Ben');
    expect(benName).toContain('$40');
    expect(benName).toContain('40% of family');
    expect(benName).not.toContain('to goal');
    expect(benName).not.toContain('this month');
    // No button nested inside the row link.
    expect(nodes(ava).filter((node) => node.type === 'button' || node.type === 'a')).toHaveLength(1);
  });

  it('CONTROL-D990A4DE826A with no child wallets there is no child row link, only the empty line', () => {
    const tree = page({ wallets: [], familyTotal: 0, totalActiveGoals: 0, totalGoalSaved: 0, totalGoalTargets: 0 });
    expect(text(tree)).toContain('No child wallets yet.');
    expect(contentLinks(tree).filter((a) => String(a.props.href).startsWith('/wallet/children/'))).toHaveLength(0);
  });

  it('CONTROL-8BB57F473C47 the View all goals link under the goals summary goes to the goals page', () => {
    const tree = page();
    expect(text(tree)).toContain('$15 saved toward $60');
    expect(text(tree)).toContain('25%');
    const progress = nodes(tree).find((node) => node.props.role === 'progressbar');
    expect(progress?.props['aria-label']).toBe('Family savings goals: 25% funded');

    const viewAll = allByName(tree, 'View all goals', 'a');
    expect(viewAll).toHaveLength(1);
    expect(viewAll[0].props.href).toBe('/wallet/goals');
    expect(existsSync(routeFor('/wallet/goals'))).toBe(true);
  });

  it('CONTROL-8BB57F473C47 the View all goals link is not offered when no goal is active', () => {
    const tree = page({ totalActiveGoals: 0, totalGoalSaved: 0, totalGoalTargets: 0 });
    expect(text(tree)).not.toContain('Goals Progress');
    expect(allByName(tree, 'View all goals', 'a')).toHaveLength(0);
  });

  it('CONTROL-672AC8D82127 the four quick links go to allowance, goals, gift links and activity, each named', () => {
    const tree = page();
    expect(text(tree)).toContain('Quick Actions');
    const section = nodes(tree).find((node) => node.type === 'section' && text(node).includes('Quick Actions'));
    expect(section).toBeDefined();
    const quick = nodes(section).filter((node) => node.type === 'a');
    expect(quick.map((a) => a.props.href)).toEqual(['/wallet/allowance', '/wallet/goals', '/wallet/gift', '/wallet/activity']);
    // Each one's name ends with its label (the emoji before it is decoration).
    expect(quick.map((a) => text(a))).toEqual(['📅Allowance', '🎯Goals', '🎁Gift Links', '📊Activity']);
    expect(allByName(tree, /Allowance$/, 'a').map((a) => a.props.href)).toContain('/wallet/allowance');
    expect(allByName(tree, /Gift Links$/, 'a').map((a) => a.props.href)).toEqual(['/wallet/gift']);
    expect(allByName(tree, /Activity$/, 'a').map((a) => a.props.href)).toContain('/wallet/activity');
    for (const href of ['/wallet/allowance', '/wallet/goals', '/wallet/gift', '/wallet/activity']) {
      expect(existsSync(routeFor(href))).toBe(true);
    }
    // No nested interactive element inside a quick link.
    expect(quick.every((a) => nodes(a).filter((node) => node.type === 'a' || node.type === 'button').length === 1)).toBe(true);
  });
});
