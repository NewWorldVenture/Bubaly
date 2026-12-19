// lib/guardian/handoff.ts decides who a screened call, text or email reaches.
// Each promise in its header is pinned here.
import { describe, expect, it } from 'vitest';
import {
  callCameFromMemberPhone, chiefOfStaffNote, decideHandoff, isKnownContact, isParentMatter,
  knownContactSkipsBot, memberStage, type HandoffInput, type ScreeningVerdict,
} from '@/lib/guardian/handoff';

const verdict = (v: Partial<ScreeningVerdict> = {}): ScreeningVerdict => ({
  action: 'transfer', urgency: 'medium', risk: 'safe', intent: 'personal', needsParent: false, ...v,
});

const PARENTS = [{ memberId: 'p-no-phone', hasPhone: false }, { memberId: 'p-phone', hasPhone: true }];

const input = (over: Partial<HandoffInput> = {}): HandoffInput => ({
  channel: 'call', stage: 'adult', knownContact: false, knownReachDirectly: true, teenUnknownMayConnect: false,
  forwardedFromMember: false, memberHasPhone: true, verdict: verdict(), parents: PARENTS, ...over,
});

describe('who a screened call reaches', () => {
  it('ends a scam and reports it to the parents only for a minor', () => {
    expect(decideHandoff(input({ verdict: verdict({ risk: 'likely_scam' }) }))).toEqual({ kind: 'end', reason: 'scam', reportTo: [] });
    expect(decideHandoff(input({ stage: 'teen', verdict: verdict({ intent: 'scam' }) })))
      .toEqual({ kind: 'end', reason: 'scam', reportTo: ['p-no-phone', 'p-phone'] });
  });

  it('a scam outranks every other signal, an emergency included', () => {
    expect(decideHandoff(input({ verdict: verdict({ risk: 'definite_scam', urgency: 'emergency' }) })).kind).toBe('end');
  });

  it('flags an emergency for escalation', () => {
    expect(decideHandoff(input({ verdict: verdict({ urgency: 'emergency' }) }))).toEqual({ kind: 'emergency' });
  });

  it('sends a child\'s doctor\'s office to the first parent who can take a call', () => {
    expect(decideHandoff(input({ stage: 'child', verdict: verdict({ intent: 'medical' }) })))
      .toEqual({ kind: 'connect_parent', parentId: 'p-phone', route: 'phone', reason: 'parent_matter' });
  });

  it('sends a parent matter to a parent even when the caller is known and asked for the teen', () => {
    expect(decideHandoff(input({ stage: 'teen', knownContact: true, verdict: verdict({ intent: 'school' }) })).kind).toBe('connect_parent');
    expect(decideHandoff(input({ stage: 'teen', verdict: verdict({ intent: 'other', needsParent: true }) })).kind).toBe('connect_parent');
  });

  it('a text or email for a parent goes to the first parent\'s inbox', () => {
    expect(decideHandoff(input({ channel: 'text', stage: 'child', verdict: verdict({ intent: 'school' }) })))
      .toEqual({ kind: 'connect_parent', parentId: 'p-no-phone', route: 'inbox', reason: 'parent_matter' });
  });

  it('keeps a message when a parent matter has no parent to reach', () => {
    expect(decideHandoff(input({ stage: 'child', parents: [], verdict: verdict({ intent: 'billing', urgency: 'high' }) })))
      .toEqual({ kind: 'take_message', urgent: true, notifyMember: false, notifyParents: [], reason: 'no_parent_reachable' });
  });

  it('never puts an unknown caller through to a child, and tells the parents instead of the child', () => {
    expect(decideHandoff(input({ stage: 'child' })))
      .toEqual({ kind: 'take_message', urgent: false, notifyMember: false, notifyParents: ['p-no-phone', 'p-phone'], reason: 'unknown_caller_for_child' });
  });

  it('puts an unknown caller through to a teen only when a parent allowed it', () => {
    expect(decideHandoff(input({ stage: 'teen' })))
      .toEqual({ kind: 'take_message', urgent: false, notifyMember: true, notifyParents: [], reason: 'teen_unknown_caller' });
    expect(decideHandoff(input({ stage: 'teen', teenUnknownMayConnect: true }))).toEqual({ kind: 'connect_member', route: 'phone' });
  });

  it('rings an adult who wants the call', () => {
    expect(decideHandoff(input())).toEqual({ kind: 'connect_member', route: 'phone' });
  });

  it('never rings a phone that forwarded the call here: it would loop back to the bot', () => {
    expect(decideHandoff(input({ forwardedFromMember: true })))
      .toEqual({ kind: 'take_message', urgent: true, notifyMember: true, notifyParents: [], reason: 'phone_forwards_to_bot' });
  });

  it('with "known contacts reach me directly" off the phone forwards every call, so the bot keeps an urgent message', () => {
    expect(decideHandoff(input({ knownReachDirectly: false })).kind).toBe('take_message');
  });

  it('puts a text or email the member should see now in their inbox', () => {
    expect(decideHandoff(input({ channel: 'email' }))).toEqual({ kind: 'connect_member', route: 'inbox' });
  });

  it('takes a message from everyone else, and tells a child\'s parents too', () => {
    expect(decideHandoff(input({ verdict: verdict({ action: 'voicemail' }) })))
      .toEqual({ kind: 'take_message', urgent: false, notifyMember: true, notifyParents: [], reason: 'screened' });
    expect(decideHandoff(input({ stage: 'child', knownContact: true, verdict: verdict({ action: 'voicemail' }) })))
      .toEqual({ kind: 'take_message', urgent: false, notifyMember: true, notifyParents: ['p-no-phone', 'p-phone'], reason: 'screened' });
  });
});

