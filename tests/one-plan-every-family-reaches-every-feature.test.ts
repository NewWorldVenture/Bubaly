// One plan (owner's decision, Dec 2026): Bubaly sells a single plan, so every
// family that may use the app gets every feature. Only three things still stand
// between a family and a feature, none of them a price tier:
//   - the subscription itself: a trial that ended unpaid, or a closed account,
//     is locked out of everything (the paywall, and its server half);
//   - an admin switching a feature Off for the whole deployment (a Super Admin
//     still previews it);
//   - Super Admin tools, which are restricted by `isSuperAdmin`, never by a plan.
//
// This file pins all of that at the sources: computeEntitlement, the feature
// gate every page and pipeline shares, and the navigation every sidebar shares.
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';

const h = vi.hoisted(() => ({
  entitlement: null as unknown,
  superAdmin: false,
  user: { id: 'user-1', email: 'parent@example.test' } as { id: string; email: string } | null,
  redirects: [] as string[],
}));

vi.mock('@/lib/server/plan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/plan')>()),
  resolveFamilyEntitlement: async () => h.entitlement,
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => { h.redirects.push(to); throw new Error(`REDIRECT ${to}`); },
  notFound: () => { throw new Error('NOT_FOUND'); },
  usePathname: () => '/home',
}));
vi.mock('@/lib/supabase/auth', () => ({
  getUser: async () => h.user,
  isSuperAdmin: async () => h.superAdmin,
}));

const { computeEntitlement, FULL_ACCESS_LEVEL } = await import('@/lib/server/entitlement');
const { resolveFeatureEntitlement } = await import('@/lib/server/feature-entitlement');
const { FEATURE_CATALOG } = await import('@/lib/constants/feature-catalog');
const { tiersByHref, resolveFeatureTiers, isHiddenInNav } = await import('@/lib/features/tiers');
const { resolveItems } = await import('@/components/app/nav-shared');
const { APP_NAV_GROUPS } = await import('@/lib/constants/navigation');
const { default: SiteAdminLayout } = await import('@/app/(app)/admin/layout');

const NOW = new Date('2026-12-19T12:00:00Z');
const PAST = '2026-12-01T00:00:00Z';
const FUTURE = '2026-12-22T00:00:00Z';

/** Every way a family can be allowed to use Bubaly, by what it pays. */
const FAMILIES = [
  ['a grandfathered family that pays nothing', { paidLevel: 0, trialEndsAt: null, closedAt: null }],
  ['a family in its free trial', { paidLevel: 0, trialEndsAt: FUTURE, closedAt: null }],
  ['a legacy Family Basic subscriber', { paidLevel: 1, trialEndsAt: PAST, closedAt: null }],
  ['a Family+ / one-plan subscriber', { paidLevel: 2, trialEndsAt: PAST, closedAt: null }],
] as const;

const HREFS = [...new Set(FEATURE_CATALOG.flatMap((f) => (f.href ? [f.href] : [])))];
/** Every catalog route raised to the strictest paid tier an admin could choose. */
const allAt = (tier: 'free' | 'basic' | 'plus' | 'off') => Object.fromEntries(HREFS.map((href) => [href, tier]));

describe('every family that may use Bubaly is at the top level', () => {
  it.each(FAMILIES)('%s gets every feature', (_label, input) => {
    const e = computeEntitlement({ ...input, now: NOW });
    expect(e).toMatchObject({ effectiveLevel: FULL_ACCESS_LEVEL, locked: false, closed: false });
  });

  it('a trial that ended unpaid, and a closed account, are still locked out (billing, not tiers)', () => {
    expect(computeEntitlement({ paidLevel: 0, trialEndsAt: PAST, closedAt: null, now: NOW })).toMatchObject({ effectiveLevel: 0, locked: true });
    expect(computeEntitlement({ paidLevel: 2, trialEndsAt: null, closedAt: PAST, now: NOW })).toMatchObject({ locked: true, closed: true });
  });

  it('keeps the monthly AI quota capped for a family that pays nothing (cost protection), and only for it', () => {
    expect(computeEntitlement({ paidLevel: 0, trialEndsAt: null, closedAt: null, now: NOW }).allowanceLevel).toBe(0);
    expect(computeEntitlement({ paidLevel: 0, trialEndsAt: FUTURE, closedAt: null, now: NOW }).allowanceLevel).toBe(2);
    expect(computeEntitlement({ paidLevel: 1, trialEndsAt: PAST, closedAt: null, now: NOW }).allowanceLevel).toBe(1);
  });
});

