// Digital twin memory (spec section 9), the rules in lib/family-os/memory/policy.ts.
//
// The same rules are the twin memory migration's RLS for a PERSON; the agent rules exist only here,
// because the Chief of Staff and every specialist run as the person they act
// for and the database cannot tell them apart. So this matrix is the agent
// boundary, not a restatement of one.
import { describe, expect, it } from 'vitest';
import {
  CHIEF_OF_STAFF_AGENT, decideWrite, isExpired, isRecallable, mayCorrect, mayDecideProposal, mayForget,
  mayRead, normalizeAgentIds, personMayChange, readExpiry,
  type MemoryAccessRow, type MemoryViewer, type WriteActor, type WriteTarget,
} from '@/lib/family-os/memory/policy';

const FAMILY = 'fam-1';
const NOW = new Date('2026-12-18T12:00:00Z');

// The household: two parents' worth of roles, an adult, a teen, a child, a caregiver, a guest.
const people = {
  parent: { memberId: 'm-parent', userId: 'u-parent', role: 'parent' },
  adult: { memberId: 'm-adult', userId: 'u-adult', role: 'adult' },
  teen: { memberId: 'm-teen', userId: 'u-teen', role: 'teen' },
  child: { memberId: 'm-child', userId: 'u-child', role: 'child' },
  sibling: { memberId: 'm-sibling', userId: 'u-sibling', role: 'child' },
  caregiver: { memberId: 'm-care', userId: 'u-care', role: 'caregiver' },
  guest: { memberId: 'm-guest', userId: 'u-guest', role: 'guest' },
} as const;
type Who = keyof typeof people;

const as = (who: Who, agentId: string | null = null): MemoryViewer => ({
  familyId: FAMILY, role: people[who].role, memberId: people[who].memberId, userId: people[who].userId, agentId,
});

function row(over: Partial<MemoryAccessRow> & { id?: string } = {}): MemoryAccessRow & { id: string } {
  return {
    id: 'mem-1', family_id: FAMILY, scope: 'family', owner_member_id: null, owner_role: null,
    subject_member_id: null, created_by: 'u-parent', is_sensitive: false, agent_ids: [],
    consent_state: 'confirmed', expires_at: null, ...over,
  };
}
const privateOf = (who: Who, over: Partial<MemoryAccessRow> = {}) => row({
  scope: 'private', owner_member_id: people[who].memberId, owner_role: people[who].role, created_by: people[who].userId, ...over,
});
const guardiansOf = (who: Who, over: Partial<MemoryAccessRow> = {}) => row({
  scope: 'guardians', owner_member_id: people[who].memberId, owner_role: people[who].role, created_by: people[who].userId, ...over,
});

describe('who reads a memory (people)', () => {
  it('a household memory is everyone\'s, guests included', () => {
    for (const who of Object.keys(people) as Who[]) expect(mayRead(row(), as(who)), who).toBe(true);
  });

  it('a parent does NOT read an adult\'s private memory, and neither does anyone else', () => {
    const memory = privateOf('adult');
    expect(mayRead(memory, as('adult'))).toBe(true);
    for (const who of ['parent', 'teen', 'child', 'caregiver', 'guest'] as Who[]) expect(mayRead(memory, as(who)), who).toBe(false);
  });

  it('a teen\'s private memory is the teen\'s alone; parents read it only when the teen shares it with guardians', () => {
    expect(mayRead(privateOf('teen'), as('teen'))).toBe(true);
    expect(mayRead(privateOf('teen'), as('parent'))).toBe(false);
    expect(mayRead(privateOf('teen'), as('adult'))).toBe(false);
    expect(mayRead(guardiansOf('teen'), as('parent'))).toBe(true);
    expect(mayRead(guardiansOf('teen'), as('adult'))).toBe(true);
  });

  it('a child\'s private memory is the child\'s and the guardians\' — never a sibling\'s, a caregiver\'s or a guest\'s', () => {
    for (const memory of [privateOf('child'), guardiansOf('child')]) {
      expect(mayRead(memory, as('child'))).toBe(true);
      expect(mayRead(memory, as('parent'))).toBe(true);
      expect(mayRead(memory, as('adult'))).toBe(true);
      for (const who of ['sibling', 'teen', 'caregiver', 'guest'] as Who[]) expect(mayRead(memory, as(who)), who).toBe(false);
    }
  });

  it('a guardians memory for an adult owner grants the guardians nothing', () => {
    expect(mayRead(guardiansOf('adult'), as('parent'))).toBe(false);
    expect(mayRead(guardiansOf('adult'), as('adult'))).toBe(true);
  });

  it('fails closed when the owner\'s role is unknown: a guardian reads nothing on a guess', () => {
    expect(mayRead(privateOf('child', { owner_role: null }), as('parent'))).toBe(false);
    expect(mayRead(privateOf('child', { owner_role: null }), as('child'))).toBe(true);
  });

  it('a sensitive household memory is for managers, the member it is about, and its author', () => {
    const memory = row({ is_sensitive: true, subject_member_id: 'm-child', created_by: 'u-care' });
    expect(mayRead(memory, as('parent'))).toBe(true);
    expect(mayRead(memory, as('adult'))).toBe(true);
    expect(mayRead(memory, as('child'))).toBe(true);
    expect(mayRead(memory, as('caregiver'))).toBe(true);
    expect(mayRead(memory, as('teen'))).toBe(false);
    expect(mayRead(memory, as('sibling'))).toBe(false);
    expect(mayRead(memory, as('guest'))).toBe(false);
  });

  it('another family\'s memory is nobody\'s here', () => {
    expect(mayRead(row({ family_id: 'fam-2' }), as('parent'))).toBe(false);
  });
});

