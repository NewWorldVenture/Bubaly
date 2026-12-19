// Buying and releasing a real number for a member's bot: the ways it can go
// wrong are the ways that cost the owner money every month, so each one is
// pinned here with the Twilio helper mocked and the tables real (in memory).
//
//   * a purchase whose answer never came back is found again and KEPT, not
//     bought a second time, also on the parent's next click;
//   * a purchase that cannot be saved is given back;
//   * a release takes the number off the bot only once Twilio confirms it, and
//     never gives back a number Bubaly did not buy for that member;
//   * only a parent or adult of the member's own family can do either.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, withFaults } from './helpers/in-memory-supabase';

const mocks = vi.hoisted(() => ({
  configured: vi.fn(), search: vi.fn(), buy: vi.fn(), findOwned: vi.fn(), release: vi.fn(),
  requireUserContext: vi.fn(), revalidatePath: vi.fn(), db: null as unknown,
}));
vi.mock('@/lib/guardian/twilio', () => ({
  isTwilioConfigured: mocks.configured,
  searchAvailableNumber: mocks.search,
  provisionNumber: mocks.buy,
  findOwnedNumberSid: mocks.findOwned,
  releaseNumber: mocks.release,
}));
vi.mock('@/lib/supabase/auth', () => ({ requireUserContext: mocks.requireUserContext }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => mocks.db, createServiceClient: () => mocks.db }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));

const { provisionMemberBotNumber, releaseMemberBotNumber } = await import('@/lib/guardian/bot-number');
const { getBotNumberAction, releaseBotNumberAction, assignGuardianPhoneAction } = await import('@/app/(app)/guardian/actions');

const FAMILY = 'f0000000-0000-4000-8000-0000000000f1';
const OTHER_FAMILY = 'f0000000-0000-4000-8000-0000000000f2';
const MEMBER = 'c0ffee00-0000-4000-8000-000000000001';
const SIBLING = 'c0ffee00-0000-4000-8000-000000000002';
const STRANGER = 'c0ffee00-0000-4000-8000-000000000009';
const CANDIDATE = '+12025550123';
const SECOND = '+12025550124';
const SID = `PN${'b'.repeat(32)}`;
const writeFailure = { code: '08006', message: 'synthetic write failure' };

type Db = ReturnType<typeof createInMemorySupabase>;
let db: Db;

const profileOf = (memberId: string) => db.table('guardian_member_profiles').find((p) => p.member_id === memberId);
const journal = () => db.table('guardian_audit_log').filter((r) => r.entity_type === 'guardian_bot_number')
  .map((r) => [r.action, (r.detail as { phone_number: string }).phone_number]);
