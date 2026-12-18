// A text to a family member's own bot number alerts only the right person.
//
// The SMS lane wrote ONE family-wide notification for every text, so a child
// saw every text to their number, unknown senders and scams included. It now
// routes a text by the rules a call follows (handoff.ts, message-screen.ts,
// sms-routing.ts): an adult is told of their own texts; a child never sees an
// unknown sender (kept, parents told); a teen's school or doctor's text goes to
// a parent; a scam to a minor is stopped and reported to the parents; a known
// sender with "reach me directly" on reaches the member. Who is told is frozen
// in the text's receipt (version 2), so a retry and the recovery job write and
// verify exactly the same rows, and a receipt already decided before this
// change (version 1) completes with its one family-wide notice, as it would
// have.
//
// Fictional people, numbers and ids only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { createInMemorySupabase, withFaults, type FaultCall, type InMemorySupabase, type Row } from './helpers/in-memory-supabase';

const seam = vi.hoisted(() => ({ service: vi.fn(), pipeline: vi.fn(), scam: vi.fn(), classify: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: seam.service }));
vi.mock('@/lib/guardian/pipeline', () => ({ runDecisionPipeline: seam.pipeline }));
vi.mock('@/lib/guardian/scam-ai', () => ({ detectScamWithAI: seam.scam }));
vi.mock('@/lib/guardian/message-classify-ai', () => ({ classifyInboundMessageWithAI: seam.classify }));

const FAMILY = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';
const PARENT_1 = '22222222-2222-4222-8222-2222222222a1';
const PARENT_2 = '22222222-2222-4222-8222-2222222222a2';
const PROFILE = '33333333-3333-4333-8333-333333333333';
const CONTACT = '44444444-4444-4444-8444-444444444444';
const U_MEMBER = '55555555-5555-4555-8555-555555555501';
const U_PARENT_1 = '55555555-5555-4555-8555-5555555555a1';
const U_PARENT_2 = '55555555-5555-4555-8555-5555555555a2';
const GUARDIAN = '+15555550100';
const SENDER = '+15555550199';
const SHOWN = '(555) 555-0199';
const sid = (n: number) => `SM${n.toString(16).padStart(32, '0')}`;

let db: InMemorySupabase;
let client: SupabaseClient<Database>;

const routine = (overrides: Record<string, unknown> = {}) => ({
  contactId: null, contactName: null, trustLevel: 'unknown', routingMode: 'voicemail_first', spamScore: 0, scamDetected: false, scamType: null,
  ruleId: null, reason: 'No rules matched', shouldEscalate: false, emergencyKeywords: false, memberProfile: null, ...overrides,
});
const classified = (overrides: Record<string, unknown> = {}) => ({
  action: 'voicemail', urgency: 'low', risk: 'safe', intent: 'other', needsParent: false, summary: 'A synthetic message.', ...overrides,
});

function household(role: 'adult' | 'teen' | 'child', profile: Record<string, unknown> = {}, memberLogin: string | null = U_MEMBER) {
  db.seed('families', [{ id: FAMILY, name: 'Fixture', timezone: 'UTC' }]);
  db.seed('family_members', [
    { id: MEMBER, family_id: FAMILY, user_id: memberLogin, display_name: 'Sam', is_active: true, role },
    { id: PARENT_2, family_id: FAMILY, user_id: U_PARENT_2, display_name: 'Parent Two', is_active: true, role: 'parent' },
    { id: PARENT_1, family_id: FAMILY, user_id: U_PARENT_1, display_name: 'Parent One', is_active: true, role: 'parent' },
  ]);
  db.seed('guardian_member_profiles', [{
    id: PROFILE, family_id: FAMILY, member_id: MEMBER, guardian_phone: GUARDIAN, is_active: true,
    known_contacts_reach_directly: true, teen_unknown_callers_may_connect: false, ...profile,
  }]);
}

