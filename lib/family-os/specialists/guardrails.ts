// What each specialist agent may never do, and the checkpoint every one of its
// actions needs (spec §4 and §10).
//
// PURE: no database, no model, no runtime imports. The runner asks two
// questions here before anything reaches the executor:
//
//   1. `checkRequest` — may this agent take this request at all? Health never
//      diagnoses or prescribes, Finance never moves money, nobody buys. A
//      refused request comes back with a sentence a person can read and the
//      thing the agent CAN do instead.
//   2. `decideCall` — for one proposed tool call, run it now, hold it as a
//      proposal for a person to approve, keep it as a recommendation only, or
//      refuse it. The answer depends on the tool (read or write, risk,
//      capability), the agent's own limits, and the permission level the
//      person granted their bot.
//
// The executor's trust gate (lib/ai/tools/execute.ts) still runs on every call
// that gets through here, so these rules can only make Bubaly MORE careful
// than the family's own trust settings, never less.

/** Spec §10 action levels, lowest first. Matches `PERMISSION_LEVELS` in lib/family-os/types.ts (PR #1221); unify when both land. */
export const SPECIALIST_LEVELS = ['observe', 'recommend', 'draft', 'execute_with_approval', 'preauthorized'] as const;
export type SpecialistLevel = (typeof SPECIALIST_LEVELS)[number];

export function isSpecialistLevel(value: unknown): value is SpecialistLevel {
  return typeof value === 'string' && (SPECIALIST_LEVELS as readonly string[]).includes(value);
}

/** The smaller of two levels: an agent never acts above its own ceiling or above what the person granted. */
export function minLevel(a: SpecialistLevel, b: SpecialistLevel): SpecialistLevel {
  return SPECIALIST_LEVELS.indexOf(a) <= SPECIALIST_LEVELS.indexOf(b) ? a : b;
}

/** The facts about a tool the guardrails read. A registry `ToolDefinition` satisfies it. */
export type ToolFacts = {
  name: string;
  domain: string;
  capability: string;
  risk: 'low' | 'medium' | 'high';
  readOnly: boolean;
};

export type AgentLimits = {
  /** The highest level this agent ever acts at, whatever the person granted. */
  ceiling: SpecialistLevel;
  /** Every write this agent proposes waits for a person, even at `preauthorized`. */
  writesNeedApproval: boolean;
  /** Requests this agent refuses outright, each with what it says instead. */
  refusals: Array<{ pattern: RegExp; reason: string; unless?: RegExp }>;
  /** One line on the agent's hard limit, shown in its prompt and on the dashboard. */
  limit: string;
};

