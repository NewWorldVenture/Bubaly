// lib/guardian/message-screen.ts — screening a text or an email the same way as a call.
//
// A member's bot answers calls, texts and email. handoff.ts decides who a
// screened call goes to next; this module puts a text or an email through the
// same decision, so a message from the school about a child reaches a parent
// whether it was spoken, texted or emailed.
//
// Pure and client-safe (no I/O, no model call): the SMS lane, the mail lane once
// a member's mailbox is linked, and the demo all decide the same way, and every
// rule below is a unit test. The model call that says what a message is about
// lives in message-classify-ai.ts; its output arrives here as untrusted data and
// is checked by membership before anything acts on it.
//
// The rules, in order:
//   1. A known sender, with the member's "known contacts reach me directly" on,
//      skips the bot: the message is delivered as usual. The deterministic scam
//      check still runs on it. A scam signal is flagged on the delivery (and a
//      teen's or child's parents are told), and a message the pattern check is
//      sure of (80+) is stopped, whoever sent it, as the SMS lane already does.
//   2. Everyone else (and everyone, with the preference off) is screened, and
//      decideHandoff says where it goes: a scam ends (reported to a parent for a
//      teen or child), a parent matter for a minor goes to a parent through the
//      Chief of Staff, a child never gets an unknown sender's message directly,
//      and an adult's message that asks to reach them lands in their inbox.
//   3. Anything the classifier could not say clearly fails safe: the bot keeps
//      it as a message. Nothing garbled ever "connects".

import { decideHandoff, chiefOfStaffNote, isKnownContact, knownContactSkipsBot, memberStage,
  SCREENING_INTENTS, type Handoff, type HandoffParent, type MemberStage, type ScreeningIntent, type ScreeningVerdict } from './handoff';
import { detectScamFromText, type ScamDetectionResult } from './scam';

export type MessageChannel = 'text' | 'email';
export { isKnownContact, memberStage };

const ACTIONS = ['transfer', 'voicemail', 'hang_up', 'notify'] as const;
const URGENCIES = ['low', 'medium', 'high', 'emergency'] as const;
const RISKS = ['safe', 'suspicious', 'likely_scam', 'definite_scam'] as const;
const RISK_RANK: Record<ScreeningVerdict['risk'], number> = { safe: 0, suspicious: 1, likely_scam: 2, definite_scam: 3 };

/** Longest body or subject this module reads. Past it the rest is not scanned or summarised. */
export const MAX_MESSAGE_BODY_CHARS = 8000;
export const MAX_SUBJECT_CHARS = 300;
const MAX_SUMMARY_CHARS = 280;
const MAX_ADDRESS_CHARS = 254;
/** The pattern check's own "block" line: the SMS lane stops any sender's text at this score. */
const DEFINITE_SCAM_CONFIDENCE = 80;

/** What the message classifier says a text or email is about, once it has been checked. */
export type MessageClassification = {
  action: ScreeningVerdict['action'];
  urgency: ScreeningVerdict['urgency'];
  risk: ScreeningVerdict['risk'];
  intent: ScreeningIntent;
  needsParent: boolean;
  summary: string;
};

function oneOf<T extends string>(allowed: readonly T[], value: unknown): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** One line, no control characters, bounded. Model and sender text both go through it. */
export function oneLine(text: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * Check the classifier's output by MEMBERSHIP, not presence, as parseDecision
 * in ai-screen.ts does for calls. It accepts the model's raw text (the first
 * JSON object in it) or an already-parsed object. Any field outside its allowed
 * set, or a `needsParent` that is not a real boolean, makes the whole answer no
 * answer (null), and the caller then fails safe.
 */