describe('who reads a memory (agents)', () => {
  it('the Chief of Staff reads household memory and the personal memory of whoever it acts for — nothing else', () => {
    const cos = (who: Who) => as(who, CHIEF_OF_STAFF_AGENT);
    expect(mayRead(row(), cos('parent'))).toBe(true);
    expect(mayRead(privateOf('parent'), cos('parent'))).toBe(true);
    // Not unrestricted: acting for a parent it does not fold in the child's
    // memories, though the parent may open them; nor the adult's at all.
    expect(mayRead(privateOf('child'), cos('parent'))).toBe(false);
    expect(mayRead(guardiansOf('teen'), cos('parent'))).toBe(false);
    expect(mayRead(privateOf('adult'), cos('parent'))).toBe(false);
    // Acting for the child, it reads the child's own.
    expect(mayRead(privateOf('child'), cos('child'))).toBe(true);
  });

  it('a row that names an agent is an explicit grant, but only within what its person may read', () => {
    const named = privateOf('child', { agent_ids: [CHIEF_OF_STAFF_AGENT] });
    expect(mayRead(named, as('parent', CHIEF_OF_STAFF_AGENT))).toBe(true);
    // Naming the agent cannot widen the PERSON: a sibling still reads nothing.
    expect(mayRead(named, as('sibling', CHIEF_OF_STAFF_AGENT))).toBe(false);
    expect(mayRead(privateOf('adult', { agent_ids: [CHIEF_OF_STAFF_AGENT] }), as('parent', CHIEF_OF_STAFF_AGENT))).toBe(false);
  });

  it('agent_ids is honoured: a restricted row is read only by the agents it lists', () => {
    const health = row({ agent_ids: ['health_agent'] });
    expect(mayRead(health, as('parent', 'health_agent'))).toBe(true);
    expect(mayRead(health, as('parent', 'meal_planner'))).toBe(false);
    expect(mayRead(health, as('parent', CHIEF_OF_STAFF_AGENT))).toBe(false);
    // Empty means any agent acting for someone allowed to see it.
    expect(mayRead(row({ agent_ids: [] }), as('teen', 'meal_planner'))).toBe(true);
  });

  it('a sensitive household memory reaches an agent only when the row names it', () => {
    const sensitive = row({ is_sensitive: true });
    expect(mayRead(sensitive, as('parent'))).toBe(true);
    expect(mayRead(sensitive, as('parent', CHIEF_OF_STAFF_AGENT))).toBe(false);
    expect(mayRead(row({ is_sensitive: true, agent_ids: ['health_agent'] }), as('parent', 'health_agent'))).toBe(true);
  });

  it('a malformed agent id reads nothing', () => {
    expect(mayRead(row(), as('parent', 'Robert\'); drop table'))).toBe(false);
  });
});

