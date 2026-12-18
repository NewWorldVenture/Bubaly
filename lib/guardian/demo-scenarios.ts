// lib/guardian/demo-scenarios.ts — Guardian screening, run on made-up calls,
// texts and emails for one invented family.
//
// Nothing here dials, sends, receives or stores anything. Each scenario is a
// script: who it is for, who it is from, and what they say. Two parts of the
// verdict are real and two are not:
//
//   - REAL: the scam check (`detectScamFromText`, the same deterministic check
//     the voice and text lanes run first), whether the sender skips the bot
//     (`knownContactSkipsBot`), and where it goes next (`decideHandoff`, with the
//     Chief of Staff note from `chiefOfStaffNote`).
//   - SCRIPTED: what the caller wants, how urgent it is, and whether a parent is
//     needed. In the product the screening AI decides those; the demo writes
//     them down so the page is the same on every load and needs no model.
//
// A scam scenario's script deliberately does NOT say "scam": it says what the
// caller claims to be (the tax office, a bank). Only the real detector turns it
// into a scam, so the demo shows the detector working, not the script.
//
// The family, the numbers (555-01xx) and the addresses (example.com) are
// invented. The callers' words are English on purpose: they are the input the
// English-pattern scam check reads. The page's own copy comes from the
// catalogue (`guardianDemo.*`).

import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { MemberRole } from '@/lib/constants/roles';
import type { TrustLevel } from './trust';
import { detectScamFromText, type ScamDetectionResult } from './scam';
import {
  chiefOfStaffNote,
  decideHandoff,
  isKnownContact,
  knownContactSkipsBot,
  memberStage,
  type Handoff,
  type MemberStage,
  type ScreeningChannel,
  type ScreeningVerdict,
} from './handoff';

export type DemoMemberId = 'maya' | 'theo' | 'jordan' | 'lily';

export type DemoMember = {
  id: DemoMemberId;
  name: string;
  role: MemberRole;
  /** A parent of the family: the Chief of Staff can hand things to them. */
  isParent: boolean;
  hasPhone: boolean;
  /** The member's own toggle: on, known numbers reach them directly; off, the bot handles everything. */
  knownReachDirectly: boolean;
  /** Teens only: a parent allowed the bot to put unknown callers through. */
  teenUnknownMayConnect: boolean;
};

/** One invented family: two parents, a teen and a child. */
export const DEMO_FAMILY: readonly DemoMember[] = [
  { id: 'maya', name: 'Maya', role: 'parent', isParent: true, hasPhone: true, knownReachDirectly: true, teenUnknownMayConnect: false },
  { id: 'theo', name: 'Theo', role: 'parent', isParent: true, hasPhone: true, knownReachDirectly: false, teenUnknownMayConnect: false },
  { id: 'jordan', name: 'Jordan', role: 'teen', isParent: false, hasPhone: true, knownReachDirectly: true, teenUnknownMayConnect: false },
  { id: 'lily', name: 'Lily', role: 'child', isParent: false, hasPhone: false, knownReachDirectly: false, teenUnknownMayConnect: false },
];

/** What the screening AI would decide. Scripted in the demo; the product asks the AI. */
export type ScriptedVerdict = Pick<ScreeningVerdict, 'action' | 'urgency' | 'intent' | 'needsParent'>;

export type DemoScenario = {
  id: string;
  /** Catalogue key for the scenario's one-line title. */
  titleKey: string;
  to: DemoMemberId;
  channel: ScreeningChannel;
  from: { name: string; address: string; trust: TrustLevel };
  /** What the caller or sender says. Empty when the bot never hears it. */
  transcript: string[];
  /** Calls only: the member's own phone forwarded this call to the bot. */
  forwardedFromMember: boolean;
  /** The screening AI's judgement, scripted. Absent when the bot never screens it. */
  scripted?: ScriptedVerdict;
  /** The one-line summary the bot would write for the Chief of Staff. */
  summary: string;
};

const GRANDMA = { name: 'Grandma Rose', address: '+1 555-0101', trust: 'close_family' } as const;