describe('the pieces it is built from', () => {
  it('maps roles to who decides', () => {
    expect(memberStage('child')).toBe('child');
    expect(memberStage('teen')).toBe('teen');
    expect(memberStage('parent')).toBe('adult');
    expect(memberStage('caregiver')).toBe('adult');
  });

  it('counts only trust above "unknown" as known', () => {
    expect(isKnownContact('immediate_family')).toBe(true);
    expect(isKnownContact('known_contact')).toBe(true);
    expect(isKnownContact('unknown')).toBe(false);
    expect(isKnownContact('suspected_spam')).toBe(false);
    expect(isKnownContact('blocked')).toBe(false);
  });

  it('names the parent matters exactly', () => {
    expect(isParentMatter('dental')).toBe(true);
    expect(isParentMatter('personal')).toBe(false);
    expect(isParentMatter('Medical')).toBe(false);
  });

  it('lets a known contact skip the bot only while the preference is on', () => {
    expect(knownContactSkipsBot({ knownContact: true, knownReachDirectly: true })).toBe(true);
    expect(knownContactSkipsBot({ knownContact: true, knownReachDirectly: false })).toBe(false);
    expect(knownContactSkipsBot({ knownContact: false, knownReachDirectly: true })).toBe(false);
  });

  it('writes the Chief of Staff note per channel, capped, with urgency', () => {
    expect(chiefOfStaffNote({ channel: 'call', from: 'Maple Street Pediatrics', memberName: 'Lily', summary: '  Checkup   next week. ', urgency: 'low' }))
      .toBe('Maple Street Pediatrics is calling about Lily. Checkup next week.');
    expect(chiefOfStaffNote({ channel: 'text', from: 'School nurse', memberName: 'Jordan', summary: 'Feeling unwell.', urgency: 'high' }))
      .toBe('School nurse texted about Jordan. Feeling unwell. It sounds urgent.');
    const long = chiefOfStaffNote({ channel: 'email', from: 'A', memberName: 'B', summary: 'x'.repeat(1000), urgency: 'low' });
    expect(long.length).toBeLessThan(320);
  });
});

describe('a call that came from the member\'s own phone', () => {
  const MEMBER = '+12025550142';
  const BOT = '+12025550199';
  it('is recognised by ForwardedFrom, in any common format', () => {
    expect(callCameFromMemberPhone({ from: '+12025550100', to: BOT, forwardedFrom: '(202) 555-0142', memberPhone: MEMBER })).toBe(true);
  });
  it('is recognised when the bot\'s own ring was forwarded back unanswered', () => {
    expect(callCameFromMemberPhone({ from: BOT, to: BOT, forwardedFrom: null, memberPhone: MEMBER })).toBe(true);
  });
  it('is not claimed for an ordinary caller, or when the carrier sends no ForwardedFrom', () => {
    expect(callCameFromMemberPhone({ from: '+12025550100', to: BOT, forwardedFrom: null, memberPhone: MEMBER })).toBe(false);
    expect(callCameFromMemberPhone({ from: '+12025550100', to: BOT, forwardedFrom: '+12025550111', memberPhone: MEMBER })).toBe(false);
    expect(callCameFromMemberPhone({ from: null, to: null, forwardedFrom: 'junk', memberPhone: null })).toBe(false);
  });
});
