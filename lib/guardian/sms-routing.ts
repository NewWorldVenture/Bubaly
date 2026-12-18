// lib/guardian/sms-routing.ts — who is told about a text to a member's bot number.
//
// The SMS lane used to write ONE family-wide notification for every text, so a
// child saw every text to their number, unknown senders and scams included.
// This module decides, from the rules a call already follows (handoff.ts) and
// the text screen (message-screen.ts), exactly which people get a notice, and
// what each notice says. Pure: the lane freezes its answer in the text's
// receipt (sms-receipt.ts, version 2), so a retry, a redelivery and the
// recovery job all write and verify the same rows.
//
// The rules, in order:
//   1. An emergency the pipeline escalated is never stopped on a scam score.
//      The member is told when they may see this sender (rules 3 and 4);
//      otherwise their parents are. The escalation texts and calls the
//      managers on its own path, unchanged.
//   2. A text from a sender the family blocked, or held by the inbound cap,
//      tells nobody, as before. A scam the lane blocked (80+) is reported to a
//      teen's or a child's parents, and to nobody for an adult.
//   3. Everything else goes through screenInboundMessage: a known sender with
//      "known contacts reach me directly" on reaches the member (a pattern
//      score of 80+ still stops it); a likely scam ends (parents told for a
//      minor); a teen's or child's parent matter goes to one parent; a child
//      never sees an unknown sender (kept, parents told).
//   4. Texts only, stricter than decideHandoff's call rule: a teen sees an
//      unknown sender's text only when a parent turned
//      teen_unknown_callers_may_connect on. With it off the text is kept and
//      the parents are told. (For a call, decideHandoff still tells the teen a
//      message was taken; for a text, the message IS the text.)
//   5. A text cannot be "hung up on": a classifier answer of hang_up is read
//      as "keep it as a message", so junk to an adult still reaches the adult.
//   6. Who has no login cannot be told personally. A minor's notice then goes
//      to their parents; an adult's to the one family-wide row (the old
//      behaviour). "Parents" are the family's active members with the parent
//      role and a login; when none has a login, the active adults with a login
//      stand in. A minor's text is never written to the family-wide row, so a
//      child never sees it through a sibling's or their own bell: in a family
//      where no parent or adult has a login, nobody can be told in the app and
//      the text stays in the Guardian log (`unreachable` says so).

import { isKnownContact, memberStage, type MemberStage } from './handoff';
import { oneLine, screenInboundMessage, verdictFromSignals, type MessageClassification } from './message-screen';
import { formatPhone } from './phone';
import type { ScamDetectionResult } from './scam';
import type { TrustLevel } from './trust';

export { isKnownContact, memberStage };

/** Longest member name a notice carries. */
export const MAX_MEMBER_NAME_CHARS = 60;
/** How many parents (or stand-in adults) one routing record may name. */
export const MAX_ROUTING_GUARDIANS = 10;
/** The pattern check's and the lane's own "block" line. */
const DEFINITE_SCAM_CONFIDENCE = 80;

export type SmsRoutingPerson = { memberId: string; userId: string };

/** What the lane read about the member and the family when it decided. Frozen in the receipt. */
export type SmsRoutingContext = {
  stage: MemberStage;
  memberId: string;
  memberUserId: string | null;
  memberName: string;
  /** Active parents with a login, never the member, in a stable order. */
  parents: SmsRoutingPerson[];
  /** Active adults with a login, never the member: stand-ins only when no parent has a login. */
  adults: SmsRoutingPerson[];
  knownReachDirectly: boolean;
  teenUnknownMayConnect: boolean;
};

/** The decision fields the plan reads. */
export type SmsRoutingDecision = {
  status: 'received' | 'blocked' | 'escalated';
  from_name: string | null;
  trust_level_at_time: TrustLevel;
  routing_mode_used: string;
  scam_detected: boolean;
  scam_confidence: number;
};

/** One notification row. `userId` null is the family-wide row, and `memberId` is then null too. */
export type SmsDelivery = { memberId: string | null; userId: string | null; title: string; body: string | null; urgent: boolean };

export type SmsRoutingPlan = {
  /** The status to save: a text the screen ends as a scam is `blocked`, whatever its score. */
  status: SmsRoutingDecision['status'];
  /** Set when that override happened, for the saved reason. */
  stoppedAsScam: boolean;
  knownContact: boolean;
  /** What the screen decided, for the record ("take_message:unknown_caller_for_child"). */
  handoff: string;
  deliveries: SmsDelivery[];
  /** Somebody should have been told and nobody the rules allow has a login to be told with. */
  unreachable: boolean;
};

const preview = (body: string) => (body.length > 100 ? `${body.slice(0, 100)}…` : body);
const normalBody = (body: string) => body.trim() || null;

/** The member's display name as a notice shows it: one line, bounded, never empty. */
export function routingMemberName(name: unknown): string {
  return (typeof name === 'string' ? oneLine(name, MAX_MEMBER_NAME_CHARS) : '') || 'a family member';
}

/**
 * Does routing this text need the classifier's answer? Only for a teen or a
 * child whom the bot screens: an adult is told about every text that is not a
 * scam, and a known sender with "reach me directly" on skips the screen.
 */
export function needsClassification(input: { stage: MemberStage; trust: TrustLevel; knownReachDirectly: boolean }): boolean {
  return input.stage !== 'adult' && !(isKnownContact(input.trust) && input.knownReachDirectly);
}