async function sms(n: number, body = 'Synthetic hello there', from = SENDER) {
  const { receiveGuardianSms } = await import('@/lib/guardian/sms-processing');
  return receiveGuardianSms(client, { smsSid: sid(n), from, to: GUARDIAN, body });
}
const notices = () => db.table('notifications').filter(row => row.related_type === 'guardian_communications');
const toUser = (user: string | null) => notices().filter(row => row.user_id === user);
const receiptOf = (n: number) => db.table('ai_tool_calls').find(row => (row.inputs as Row).smsSid === sid(n));
const outputs = (n: number) => receiptOf(n)?.outputs as Row & { version: number; phase: string; routing?: Row };
const commOf = (n: number) => db.table('guardian_communications').find(row => row.twilio_sms_sid === sid(n));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('live transport is prohibited in this fixture'); }));
  db = createInMemorySupabase({
    uniques: { guardian_callback_events: [['event_id']], notifications: [['id']], ai_tool_calls: [['id']], guardian_communications: [['twilio_sms_sid']], app_settings: [['key']] },
    defaults: { guardian_callback_events: { status: 'processing', processed_at: null, error: null } },
  });
  client = db as unknown as SupabaseClient<Database>;
  seam.service.mockImplementation(() => client);
  seam.pipeline.mockReset(); seam.scam.mockReset(); seam.classify.mockReset();
  seam.pipeline.mockResolvedValue(routine());
  seam.scam.mockResolvedValue({ isScam: false, scamType: null, confidence: 0 });
  seam.classify.mockResolvedValue(null);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('a text to an adult', () => {
  it('is told to the adult alone, and asks no classifier', async () => {
    household('adult');
    expect(await sms(1, 'This is the plumber, can I come at 3?')).toBe('completed');
    expect(notices()).toEqual([expect.objectContaining({
      family_id: FAMILY, user_id: U_MEMBER, title: `💬 Text from ${SHOWN}`, body: 'This is the plumber, can I come at 3?',
    })]);
    expect(seam.classify).not.toHaveBeenCalled();
    expect(outputs(1)).toMatchObject({ version: 2, phase: 'completed', routing: { stage: 'adult', handoff: 'take_message:screened' } });
  });

  it('with no login is told to the family as before, since nobody can be told personally', async () => {
    household('adult', {}, null);
    expect(await sms(2)).toBe('completed');
    expect(notices()).toEqual([expect.objectContaining({ user_id: null, title: `💬 Text from ${SHOWN}` })]);
  });
});

describe('a text to a child', () => {
  it('from an unknown sender is kept from the child and told to both parents', async () => {
    household('child');
    expect(await sms(3, 'hey whats up')).toBe('completed');
    expect(toUser(U_MEMBER)).toEqual([]);
    expect(toUser(null), 'never the family-wide row, which the child would see').toEqual([]);
    expect(notices().map(row => row.user_id).sort()).toEqual([U_PARENT_1, U_PARENT_2].sort());
    for (const row of notices()) expect(row).toMatchObject({ title: `💬 Text from ${SHOWN}`, body: 'For Sam: hey whats up' });
    expect(commOf(3)).toMatchObject({ status: 'received', body: 'hey whats up' });
    expect(outputs(3)).toMatchObject({ version: 2, phase: 'completed', routing: { handoff: 'take_message:unknown_caller_for_child' } });
  });

  it('from an unknown sender is kept from the child even when the classifier says to put it through', async () => {
    household('child');
    seam.classify.mockResolvedValue(classified({ action: 'transfer', intent: 'personal' }));
    expect(await sms(4)).toBe('completed');
    expect(toUser(U_MEMBER)).toEqual([]);
    expect(notices()).toHaveLength(2);
  });
});

