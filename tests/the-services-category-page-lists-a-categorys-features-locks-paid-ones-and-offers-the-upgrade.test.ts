// components/services/service-category.tsx — one "All Services" category page
// (app/(app)/services/[category]/page.tsx). It has three controls:
//   - the back arrow, a named link to /services;
//   - one NavEntry per feature in the category: a link when the family's plan
//     carries it, a lock button that opens the upgrade prompt when it does not,
//     and nothing at all when the feature is Off;
//   - the UpgradeModal those lock buttons open, naming the feature and the plan
//     it needs, and closing on its own onClose.
//
// The real ServiceCategoryView, NavEntry, resolveItems, UpgradeModal and the
// real catalogue run under tests/helpers/module-harness.tsx. Mocked: the router
// (pathname), next/link, the app context, toasts, and the UI primitives.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const route = vi.hoisted(() => ({ pathname: '/services/family-life' }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
}));
vi.mock('@/lib/auth/step-up-client', () => ({ reportRefusal: () => {} }));
vi.mock('@/components/billing/family-delivered-value', () => ({ FamilyDeliveredValue: () => null }));

const { ServiceCategoryView } = await import('@/components/services/service-category');
const { SERVICE_CATEGORY_BY_ID, navItemsForHrefs } = await import('@/lib/constants/service-categories');
const { isWithheldFromGuest } = await import('@/lib/auth/guest-scope');

type AppPatch = { planLevel: number; isSuperAdmin: boolean; featureTiers: Record<string, string>; role: string };
function setApp(patch: Partial<AppPatch>) { Object.assign(h.app, patch); }

let tree: unknown;
const view = (categoryId: string) => { tree = render(h.hooks, createElement(ServiceCategoryView, { categoryId })); return tree as Node; };
const rerender = (categoryId: string) => view(categoryId);
const links = (t: unknown) => nodes(t as Node).filter((node) => node.type === 'a');
const dialogs = (t: unknown) => nodes(t as Node).filter((node) => node.props.role === 'dialog');

// The plan the prompt pitches: its name heads the offer card.
const offers = (dialog: Node, plan: string) => nodes(dialog).some((n) => n.type === 'p' && text(n) === plan);

const FAMILY_LIFE = navItemsForHrefs(SERVICE_CATEGORY_BY_ID['family-life'].hrefs);

beforeEach(() => {
  resetHookSlots(h.hooks);
  route.pathname = '/services/family-life';
  setApp({ planLevel: 1, isSuperAdmin: false, featureTiers: {}, role: 'parent' });
});

describe('the services category header', () => {
  it('CONTROL-42865F5119E3 the back arrow is a named link back to All Services', () => {
    const t = view('family-life');
    expect(text(t)).toContain('Family Life');
    const back = byName(t, 'Back to All Services', 'a');
    expect(back.props.href).toBe('/services');
    expect(allByName(t, 'Back to All Services')).toHaveLength(1);
    // The header link is the first link on the page, before any feature entry.
    expect(links(t)[0]).toBe(back);
  });
});