const buy = (areaCode?: string, client: unknown = db) => provisionMemberBotNumber(client as never, FAMILY, MEMBER, areaCode);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubEnv('GUARDIAN_BOT_NUMBER_PURCHASES', 'on');
  vi.stubEnv('TWILIO_PHONE_NUMBER', '+12025550100');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://bot.example');
  db = createInMemorySupabase({ uniques: { guardian_member_profiles: [['family_id', 'member_id'], ['guardian_phone']] } });
  mocks.db = db;
  db.seed('family_members', [
    { id: MEMBER, family_id: FAMILY, role: 'teen', is_active: true },
    { id: SIBLING, family_id: FAMILY, role: 'child', is_active: true },
    { id: STRANGER, family_id: OTHER_FAMILY, role: 'child', is_active: true },
  ]);
  db.seed('guardian_member_profiles', [{ id: 'p1', family_id: FAMILY, member_id: MEMBER, guardian_phone: null }]);
  mocks.configured.mockReturnValue(true);
  mocks.search.mockResolvedValueOnce(CANDIDATE).mockResolvedValue(SECOND);
  mocks.buy.mockImplementation(async ({ phoneNumber }: { phoneNumber: string }) => ({ phoneNumber, sid: SID }));
  mocks.findOwned.mockResolvedValue(null);
  mocks.release.mockResolvedValue(true);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('a purchase whose answer was lost', () => {
  it('is found at Twilio and kept, not bought twice', async () => {
    mocks.buy.mockRejectedValueOnce(new DOMException('synthetic provider timeout', 'TimeoutError'));
    mocks.findOwned.mockResolvedValue(SID); // Twilio did create it before the deadline

    expect(await buy()).toEqual({ ok: true, phoneNumber: CANDIDATE });
    expect(mocks.buy).toHaveBeenCalledOnce();
    expect(mocks.findOwned).toHaveBeenCalledWith(CANDIDATE);
    expect(mocks.release).not.toHaveBeenCalled();
    expect(profileOf(MEMBER)?.guardian_phone).toBe(CANDIDATE);
  });

  it('is settled on the next click before anything else is bought, when even the check failed', async () => {
    mocks.buy.mockRejectedValueOnce(new DOMException('synthetic provider timeout', 'TimeoutError'));
    mocks.findOwned.mockRejectedValueOnce(new Error('synthetic network failure'));
    expect(await buy()).toEqual({ ok: false, reason: 'provider_error' });
    expect(profileOf(MEMBER)?.guardian_phone).toBeNull();
    expect(journal()).toEqual([['bot_number.buying', CANDIDATE]]);

    // The parent clicks again. The first purchase did go through.
    mocks.findOwned.mockResolvedValue(SID);
    expect(await buy()).toEqual({ ok: true, phoneNumber: CANDIDATE });
    expect(mocks.search).toHaveBeenCalledOnce();
    expect(mocks.buy).toHaveBeenCalledOnce();
    expect(profileOf(MEMBER)?.guardian_phone).toBe(CANDIDATE);
  });

  it('buys a fresh number on the next click when the lost one was never created', async () => {
    mocks.buy.mockRejectedValueOnce(new Error('Twilio 400: synthetic refusal'));
    expect(await buy()).toEqual({ ok: false, reason: 'provider_error' });
    expect(journal()).toEqual([['bot_number.buying', CANDIDATE], ['bot_number.not_kept', CANDIDATE]]);

    expect(await buy()).toEqual({ ok: true, phoneNumber: SECOND });
    expect(mocks.buy).toHaveBeenCalledTimes(2);
  });

  it('buys nothing when the purchase cannot first be written down', async () => {
    const faulty = withFaults(db, (table, calls) => (table === 'guardian_audit_log' && calls.some((c) => c.method === 'insert') ? writeFailure : null));
    expect(await buy(undefined, faulty)).toEqual({ ok: false, reason: 'save_failed' });
    expect(mocks.buy).not.toHaveBeenCalled();
  });
});

describe('a purchase that cannot be saved', () => {
  it('is given back to Twilio, and the member keeps no number', async () => {
    const faulty = withFaults(db, (table, calls) => (table === 'guardian_member_profiles' && calls.some((c) => c.method === 'update') ? writeFailure : null));
    expect(await buy(undefined, faulty)).toEqual({ ok: false, reason: 'save_failed' });
    expect(mocks.release).toHaveBeenCalledWith(SID);
    expect(profileOf(MEMBER)?.guardian_phone).toBeNull();
    expect(journal()).toEqual([['bot_number.buying', CANDIDATE], ['bot_number.not_kept', CANDIDATE]]);
  });

  it('keeps the number a simultaneous click saved, and releases only its own', async () => {
    mocks.buy.mockImplementationOnce(async ({ phoneNumber }: { phoneNumber: string }) => {
      profileOf(MEMBER)!.guardian_phone = SECOND; // the other parent's click landed first
      return { phoneNumber, sid: SID };
    });
    expect(await buy()).toEqual({ ok: false, reason: 'already_has_number' });
    expect(profileOf(MEMBER)?.guardian_phone).toBe(SECOND);
    expect(mocks.release).toHaveBeenCalledWith(SID);
  });

  it('creates the profile for a member who has none yet', async () => {
    db.replace('guardian_member_profiles', []);
    expect(await buy()).toEqual({ ok: true, phoneNumber: CANDIDATE });
    expect(profileOf(MEMBER)).toMatchObject({ family_id: FAMILY, guardian_phone: CANDIDATE });
  });
});

