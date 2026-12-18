// lib/guardian/handoff.ts — who a screened call, text or email goes to next.
//
// Guardian's pipeline decides whether the bot screens something at all, and the
// screening AI says what the caller or sender wants. This module takes that
// verdict and answers the last question: does it reach the member, does it go
// to a parent through the Chief of Staff, does the bot keep it as a message, or
// does it end here? Pure, so the voice route, the text lane, email and the demo
// all decide the same way, and every rule below is a unit test.
//
// Four promises:
//   - A scam never reaches anyone. Children's and teens' scam attempts are
//     reported to a parent, because a parent is who acts on them.
//   - A child never talks to an unknown caller. A teen does only when a parent
//     turned that on.
//   - Anything a parent has to handle (a doctor's office, school, a bill) goes
//     to a parent, not to the child it is about.
//   - A call that reached the bot because the member's own phone forwarded it is
//     never dialled back to that phone: it would forward straight back to the
//     bot, and the caller would loop between the two.

import type { MemberRole } from '@/lib/constants/roles';
import { toE164 } from './phone';
import type { TrustLevel } from './trust';

export type ScreeningChannel = 'call' | 'text' | 'email';

/** How much a member decides for themselves. Parents decide for teens and children. */
export type MemberStage = 'adult' | 'teen' | 'child';

export function memberStage(role: MemberRole): MemberStage {
  if (role === 'child') return 'child';
  if (role === 'teen') return 'teen';
  return 'adult';
}

/** A caller the family has already placed in its trust graph above "unknown". */
export function isKnownContact(trust: TrustLevel): boolean {
  return trust === 'immediate_family' || trust === 'close_family'
    || trust === 'trusted_friend' || trust === 'known_contact';
}

/**
 * What the screening AI may say a call or message is about. The first group is
 * what a parent handles for a teen or a child; the AI also sets `needsParent`
 * when something outside these needs a parent (a stranger asking to meet).
 */
export const PARENT_MATTERS = ['medical', 'dental', 'school', 'billing', 'legal', 'government', 'safety'] as const;
export const SCREENING_INTENTS = [...PARENT_MATTERS, 'appointment', 'personal', 'delivery', 'sales', 'scam', 'emergency', 'other'] as const;
export type ScreeningIntent = (typeof SCREENING_INTENTS)[number];

export function isParentMatter(intent: string): boolean {
  return (PARENT_MATTERS as readonly string[]).includes(intent);
}

export type ScreeningVerdict = {
  action: 'transfer' | 'voicemail' | 'hang_up' | 'notify';
  urgency: 'low' | 'medium' | 'high' | 'emergency';
  risk: 'safe' | 'suspicious' | 'likely_scam' | 'definite_scam';
  intent: string;
  needsParent: boolean;
};

export type HandoffParent = { memberId: string; hasPhone: boolean };

export type HandoffInput = {
  channel: ScreeningChannel;
  stage: MemberStage;
  /** The sender or caller is in the family's trust graph above "unknown". */
  knownContact: boolean;
  /**
   * The member's own preference. On: known contacts reach them directly and the
   * bot handles everyone else. Off: the bot handles everything, known contacts
   * included, like a personal assistant. Calls follow it through the phone's
   * forwarding: on means "forward when I don't answer", off means "forward all".
   */
  knownReachDirectly: boolean;
  /** Parental control for a teen: may the bot put unknown callers through? */
  teenUnknownMayConnect: boolean;
  /** Calls only: the call came to the bot because the member's phone forwarded it. */
  forwardedFromMember: boolean;
  memberHasPhone: boolean;
  verdict: ScreeningVerdict;
  /** The family's parents, in the order the Chief of Staff tries them. Never the member. */
  parents: HandoffParent[];
};

/** `phone` dials them now; `inbox` puts it in front of them in Bubaly with a notification. */
export type HandoffRoute = 'phone' | 'inbox';

export type Handoff =
  | { kind: 'end'; reason: 'scam' | 'caller_hung_up'; reportTo: string[] }
  | { kind: 'emergency' }
  | { kind: 'connect_member'; route: HandoffRoute }
  | { kind: 'connect_parent'; parentId: string; route: HandoffRoute; reason: 'parent_matter' | 'child_unknown_caller' }
  | {
      kind: 'take_message';
      /** The member wanted to be reached now but the bot cannot ring their phone. */
      urgent: boolean;
      notifyMember: boolean;
      notifyParents: string[];
      reason: 'screened' | 'phone_forwards_to_bot' | 'unknown_caller_for_child' | 'teen_unknown_caller' | 'no_parent_reachable';
    };

const isScam = (v: ScreeningVerdict) => v.risk === 'definite_scam' || v.risk === 'likely_scam' || v.intent === 'scam';

/** May the bot ring this member's own phone without the call coming straight back? */
function canRingMember(input: HandoffInput): boolean {
  if (input.channel !== 'call') return false;
  if (!input.memberHasPhone || input.forwardedFromMember) return false;
  // "Forward all calls" sends anything dialled to the member's number to the bot.
  return input.knownReachDirectly;
}