describe('a text to a teen', () => {
  it('about school goes to one parent, not the teen', async () => {
    household('teen');
    seam.classify.mockResolvedValue(classified({ action: 'transfer', urgency: 'medium', intent: 'school', summary: 'Early dismissal tomorrow.' }));
    expect(await sms(5, 'Pickup is at noon tomorrow for early dismissal.')).toBe('completed');
    expect(seam.classify).toHaveBeenCalledOnce();
    // The first parent in the frozen, stable order.
    expect(notices()).toEqual([expect.objectContaining({ user_id: U_PARENT_1, body: 'For Sam: Pickup is at noon tomorrow for early dismissal.' })]);
    expect(outputs(5)).toMatchObject({ routing: { handoff: 'connect_parent:parent_matter', classification: { intent: 'school' } } });
  });

  it('that is a scam is stopped, recorded as blocked, and reported to the parents, not the teen', async () => {
    household('teen');
    seam.scam.mockResolvedValue({ isScam: true, scamType: 'prize_scam', confidence: 92 });
    expect(await sms(6, 'You won a prize, send a gift card code to claim it')).toBe('completed');
    expect(commOf(6)).toMatchObject({ status: 'blocked', scam_detected: true, scam_confidence: 92 });
    expect(toUser(U_MEMBER)).toEqual([]);
    expect(notices().map(row => row.user_id).sort()).toEqual([U_PARENT_1, U_PARENT_2].sort());
    for (const row of notices()) expect(row.title).toBe(`🛑 Stopped a scam text from ${SHOWN}`);
  });

  it('from an unknown sender is kept from the teen unless a parent allowed unknown senders through', async () => {
    household('teen');
    expect(await sms(7)).toBe('completed');
    expect(toUser(U_MEMBER)).toEqual([]);
    expect(notices()).toHaveLength(2);

    db = createInMemorySupabase({
      uniques: { guardian_callback_events: [['event_id']], notifications: [['id']], ai_tool_calls: [['id']], guardian_communications: [['twilio_sms_sid']] },
      defaults: { guardian_callback_events: { status: 'processing', processed_at: null, error: null } },
    });
    client = db as unknown as SupabaseClient<Database>;
    household('teen', { teen_unknown_callers_may_connect: true });
    expect(await sms(8)).toBe('completed');
    expect(notices()).toEqual([expect.objectContaining({ user_id: U_MEMBER })]);
  });

  it('from a known sender reaches the teen when "known contacts reach me directly" is on, with no classifier call', async () => {
    household('teen');
    seam.pipeline.mockResolvedValue(routine({ trustLevel: 'known_contact', routingMode: 'ai_handle_first', contactId: CONTACT, contactName: 'Coach' }));
    expect(await sms(9, 'Practice moved to 5')).toBe('completed');
    expect(notices()).toEqual([expect.objectContaining({ user_id: U_MEMBER, title: '💬 Text from Coach', body: 'Practice moved to 5' })]);
    expect(seam.classify).not.toHaveBeenCalled();
  });

  it('asks no classifier past the inbound cap: the cap bounds that model call too', async () => {
    household('teen');
    const { GUARDIAN_INBOUND_SENDER_CAP } = await import('@/lib/guardian/inbound-caps');
    // One past the cap: this fixture dates only the seeded rows, not the text being processed.
    db.seed('guardian_communications', Array.from({ length: GUARDIAN_INBOUND_SENDER_CAP + 1 }, (_, i) => ({
      id: `aaaaaaaa-0000-4000-8000-${(1000 + i).toString(16).padStart(12, '0')}`, family_id: FAMILY, member_id: MEMBER, comm_type: 'sms_inbound',
      direction: 'inbound', from_number: SENDER, to_number: GUARDIAN, body: `message ${i}`, twilio_sms_sid: sid(1000 + i), status: 'received',
      started_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    })));
    expect(await sms(10)).toBe('completed');
    expect(seam.scam).not.toHaveBeenCalled();
    expect(seam.classify).not.toHaveBeenCalled();
  });
});