describe('the category feature entries', () => {
  it('CONTROL-8F5310E7D8BF each feature links through, locks above the plan and opens the upgrade prompt for it, and Off features are gone', async () => {
    route.pathname = '/dashboard/family-tree';
    setApp({ planLevel: 1, featureTiers: { '/dashboard/memories': 'plus', '/dashboard/family-tree': 'basic', '/dashboard/pets': 'off' } });
    let t = view('family-life');

    // Off: not on the page at all.
    expect(links(t).some((a) => a.props.href === '/dashboard/pets')).toBe(false);
    expect(allByName(t, 'Pets')).toHaveLength(0);

    // Available on the family's Basic plan: a link, marked active on its own route.
    const tree_ = byName(t, 'Family Tree', 'a');
    expect(tree_.props.href).toBe('/dashboard/family-tree');
    expect(String(tree_.props.className)).toContain('bg-brand/15');

    // Above the plan: a lock button, not a link, titled with the upgrade hint.
    expect(links(t).some((a) => a.props.href === '/dashboard/memories')).toBe(false);
    const memories = byName(t, 'Memories', 'button');
    expect(memories.props.type).toBe('button');
    expect(memories.props.title).toBe('Memories — upgrade to unlock');

    // Every other feature is offered: one entry per visible item, one hidden.
    const entries = nodes(t).filter((n) => (n.type === 'a' && n.props.href !== '/services') || (n.type === 'button' && n.props.title));
    expect(entries).toHaveLength(FAMILY_LIFE.length - 1);

    expect(dialogs(t)).toHaveLength(0);
    await click(memories);
    t = rerender('family-life');
    const [dialog] = dialogs(t);
    expect(dialog.props['aria-label']).toBe('Unlock Memories');
    // Memories is a Family+ feature, so the prompt offers Family+, not Basic.
    expect(offers(dialog, 'Family+')).toBe(true);
  });

  it('CONTROL-8F5310E7D8BF a Basic feature locked on the free plan opens the prompt for Family Basic', async () => {
    setApp({ planLevel: 0, featureTiers: { '/dashboard/family-tree': 'basic' } });
    let t = view('family-life');
    await click(byName(t, 'Family Tree', 'button'));
    t = rerender('family-life');
    const [dialog] = dialogs(t);
    expect(dialog.props['aria-label']).toBe('Unlock Family Tree');
    expect(offers(dialog, 'Family Basic')).toBe(true);
    expect(offers(dialog, 'Family+')).toBe(false);
  });

  it('CONTROL-8F5310E7D8BF a category whose every feature is Off says there is nothing here for the plan', () => {
    setApp({ featureTiers: { '/dashboard/sync': 'off', '/dashboard/devices': 'off', '/dashboard/migrate': 'off' } });
    const t = view('integrations');
    expect(text(t)).toContain('Nothing here yet for your plan.');
    expect(links(t).map((a) => a.props.href)).toEqual(['/services']);
  });
});

describe('the upgrade prompt', () => {
  it('CONTROL-FD66128C995A closes on its own onClose and on Maybe later, and reopens for the next locked feature', async () => {
    setApp({ planLevel: 0, featureTiers: { '/dashboard/memories': 'plus', '/dashboard/family-tree': 'basic' } });
    let t = view('family-life');
    expect(dialogs(t)).toHaveLength(0);

    await click(byName(t, 'Memories', 'button'));
    t = rerender('family-life');
    let [dialog] = dialogs(t);
    expect(dialog.props['aria-label']).toBe('Unlock Memories');
    // A parent is offered checkout inside it.
    expect(has(dialog, 'Choose monthly →')).toBe(true);

    (dialog.props.onClose as () => void)();
    t = rerender('family-life');
    expect(dialogs(t)).toHaveLength(0);

    // The next locked feature opens it naming that feature and its own plan.
    await click(byName(t, 'Family Tree', 'button'));
    t = rerender('family-life');
    [dialog] = dialogs(t);
    expect(dialog.props['aria-label']).toBe('Unlock Family Tree');
    expect(offers(dialog, 'Family Basic')).toBe(true);

    await click(byName(dialog, 'Maybe later', 'button'));
    t = rerender('family-life');
    expect(dialogs(t)).toHaveLength(0);
  });
});

describe('the category feature entries answer to the member role', () => {
  it('CONTROL-8F5310E7D8BF a guest is not offered the pages withheld from guests, which a parent still sees', () => {
    const finances = navItemsForHrefs(SERVICE_CATEGORY_BY_ID.finances.hrefs).map((item) => item.href);
    const withheld = finances.filter((href) => isWithheldFromGuest(href));
    expect(withheld).toContain('/dashboard/billing');
    expect(withheld).toContain('/wallet');
    const open = finances.filter((href) => !isWithheldFromGuest(href));
    expect(open.length).toBeGreaterThan(0);

    setApp({ role: 'parent' });
    let offered = links(view('finances')).map((a) => a.props.href);
    expect(offered).toEqual(['/services', ...finances]);

    resetHookSlots(h.hooks);
    setApp({ role: 'guest' });
    offered = links(view('finances')).map((a) => a.props.href);
    expect(offered).toEqual(['/services', ...open]);
  });
});