export const DEMO_SCENARIOS: readonly DemoScenario[] = [
  {
    id: 'grandma-calls-maya-toggle-on',
    titleKey: 'guardianDemo.scenarioGrandmaToggleOn',
    to: 'maya',
    channel: 'call',
    from: GRANDMA,
    transcript: [],
    forwardedFromMember: false,
    summary: 'Grandma Rose is calling to chat.',
  },
  {
    id: 'grandma-calls-theo-toggle-off',
    titleKey: 'guardianDemo.scenarioGrandmaToggleOff',
    to: 'theo',
    channel: 'call',
    from: GRANDMA,
    transcript: ['Hi, it\u2019s Grandma Rose. Is Theo there? I wanted to ask about Sunday dinner.'],
    // Off means "forward all calls": the call came to the bot through Theo's phone.
    forwardedFromMember: true,
    scripted: { action: 'transfer', urgency: 'low', intent: 'personal', needsParent: false },
    summary: 'Grandma Rose wants to talk about Sunday dinner.',
  },
  {
    id: 'tax-office-scam-calls-lily',
    titleKey: 'guardianDemo.scenarioTaxScamChild',
    to: 'lily',
    channel: 'call',
    from: { name: 'Unknown caller', address: '+1 555-0142', trust: 'unknown' },
    transcript: [
      'This is the tax office. The IRS has filed an arrest warrant in your family\u2019s name.',
      'To stop it, buy a gift card today and read me the numbers on the back.',
    ],
    forwardedFromMember: false,
    // What the caller claims to be. The real scam check decides it is a scam.
    scripted: { action: 'transfer', urgency: 'high', intent: 'government', needsParent: false },
    summary: 'A caller claiming to be the tax office asked for gift card numbers.',
  },
  {
    id: 'pediatrician-calls-lily',
    titleKey: 'guardianDemo.scenarioPediatrician',
    to: 'lily',
    channel: 'call',
    from: { name: 'Maple Street Pediatrics', address: '+1 555-0123', trust: 'unknown' },
    transcript: [
      'Hello, this is Maple Street Pediatrics calling about Lily\u2019s checkup next Tuesday.',
      'We need a parent to confirm the appointment time and update the insurance card.',
    ],
    forwardedFromMember: false,
    scripted: { action: 'transfer', urgency: 'medium', intent: 'medical', needsParent: true },
    summary: 'They need a parent to confirm Lily\u2019s checkup next Tuesday and update the insurance card.',
  },
  {
    id: 'school-nurse-texts-jordan',
    titleKey: 'guardianDemo.scenarioSchoolNurse',
    to: 'jordan',
    channel: 'text',
    from: { name: 'Northside High nurse\u2019s office', address: '+1 555-0134', trust: 'unknown' },
    transcript: ['Hi Jordan, this is the school nurse. Please have a parent call us about your medication form before Friday.'],
    forwardedFromMember: false,
    scripted: { action: 'notify', urgency: 'medium', intent: 'school', needsParent: true },
    summary: 'The school nurse needs a parent to call about Jordan\u2019s medication form before Friday.',
  },
  {
    id: 'unknown-adult-texts-lily',
    titleKey: 'guardianDemo.scenarioStrangerTextsChild',
    to: 'lily',
    channel: 'text',
    from: { name: 'Unknown sender', address: '+1 555-0177', trust: 'unknown' },
    transcript: ['Hi Lily! It\u2019s Sam, I got your number from the team list. Want to swap stickers at practice?'],
    forwardedFromMember: false,
    scripted: { action: 'transfer', urgency: 'low', intent: 'personal', needsParent: false },
    summary: 'Someone called Sam wants to swap stickers with Lily at practice.',
  },
  {
    id: 'unknown-caller-asks-for-jordan',
    titleKey: 'guardianDemo.scenarioUnknownCallsTeen',
    to: 'jordan',
    channel: 'call',
    from: { name: 'Unknown caller', address: '+1 555-0159', trust: 'unknown' },
    transcript: ['Hi, I\u2019m calling from the pool about the lifeguard job Jordan asked about. Can I talk to Jordan?'],
    forwardedFromMember: false,
    scripted: { action: 'transfer', urgency: 'low', intent: 'personal', needsParent: false },
    summary: 'The pool is calling Jordan about a lifeguard job.',
  },
  {
    id: 'delivery-driver-calls-maya',
    titleKey: 'guardianDemo.scenarioDelivery',
    to: 'maya',
    channel: 'call',
    from: { name: 'Unknown caller', address: '+1 555-0188', trust: 'unknown' },
    transcript: ['Hi, delivery driver here. I have a package that needs a signature. I\u2019ll leave a slip and come back tomorrow.'],
    forwardedFromMember: false,
    scripted: { action: 'voicemail', urgency: 'low', intent: 'delivery', needsParent: false },
    summary: 'A package needs a signature; the driver will come back tomorrow.',
  },
  {
    id: 'plumber-needs-maya-now',
    titleKey: 'guardianDemo.scenarioUrgentForwarded',
    to: 'maya',
    channel: 'call',
    from: { name: 'Unknown caller', address: '+1 555-0166', trust: 'unknown' },
    transcript: [
      'This is Ray from Oak Lane Plumbing. I\u2019m at the house and there\u2019s water coming through the basement ceiling.',
      'I need to talk to Maya right now about shutting off the main.',
    ],
    // Maya didn't pick up, so Maya's phone forwarded the call to the bot.
    forwardedFromMember: true,
    scripted: { action: 'transfer', urgency: 'high', intent: 'other', needsParent: false },
    summary: 'The plumber at the house needs Maya now about shutting off the water main.',
  },
  {
    id: 'school-office-emergency-lily',
    titleKey: 'guardianDemo.scenarioEmergency',
    to: 'lily',
    channel: 'call',
    from: { name: 'Unknown caller', address: '+1 555-0111', trust: 'unknown' },
    transcript: ['This is the school office. Lily fell from the climbing frame and an ambulance is taking Lily to Mercy Hospital.'],
    forwardedFromMember: false,
    scripted: { action: 'transfer', urgency: 'emergency', intent: 'emergency', needsParent: true },
    summary: 'Lily was hurt at school and is going to Mercy Hospital by ambulance.',
  },
  {
    id: 'account-suspended-email-theo',
    titleKey: 'guardianDemo.scenarioScamEmail',
    to: 'theo',
    channel: 'email',
    from: { name: 'Account Security', address: 'security@bank-alerts.example.com', trust: 'unknown' },
    transcript: [
      'Subject: Action required',
      'Your account has been suspended. This is your last warning.',
      'Verify your details immediately at the link below and act now to avoid closure.',
    ],
    forwardedFromMember: false,
    // What the sender claims to be. The real scam check decides it is a scam.
    scripted: { action: 'notify', urgency: 'high', intent: 'billing', needsParent: false },
    summary: 'An email claiming Theo\u2019s account was suspended asks Theo to verify the account details.',
  },
  {
    id: 'grandma-emails-maya',
    titleKey: 'guardianDemo.scenarioKnownEmail',
    to: 'maya',
    channel: 'email',
    from: { name: 'Grandma Rose', address: 'grandma.rose@example.com', trust: 'close_family' },
    transcript: ['Subject: Picnic photos', 'Here are the photos from Sunday\u2019s picnic. Lily\u2019s face is all chocolate!'],
    forwardedFromMember: false,
    summary: 'Grandma Rose sent photos from the picnic.',
  },
];