describe('releasing a bot number', () => {
  beforeEach(async () => {
    expect(await buy()).toEqual({ ok: true, phoneNumber: CANDIDATE });
    mocks.findOwned.mockResolvedValue(SID);
  });

  it('takes the number off the bot once Twilio confirms it is gone', async () => {
    expect(await releaseMemberBotNumber(db as never, FAMILY, MEMBER)).toEqual({ ok: true, phoneNumber: CANDIDATE });
    expect(mocks.release).toHaveBeenCalledWith(SID);
    expect(profileOf(MEMBER)?.guardian_phone).toBeNull();
  });

  it('keeps the number on the bot when Twilio does not confirm', async () => {
    mocks.release.mockResolvedValue(false);
    expect(await releaseMemberBotNumber(db as never, FAMILY, MEMBER)).toEqual({ ok: false, reason: 'provider_error' });
    expect(profileOf(MEMBER)?.guardian_phone).toBe(CANDIDATE);

    mocks.release.mockRejectedValue(new Error('synthetic network failure'));
    expect(await releaseMemberBotNumber(db as never, FAMILY, MEMBER)).toEqual({ ok: false, reason: 'provider_error' });
    expect(profileOf(MEMBER)?.guardian_phone).toBe(CANDIDATE);
  });

  it('never gives back a number typed in by hand, even one this account owns', async () => {
    db.seed('guardian_member_profiles', [{ id: 'p2', family_id: FAMILY, member_id: SIBLING, guardian_phone: '+12025550177' }]);
    expect(await releaseMemberBotNumber(db as never, FAMILY, SIBLING)).toEqual({ ok: false, reason: 'not_bought_by_bubaly' });
    profileOf(SIBLING)!.guardian_phone = '+12025550100'; // the account's main number
    expect(await releaseMemberBotNumber(db as never, FAMILY, SIBLING)).toEqual({ ok: false, reason: 'not_bought_by_bubaly' });
    expect(mocks.release).not.toHaveBeenCalled();
    expect(profileOf(SIBLING)?.guardian_phone).toBe('+12025550100');
  });
});

describe('the actions', () => {
  type Role = 'parent' | 'adult' | 'teen' | 'child' | 'caregiver' | 'guest';
  const signInAs = (role: Role) => mocks.requireUserContext.mockResolvedValue({
    user: { id: 'u0000000-0000-4000-8000-000000000001' },
    active: { familyId: FAMILY, role, member: { id: SIBLING, family_id: FAMILY } },
  });

  it.each<Role>(['teen', 'child', 'caregiver', 'guest'])('refuse a %s and touch nothing', async (role) => {
    signInAs(role);
    const forbidden = { ok: false, error: 'actions.onlyAParentOrGuardian' };
    expect(await getBotNumberAction({ memberId: MEMBER })).toEqual(forbidden);
    expect(await releaseBotNumberAction({ memberId: MEMBER })).toEqual(forbidden);
    expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.buy).not.toHaveBeenCalled();
    expect(mocks.release).not.toHaveBeenCalled();
    expect(profileOf(MEMBER)?.guardian_phone).toBeNull();
  });

  it('refuse a member of another family', async () => {
    signInAs('parent');
    expect(await getBotNumberAction({ memberId: STRANGER })).toEqual({ ok: false, error: 'actions.familyMemberNotFound' });
    expect(mocks.buy).not.toHaveBeenCalled();
  });

  it('let a parent buy and release, audited', async () => {
    signInAs('parent');
    expect(await getBotNumberAction({ memberId: MEMBER, areaCode: ' 202 ' })).toEqual({ ok: true, data: { phone: CANDIDATE } });
    expect(mocks.search).toHaveBeenCalledWith('202');
    mocks.findOwned.mockResolvedValue(SID);
    expect(await releaseBotNumberAction({ memberId: MEMBER })).toEqual({ ok: true, data: { phone: CANDIDATE } });
    expect(db.table('guardian_audit_log').filter((r) => r.actor === 'parent').map((r) => r.action))
      .toEqual(['profile.bot_number_bought', 'profile.bot_number_released']);
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/guardian/settings');
  });

  it('will not let a bought number be typed over or cleared, which would leave it billing', async () => {
    signInAs('parent');
    expect(await getBotNumberAction({ memberId: MEMBER })).toEqual({ ok: true, data: { phone: CANDIDATE } });
    const releaseFirst = { ok: false, error: 'guardianBotNumber.releaseFirst' };
    expect(await assignGuardianPhoneAction({ member_id: MEMBER, phone: '(202) 555-0188' })).toEqual(releaseFirst);
    expect(await assignGuardianPhoneAction({ member_id: MEMBER, phone: '' })).toEqual(releaseFirst);
    expect(profileOf(MEMBER)?.guardian_phone).toBe(CANDIDATE);
    // A typed number on another member is still the parent's to change.
    db.seed('guardian_member_profiles', [{ id: 'p2', family_id: FAMILY, member_id: SIBLING, guardian_phone: '+12025550177' }]);
    expect(await assignGuardianPhoneAction({ member_id: SIBLING, phone: '' })).toMatchObject({ ok: true });
  });

  it('say so when purchases are off, and buy nothing', async () => {
    vi.stubEnv('GUARDIAN_BOT_NUMBER_PURCHASES', '');
    signInAs('adult');
    expect(await getBotNumberAction({ memberId: MEMBER })).toEqual({ ok: false, error: 'guardianBotNumber.demoOnly' });
    expect(mocks.search).not.toHaveBeenCalled();
  });
});