export function parseMessageClassification(raw: unknown): MessageClassification | null {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    const match = raw.match(/\{[^{}]*\}/);
    if (!match) return null;
    try { value = JSON.parse(match[0]); } catch { return null; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  const action = oneOf(ACTIONS, r.action);
  const urgency = oneOf(URGENCIES, r.urgency);
  const risk = oneOf(RISKS, r.risk);
  const intent = oneOf(SCREENING_INTENTS, r.intent);
  if (!action || !urgency || !risk || !intent || typeof r.needsParent !== 'boolean') return null;
  const summary = typeof r.summary === 'string' ? oneLine(r.summary, MAX_SUMMARY_CHARS) : '';
  return { action, urgency, risk, intent, needsParent: r.needsParent, summary };
}

/** The risk a scam detection result stands for, on the screening scale. */
export function riskFromScam(scam: ScamDetectionResult | null | undefined): ScreeningVerdict['risk'] {
  if (!scam) return 'safe';
  const confidence = Number.isFinite(scam.confidence) ? scam.confidence : 0;
  if (scam.isScam && confidence >= DEFINITE_SCAM_CONFIDENCE) return 'definite_scam';
  if (scam.isScam) return 'likely_scam';
  if (confidence >= 20) return 'suspicious';
  return 'safe';
}

/**
 * Turn the scam check (the deterministic patterns, or detectScamWithAI, which
 * falls back to them) and the classifier's answer into one verdict for
 * decideHandoff.
 *
 * The scam signal and the classifier are combined by taking the WORSE risk, so a
 * classifier talked into "safe" cannot clear a message the patterns flagged.
 * With no classification, or one that does not check out, the verdict is "take a
 * message" (`voicemail`) at low urgency: the bot keeps it, never connects it.
 */
export function verdictFromSignals(input: {
  scam?: ScamDetectionResult | null;
  /** The classifier's answer: raw model text, a parsed object, or an already-checked classification. */
  classification?: unknown;
}): ScreeningVerdict {
  const scamRisk = riskFromScam(input.scam);
  const checked = parseMessageClassification(input.classification);
  if (!checked) {
    const scam = RISK_RANK[scamRisk] >= RISK_RANK.likely_scam;
    return { action: 'voicemail', urgency: 'low', risk: scamRisk, intent: scam ? 'scam' : 'other', needsParent: false };
  }
  const risk = RISK_RANK[scamRisk] > RISK_RANK[checked.risk] ? scamRisk : checked.risk;
  return { action: checked.action, urgency: checked.urgency, risk, intent: checked.intent, needsParent: checked.needsParent };
}

export type MessageMemberSettings = {
  stage: MemberStage;
  /** The member's "known contacts reach me directly" preference (a parent's setting for a teen or child). */
  knownReachDirectly: boolean;
  /** A parent's control for a teen: may the bot put unknown senders through? */
  teenUnknownMayConnect: boolean;
};

export type MessageScreenInput = MessageMemberSettings & {
  channel: MessageChannel;
  knownContact: boolean;
  parents: HandoffParent[];
  body: string;
  subject?: string | null;
  /** The screening verdict, from verdictFromSignals. Only read when the bot screens the message. */
  verdict: ScreeningVerdict;
};

export type MessageScreenResult = {
  /** True when the sender is known and the member's preference lets them through: no screening by the bot. */
  skipBot: boolean;
  handoff: Handoff;
  /** The deterministic pattern check found a scam signal in the text itself. */
  scamFlagged: boolean;
};

/** Deterministic scam patterns over the subject and body, bounded. Sender number only for texts. */
function patternScam(channel: MessageChannel, body: string, subject?: string | null, from?: string | null): ScamDetectionResult {
  const text = [subject ? subject.slice(0, MAX_SUBJECT_CHARS) : '', body.slice(0, MAX_MESSAGE_BODY_CHARS)].filter(Boolean).join('\n');
  return detectScamFromText(text, channel === 'text' && from ? from : undefined);
}

/**
 * Screen one inbound text or email for a member. See the rules at the top of
 * this file. The caller decides `knownContact` from the family's trust graph
 * (isKnownContact), and passes the member's settings and the family's parents
 * (active members with the parent role, never the member).
 */
export function screenInboundMessage(input: MessageScreenInput & { from?: string | null }): MessageScreenResult {
  const parentIds = input.parents.map(p => p.memberId);
  const minor = input.stage !== 'adult';

  if (knownContactSkipsBot(input)) {
    const scam = patternScam(input.channel, input.body, input.subject, input.from);
    const risk = riskFromScam(scam);
    // Stopped whoever sent it: the SMS lane already blocks any sender's text at this score.
    if (risk === 'definite_scam') return { skipBot: true, handoff: { kind: 'end', reason: 'scam', reportTo: minor ? parentIds : [] }, scamFlagged: true };
    return { skipBot: true, handoff: { kind: 'connect_member', route: 'inbox' }, scamFlagged: scam.isScam };
  }

  const handoff = decideHandoff({
    channel: input.channel,
    stage: input.stage,
    knownContact: input.knownContact,
    knownReachDirectly: input.knownReachDirectly,
    teenUnknownMayConnect: input.teenUnknownMayConnect,
    forwardedFromMember: false,
    memberHasPhone: false,
    verdict: input.verdict,
    parents: input.parents,
  });
  return { skipBot: false, handoff, scamFlagged: RISK_RANK[input.verdict.risk] >= RISK_RANK.likely_scam };
}

/** Parents the handoff puts this message in front of, for the Chief of Staff to tell. */
export function parentsToTell(handoff: Handoff): string[] {
  if (handoff.kind === 'connect_parent') return [handoff.parentId];
  if (handoff.kind === 'end') return handoff.reportTo;
  if (handoff.kind === 'take_message') return handoff.notifyParents;
  return [];
}

export type InboundEmailInput = {
  /** The sender's address as the mail provider reported it. Shown, never followed. */
  fromAddress: string;
  subject: string;
  body: string;
  /** The caller looks the sender up in the family's trust graph (isKnownContact). */
  knownContact: boolean;
  member: MessageMemberSettings & { name: string };
  parents: HandoffParent[];
  /** The classifier's answer for this email (message-classify-ai.ts), raw or parsed. Absent or garbled fails safe. */
  classification?: unknown;
};

export type InboundEmailResult = MessageScreenResult & {
  verdict: ScreeningVerdict;
  /** One line about the email, for the member's inbox and the Chief of Staff. */
  summary: string;
  /** What the member's bot hands the Chief of Staff when a parent has to see this email; null otherwise. */
  chiefOfStaffNote: string | null;
};

/**
 * Screen one email that arrived in a member's linked personal or work mailbox.
 * Pure: the mail lane reads the message and the family's settings, calls the
 * classifier if it wants one, and acts on what this returns. The body and
 * subject are bounded here, whatever the caller passes.
 */
export function screenInboundEmail(input: InboundEmailInput): InboundEmailResult {
  const fromAddress = oneLine(input.fromAddress, MAX_ADDRESS_CHARS) || 'An unknown sender';
  const subject = oneLine(input.subject, MAX_SUBJECT_CHARS);
  const body = input.body.slice(0, MAX_MESSAGE_BODY_CHARS);
  const classification = parseMessageClassification(input.classification);
  const verdict = verdictFromSignals({ scam: patternScam('email', body, subject), classification });
  const screened = screenInboundMessage({
    channel: 'email', stage: input.member.stage, knownContact: input.knownContact,
    knownReachDirectly: input.member.knownReachDirectly, teenUnknownMayConnect: input.member.teenUnknownMayConnect,
    parents: input.parents, body, subject, verdict,
  });
  const summary = classification?.summary || (subject ? `Subject: ${subject}` : 'An email with no subject.');
  const note = parentsToTell(screened.handoff).length
    ? chiefOfStaffNote({
      channel: 'email', from: fromAddress, memberName: oneLine(input.member.name, 80) || 'a family member',
      summary: screened.handoff.kind === 'end' ? `It looked like a scam and was stopped. ${summary}` : summary,
      urgency: verdict.urgency,
    })
    : null;
  return { ...screened, verdict, summary, chiefOfStaffNote: note };
}