describe('what is recalled at all', () => {
  it('only confirmed, unexpired, un-superseded memories steer an agent', () => {
    expect(isRecallable(row(), NOW)).toBe(true);
    expect(isRecallable(row({ consent_state: 'proposed' }), NOW)).toBe(false);
    expect(isRecallable(row({ consent_state: 'rejected' }), NOW)).toBe(false);
    expect(isRecallable(row({ expires_at: '2026-12-18T11:59:59Z' }), NOW)).toBe(false);
    expect(isRecallable(row({ expires_at: '2026-12-19' }), NOW)).toBe(true);
    expect(isRecallable(row({ id: 'old' }), NOW, new Set(['old']))).toBe(false);
  });

  it('expiry is exact to the instant and absent means forever', () => {
    expect(isExpired({ expires_at: null }, NOW)).toBe(false);
    expect(isExpired({ expires_at: NOW.toISOString() }, NOW)).toBe(true);
  });

  it('reads an expiry the way the family memory service does, refusing a guess', () => {
    expect(readExpiry('2026-09-30')).toEqual({ ok: true, at: '2026-09-30T00:00:00.000Z' });
    expect(readExpiry('2026-09-30T17:00:00-04:00')).toEqual({ ok: true, at: '2026-09-30T21:00:00.000Z' });
    expect(readExpiry('2026-12-18T10:00:00.123456+00:00').ok).toBe(true);
    expect(readExpiry('2026-02-30').ok).toBe(false);
    expect(readExpiry('2026-09-30T17:00:00').ok).toBe(false);
    expect(readExpiry('')).toEqual({ ok: true, at: null });
  });
});

describe('who changes, forgets and consents', () => {
  it('a guardian may forget a child\'s memory; a parent may not forget an adult\'s', () => {
    expect(mayForget(privateOf('child'), as('parent'))).toBe(true);
    expect(mayForget(guardiansOf('teen'), as('adult'))).toBe(true);
    expect(mayForget(privateOf('adult'), as('parent'))).toBe(false);
    expect(mayForget(privateOf('teen'), as('parent'))).toBe(false);
  });

  it('a household memory is changed by a manager, its author or its subject (0385\'s rule)', () => {
    const memory = row({ created_by: 'u-parent', subject_member_id: 'm-teen' });
    expect(personMayChange(memory, as('adult'))).toBe(true);
    expect(personMayChange(memory, as('teen'))).toBe(true);
    expect(personMayChange(memory, as('child'))).toBe(false);
    expect(personMayChange(row({ created_by: 'u-child' }), as('child'))).toBe(true);
  });

  it('an agent never forgets and never consents; a person does', () => {
    const proposal = privateOf('child', { consent_state: 'proposed' });
    expect(mayForget(proposal, as('parent', CHIEF_OF_STAFF_AGENT))).toBe(false);
    expect(mayDecideProposal(proposal, as('parent', CHIEF_OF_STAFF_AGENT))).toBe(false);
    expect(mayDecideProposal(proposal, as('parent'))).toBe(true);
    expect(mayDecideProposal(proposal, as('child'))).toBe(true);
    expect(mayDecideProposal(proposal, as('sibling'))).toBe(false);
    expect(mayDecideProposal(privateOf('child'), as('parent'))).toBe(false); // already confirmed
    expect(mayDecideProposal(proposal, { familyId: FAMILY, role: 'system', memberId: null, userId: null })).toBe(false);
  });

  it('only a confirmed memory is corrected, by someone who may change it', () => {
    expect(mayCorrect(privateOf('child'), as('parent'))).toBe(true);
    expect(mayCorrect(privateOf('child', { consent_state: 'proposed' }), as('parent'))).toBe(false);
    expect(mayCorrect(privateOf('adult'), as('parent'))).toBe(false);
    // An agent may propose a correction only to what it can read.
    expect(mayCorrect(privateOf('child'), as('parent', CHIEF_OF_STAFF_AGENT))).toBe(false);
    expect(mayCorrect(privateOf('parent'), as('parent', CHIEF_OF_STAFF_AGENT))).toBe(true);
  });
});

