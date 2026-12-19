// A family that signs up through a friend's link gets the guest pass the
// friend's family is giving away — when the admin has switched the program on.
// The capture runs against the in-memory Supabase with a fake
// `redeem_guest_pass` standing in for the database function (its own rules are
// checked against real Postgres separately), so these cases pin the wiring:
// the settings reach the function, a switched-off or missing setting never
// calls it, a failure never breaks onboarding, and a household cannot refer
// itself through a second family.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { REFERRAL_COOKIE } from '@/lib/referrals/core';

const REFERRER = '11111111-1111-4111-8111-111111111111';
const REFERRED = '22222222-2222-4222-8222-222222222222';
const PARENT = '44444444-4444-4444-8444-444444444444';
const NEWCOMER = '55555555-5555-4555-8555-555555555555';

const store = new Map<string, string>();
const jar = {
  get: (name: string) => (store.has(name) ? { name, value: store.get(name)! } : undefined),
  set: (name: string, value: string) => { store.set(name, value); },
  delete: (name: string) => { store.delete(name); },
};
vi.mock('next/headers', () => ({ cookies: async () => jar, headers: async () => new Headers() }));

type RpcCall = Record<string, unknown>;
const rpcCalls: RpcCall[] = [];
let rpcBehaviour: 'grant' | 'throw' | 'garbage' = 'grant';

const db = createInMemorySupabase({
  uniques: { referrals: [['referred_family_id']], referral_codes: [['family_id'], ['code']] },
  defaults: {
    referrals: { status: 'signed_up', source: null, referred_family_id: null, referred_email: null, referrer_reward_cents: 0, referred_reward_cents: 0, converted_at: null, rewarded_at: null, metadata: {} },
  },
  rpc: {
    redeem_guest_pass: (args) => {
      rpcCalls.push(args);
      if (rpcBehaviour === 'throw') throw new Error('connection reset');
      if (rpcBehaviour === 'garbage') return { ok: 'yes please' };
      return { ok: true, trial_ends_at: '2026-12-31T00:00:00+00:00', passes_left: Number(args.p_passes_per_family) - 1 };
    },
  },
});
const client = db as unknown as SupabaseClient<Database>;
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: () => client,
  createServer: async () => client,
}));

const { captureSignupReferral } = await import('@/lib/referrals/signup');
const { applyReferralCode } = await import('@/lib/referrals/server');
const { grantGuestPass } = await import('@/lib/referrals/guest-passes');

