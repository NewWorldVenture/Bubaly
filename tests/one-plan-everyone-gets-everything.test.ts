// One plan (owner's rule, 2026-12-18): "since there is only 1 price plan,
// everyone gets everything now, except for Super Admin things."
//
// Every family that is not locked — a grandfathered family with no
// subscription and no trial clock, and a family still on the old Family Basic
// plan alike — gets a Family+ feature, unlimited AI and its own family address.
// The lock (a trial that ended unpaid, or a closed account) is not a plan tier
// and still refuses; so does a feature an admin switched Off.
//
// Driven through the real resolvers (computeEntitlement, resolveFamilyEntitlement,
// resolveFeatureEntitlement, assertAIAccess) over an in-memory database.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FEATURE_CATALOG, type FeatureTier } from '@/lib/constants/feature-catalog';
import { FAMILY_EMAIL_MIN_PLAN_LEVEL, FULL_ACCESS_LEVEL, planLevel } from '@/lib/constants/plans';
import { AI_MONTHLY_ALLOWANCE, monthlyAllowanceFor } from '@/lib/constants/ai-allowance';
import { featureAccessByTier, resolveFeatureTiers, tiersByHref } from '@/lib/features/tiers';
import { computeEntitlement } from '@/lib/server/entitlement';

type DB = SupabaseClient<Database>;

const state = vi.hoisted(() => ({ db: null as unknown, overrides: {} as Record<string, string> }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => state.db, createServer: async () => state.db }));
vi.mock('@/lib/supabase/auth', () => ({ isSuperAdmin: async () => false, getUserContext: async () => null }));
vi.mock('@/lib/server/feature-tiers', async () => {
  const tiers = await import('@/lib/features/tiers');
  return {
    getResolvedFeatureTiers: async () => tiers.resolveFeatureTiers(state.overrides as Record<string, FeatureTier>),
    getFeatureTiersByHref: async () => tiers.tiersByHref(tiers.resolveFeatureTiers(state.overrides as Record<string, FeatureTier>)),
  };
});

const { resolveFamilyPlanLevel } = await import('@/lib/server/plan');
const { resolveFeatureEntitlement } = await import('@/lib/server/feature-entitlement');
const { assertAIAccess, AI_REQUESTS_FEATURE_KEY } = await import('@/lib/server/ai-access');

const FAMILY = 'family-1';
const NOW = new Date('2026-12-19T12:00:00.000Z');
const PLUS_FEATURE = FEATURE_CATALOG.find((f) => f.defaultTier === 'plus' && f.href)!;

type Kind = 'grandfathered' | 'basic' | 'lapsed';
function seed(kind: Kind) {
  const db = createInMemorySupabase<DB>();
  db.seed('families', [{
    id: FAMILY, name: 'Test household', timezone: 'UTC', closed_at: null,
    // Grandfathered: no trial clock at all. Lapsed: a trial that ended unpaid.
    trial_ends_at: kind === 'lapsed' ? '2020-01-01T00:00:00.000Z' : null,
  }]);
  if (kind === 'basic') db.seed('subscriptions', [{ family_id: FAMILY, plan: 'basic', status: 'active' }]);
  state.db = db;
  return db;
}

const ctx = {
  user: { id: 'user-1', email: 'parent@example.test' },
  memberships: [],
  active: { familyId: FAMILY, role: 'parent', family: { name: 'Test household', timezone: 'UTC' } },
} as never;

beforeEach(() => {
  state.overrides = {};
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the entitlement every unlocked family resolves to', () => {
  it('is the top level for a grandfathered family and an old Family Basic family alike', () => {
    expect(PLUS_FEATURE).toBeTruthy();
    const grandfathered = computeEntitlement({ paidLevel: 0, trialEndsAt: null, closedAt: null, now: NOW });
    const basic = computeEntitlement({ paidLevel: planLevel('basic'), trialEndsAt: '2020-01-01T00:00:00.000Z', closedAt: null, now: NOW });
    for (const e of [grandfathered, basic]) {
      expect(e).toMatchObject({ effectiveLevel: FULL_ACCESS_LEVEL, locked: false, closed: false });
      // A Family+ feature, unlimited AI and the family address, from the level alone.
      expect(featureAccessByTier('plus', e.effectiveLevel)).toBe('visible');
      expect(monthlyAllowanceFor(e.effectiveLevel)).toBeNull();
      expect(e.effectiveLevel).toBeGreaterThanOrEqual(FAMILY_EMAIL_MIN_PLAN_LEVEL);
    }
  });

  it('meters AI at no level', () => {
    expect(AI_MONTHLY_ALLOWANCE).toEqual({ 0: null, 1: null, 2: null });
  });

  it('still locks a family whose trial ended unpaid, and a closed account', () => {
    expect(computeEntitlement({ paidLevel: 0, trialEndsAt: '2020-01-01T00:00:00.000Z', closedAt: null, now: NOW }))
      .toMatchObject({ effectiveLevel: 0, locked: true });
    expect(computeEntitlement({ paidLevel: 2, trialEndsAt: null, closedAt: '2026-01-01T00:00:00.000Z', now: NOW }))
      .toMatchObject({ locked: true, closed: true });
  });
});

describe.each(['grandfathered', 'basic'] as const)('a %s family, through the real resolvers', (kind) => {
  beforeEach(() => { seed(kind); });

  it('resolves to the top level, which reaches the family address', async () => {
    const level = await resolveFamilyPlanLevel(state.db as DB, FAMILY);
    expect(level).toBe(FULL_ACCESS_LEVEL);
    expect(level).toBeGreaterThanOrEqual(FAMILY_EMAIL_MIN_PLAN_LEVEL);
  });

  it(`gets a Family+ feature (${PLUS_FEATURE.href})`, async () => {
    expect(await resolveFeatureEntitlement(state.db as DB, FAMILY, PLUS_FEATURE.href!)).toMatchObject({ allowed: true });
  });

  it('gets a feature an admin raised to Family+, but not one switched Off', async () => {
    const tiers = (overrides: Record<string, FeatureTier>) => tiersByHref(resolveFeatureTiers(overrides));
    expect(await resolveFeatureEntitlement(state.db as DB, FAMILY, PLUS_FEATURE.href!, tiers({ [PLUS_FEATURE.key]: 'plus' })))
      .toMatchObject({ allowed: true });
    expect(await resolveFeatureEntitlement(state.db as DB, FAMILY, PLUS_FEATURE.href!, tiers({ [PLUS_FEATURE.key]: 'off' })))
      .toMatchObject({ allowed: false, reason: 'off' });
  });

  it('gets unlimited AI, without a count, on a concierge raised to Family+', async () => {
    state.overrides = { [AI_REQUESTS_FEATURE_KEY]: 'plus' };
    expect(await assertAIAccess(ctx, { db: state.db as never, now: NOW }))
      .toMatchObject({ ok: true, planLevel: FULL_ACCESS_LEVEL, monthlyUsed: null, monthlyAllowance: null });
  });
});

describe('a family whose trial ended unpaid', () => {
  beforeEach(() => { seed('lapsed'); });

  it('is still refused, by the lock rather than a plan', async () => {
    expect(await resolveFamilyPlanLevel(state.db as DB, FAMILY)).toBe(0);
    expect(await resolveFeatureEntitlement(state.db as DB, FAMILY, PLUS_FEATURE.href!))
      .toMatchObject({ allowed: false, reason: 'locked', code: 'trial_expired' });
    expect(await assertAIAccess(ctx, { db: state.db as never, now: NOW })).toMatchObject({ ok: false, code: 'trial_expired' });
  });
});