describe('what may be written, and in which consent state', () => {
  const target = (over: Partial<WriteTarget> = {}): WriteTarget => ({
    familyId: FAMILY, scope: 'family', ownerMemberId: null, ownerRole: null,
    subjectMemberId: null, subjectInFamily: true, isSensitive: false, ...over,
  });
  const actor = (who: Who, over: Partial<WriteActor> = {}): WriteActor => ({ ...as(who), actorKind: 'member', source: 'user', ...over });

  it('a person\'s own words are confirmed; an agent\'s are only ever proposed', () => {
    expect(decideWrite(target(), actor('parent'))).toEqual({ ok: true, consentState: 'confirmed', source: 'user' });
    expect(decideWrite(target(), actor('parent', { agentId: CHIEF_OF_STAFF_AGENT, actorKind: 'ai' }))).toEqual({ ok: true, consentState: 'proposed', source: 'agent' });
    // Claiming to be the user does not make an assistant turn confirmed.
    expect(decideWrite(target(), actor('parent', { actorKind: 'ai', source: 'user' }))).toMatchObject({ consentState: 'proposed', source: 'agent' });
    // Nor does a run with nobody in it.
    expect(decideWrite(target(), { familyId: FAMILY, role: 'system', memberId: null, userId: null, actorKind: 'system', source: 'user' }))
      .toMatchObject({ ok: true, consentState: 'proposed' });
  });

  it('a sensitive memory from an agent is a proposal, never a fact', () => {
    expect(decideWrite(target({ isSensitive: true }), actor('parent', { agentId: 'health_agent', actorKind: 'ai' })))
      .toMatchObject({ ok: true, consentState: 'proposed' });
  });

  it('personal memory is written for yourself, or by a guardian for a child', () => {
    const forChild = target({ scope: 'private', ownerMemberId: 'm-child', ownerRole: 'child' });
    expect(decideWrite(forChild, actor('child')).ok).toBe(true);
    expect(decideWrite(forChild, actor('parent')).ok).toBe(true);
    expect(decideWrite(forChild, actor('sibling'))).toEqual({ ok: false, reason: 'not_yours' });
    expect(decideWrite(target({ scope: 'private', ownerMemberId: 'm-teen', ownerRole: 'teen' }), actor('parent'))).toEqual({ ok: false, reason: 'not_yours' });
    expect(decideWrite(target({ scope: 'private', ownerMemberId: 'm-adult', ownerRole: 'adult' }), actor('parent'))).toEqual({ ok: false, reason: 'not_yours' });
    expect(decideWrite(target({ scope: 'guardians', ownerMemberId: 'm-teen', ownerRole: 'teen' }), actor('parent')).ok).toBe(true);
    expect(decideWrite(target({ scope: 'guardians', ownerMemberId: 'm-adult', ownerRole: 'adult' }), actor('adult'))).toEqual({ ok: false, reason: 'guardians_need_minor' });
  });

  it('refuses the shapes the twin memory migration (20261218184500) refuses', () => {
    expect(decideWrite(target(), actor('guest'))).toEqual({ ok: false, reason: 'guest_household' });
    expect(decideWrite(target({ ownerMemberId: 'm-parent', ownerRole: 'parent' }), actor('parent'))).toEqual({ ok: false, reason: 'scope_owner' });
    expect(decideWrite(target({ scope: 'private' }), actor('parent'))).toEqual({ ok: false, reason: 'scope_owner' });
    expect(decideWrite(target({ scope: 'private', ownerMemberId: 'm-elsewhere', ownerRole: null }), actor('parent'))).toEqual({ ok: false, reason: 'owner_not_member' });
    expect(decideWrite(target({ subjectMemberId: 'm-elsewhere', subjectInFamily: false }), actor('parent'))).toEqual({ ok: false, reason: 'subject_not_member' });
    expect(decideWrite(target({ familyId: 'fam-2' }), actor('parent'))).toEqual({ ok: false, reason: 'wrong_family' });
  });

  it('agent lists are validated and normalised the way the twin memory migration (20261218184500)\'s CHECK reads them', () => {
    expect(normalizeAgentIds(['Health_Agent', 'health_agent', 'chief_of_staff'])).toEqual(['health_agent', 'chief_of_staff']);
    expect(normalizeAgentIds(null)).toEqual([]);
    expect(normalizeAgentIds(['bad id'])).toBeNull();
    expect(normalizeAgentIds(Array.from({ length: 17 }, (_, i) => `a${i}`))).toBeNull();
  });
});