beforeAll(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterAll(() => { vi.restoreAllMocks(); });

beforeEach(() => {
  db.reset();
  store.clear();
  rpcCalls.length = 0;
  rpcBehaviour = 'grant';
  db.seed('referral_codes', [{ family_id: REFERRER, code: 'SMITH-7K4Q', created_by: null }]);
});

function switchGuestPassesOn(value: Record<string, unknown> = { enabled: true, passesPerFamily: 2, trialDays: 3 }) {
  db.seed('marketing_settings', [{ key: 'guest_passes', value }]);
}

describe('captureSignupReferral and the guest pass', () => {
  it('asks the database for a pass with the configured count, days and the signing-up account', async () => {
    switchGuestPassesOn();
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    const out = await captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: 'new@example.com', redeemedBy: NEWCOMER });
    expect(out).toEqual({ outcome: 'applied', code: 'SMITH-7K4Q' });
    expect(rpcCalls).toEqual([{
      p_referred_family_id: REFERRED,
      p_redeemed_by: NEWCOMER,
      p_passes_per_family: 2,
      p_trial_days: 3,
    }]);
    // The referral the pass hangs off was written first.
    expect(db.table('referrals')).toHaveLength(1);
  });

  it('passes a null account when none is known', async () => {
    switchGuestPassesOn();
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    await captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: null });
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].p_redeemed_by).toBeNull();
  });

  it('tries again on a replayed finalization (the database answers a repeat as already used)', async () => {
    switchGuestPassesOn();
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    await captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: null, redeemedBy: NEWCOMER });
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    const again = await captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: null, redeemedBy: NEWCOMER });
    expect(again).toEqual({ outcome: 'already_referred', code: 'SMITH-7K4Q' });
    expect(rpcCalls).toHaveLength(2);
  });

  it('does not call the database when the setting row is missing (defaults are off)', async () => {
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    const out = await captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: null, redeemedBy: NEWCOMER });
    expect(out).toEqual({ outcome: 'applied', code: 'SMITH-7K4Q' });
    expect(rpcCalls).toHaveLength(0);
  });

  it('does not call the database when the setting is saved but switched off, or malformed', async () => {
    switchGuestPassesOn({ enabled: false, passesPerFamily: 5, trialDays: 3 });
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    await captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: null, redeemedBy: NEWCOMER });
    expect(rpcCalls).toHaveLength(0);

    db.reset();
    db.seed('referral_codes', [{ family_id: REFERRER, code: 'SMITH-7K4Q', created_by: null }]);
    switchGuestPassesOn({ enabled: 'true' } as Record<string, unknown>);
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    await captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: null, redeemedBy: NEWCOMER });
    expect(rpcCalls).toHaveLength(0);
  });

  it('sends the default 3 passes and 3 days when only "enabled" is saved', async () => {
    switchGuestPassesOn({ enabled: true });
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    await captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: null, redeemedBy: NEWCOMER });
    expect(rpcCalls[0]).toMatchObject({ p_passes_per_family: 3, p_trial_days: 3 });
  });

  it('never throws out of the capture when the database call fails', async () => {
    switchGuestPassesOn();
    rpcBehaviour = 'throw';
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    await expect(captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: null, redeemedBy: NEWCOMER }))
      .resolves.toEqual({ outcome: 'applied', code: 'SMITH-7K4Q' });
    expect(rpcCalls).toHaveLength(1);
    expect(db.table('referrals')).toHaveLength(1);
  });

  it('never throws when the service client itself blows up', async () => {
    switchGuestPassesOn();
    const original = client.rpc;
    (client as unknown as { rpc: unknown }).rpc = () => { throw new Error('boom'); };
    try {
      store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
      await expect(captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: null, redeemedBy: NEWCOMER }))
        .resolves.toEqual({ outcome: 'applied', code: 'SMITH-7K4Q' });
    } finally {
      (client as unknown as { rpc: unknown }).rpc = original;
    }
  });

  it('grantGuestPass reads a failed call or an unreadable answer as failed, never as a grant', async () => {
    switchGuestPassesOn();
    rpcBehaviour = 'throw';
    expect(await grantGuestPass({ referredFamilyId: REFERRED, redeemedBy: NEWCOMER })).toEqual({ ok: false, reason: 'failed' });
    rpcBehaviour = 'garbage';
    expect(await grantGuestPass({ referredFamilyId: REFERRED, redeemedBy: NEWCOMER })).toEqual({ ok: false, reason: 'failed' });
    rpcBehaviour = 'grant';
    expect(await grantGuestPass({ referredFamilyId: REFERRED, redeemedBy: NEWCOMER }))
      .toEqual({ ok: true, trialEndsAt: '2026-12-31T00:00:00+00:00', passesLeft: 1 });
  });

  it('grants nothing when the code is not applied (own family)', async () => {
    switchGuestPassesOn();
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    const out = await captureSignupReferral({ referredFamilyId: REFERRER, referredEmail: null, redeemedBy: PARENT });
    expect(out).toMatchObject({ outcome: 'rejected' });
    expect(rpcCalls).toHaveLength(0);
  });
});

describe('applyReferralCode refuses a household referring itself through a second family', () => {
  it('refuses a code from a family that shares a member with the new family', async () => {
    db.seed('family_members', [
      { family_id: REFERRER, user_id: PARENT, is_active: true },
      { family_id: REFERRED, user_id: PARENT, is_active: true },
      { family_id: REFERRED, user_id: NEWCOMER, is_active: true },
    ]);
    const result = await applyReferralCode({ rawCode: 'SMITH-7K4Q', referredFamilyId: REFERRED, referredEmail: null, source: 'signup_link' });
    expect(result).toMatchObject({ ok: false, code: 'own_code' });
    expect(db.table('referrals')).toHaveLength(0);
  });

  it('refuses a former member of the sharing family too', async () => {
    db.seed('family_members', [
      { family_id: REFERRER, user_id: PARENT, is_active: false },
      { family_id: REFERRED, user_id: PARENT, is_active: true },
    ]);
    const result = await applyReferralCode({ rawCode: 'SMITH-7K4Q', referredFamilyId: REFERRED, referredEmail: null });
    expect(result).toMatchObject({ ok: false, code: 'own_code' });
  });

  it('and so the signup capture grants no pass for it', async () => {
    switchGuestPassesOn();
    db.seed('family_members', [
      { family_id: REFERRER, user_id: PARENT, is_active: true },
      { family_id: REFERRED, user_id: PARENT, is_active: true },
    ]);
    store.set(REFERRAL_COOKIE, 'SMITH-7K4Q');
    const out = await captureSignupReferral({ referredFamilyId: REFERRED, referredEmail: null, redeemedBy: PARENT });
    expect(out).toMatchObject({ outcome: 'rejected' });
    expect(rpcCalls).toHaveLength(0);
  });

  it('applies the code when the two families share nobody', async () => {
    db.seed('family_members', [
      { family_id: REFERRER, user_id: PARENT, is_active: true },
      { family_id: REFERRED, user_id: NEWCOMER, is_active: true },
      // A member with no account (a young child) is not a shared member.
      { family_id: REFERRER, user_id: null, is_active: true },
      { family_id: REFERRED, user_id: null, is_active: true },
    ]);
    const result = await applyReferralCode({ rawCode: 'SMITH-7K4Q', referredFamilyId: REFERRED, referredEmail: null });
    expect(result).toEqual({ ok: true });
  });
});