describe('retries and recovery', () => {
  it('completes a version 1 receipt decided before per-person routing exactly as before: one family-wide notice', async () => {
    household('child');
    const { captureGuardianSmsReceipt, saveGuardianSmsDecision, guardianSmsNotificationId } = await import('@/lib/guardian/sms-receipt');
    const input = { smsSid: sid(11), familyId: FAMILY, memberId: MEMBER, from: SENDER, to: GUARDIAN, body: 'Synthetic in-flight text' };
    const COMM = '66666666-6666-4666-8666-666666666666';
    db.seed('guardian_communications', [{
      id: COMM, family_id: FAMILY, member_id: MEMBER, comm_type: 'sms_inbound', direction: 'inbound', from_number: SENDER, to_number: GUARDIAN,
      body: input.body, twilio_sms_sid: input.smsSid, status: 'screening', contact_id: null, from_name: null, trust_level_at_time: null,
      routing_mode_used: null, routing_rule_id: null, ai_decision_reason: null, scam_detected: false, scam_type: null, scam_confidence: null,
    }]);
    const captured = await captureGuardianSmsReceipt(client, input, COMM);
    const decided = await saveGuardianSmsDecision(client, captured, {
      status: 'received', contact_id: null, from_name: null, trust_level_at_time: 'unknown', routing_mode_used: 'voicemail_first',
      routing_rule_id: null, ai_decision_reason: 'No rules matched', scam_detected: false, scam_type: null, scam_confidence: 0,
    });
    expect(decided).toMatchObject({ version: 1, routing: null, phase: 'decided' });

    // Twilio's redelivery finds the decided receipt and finishes it.
    expect(await sms(11, input.body)).toBe('completed');
    expect(seam.pipeline).not.toHaveBeenCalled();
    expect(notices()).toEqual([expect.objectContaining({
      id: guardianSmsNotificationId(decided.id), user_id: null, title: `💬 Text from ${SHOWN}`, body: input.body,
    })]);
    expect(outputs(11)).toMatchObject({ version: 1, phase: 'completed' });
    expect(outputs(11)).not.toHaveProperty('routing');
    // And again: nothing new.
    expect(await sms(11, input.body)).toBe('completed');
    expect(notices()).toHaveLength(1);
  });

  it('a version 2 receipt whose notices failed is completed by the recovery drain with the same rows, once, and is not picked up again', async () => {
    household('child');
    let failInsert = true;
    client = withFaults(db, (table: string, calls: FaultCall[]) => (table === 'notifications' && failInsert && calls.some(call => call.method === 'insert')
      ? { code: '57014', message: 'canceling statement due to statement timeout' } : null)) as unknown as SupabaseClient<Database>;
    seam.service.mockImplementation(() => client);
    expect(await sms(12, 'hey whats up')).toBe('unavailable');
    expect(outputs(12)).toMatchObject({ version: 2, phase: 'decided' });
    const routed = structuredClone(outputs(12).routing);
    expect(notices()).toEqual([]);

    // The family's roles change before recovery runs: the frozen routing still decides.
    db.replace('family_members', db.table('family_members').map(row => (row.id === MEMBER ? { ...row, role: 'adult' } : row)));

    failInsert = false;
    const { drainGuardianSmsReceipts } = await import('@/lib/guardian/sms-recovery');
    const drained = splittingNestedOr(client);
    expect(await drainGuardianSmsReceipts(drained)).toMatchObject({ examined: 1, completed: 1, unavailable: 0 });
    expect(outputs(12)).toMatchObject({ version: 2, phase: 'completed', routing: routed });
    expect(toUser(U_MEMBER)).toEqual([]);
    expect(notices().map(row => row.user_id).sort()).toEqual([U_PARENT_1, U_PARENT_2].sort());
    expect(seam.pipeline).toHaveBeenCalledOnce();

    const rows = notices().length;
    expect(await drainGuardianSmsReceipts(drained)).toMatchObject({ examined: 0, completed: 0, unavailable: 0 });
    const { resumeGuardianSms } = await import('@/lib/guardian/sms-processing');
    const { guardianSmsReceiptId } = await import('@/lib/guardian/sms-receipt');
    expect(await resumeGuardianSms(client, guardianSmsReceiptId(sid(12)))).toBe('completed');
    expect(notices()).toHaveLength(rows);
  });

  it('a failed read of who is in the family is a retry, never "no parents"', async () => {
    household('child');
    client = withFaults(db, (table: string, calls: FaultCall[]) => (table === 'family_members' && calls.some(call => call.method === 'select'
      && String(call.args[0]).includes('role')) ? { code: '57014', message: 'canceling statement due to statement timeout' } : null)) as unknown as SupabaseClient<Database>;
    seam.service.mockImplementation(() => client);
    expect(await sms(13)).toBe('unavailable');
    expect(notices()).toEqual([]);
    expect(outputs(13)).toMatchObject({ phase: 'captured' });
    expect(commOf(13)).toMatchObject({ status: 'screening' });
  });
});

/**
 * The receipt drain resumes from its cursor with `or(and(or(lower),or(upper)))`.
 * The in-memory fake refuses a nested or(); PostgREST ANDs two or() filters on
 * one query, so the same condition is handed to the fake as `.or(lower).or(upper)`.
 * (As in the-guardian-recovery-cron-run-over-two-households.test.ts.)
 */
function splittingNestedOr<T extends object>(target: T): T {
  const split = (expression: string): [string, string] | null => {
    if (!expression.startsWith('and(or(') || !expression.endsWith('))')) return null;
    const body = expression.slice(4, -1);
    let depth = 0;
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '(') depth += 1;
      if (body[i] === ')') depth -= 1;
      if (depth === 0 && body[i] === ',') return [body.slice(3, i - 1), body.slice(i + 4, -1)];
    }
    return null;
  };
  return new Proxy(target, {
    get(object, key, receiver) {
      if (key !== 'from') return Reflect.get(object, key, receiver);
      return (table: string) => {
        const builder = (object as unknown as InMemorySupabase).from(table);
        const proxy: object = new Proxy(builder, {
          get(inner, prop) {
            const value = Reflect.get(inner, prop);
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
              const parts = prop === 'or' && typeof args[0] === 'string' ? split(args[0]) : null;
              const result = parts ? (inner.or(parts[0]), inner.or(parts[1])) : Reflect.apply(value, inner, args);
              return result === inner ? proxy : result;
            };
          },
        });
        return proxy;
      };
    },
  });
}
