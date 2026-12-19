// The screening callback hands a teen's or child's parent matter to a parent,
// never puts an unknown caller through to a child, and never dials a member
// whose own phone forwarded the call to the bot (the caller would loop).
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase } from './helpers/in-memory-supabase';

const state = vi.hoisted(() => ({ db: null as unknown, decision: null as unknown }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => state.db }));
vi.mock('@/lib/server/twilio-ingress', () => ({ verifyTwilioRequest: () => ({ ok: true, via: 'signature' }), twilioRefusal: () => new Response('', { status: 403 }) }));
vi.mock('@/lib/guardian/ai-screen', () => ({
  screeningTurn: async () => ({ responseText: 'Connecting you now.', decision: state.decision }),
  summarizeScreening: async () => 'summary',
}));

const FAMILY = '00000000-0000-4000-8000-00000000d001';
const SESSION = '00000000-0000-4000-8000-00000000d0a1';
const COMM = '00000000-0000-4000-8000-00000000d0c1';
const BOT = '+12025550199';
const CHILD_PHONE = '+12025550102';
const PARENT_PHONE = '+12025550101';
const ADULT_PHONE = '+12025550103';

const decision = (over: Record<string, unknown> = {}) => ({
  action: 'transfer', risk: 'safe', urgency: 'medium', intent: 'personal', needsParent: false,
  summary: 'They want to talk.', callerName: 'Caller', shouldNotifyParents: false, ...over,
});

function seed(member: 'm-child' | 'm-adult', trust: string | null = null) {
  const db = createInMemorySupabase({ uniques: { guardian_callback_events: [['event_id']] } });
  db.seed('families', [{ id: FAMILY, name: 'Fixture' }]);
  db.seed('family_members', [
    { id: 'm-parent', family_id: FAMILY, display_name: 'Parent', role: 'parent', phone: PARENT_PHONE, is_active: true },
    { id: 'm-child', family_id: FAMILY, display_name: 'Kid', role: 'child', phone: CHILD_PHONE, is_active: true },
    { id: 'm-adult', family_id: FAMILY, display_name: 'Adult', role: 'adult', phone: ADULT_PHONE, is_active: true },
  ]);
  db.seed('guardian_member_profiles', [{ id: 'p-1', family_id: FAMILY, member_id: member, guardian_phone: BOT, is_active: true }]);
  db.seed('guardian_communications', [{ id: COMM, family_id: FAMILY, member_id: member, status: 'screening', trust_level_at_time: trust }]);
  db.seed('guardian_screening_sessions', [{ id: SESSION, family_id: FAMILY, communication_id: COMM, twilio_call_sid: 'CA0001', caller_number: '+12025550177', turn: 0, status: 'active', messages: [] }]);
  state.db = db;
}

async function screen(extra: Record<string, string> = {}) {
  const { POST } = await import('@/app/api/guardian/screen/route');
  const body = new URLSearchParams({ CallSid: 'CA00000000000000000000000000000002', SpeechResult: 'Hello there.', From: '+12025550177', To: BOT, ...extra });
  const response = await POST(new NextRequest(`https://app.example.test/api/guardian/screen?sessionId=${SESSION}&turn=1`, {
    method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' },
  }));
  return response.text();
}

beforeEach(() => { state.decision = decision(); });

describe('a screened call for a child', () => {
  it('a doctor\'s office goes to a parent, with the Chief of Staff\'s note', async () => {
    seed('m-child');
    state.decision = decision({ intent: 'medical', summary: 'They need to confirm a checkup.', callerName: 'Pediatrics office' });
    const xml = await screen();
    expect(xml).toContain(`<Dial callerId="${BOT}">${PARENT_PHONE}</Dial>`);
    expect(xml).not.toContain(CHILD_PHONE);
    const [session] = (state.db as { table: (t: string) => Array<Record<string, unknown>> }).table('guardian_screening_sessions');
    expect(session).toMatchObject({ final_action: 'transfer' });
  });

  it('an unknown caller asking for the child leaves a message instead of being put through', async () => {
    seed('m-child');
    const xml = await screen();
    expect(xml).not.toContain('<Dial');
    expect(xml).toContain('<Record');
    expect(xml).not.toContain('Connecting you now.');
  });

  it('a caller the family knows is still put through to the child', async () => {
    seed('m-child', 'close_family');
    expect(await screen()).toContain(`${CHILD_PHONE}</Dial>`);
  });
});

describe('a screened call for an adult whose phone forwards to the bot', () => {
  it('rings the adult when the call did not come from their phone', async () => {
    seed('m-adult');
    expect(await screen()).toContain(`${ADULT_PHONE}</Dial>`);
  });

  it('takes an urgent message when the carrier says the adult\'s own phone forwarded it', async () => {
    seed('m-adult');
    const xml = await screen({ ForwardedFrom: ADULT_PHONE });
    expect(xml).not.toContain('<Dial');
    expect(xml).toContain('<Record');
    const notes = (state.db as { table: (t: string) => Array<Record<string, unknown>> }).table('notifications');
    expect(notes.length).toBeGreaterThan(0);
  });

  it('takes a message when the bot\'s own ring came back forwarded', async () => {
    seed('m-adult');
    expect(await screen({ From: BOT })).not.toContain('<Dial');
  });
});
