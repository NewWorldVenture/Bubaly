import { afterEach, describe, expect, it, vi } from 'vitest';

// Buyers in the EU/EEA and the UK ask to start the one plan inside their
// 14-day cancellation period before they pay (lib/billing/withdrawal-consent.ts).
async function load(singlePlan: boolean) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_BUBALY_SINGLE_PLAN', singlePlan ? 'on' : '');
  vi.stubEnv('NEXT_PUBLIC_BUBALY_PLAN_MONTHLY_CENTS', '1000');
  vi.stubEnv('NEXT_PUBLIC_BUBALY_PLAN_ANNUAL_CENTS', '9000');
  return import('@/lib/billing/withdrawal-consent');
}

afterEach(() => { vi.unstubAllEnvs(); });

describe('start-now consent for the one plan', () => {
  it('asks buyers in the EU/EEA and the UK, and no one else', async () => {
    const consent = await load(true);
    for (const country of ['DE', 'fr', 'GB', 'NO', 'IE']) expect(consent.buyerNeedsWithdrawalConsent(country)).toBe(true);
    for (const country of ['US', 'CA', 'CH', 'AU']) expect(consent.buyerNeedsWithdrawalConsent(country)).toBe(false);
  });

  it('asks when the edge sent no country', async () => {
    const consent = await load(true);
    expect(consent.buyerNeedsWithdrawalConsent(null)).toBe(true);
    expect(consent.buyerNeedsWithdrawalConsent('')).toBe(true);
  });

  it('asks no one while the one plan is switched off', async () => {
    const consent = await load(false);
    expect(consent.buyerNeedsWithdrawalConsent('DE')).toBe(false);
  });
});