const MONEY_MOVEMENT = /\b(transfer|wire|venmo|zelle|send (?:\$|money|cash|funds)|pay (?:off|for|the|my|our|this|that|him|her|them)\b|make (?:a )?payment|invest|buy (?:stocks?|shares?|crypto|bitcoin)|sell (?:stocks?|shares?)|withdraw|move (?:money|funds|cash)|deposit)\b/i;
const PURCHASE = /\b(buy|order|purchase|check ?out|place (?:an |the )?order|pay for)\b/i;
// "renew/refill a prescription" is the Health agent's job; deciding what someone
// should take, or what is wrong with them, is not.
const DIAGNOSIS = /\b(diagnos\w*|what(?:['’]s| is) wrong with|is (?:it|this|that)(?: \w+)? (?:serious|cancer|an? infection|contagious)|should (?:i|we|he|she|they|my \w+) (?:take|stop taking|double)|how much \w+ should|what (?:dose|dosage)|(?:right|correct) (?:dose|dosage)|prescribe|treat(?:ment)? for|cure for|do (?:i|we|they) need antibiotics|safe to (?:take|give|double|mix|combine|stop)|double (?:the|a|her|his|their) dose)\b/i;

const NO_MONEY = 'I can’t move, send or invest money. I can track the bill, remind you before it’s due, or prepare a summary for you to act on.';
const NO_PURCHASE = 'I don’t buy anything on my own. I can build the list or cart for you to check out yourself.';
const NO_DIAGNOSIS = 'I can’t diagnose or give medical advice. I can book or remind you about an appointment with a clinician, or track a prescription renewal.';

/**
 * Asking to be REMINDED of, or to keep track of, something an agent may not do
 * is exactly its job: "remind me to pay the water bill on Friday" is Finance's
 * reminder, not a payment. Those phrasings pass; the tool decision below still
 * refuses any call that would buy or move money.
 */
const KEEPING_TRACK = /\b(remind|reminder|keep track|track|note down|add (?:it )?to (?:my|the|our) (?:list|calendar)|when is|when['’]s|due (?:date|on))\b/i;
/** For Health the exemption is narrower: a reminder, or a question to bring to a clinician. */
const ASK_A_CLINICIAN = /\b(remind (?:me|us|\w+) to (?:call|book|ask|schedule|refill|renew|bring|mention)|ask (?:the |our |my )?(?:doctor|dentist|pediatrician|nurse|pharmacist|clinician))\b/i;

/** Every specialist, keyed like `SPECIALIST_AGENTS` in lib/family-os/agents.ts. */
export const AGENT_LIMITS: Record<string, AgentLimits> = {
  calendar: { ceiling: 'preauthorized', writesNeedApproval: false, refusals: [], limit: 'Commits other people’s time only with a person’s approval.' },
  school: { ceiling: 'preauthorized', writesNeedApproval: false, refusals: [], limit: 'Sends nothing to a school without a parent’s approval.' },
  health: {
    ceiling: 'execute_with_approval',
    writesNeedApproval: true,
    refusals: [{ pattern: DIAGNOSIS, reason: NO_DIAGNOSIS, unless: ASK_A_CLINICIAN }],
    limit: 'Never diagnoses, prescribes or makes medical decisions; every change waits for a person.',
  },
  finance: {
    ceiling: 'execute_with_approval',
    writesNeedApproval: true,
    refusals: [{ pattern: MONEY_MOVEMENT, reason: NO_MONEY, unless: KEEPING_TRACK }],
    limit: 'Never moves money, authorises transfers or invests; every change waits for a person.',
  },
  travel: { ceiling: 'preauthorized', writesNeedApproval: false, refusals: [{ pattern: PURCHASE, unless: KEEPING_TRACK, reason: 'I don’t book or pay for travel on my own. I can compare options and prepare a booking for you to approve.' }], limit: 'Compares and prepares; never books or pays without approval.' },
  home: { ceiling: 'preauthorized', writesNeedApproval: false, refusals: [{ pattern: MONEY_MOVEMENT, reason: NO_MONEY, unless: KEEPING_TRACK }], limit: 'Never hires or pays a contractor without approval.' },
  shopping: {
    ceiling: 'preauthorized',
    writesNeedApproval: false,
    refusals: [{ pattern: PURCHASE, reason: NO_PURCHASE, unless: KEEPING_TRACK }],
    limit: 'Never finalises a purchase; lists and carts only.',
  },
  transport: { ceiling: 'execute_with_approval', writesNeedApproval: true, refusals: [], limit: 'Never commits a driver without that person’s agreement.' },
  assistant: { ceiling: 'preauthorized', writesNeedApproval: false, refusals: [{ pattern: MONEY_MOVEMENT, reason: NO_MONEY, unless: KEEPING_TRACK }], limit: 'Acts only for the person it belongs to.' },
  memory: { ceiling: 'preauthorized', writesNeedApproval: false, refusals: [], limit: 'Shares a memory only with the people allowed to see it.' },
};

/** An unknown agent key is treated as the most careful one: observe only. */
export function limitsFor(agentKey: string): AgentLimits {
  return AGENT_LIMITS[agentKey] ?? { ceiling: 'observe', writesNeedApproval: true, refusals: [], limit: 'Unknown agent: reads only.' };
}

export type RequestCheck = { ok: true } | { ok: false; reason: string };

/** May this agent take this request at all? */
export function checkRequest(agentKey: string, text: string): RequestCheck {
  for (const rule of limitsFor(agentKey).refusals) {
    if (rule.unless?.test(text)) continue;
    if (rule.pattern.test(text)) return { ok: false, reason: rule.reason };
  }
  return { ok: true };
}

/**
 * Tools no specialist may run, whatever level it holds: anything that buys,
 * orders, pays or moves money. Matched on the tool name so a tool added later
 * under any domain is caught by its own name.
 */
const NEVER_RUN = /(^|\.)(buy|purchase|order|checkout|pay|transfer|invest|withdraw)\w*$/i;

export type CallDecision =
  /** Run it through the executor now (its trust gate still applies). */
  | { kind: 'run' }
  /** Hold it: a person approves it first, then `runApprovedProposal` runs it. */
  | { kind: 'needs_approval'; reason: string }
  /** The bot may only suggest this; nothing is prepared to run. */
  | { kind: 'recommend_only'; reason: string }
  | { kind: 'deny'; reason: string };

export type DecideInput = {
  agentKey: string;
  tool: ToolFacts;
  /** The level the person granted their bot (or the family's for the Chief of Staff). */
  grantedLevel: SpecialistLevel;
  /** The agent is paused or Bubaly is off for the family: reads only. */
  paused?: boolean;
};

export function decideCall({ agentKey, tool, grantedLevel, paused = false }: DecideInput): CallDecision {
  const limits = limitsFor(agentKey);
  const level = minLevel(limits.ceiling, grantedLevel);

  if (NEVER_RUN.test(tool.name) && !tool.readOnly) {
    return { kind: 'deny', reason: 'Bubaly never buys, pays or moves money on its own.' };
  }
  if (tool.readOnly) {
    return { kind: 'run' };
  }
  if (paused) return { kind: 'recommend_only', reason: 'This bot is paused, so it only suggests.' };
  if (level === 'observe') return { kind: 'deny', reason: 'This bot is set to observe only.' };
  if (level === 'recommend') return { kind: 'recommend_only', reason: 'This bot is set to recommend only.' };
  if (level === 'draft') return { kind: 'needs_approval', reason: 'This bot prepares drafts; a person decides.' };
  if (limits.writesNeedApproval) return { kind: 'needs_approval', reason: limits.limit };
  if (level === 'execute_with_approval') return { kind: 'needs_approval', reason: 'This bot acts after a person approves.' };
  // preauthorized: only narrow, low-risk work runs unattended (spec §10 level 4).
  if (tool.risk !== 'low' || tool.capability === 'delete') {
    return { kind: 'needs_approval', reason: 'Bigger or harder-to-undo changes always wait for a person.' };
  }
  return { kind: 'run' };
}
