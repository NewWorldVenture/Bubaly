import { describe, it, expect } from 'vitest';
import { canChangeSubscriptionInPlace, isProviderSubscriptionRef } from '@/lib/billing/plans';
import { pickFamilySubscription } from '@/lib/billing/subscription-row';

// One family held 500 seeded rows, each `trialing` with provider_ref
// "Seed data N". They read as a live Stripe subscription, so checkout answered
// "already subscribed" and the family could not pay.
describe('a seeded subscription row does not block checkout', () => {
  it('does not treat a ref with spaces as a Stripe subscription', () => {
    expect(isProviderSubscriptionRef('Seed data 1')).toBe(false);
    expect(isProviderSubscriptionRef('')).toBe(false);
    expect(isProviderSubscriptionRef(null)).toBe(false);
    expect(isProviderSubscriptionRef('sub_1Uo3CnBrwQtGmNLk')).toBe(true);
  });

  it('cannot change a seeded trialing row in place', () => {
    expect(canChangeSubscriptionInPlace({ status: 'trialing', provider_ref: 'Seed data 7' })).toBe(false);
    expect(canChangeSubscriptionInPlace({ status: 'active', provider_ref: 'sub_live' })).toBe(true);
  });

  it('picks a real live row over seeded ones, and none of the seeds as live', () => {
    const seeds = Array.from({ length: 5 }, (_, i) => ({ status: 'trialing', provider_ref: `Seed data ${i + 1}` }));
    expect(canChangeSubscriptionInPlace(pickFamilySubscription(seeds))).toBe(false);
    const real = { status: 'active', provider_ref: 'sub_real' };
    expect(pickFamilySubscription([...seeds, real])).toBe(real);
  });
});
