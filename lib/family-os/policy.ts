// Permission checks for the Family OS slice, built on the household trust
// engine (lib/trust/engine.ts) rather than beside it, so a family's existing
// policies, grants and role defaults govern the bots too.
//
// Two questions are asked of every request:
//   1. May this person ask for it? (the member, as themselves)
//   2. May Bubaly do it for them, and with what checkpoint? (the AI, acting for
//      that member, under the family's policies)
//
// Spec §10 says external commitments outside an explicit delegation always need
// a person's approval. A family-wide event commits other people's time, so the
// slice ships one standing household policy: Bubaly proposes family-wide
// events and a person approves them. A family can loosen that later through the
// same trust settings it already uses; the slice does not.

import { evaluateAction, type Decision, type Policy } from '@/lib/trust/engine';
import type { Family, FamilyMember, MemberBot } from './types';

export const FAMILY_WIDE_TAG = 'family_wide_event';

export const FAMILY_EVENT_APPROVAL_POLICY: Policy = {
  id: 'family-os:family-wide-events-need-approval',
  domain: 'calendar',
  capability: 'automate',
  subjectKind: 'ai',
  effect: 'require_approval',
  conditions: { tags: [FAMILY_WIDE_TAG] },
  approvalModel: 'single',
  requiredApprovals: 1,
  priority: 100,
  enabled: true,
};

export type RequesterCheck = { ok: true; member: FamilyMember; decision: Decision } | { ok: false; reason: string };

/** The requester must belong to this family and be allowed to create calendar entries. */
export function authorizeRequester(family: Family, memberId: string, now: number): RequesterCheck {
  const member = family.members.find((m) => m.id === memberId);
  if (!member) return { ok: false, reason: 'Only members of this family can ask Bubaly to plan for it.' };
  if (family.chiefOfStaff.paused) return { ok: false, reason: 'Bubaly is paused for this family.' };
  const decision = evaluateAction({
    actor: { kind: 'member', id: member.id, role: member.role },
    domain: 'calendar',
    capability: 'create',
    context: { now, timeZone: family.timezone },
  });
  if (decision.effect === 'deny') return { ok: false, reason: decision.reason };
  // Anyone who may add to the calendar may ask. A family-wide event always
  // waits for a parent or adult to approve it (FAMILY_EVENT_APPROVAL_POLICY and
  // approversFor), so a teen's or child's request reaches an adult rather than
  // the calendar.
  return { ok: true, member, decision };
}

/** What checkpoint Bubaly needs before writing a family-wide event for this requester. */
export function chiefOfStaffDecision(requester: FamilyMember, family: Family, now: number, policies: Policy[] = []): Decision {
  return evaluateAction({
    actor: { kind: 'ai_agent', id: family.chiefOfStaff.id, role: requester.role },
    domain: 'calendar',
    capability: 'automate',
    context: { now, timeZone: family.timezone, tags: [FAMILY_WIDE_TAG] },
    policies: [FAMILY_EVENT_APPROVAL_POLICY, ...policies],
  });
}

/**
 * May the Chief of Staff learn when this member is busy?
 *
 * Only through the member's own bot, only if the member agreed, and only the
 * busy time itself. Spec §9: the Chief of Staff does not get unrestricted
 * access to personal memory or calendars.
 */
export function mayShareFreeBusy(member: FamilyMember, bot: MemberBot | undefined): boolean {
  return Boolean(bot && !bot.paused && member.shareFreeBusyWithChiefOfStaff && bot.permissionLevel !== 'observe');
}

/** Is this member's request an idea for the parents rather than their own plan? */
export const asksAsSuggestion = (member: FamilyMember) => member.role !== 'parent' && member.role !== 'adult';

/** The level a new member bot starts at: a teen's only recommends, a child's only observes. */
export function defaultBotLevel(member: FamilyMember): MemberBot['permissionLevel'] {
  // Matches member_bot_role_default() in 20261218170000_every_member_gets_a_personal_bot
  // (#1237), so a bot made here and one made by that trigger start the same way.
  if (member.role === 'parent' || member.role === 'adult') return 'draft';
  return member.role === 'teen' ? 'recommend' : 'observe';
}

/** Who may approve: adults and parents of the family, the requester included. */
export function approversFor(family: Family): string[] {
  return family.members.filter((m) => m.role === 'parent' || m.role === 'adult').map((m) => m.id);
}