export function planGuardianSmsRouting(input: {
  decision: SmsRoutingDecision;
  from: string | null;
  body: string;
  context: SmsRoutingContext;
  /** The classifier's checked answer, or null (not asked, capped, failed): the screen then fails safe. */
  classification: MessageClassification | null;
}): SmsRoutingPlan {
  const { decision, context } = input;
  const minor = context.stage !== 'adult';
  const knownContact = isKnownContact(decision.trust_level_at_time);
  const sender = decision.from_name ?? formatPhone(input.from);
  const guardians = context.parents.length ? context.parents : context.adults;
  // Rules 3, 4 and 6: may this member see a text from this sender at all?
  const memberMaySee = !minor || knownContact || (context.stage === 'teen' && context.teenUnknownMayConnect);

  let status = decision.status;
  let stoppedAsScam = false;
  let handoff = 'held';
  let wantMember = false;
  /** Which guardians the rules name: none, all of them, or one parent. */
  let wantGuardians: 'none' | 'all' | { one: string } = 'none';
  let kind: 'text' | 'emergency' | 'scam' = 'text';

  if (decision.status === 'escalated') {
    // Rule 1.
    kind = 'emergency';
    handoff = 'emergency';
    if (memberMaySee) wantMember = true; else wantGuardians = 'all';
  } else if (decision.routing_mode_used === 'blocked') {
    // Rule 2: a sender the family blocked tells nobody, whatever the text says.
    handoff = 'held';
  } else if (decision.status === 'blocked') {
    // Rule 2.
    if (decision.scam_detected && decision.scam_confidence >= DEFINITE_SCAM_CONFIDENCE) {
      kind = 'scam';
      handoff = 'end:scam';
      if (minor) wantGuardians = 'all';
    }
  } else {
    // Rules 3 and 5.
    const classification = input.classification?.action === 'hang_up'
      ? { ...input.classification, action: 'voicemail' as const } : input.classification;
    const scam: ScamDetectionResult = {
      isScam: decision.scam_detected, scamType: null, confidence: decision.scam_confidence, signals: [],
      recommendation: decision.scam_detected ? 'flag' : 'safe',
    };
    const screened = screenInboundMessage({
      channel: 'text', stage: context.stage, knownContact, knownReachDirectly: context.knownReachDirectly,
      teenUnknownMayConnect: context.teenUnknownMayConnect,
      parents: guardians.map(person => ({ memberId: person.memberId, hasPhone: false })),
      body: input.body, from: input.from, verdict: verdictFromSignals({ scam, classification }),
    });
    const route = screened.handoff;
    switch (route.kind) {
      case 'end':
        handoff = `end:${route.reason}`;
        if (route.reason === 'scam') {
          kind = 'scam';
          status = 'blocked';
          stoppedAsScam = true;
          if (minor) wantGuardians = 'all';
        } else if (memberMaySee) wantMember = true; else wantGuardians = 'all'; // not reachable after rule 5: a text is kept
        break;
      case 'emergency':
        // The classifier, not the pipeline, called it an emergency: nothing is
        // escalated and quiet hours hold it, but a minor's parents hear of it.
        handoff = 'emergency:classified';
        wantMember = memberMaySee;
        if (minor) wantGuardians = 'all';
        break;
      case 'connect_member':
        handoff = `connect_member:${route.route}`;
        wantMember = true;
        break;
      case 'connect_parent':
        handoff = `connect_parent:${route.reason}`;
        wantGuardians = { one: route.parentId };
        break;
      case 'take_message':
        handoff = `take_message:${route.reason}`;
        wantMember = route.notifyMember && memberMaySee;
        // decideHandoff names the parents it was given; with none, these two
        // reasons still owe a parent, which `unreachable` then reports.
        if (route.notifyParents.length || route.reason === 'no_parent_reachable' || route.reason === 'unknown_caller_for_child') wantGuardians = 'all';
        // Rule 4: a teen (or a child) the screen would still have told is not;
        // the parents are told instead.
        if (route.notifyMember && !memberMaySee) wantGuardians = 'all';
        break;
    }
  }

  // Rule 6: a member with no login cannot be told personally.
  let familyWide = false;
  if (wantMember && context.memberUserId === null) {
    wantMember = false;
    if (minor) wantGuardians = 'all'; else familyWide = true;
  }

  const text = preview(input.body);
  const memberTitle = kind === 'emergency' ? `🚨 Emergency text from ${sender}` : `💬 Text from ${sender}`;
  const guardianTitle = kind === 'scam' ? `🛑 Stopped a scam text from ${sender}` : memberTitle;
  const urgent = kind === 'emergency';
  const deliveries: SmsDelivery[] = [];
  const seen = new Set<string>();
  const add = (delivery: SmsDelivery) => {
    const key = delivery.userId ?? 'family';
    if (seen.has(key)) return;
    seen.add(key);
    deliveries.push({ ...delivery, title: delivery.title.trim() });
  };
  if (familyWide) add({ memberId: null, userId: null, title: memberTitle, body: normalBody(text), urgent });
  if (wantMember && context.memberUserId !== null) {
    add({ memberId: context.memberId, userId: context.memberUserId, title: memberTitle, body: normalBody(text), urgent });
  }
  const told = wantGuardians === 'none' ? [] : wantGuardians === 'all' ? guardians
    : guardians.filter(person => person.memberId === (wantGuardians as { one: string }).one);
  for (const person of told) {
    if (person.memberId === context.memberId) continue;
    add({ memberId: person.memberId, userId: person.userId, title: guardianTitle, body: normalBody(`For ${context.memberName}: ${text}`), urgent });
  }
  const owed = wantMember || familyWide || wantGuardians !== 'none';
  return { status, stoppedAsScam, knownContact, handoff, deliveries, unreachable: owed && deliveries.length === 0 };
}
