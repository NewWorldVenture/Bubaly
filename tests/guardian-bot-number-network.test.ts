// A real number for a member's bot, driven through the REAL Twilio helper with
// only `fetch` stubbed: what goes over the wire is what is asserted.
//
//   * no keys: nothing is sent at all, and the number stays as it was;
//   * keys but no GUARDIAN_BOT_NUMBER_PURCHASES=on: still nothing is bought;
//   * both: one search, one purchase, with the number's calls and texts pointed
//     at the Guardian inbound routes the webhooks verify against, and the
//     number saved on the member's profile where those routes look it up.
//
// lib/guardian/twilio.ts reads its keys when it is first imported, so each case
// sets the environment and imports the modules fresh.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase } from './helpers/in-memory-supabase';

const FAMILY = 'f0000000-0000-4000-8000-0000000000f1';
const MEMBER = 'c0ffee00-0000-4000-8000-000000000001';
const CANDIDATE = '+12025550123';
const SID = `PN${'a'.repeat(32)}`;
const ACCOUNT = `AC${'0'.repeat(32)}`;

type Call = { url: string; method: string; body: URLSearchParams };
let calls: Call[];
let db: ReturnType<typeof createInMemorySupabase>;

function stubTwilio() {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: new URLSearchParams(typeof init?.body === 'string' ? init.body : '') });
    if (url.includes('/AvailablePhoneNumbers/US/Local.json')) {
      return new Response(JSON.stringify({ available_phone_numbers: [{ phone_number: CANDIDATE }] }), { status: 200 });
    }
    if (url.endsWith('/IncomingPhoneNumbers.json') && method === 'POST') {
      return new Response(JSON.stringify({ sid: SID, phone_number: CANDIDATE }), { status: 201 });
    }
    return new Response('{}', { status: 404 });
  }));
}

async function load(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return import('@/lib/guardian/bot-number');
}

const KEYS = { TWILIO_ACCOUNT_SID: ACCOUNT, TWILIO_AUTH_TOKEN: 'synthetic-token', TWILIO_PHONE_NUMBER: '+12025550100' };
const profile = () => db.table('guardian_member_profiles').find((p) => p.member_id === MEMBER);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubEnv('TWILIO_ACCOUNT_SID', '');
  vi.stubEnv('TWILIO_AUTH_TOKEN', '');
  vi.stubEnv('TWILIO_PHONE_NUMBER', '');
  vi.stubEnv('GUARDIAN_BOT_NUMBER_PURCHASES', '');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://bot.example/');
  db = createInMemorySupabase({ uniques: { guardian_member_profiles: [['family_id', 'member_id'], ['guardian_phone']] } });
  db.seed('guardian_member_profiles', [{ id: 'p1', family_id: FAMILY, member_id: MEMBER, guardian_phone: null }]);
  stubTwilio();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a bot number with Twilio not set up', () => {
  it('is a demo number: nothing is sent to Twilio and nothing is written', async () => {
    const { provisionMemberBotNumber, botNumberPurchasesEnabled } = await load({ GUARDIAN_BOT_NUMBER_PURCHASES: 'on' });
    expect(botNumberPurchasesEnabled()).toBe(false);
    expect(await provisionMemberBotNumber(db as never, FAMILY, MEMBER)).toEqual({ ok: false, reason: 'demo' });
    expect(calls).toEqual([]);
    expect(profile()?.guardian_phone).toBeNull();
    expect(db.table('guardian_audit_log')).toEqual([]);
  });

  it('cannot release anything either', async () => {
    const { releaseMemberBotNumber } = await load({});
    expect(await releaseMemberBotNumber(db as never, FAMILY, MEMBER)).toEqual({ ok: false, reason: 'demo' });
    expect(calls).toEqual([]);
  });
});

describe('Twilio keys without the purchase switch', () => {
  it.each(['', 'off', 'true', 'ON ', 'yes'])('never buys with GUARDIAN_BOT_NUMBER_PURCHASES=%j', async (value) => {
    const { provisionMemberBotNumber, botNumberPurchasesEnabled } = await load({ ...KEYS, GUARDIAN_BOT_NUMBER_PURCHASES: value });
    expect(botNumberPurchasesEnabled()).toBe(false);
    expect(await provisionMemberBotNumber(db as never, FAMILY, MEMBER, '202')).toEqual({ ok: false, reason: 'demo' });
    expect(calls).toEqual([]);
    expect(profile()?.guardian_phone).toBeNull();
  });
});

describe('Twilio keys and purchases switched on', () => {
  it('buys one number, points it at Guardian, and saves it on the member', async () => {
    const { provisionMemberBotNumber, botNumberPurchasesEnabled } = await load({ ...KEYS, GUARDIAN_BOT_NUMBER_PURCHASES: 'on' });
    expect(botNumberPurchasesEnabled()).toBe(true);

    expect(await provisionMemberBotNumber(db as never, FAMILY, MEMBER, '202')).toEqual({ ok: true, phoneNumber: CANDIDATE });

    const search = calls.find((c) => c.url.includes('/AvailablePhoneNumbers/'));
    expect(new URL(search!.url).searchParams.get('AreaCode')).toBe('202');
    const purchases = calls.filter((c) => c.method === 'POST' && c.url.endsWith('/IncomingPhoneNumbers.json'));
    expect(purchases).toHaveLength(1);
    const body = purchases[0].body;
    expect(body.get('PhoneNumber')).toBe(CANDIDATE);
    // The exact routes the inbound webhooks verify signatures against.
    expect(body.get('VoiceUrl')).toBe('https://bot.example/api/guardian/inbound/voice');
    expect(body.get('SmsUrl')).toBe('https://bot.example/api/guardian/inbound/sms');
    expect(body.get('VoiceMethod')).toBe('POST');
    expect(body.get('SmsMethod')).toBe('POST');
    // No person's name in a label anyone with console access can read.
    expect(body.get('FriendlyName')).toBe(`Bubaly bot ${MEMBER.slice(0, 8)}`);

    expect(profile()?.guardian_phone).toBe(CANDIDATE);
    expect(db.table('guardian_audit_log').map((r) => r.action)).toEqual(['bot_number.buying', 'bot_number.bought']);
  });

  it('refuses a member who already has a number, without a request', async () => {
    profile()!.guardian_phone = '+12025550199';
    const { provisionMemberBotNumber } = await load({ ...KEYS, GUARDIAN_BOT_NUMBER_PURCHASES: 'on' });
    expect(await provisionMemberBotNumber(db as never, FAMILY, MEMBER)).toEqual({ ok: false, reason: 'already_has_number' });
    expect(calls).toEqual([]);
  });

  it('refuses an area code that is not one, without a request', async () => {
    const { provisionMemberBotNumber } = await load({ ...KEYS, GUARDIAN_BOT_NUMBER_PURCHASES: 'on' });
    expect(await provisionMemberBotNumber(db as never, FAMILY, MEMBER, '12')).toEqual({ ok: false, reason: 'invalid_area_code' });
    expect(calls).toEqual([]);
  });
});