describe('the feature gate every page and pipeline shares lets every such family through', () => {
  it.each(FAMILIES)('%s reaches every catalog feature at every paid tier an admin could set', async (_label, input) => {
    h.entitlement = computeEntitlement({ ...input, now: NOW });
    for (const tier of ['free', 'basic', 'plus'] as const) {
      const tiers = allAt(tier);
      for (const href of HREFS) {
        expect(await resolveFeatureEntitlement({} as never, 'family-1', href, tiers), `${href} at ${tier}`)
          .toMatchObject({ allowed: true });
      }
    }
  });

  it('still refuses a feature an admin switched Off', async () => {
    h.entitlement = computeEntitlement({ paidLevel: 2, trialEndsAt: null, closedAt: null, now: NOW });
    for (const href of HREFS) {
      expect(await resolveFeatureEntitlement({} as never, 'family-1', href, allAt('off'))).toMatchObject({ allowed: false, reason: 'off' });
    }
  });

  it('still refuses a family locked out of Bubaly, free-tier features included', async () => {
    h.entitlement = computeEntitlement({ paidLevel: 0, trialEndsAt: PAST, closedAt: null, now: NOW });
    expect(await resolveFeatureEntitlement({} as never, 'family-1', HREFS[0], allAt('free')))
      .toMatchObject({ allowed: false, reason: 'locked', code: 'trial_expired' });
  });
});

describe('the navigation shows every destination, never a lock', () => {
  const items = APP_NAV_GROUPS.flatMap((g) => g.items);

  it.each(['free', 'basic', 'plus'] as const)('every manager-visible destination is listed when every feature is at %s', (tier) => {
    const featureTiers = tiersByHref(resolveFeatureTiers(Object.fromEntries(FEATURE_CATALOG.map((f) => [f.key, tier]))));
    const shown = resolveItems(items, featureTiers, false, true, false).map(({ item }) => item.href);
    expect(shown).toEqual(resolveItems(items, {}, false, true, false).map(({ item }) => item.href));
    for (const entry of resolveItems(items, featureTiers, false, true, false)) expect(Object.keys(entry)).toEqual(['item']);
  });

  it('hides only an Off feature, and shows it to a Super Admin to preview', () => {
    expect(isHiddenInNav('off')).toBe(true);
    expect(isHiddenInNav('off', true)).toBe(false);
    for (const tier of ['free', 'basic', 'plus', undefined] as const) expect(isHiddenInNav(tier)).toBe(false);
    const off = Object.fromEntries(items.map((i) => [i.href, 'off' as const]));
    expect(resolveItems(items, off, false, true, false)).toEqual([]);
    expect(resolveItems(items, off, true, true, false).length).toBeGreaterThan(0);
  });
});

describe('Super Admin tools stay restricted, whatever the plan', () => {
  it('the site admin console sends a top-level family member who is not a Super Admin away', async () => {
    h.redirects = [];
    h.superAdmin = false;
    h.user = { id: 'user-1', email: 'parent@example.test' };
    await expect(SiteAdminLayout({ children: createElement('main') })).rejects.toThrow('REDIRECT /dashboard');
    expect(h.redirects).toEqual(['/dashboard']);
  });

  it('and a signed-out visitor to sign in', async () => {
    h.redirects = [];
    h.user = null;
    await expect(SiteAdminLayout({ children: createElement('main') })).rejects.toThrow('REDIRECT /login?redirect=/admin');
  });
});
