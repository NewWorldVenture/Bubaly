// components/services/services-hub.tsx — the "All Services" hub (the mobile
// Services tab, app/(app)/services/page.tsx). It has three kinds of control,
// all links: one card per category (to /services/<id>, with a live count of
// the tools the family's plan shows), the Upgrade banner (to billing, hidden
// on Plus and for a super-admin) and four Quick Actions. None of them writes.
//
// The real ServicesHub with the real category taxonomy, nav catalogue and
// plan gating (resolveItems → featureAccessByTier), rendered with
// tests/helpers/module-harness.tsx. Only the app context, the translations
// (the real en-US catalogue) and next/link are module mocks.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { ServicesHub } = await import('@/components/services/services-hub');

type Viewer = { role: string; planLevel: number; isSuperAdmin: boolean; featureTiers: Record<string, string> };

function hub(viewer: Partial<Viewer> = {}) {
  Object.assign(h.app, { role: 'parent', planLevel: 0, isSuperAdmin: false, featureTiers: {}, ...viewer });
  return render(h.hooks, createElement(ServicesHub));
}

const links = (tree: ReturnType<typeof hub>): Node[] => nodes(tree).filter((node) => node.type === 'a');
const linkTo = (tree: ReturnType<typeof hub>, href: string): Node | undefined =>
  links(tree).find((node) => node.props.href === href);

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the services hub', () => {
  it('CONTROL-FABEACFFD242 a category card links to its category page, named by its title and its live tool count, and a category the plan turns wholly Off has no card', () => {
    const tree = hub();
    expect(text(tree)).toContain('All Services');

    // Home Safety: four tools on a free plan (locked ones still count).
    const safety = linkTo(tree, '/services/home-safety');
    expect(safety).toBeDefined();
    expect(text(safety!)).toContain('Home Safety');
    expect(text(safety!)).toContain('Protect your family & what matters most.');
    expect(text(safety!)).toContain('4 Tools');
    // The Integrations card counts integrations, not tools.
    const integrations = linkTo(tree, '/services/integrations');
    expect(integrations).toBeDefined();
    expect(text(integrations!)).toContain('All Integrations');
    expect(text(integrations!)).toContain('3 Integrations');
    // Every card's href is a route the [category] page serves.
    expect(existsSync('app/(app)/services/[category]/page.tsx')).toBe(true);
    const cards = links(tree).filter((node) => String(node.props.href).startsWith('/services/'));
    expect(cards.map((node) => node.props.href)).toEqual([
      '/services/family-life', '/services/finances', '/services/kids-education', '/services/health-wellness',
      '/services/communications', '/services/home-management', '/services/home-safety', '/services/integrations',
    ]);

    // An admin turns one safety tool Off and every integration Off: the count
    // follows, and the empty category disappears rather than linking to nothing.
    resetHookSlots(h.hooks);
    const gated = hub({ featureTiers: {
      '/dashboard/trust': 'off', '/dashboard/sync': 'off', '/dashboard/devices': 'off', '/dashboard/migrate': 'off',
    } });
    expect(text(linkTo(gated, '/services/home-safety')!)).toContain('3 Tools');
    expect(linkTo(gated, '/services/integrations')).toBeUndefined();
    expect(text(gated)).not.toContain('All Integrations');
  });

  it('CONTROL-7D0FE7190964 the Upgrade to Plus banner links to billing with the upgrade prompt below Plus, and is gone on Plus and for a super-admin', () => {
    const free = hub({ planLevel: 0 });
    const banner = byName(free, /^Upgrade to Plus/, 'a');
    expect(banner.props.href).toBe('/dashboard/billing?upgrade=1');
    expect(text(banner)).toContain('Unlock premium features across all services');
    expect(existsSync('app/(app)/dashboard/billing/page.tsx')).toBe(true);

    resetHookSlots(h.hooks);
    expect(linkTo(hub({ planLevel: 1 }), '/dashboard/billing?upgrade=1')).toBeDefined();
    resetHookSlots(h.hooks);
    const plus = hub({ planLevel: 2 });
    expect(linkTo(plus, '/dashboard/billing?upgrade=1')).toBeUndefined();
    expect(text(plus)).not.toContain('Upgrade to Plus');
    resetHookSlots(h.hooks);
    expect(linkTo(hub({ planLevel: 0, isSuperAdmin: true }), '/dashboard/billing?upgrade=1')).toBeUndefined();
  });

  it('CONTROL-149FAEF868EF each Quick Action is a named link to the page where that thing is added', () => {
    const tree = hub();
    expect(text(tree)).toContain('Quick Actions');
    const expected: [string, string][] = [
      ['Add Event', '/dashboard/calendar'],
      ['Add Task', '/dashboard/todos'],
      ['Add Expense', '/dashboard/expenses'],
      ['Send Message', '/dashboard/messages'],
    ];
    const quick = links(tree).filter((node) => expected.some(([, href]) => node.props.href === href));
    expect(quick.map((node) => [text(node), node.props.href])).toEqual(expected);
    expect(byName(tree, 'Add Expense', 'a').props.href).toBe('/dashboard/expenses');
    expect(byName(tree, 'Send Message', 'a').props.href).toBe('/dashboard/messages');
    for (const [, href] of expected) expect(existsSync(`app/(app)${href}/page.tsx`)).toBe(true);
  });
  it('a guest is offered no card count, upgrade banner or Quick Action for the pages a guest is sent away from', () => {
    // A guest's Home Safety holds three tools: the Family Map is withheld
    // (lib/auth/guest-scope.ts), as the sidebar already leaves it out.
    const guest = hub({ role: 'guest', planLevel: 0 });
    expect(text(linkTo(guest, '/services/home-safety')!)).toContain('3 Tools');
    // Finances: billing, wallet, expenses, subscriptions, insurance and the
    // family CFO are withheld; the rest still count.
    const financeTotal = text(linkTo(hub({ planLevel: 0 }), '/services/finances')!);
    resetHookSlots(h.hooks);
    const financeGuest = text(linkTo(hub({ role: 'guest', planLevel: 0 }), '/services/finances')!);
    expect(financeTotal).toContain('10 Tools');
    expect(financeGuest).toContain('4 Tools');
    // Billing and expenses are withheld, so neither the banner nor Add Expense
    // leads a guest there; the shared areas stay one tap away.
    expect(linkTo(guest, '/dashboard/billing?upgrade=1')).toBeUndefined();
    expect(text(guest)).not.toContain('Upgrade to Plus');
    expect(linkTo(guest, '/dashboard/expenses')).toBeUndefined();
    expect(text(guest)).not.toContain('Add Expense');
    expect(byName(guest, 'Add Event', 'a').props.href).toBe('/dashboard/calendar');
    expect(byName(guest, 'Send Message', 'a').props.href).toBe('/dashboard/messages');
  });

  it('a Quick Action whose feature the plan turns Off is not offered, while a locked one still is', () => {
    const tree = hub({ planLevel: 0, featureTiers: { '/dashboard/messages': 'off', '/dashboard/expenses': 'plus' } });
    expect(linkTo(tree, '/dashboard/messages')).toBeUndefined();
    expect(text(tree)).not.toContain('Send Message');
    expect(byName(tree, 'Add Expense', 'a').props.href).toBe('/dashboard/expenses');
    expect(byName(tree, 'Add Task', 'a').props.href).toBe('/dashboard/todos');
  });
});
