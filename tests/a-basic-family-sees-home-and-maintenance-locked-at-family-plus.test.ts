// W-03 said a Basic family is SHOWN a Home & Maintenance link that bounces them
// to billing, because lib/constants/navigation.ts lists it at `minLevel: 1`.
//
// There is now one plan, and the owner's rule is that every family gets every
// feature (Super Admin tools aside). The sidebar does not read `minLevel`, and
// `resolveItems` no longer locks anything: whatever tier the catalogue keeps for
// /dashboard/home, every family sees it as an ordinary link. Only a feature the
// admin switches Off is left out (a super admin still sees it). The file name is
// kept so the finding's history stays traceable.
import { describe, expect, it, vi } from 'vitest';
import type { FeatureTier } from '@/lib/constants/feature-catalog';

vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }));

const { resolveItems } = await import('@/components/app/nav-shared');
const { APP_NAV_GROUPS } = await import('@/lib/constants/navigation');
const { resolveFeatureTiers, tiersByHref } = await import('@/lib/features/tiers');

const HREF = '/dashboard/home';
const tiers = tiersByHref(resolveFeatureTiers({}));
const item = APP_NAV_GROUPS.flatMap((g) => g.items).find((i) => i.href === HREF)!;

function entryFor(planLevel: number, featureTiers: Record<string, FeatureTier> = tiers, isSuperAdmin = false) {
  return resolveItems([item], featureTiers, planLevel, isSuperAdmin, true);
}

describe('Home & Maintenance in the sidebar, one plan', () => {
  it('is in the sidebar', () => {
    expect(item).toBeDefined();
  });

  it('is an ordinary entry at every plan level, with no lock', () => {
    for (const level of [0, 1, 2]) {
      const entries = entryFor(level);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toEqual({ item });
    }
  });

  it('is left out only when the admin switches it Off, and a super admin still sees it', () => {
    const off: Record<string, FeatureTier> = { ...tiers, [HREF]: 'off' };
    expect(entryFor(2, off)).toHaveLength(0);
    expect(entryFor(0, off, true)).toHaveLength(1);
  });
});
