import { afterEach, describe, expect, it, vi } from 'vitest';

// One-plan mode is read when the modules load, so each case loads them fresh
// with the settings it wants. The amounts here are test values only; the real
// ones live in deployment settings.
const TEST_MONTHLY = '1000';
const TEST_ANNUAL = '9000';

type Settings = { flag?: string; monthly?: string; annual?: string; memberBots?: string; memberEmails?: string };

async function load(settings: Settings) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_BUBALY_SINGLE_PLAN', settings.flag ?? '');
  vi.stubEnv('NEXT_PUBLIC_BUBALY_PLAN_MONTHLY_CENTS', settings.monthly ?? '');
  vi.stubEnv('NEXT_PUBLIC_BUBALY_PLAN_ANNUAL_CENTS', settings.annual ?? '');
  vi.stubEnv('NEXT_PUBLIC_BUBALY_MEMBER_BOTS', settings.memberBots ?? '');
  vi.stubEnv('NEXT_PUBLIC_BUBALY_MEMBER_EMAILS', settings.memberEmails ?? '');
  return {
    single: await import('@/lib/constants/single-plan'),
    plans: await import('@/lib/constants/plans'),
    billing: await import('@/lib/billing/plans'),
    entitlement: await import('@/lib/server/entitlement'),
  };
}

const ON: Settings = { flag: 'on', monthly: TEST_MONTHLY, annual: TEST_ANNUAL };
const inTrial = { paidLevel: 0, trialEndsAt: '2030-01-01T00:00:00Z', closedAt: null, now: new Date('2029-12-30T00:00:00Z') };

afterEach(() => { vi.unstubAllEnvs(); });

describe('one-plan mode switched off (today)', () => {
  it('keeps the two paid plans, their prices and a Family Basic trial', async () => {
    const { plans, billing, entitlement, single } = await load({});
    expect(single.isSinglePlanMode()).toBe(false);
    expect(plans.planName('plus')).toBe('Family+');
    expect(billing.stripePlanFor(1, 'monthly')).toBe('basic_monthly');
    expect(billing.isPurchasablePlan('basic_annual')).toBe(true);
    expect(entitlement.computeEntitlement(inTrial).effectiveLevel).toBe(1);
    expect(single.checkoutNoRefundText('plus_annual')).toBeNull();
  });

  it('stays off when the switch is on but a price is missing or not whole cents', async () => {
    for (const s of [{ flag: 'on', monthly: TEST_MONTHLY }, { flag: 'on', annual: TEST_ANNUAL }, { flag: 'on', monthly: '10.50', annual: TEST_ANNUAL }, { flag: 'on', monthly: '0', annual: TEST_ANNUAL }]) {
      const { single, plans } = await load(s);
      expect(single.isSinglePlanMode()).toBe(false);
      expect(plans.planName('plus')).toBe('Family+');
    }
  });
});

describe('one-plan mode switched on', () => {
  it('sells one plan, "Bubaly", at the prices in the settings', async () => {
    const { plans, billing } = await load(ON);
    expect(plans.PLUS_MONTHLY_CENTS).toBe(1000);
    expect(plans.PLUS_ANNUAL_CENTS).toBe(9000);
    expect(plans.planName('plus')).toBe('Bubaly');
    expect(plans.planName('plus_annual')).toBe('Bubaly (Annual)');
    expect(billing.PLAN_META.plus_annual.totalCents).toBe(9000);
    expect(billing.annualSavingsPct(2)).toBe(25);
  });

  it('stops selling Family Basic and points every upgrade at the one plan', async () => {
    const { billing } = await load(ON);
    expect(billing.isPurchasablePlan('basic_monthly')).toBe(false);
    expect(billing.isPurchasablePlan('basic_annual')).toBe(false);
    expect(billing.isPurchasablePlan('plus_monthly')).toBe(true);
    expect(billing.stripePlanFor(1, 'annual')).toBe('plus_annual');
  });

  it('gives a trial family the whole plan, and still locks an unpaid one after the trial', async () => {
    const { entitlement } = await load(ON);
    expect(entitlement.computeEntitlement(inTrial)).toMatchObject({ effectiveLevel: 2, inTrial: true, locked: false });
    expect(entitlement.computeEntitlement({ ...inTrial, now: new Date('2030-02-01T00:00:00Z') })).toMatchObject({ effectiveLevel: 0, locked: true });
  });

  it('existing Family Basic subscribers keep what they pay for', async () => {
    const { plans, entitlement } = await load(ON);
    expect(plans.planLevel('basic')).toBe(1);
    expect(entitlement.computeEntitlement({ ...inTrial, paidLevel: 1 }).effectiveLevel).toBe(1);
  });

  it('says the yearly plan is non-refundable at checkout, and only for the yearly plan', async () => {
    const { single } = await load(ON);
    expect(single.checkoutNoRefundText('plus_annual')).toMatch(/non-refundable/);
    expect(single.checkoutNoRefundText('plus_monthly')).toBeNull();
  });

  it('promises a bot and an address per member only once those are live', async () => {
    const before = await load(ON);
    expect(before.single.singlePlanFeatureKeys()).toEqual(expect.arrayContaining(['pricingSinglePlan.familyBot', 'pricingSinglePlan.familyEmail']));
    expect(before.single.singlePlanFeatureKeys()).not.toContain('pricingSinglePlan.bots');
    const after = await load({ ...ON, memberBots: 'on', memberEmails: 'on' });
    expect(after.single.singlePlanFeatureKeys()).toEqual(expect.arrayContaining(['pricingSinglePlan.bots', 'pricingSinglePlan.emails']));
  });
});

describe('family email address under one plan', () => {
  it('is open to every family in one-plan mode and stays Family+ otherwise', async () => {
    expect((await load(ON)).plans.FAMILY_EMAIL_MIN_PLAN_LEVEL).toBe(0);
    expect((await load({})).plans.FAMILY_EMAIL_MIN_PLAN_LEVEL).toBe(2);
  });
});
