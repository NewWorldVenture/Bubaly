import { describe, expect, it } from 'vitest';
import { planGuardianSmsRouting, type SmsRoutingContext, type SmsRoutingDecision } from '@/lib/guardian/sms-routing';

// Fictional people and numbers only.
const MEMBER = '00000000-0000-4000-8000-000000000001';
const P1 = { memberId: '00000000-0000-4000-8000-0000000000a1', userId: 'user-parent-1' };
const P2 = { memberId: '00000000-0000-4000-8000-0000000000a2', userId: 'user-parent-2' };
const A1 = { memberId: '00000000-0000-4000-8000-0000000000b1', userId: 'user-adult-1' };
const context = (over: Partial<SmsRoutingContext> = {}): SmsRoutingContext => ({
  stage: 'child', memberId: MEMBER, memberUserId: 'user-member', memberName: 'Sam', parents: [P1, P2], adults: [A1],
  knownReachDirectly: true, teenUnknownMayConnect: false, ...over,
});
const decision = (over: Partial<SmsRoutingDecision> = {}): SmsRoutingDecision => ({
  status: 'received', from_name: null, trust_level_at_time: 'unknown', routing_mode_used: 'voicemail_first',
  scam_detected: false, scam_confidence: 0, ...over,
});
const plan = (ctx: SmsRoutingContext, dec = decision(), classification: Parameters<typeof planGuardianSmsRouting>[0]['classification'] = null) =>
  planGuardianSmsRouting({ decision: dec, from: '+15555550199', body: 'hello', context: ctx, classification });
const users = (p: ReturnType<typeof plan>) => p.deliveries.map(d => d.userId);

describe('planGuardianSmsRouting', () => {
  it('tells the parents instead of a minor who has no login', () => {
    const p = plan(context({ memberUserId: null }), decision({ trust_level_at_time: 'known_contact' }));
    expect(users(p)).toEqual([P1.userId, P2.userId]);
  });

  it('lets the family\'s adults stand in when no parent has a login, and never falls back to the family-wide row for a minor', () => {
    expect(users(plan(context({ parents: [] })))).toEqual([A1.userId]);
    const nobody = plan(context({ parents: [], adults: [] }));
    expect(nobody.deliveries).toEqual([]);
    expect(nobody.unreachable).toBe(true);
  });

  it('tells nobody about a sender the family blocked or a text held by the cap', () => {
    expect(plan(context(), decision({ routing_mode_used: 'blocked', scam_detected: true, scam_confidence: 95 })).deliveries).toEqual([]);
    const held = plan(context({ stage: 'adult' }), decision({ status: 'blocked' }));
    expect(held).toMatchObject({ deliveries: [], unreachable: false });
  });

  it('reads a classifier "hang up" on a text as "keep it", so an adult still sees junk to them', () => {
    const p = plan(context({ stage: 'adult' }), decision(), {
      action: 'hang_up', urgency: 'low', risk: 'safe', intent: 'sales', needsParent: false, summary: 'An offer.',
    });
    expect(users(p)).toEqual(['user-member']);
  });

  it('stops a likely scam from a screened sender and reports it to a minor\'s parents', () => {
    const p = plan(context({ stage: 'teen' }), decision({ scam_detected: true, scam_confidence: 60 }));
    expect(p).toMatchObject({ status: 'blocked', stoppedAsScam: true, handoff: 'end:scam' });
    expect(users(p)).toEqual([P1.userId, P2.userId]);
    expect(p.deliveries[0].title).toBe('🛑 Stopped a scam text from (555) 555-0199');
  });

  it('marks only an escalated emergency urgent, and keeps a child\'s unknown sender from the child even then', () => {
    const p = plan(context(), decision({ status: 'escalated' }));
    expect(users(p)).toEqual([P1.userId, P2.userId]);
    expect(p.deliveries.every(d => d.urgent && d.title === '🚨 Emergency text from (555) 555-0199')).toBe(true);
    const adult = plan(context({ stage: 'adult' }), decision({ status: 'escalated' }));
    expect(adult.deliveries).toEqual([{ memberId: MEMBER, userId: 'user-member', title: '🚨 Emergency text from (555) 555-0199', body: 'hello', urgent: true }]);
    expect(plan(context({ stage: 'adult' })).deliveries.every(d => !d.urgent)).toBe(true);
  });
});