/** The route for reaching a person now: the phone for a call when they have one, else their inbox. */
const routeFor = (channel: ScreeningChannel, hasPhone: boolean): HandoffRoute => (channel === 'call' && hasPhone ? 'phone' : 'inbox');

export function decideHandoff(input: HandoffInput): Handoff {
  const { verdict, stage, channel } = input;
  const parentIds = input.parents.map(p => p.memberId);
  const minor = stage !== 'adult';

  if (isScam(verdict)) return { kind: 'end', reason: 'scam', reportTo: minor ? parentIds : [] };
  if (verdict.urgency === 'emergency' || verdict.intent === 'emergency') return { kind: 'emergency' };
  if (verdict.action === 'hang_up') return { kind: 'end', reason: 'caller_hung_up', reportTo: [] };

  // A parent matter for a teen or child goes to a parent, through the Chief of
  // Staff, whatever the member's own settings say.
  if (minor && (verdict.needsParent || isParentMatter(verdict.intent))) {
    const parent = input.parents.find(p => channel !== 'call' || p.hasPhone) ?? input.parents[0];
    if (!parent) {
      return { kind: 'take_message', urgent: verdict.urgency === 'high', notifyMember: false, notifyParents: [], reason: 'no_parent_reachable' };
    }
    return { kind: 'connect_parent', parentId: parent.memberId, route: routeFor(channel, parent.hasPhone), reason: 'parent_matter' };
  }

  const wantsMember = verdict.action === 'transfer';

  // A child never talks to someone the family doesn't know. The bot keeps the
  // message and a parent sees it.
  if (stage === 'child' && !input.knownContact) {
    return { kind: 'take_message', urgent: false, notifyMember: false, notifyParents: parentIds, reason: 'unknown_caller_for_child' };
  }
  if (stage === 'teen' && !input.knownContact && wantsMember && !input.teenUnknownMayConnect) {
    return { kind: 'take_message', urgent: false, notifyMember: true, notifyParents: [], reason: 'teen_unknown_caller' };
  }

  if (wantsMember) {
    if (channel !== 'call') return { kind: 'connect_member', route: 'inbox' };
    if (canRingMember(input)) return { kind: 'connect_member', route: 'phone' };
    // Ringing their phone would forward the caller straight back to the bot.
    // Keep the message and tell them now, so they can call back.
    return { kind: 'take_message', urgent: true, notifyMember: true, notifyParents: [], reason: 'phone_forwards_to_bot' };
  }

  return { kind: 'take_message', urgent: false, notifyMember: true, notifyParents: stage === 'child' ? parentIds : [], reason: 'screened' };
}

/**
 * Does a known contact skip the bot entirely? Only when the member's preference
 * says so. For a teen or child that preference is the parent's to set: a parent
 * who leaves it on is letting the contacts they placed in the family's trust
 * graph (a grandparent, a saved school number) reach the child directly. A
 * parent who wants a minor's every call screened turns it off.
 */
export function knownContactSkipsBot(input: { knownContact: boolean; knownReachDirectly: boolean }): boolean {
  return input.knownContact && input.knownReachDirectly;
}

/**
 * The note the member's bot hands the Chief of Staff when it passes something
 * to a parent: who, about whom, why, and how soon. The Chief of Staff speaks
 * it to the parent before connecting the call, and shows it with a text or email.
 */
export function chiefOfStaffNote(input: {
  channel: ScreeningChannel;
  from: string;
  memberName: string;
  summary: string;
  urgency: ScreeningVerdict['urgency'];
}): string {
  const what = input.channel === 'call' ? 'is calling' : input.channel === 'text' ? 'texted' : 'emailed';
  const soon = input.urgency === 'high' || input.urgency === 'emergency' ? ' It sounds urgent.' : '';
  const summary = input.summary.trim().replace(/\s+/g, ' ').slice(0, 280);
  return `${input.from} ${what} about ${input.memberName}. ${summary}${soon}`.trim();
}

/**
 * Did this call reach the bot because the member's own phone sent it here?
 *
 * Two ways it does: the member's phone forwards to the bot (the carrier then
 * reports the member's number as `ForwardedFrom`, where it reports it at all),
 * or the bot already dialled the member, nobody answered, and the phone
 * forwarded that call back. The second arrives from the bot's own number,
 * because the bot dials out with it as caller ID. Either way, dialling the
 * member again sends the caller round the same loop, so the bot keeps a
 * message instead.
 */
export function callCameFromMemberPhone(input: {
  from: string | null;
  to: string | null;
  forwardedFrom: string | null;
  memberPhone: string | null;
}): boolean {
  const from = toE164(input.from);
  const to = toE164(input.to);
  const forwardedFrom = toE164(input.forwardedFrom);
  const member = toE164(input.memberPhone);
  if (from && to && from === to) return true;
  return Boolean(forwardedFrom && member && forwardedFrom === member);
}