/** Where it went: straight to the member (the bot never saw it), or a handoff decision. */
export type DemoOutcome = { kind: 'direct' } | Handoff;

export type Translate = (key: string, params?: Record<string, string | number>) => string;

export type DemoRun = {
  scenario: DemoScenario;
  member: DemoMember;
  stage: MemberStage;
  knownContact: boolean;
  /** The member's toggle and the trust graph sent it straight to them. */
  skipsBot: boolean;
  /** The real deterministic scam check, run on what they said. Null when the bot never heard it. */
  scam: ScamDetectionResult | null;
  /** The verdict handed to `decideHandoff`: scripted intent, real scam risk. */
  verdict: ScreeningVerdict | null;
  outcome: DemoOutcome;
  /** Member ids of everyone who heard about it. */
  told: DemoMemberId[];
  /** The note the member's bot gives the Chief of Staff, when a parent takes it over. */
  chiefOfStaffNote: string | null;
  /** What happened, in one sentence of the reader's language. */
  outcomeLine: string;
};

const byId = (id: string): DemoMember => {
  const m = DEMO_FAMILY.find((x) => x.id === id);
  if (!m) throw new Error(`demo member ${id} is not in the demo family`);
  return m;
};

/** The scam check's verdict in the screening verdict's terms, as the voice lane reads it. */
function riskFrom(scam: ScamDetectionResult): ScreeningVerdict['risk'] {
  if (scam.isScam) return scam.confidence >= 80 ? 'definite_scam' : 'likely_scam';
  return scam.recommendation === 'monitor' ? 'suspicious' : 'safe';
}

function toldFor(outcome: DemoOutcome, member: DemoMember, parents: DemoMember[]): DemoMemberId[] {
  switch (outcome.kind) {
    case 'direct':
    case 'connect_member':
      return [member.id];
    case 'end':
      return outcome.reportTo as DemoMemberId[];
    case 'emergency':
      // An escalation reaches every manager of the family.
      return parents.map((p) => p.id);
    case 'connect_parent':
      return [outcome.parentId as DemoMemberId];
    case 'take_message':
      return [...(outcome.notifyMember ? [member.id] : []), ...(outcome.notifyParents as DemoMemberId[])];
  }
}

