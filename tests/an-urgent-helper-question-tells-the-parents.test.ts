import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase } from './helpers/in-memory-supabase';

/**
 * AN URGENT HELPER QUESTION TELLS THE PARENTS.
 *
 * When a babysitter asks something that reads as an emergency ("she can't
 * breathe"), the helper's screen leads with the call button, and the parents
 * must hear about it at once, not when they next open the activity log. The
 * ask route logs the question, logs an 'emergency' event, and writes one
 * notification for every parent and adult of the family (never a child, never
 * another family), through notify() as urgent, so quiet hours do not hold
 * it. An ordinary question is logged and tells nobody.
 */

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  answerHelperQuestion: vi.fn(),
  loadHelperCard: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient, createServer: vi.fn() }));
vi.mock('@/lib/server/request-rate-limit', () => ({ enforceRequestRateLimit: async () => ({ ok: true }) }));
vi.mock('@/lib/server/account-standing', () => ({ familyLockedCode: async () => null }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/helpers/answer', () => ({ answerHelperQuestion: mocks.answerHelperQuestion }));
vi.mock('@/lib/helpers/load-card', () => ({ loadHelperCard: mocks.loadHelperCard }));

import { POST } from '@/app/api/helper-pass/[token]/ask/route';
import { newPassToken } from '@/lib/helpers/token';

const FAMILY = '11111111-1111-4111-8111-111111111111';
const OTHER_FAMILY = '99999999-9999-4999-8999-999999999999';
const PASS = '22222222-2222-4222-8222-222222222222';

let db: ReturnType<typeof createInMemorySupabase>;
let token: string;

beforeEach(() => {
  vi.clearAllMocks();
  const fresh = newPassToken();
  token = fresh.token;
  const now = Date.now();
  db = createInMemorySupabase();
  db.seed('helper_passes', [{
    id: PASS, family_id: FAMILY, template: 'babysitter', helper_name: 'Maya',
    covered_member_ids: [], sections: ['emergency'],
    starts_at: new Date(now - 30 * 60_000).toISOString(), ends_at: new Date(now + 4 * 3_600_000).toISOString(),
    token_hash: fresh.hash, code_word: null, parent_note: null, revoked_at: null, ended_by_helper_at: null, last_opened_at: null,
  }]);
  db.seed('families', [{ id: FAMILY, timezone: 'America/New_York' }]);
  db.seed('family_members', [
    { id: 'm-mom', family_id: FAMILY, user_id: 'u-mom', role: 'parent', is_active: true },
    { id: 'm-aunt', family_id: FAMILY, user_id: 'u-aunt', role: 'adult', is_active: true },
    { id: 'm-teen', family_id: FAMILY, user_id: 'u-teen', role: 'teen', is_active: true },
    { id: 'm-old', family_id: FAMILY, user_id: 'u-old', role: 'parent', is_active: false },
    { id: 'm-other', family_id: OTHER_FAMILY, user_id: 'u-other', role: 'parent', is_active: true },
  ]);
  mocks.createServiceClient.mockReturnValue(db);
  mocks.loadHelperCard.mockResolvedValue({ familyName: 'The Testers' });
});

function ask(question: string) {
  const req = new NextRequest(`https://bubaly.test/api/helper-pass/${token}/ask`, {
    method: 'POST',
    body: JSON.stringify({ question }),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' },
  });
  return POST(req, { params: Promise.resolve({ token }) });
}

describe('an urgent helper question tells the parents', () => {
  it('logs an emergency and notifies every parent and adult, and nobody else', async () => {
    mocks.answerHelperQuestion.mockReturnValue({
      topic: 'emergency', answered: true, urgent: true, offerToAskParents: false,
      lines: [{ key: 'helperAnswer.callEmergency', vars: { number: '911' } }],
    });
    const res = await ask("She can't breathe");
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body.answer.urgent).toBe(true);
    expect(body.text).toEqual(['helperAnswer.callEmergency']);

    const events = db.table('helper_pass_events');
    expect(events.map((e) => e.kind)).toEqual(['asked', 'emergency']);
    expect(events.every((e) => e.pass_id === PASS && e.family_id === FAMILY)).toBe(true);
    expect(events[1].detail).toBe("She can't breathe");

    const notes = db.table('notifications');
    expect(notes.map((n) => n.user_id).sort()).toEqual(['u-aunt', 'u-mom']);
    for (const n of notes) {
      expect(n.family_id).toBe(FAMILY);
      expect(n.related_type).toBe('helper_passes');
      expect(n.related_id).toBe(PASS);
      expect(n.type).toBe('system');
      expect(n.body).toBe("She can't breathe");
      expect(String(n.title)).toContain('Maya');
      // Urgent: not held for the family's quiet hours.
      expect(Date.parse(String(n.send_at))).toBeLessThanOrEqual(Date.now());
    }
  });

  it('an ordinary question is logged and tells nobody', async () => {
    mocks.answerHelperQuestion.mockReturnValue({
      topic: 'bedtime', answered: true, urgent: false, offerToAskParents: false,
      lines: [{ key: 'helperAnswer.bedtimeAt', vars: { name: 'Emma', time: '8:00 PM' } }],
    });
    const res = await ask('When is bedtime?');
    expect(res.status).toBe(200);
    expect(db.table('helper_pass_events').map((e) => e.kind)).toEqual(['asked']);
    expect(db.table('notifications')).toHaveLength(0);
  });

  it('a pass that has been switched off answers no question and tells nobody', async () => {
    db.table('helper_passes')[0].revoked_at = new Date().toISOString();
    const res = await ask("She can't breathe");
    expect(res.status).toBe(410);
    expect(mocks.answerHelperQuestion).not.toHaveBeenCalled();
    expect(db.table('notifications')).toHaveLength(0);
  });
});