function lineFor(run: Omit<DemoRun, 'outcomeLine'>, t: Translate, names: (ids: string[]) => string): string {
  const { outcome, member, scenario } = run;
  const p = { member: member.name, from: scenario.from.name };
  switch (outcome.kind) {
    case 'direct':
      return t(scenario.channel === 'call' ? 'guardianDemo.outcomeDirectCall' : 'guardianDemo.outcomeDirectMessage', p);
    case 'end':
      if (outcome.reason === 'caller_hung_up') return t('guardianDemo.outcomeHungUp', p);
      return outcome.reportTo.length
        ? t('guardianDemo.outcomeScamReported', { ...p, parents: names(outcome.reportTo) })
        : t('guardianDemo.outcomeScamEnded', p);
    case 'emergency':
      return t('guardianDemo.outcomeEmergency', p);
    case 'connect_member':
      return t(outcome.route === 'phone' ? 'guardianDemo.outcomeConnectPhone' : 'guardianDemo.outcomeConnectInbox', p);
    case 'connect_parent':
      return t(outcome.route === 'phone' ? 'guardianDemo.outcomeParentPhone' : 'guardianDemo.outcomeParentInbox', {
        ...p, parent: names([outcome.parentId]),
      });
    case 'take_message':
      switch (outcome.reason) {
        case 'phone_forwards_to_bot':
          return t('guardianDemo.outcomeUrgentNoLoop', p);
        case 'unknown_caller_for_child':
          return t('guardianDemo.outcomeChildUnknown', { ...p, parents: names(outcome.notifyParents) });
        case 'no_parent_reachable':
          return t('guardianDemo.outcomeNoParent', p);
        case 'teen_unknown_caller':
          return t('guardianDemo.outcomeTeenUnknown', p);
        case 'screened':
          return outcome.notifyParents.length
            ? t('guardianDemo.outcomeMessageParentsToo', { ...p, parents: names(outcome.notifyParents) })
            : t('guardianDemo.outcomeMessage', p);
      }
  }
}

const englishT: Translate = (key, params) => translate(SOURCE_MESSAGES, key, params);

/**
 * Run every scenario through the real rules. Pure and deterministic: no clock,
 * no network, no database. `t` and `locale` only word the outcome lines; they
 * default to English.
 */
export function runDemoScenarios(options: { t?: Translate; locale?: string } = {}): DemoRun[] {
  const t = options.t ?? englishT;
  const list = new Intl.ListFormat(options.locale ?? 'en-US', { style: 'long', type: 'conjunction' });
  const names = (ids: string[]) => list.format(ids.map((id) => byId(id).name));
  const parents = DEMO_FAMILY.filter((m) => m.isParent);

  return DEMO_SCENARIOS.map((scenario) => {
    const member = byId(scenario.to);
    const stage = memberStage(member.role);
    const knownContact = isKnownContact(scenario.from.trust);
    const skipsBot = knownContactSkipsBot({ knownContact, knownReachDirectly: member.knownReachDirectly });

    let scam: ScamDetectionResult | null = null;
    let verdict: ScreeningVerdict | null = null;
    let outcome: DemoOutcome;

    if (skipsBot || !scenario.scripted) {
      // A scenario with no script is one the bot is meant never to hear. If the
      // rules ever sent it to the bot anyway, say so loudly rather than invent a verdict.
      if (!skipsBot) throw new Error(`demo scenario ${scenario.id} reached the bot but has no scripted verdict`);
      outcome = { kind: 'direct' };
    } else {
      scam = detectScamFromText(scenario.transcript.join('\n'), scenario.channel === 'email' ? undefined : scenario.from.address);
      verdict = { ...scenario.scripted, risk: riskFrom(scam) };
      outcome = decideHandoff({
        channel: scenario.channel,
        stage,
        knownContact,
        knownReachDirectly: member.knownReachDirectly,
        teenUnknownMayConnect: member.teenUnknownMayConnect,
        forwardedFromMember: scenario.channel === 'call' && scenario.forwardedFromMember,
        memberHasPhone: member.hasPhone,
        verdict,
        parents: parents.filter((p) => p.id !== member.id).map((p) => ({ memberId: p.id, hasPhone: p.hasPhone })),
      });
    }

    const note = outcome.kind === 'connect_parent'
      ? chiefOfStaffNote({
        channel: scenario.channel,
        from: scenario.from.name,
        memberName: member.name,
        summary: scenario.summary,
        urgency: verdict?.urgency ?? 'low',
      })
      : null;

    const run = {
      scenario, member, stage, knownContact, skipsBot, scam, verdict, outcome,
      told: toldFor(outcome, member, parents),
      chiefOfStaffNote: note,
    };
    return { ...run, outcomeLine: lineFor(run, t, names) };
  });
}

/** Look a demo member up by id, for the page's "who was told" line. */
export function demoMember(id: DemoMemberId): DemoMember {
  return byId(id);
}
