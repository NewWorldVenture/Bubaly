// One turn of one specialist agent (spec §4, §10, §13).
//
// The order is the point:
//
//   1. The agent's hard limits (./guardrails `checkRequest`). Health never
//      diagnoses, Finance never moves money, nobody buys. A refused request
//      never reaches the model.
//   2. The family's switch for the agent (lib/family-os/agents `agentState`).
//      Bubaly off: nothing runs. Agent paused: it may look things up and
//      suggest, nothing else.
//   3. The engine proposes calls from this agent's toolbox only (./toolbox),
//      and `parseProposals` drops anything outside it.
//   4. Each call gets a decision (`decideCall`): reads run; writes run only at
//      `preauthorized` for low-risk work the agent's limits allow; everything
//      else comes back as a proposal for a person to approve, or as a
//      suggestion only.
//   5. What runs goes through `executeTool`, whose trust gate still applies,
//      so a call this file lets through can still be held for approval or
//      denied by the family's own settings.
//
// The report never calls a thing done unless the executor said `ok` and its
// re-read did not say otherwise (§13). A mock engine's turn says it is a mock.
//
// Dependencies are passed in, so this file stays free of server imports and
// the tests drive it end to end with fakes. ./server wires the real ones.
import type { ServiceScope } from '@/lib/services/types';
import type { ToolOutcome } from '@/lib/ai/tools/types';
import { SPECIALIST_AGENT_BY_KEY, agentState, type AgentState } from '../agents';
import { checkRequest, decideCall, limitsFor, type CallDecision, type SpecialistLevel } from './guardrails';
import { toolsForAgent, type ToolInfo } from './toolbox';
import { parseProposals, type SpecialistEngine, type ToolProposal } from './engine';

/** A registry tool as the runner needs it. `input.safeParse` checks a held proposal's arguments up front. */
export type RunnerTool = ToolInfo & { input?: { safeParse: (value: unknown) => { success: boolean } } };

export type RunnerDeps = {
  engine: SpecialistEngine;
  tools: readonly RunnerTool[];
  execute: (scope: ServiceScope, name: string, args: unknown) => Promise<ToolOutcome>;
  now?: () => Date;
};

export type FamilySwitch = {
  enabled: boolean;
  behavior: 'recommend' | 'prepare' | 'execute';
  categoryBehavior: Record<string, 'recommend' | 'prepare' | 'execute'>;
};

export type SpecialistTurnInput = {
  scope: ServiceScope;
  agentKey: string;
  text: string;
  /** The level the person granted the bot acting for them (spec §10). */
  grantedLevel: SpecialistLevel;
  settings: FamilySwitch;
  timezone: string;
};

/** A write held for a person. The Chief of Staff shows it; `runApprovedProposal` runs it after a yes. */
export type HeldProposal = ToolProposal & {
  agentKey: string;
  familyId: string;
  reason: string;
  createdAt: string;
};

export type CallResult =
  | { tool: string; why: string; status: 'looked_up'; summary: string }
  | { tool: string; why: string; status: 'done'; summary: string; verified: boolean | null }
  | { tool: string; why: string; status: 'held_by_family_settings'; summary: string; approvalId: string | null }
  | { tool: string; why: string; status: 'needs_your_ok'; reason: string }
  | { tool: string; why: string; status: 'suggestion'; reason: string }
  | { tool: string; why: string; status: 'refused'; reason: string }
  | { tool: string; why: string; status: 'failed'; error: string };

export type AgentReport = {
  agentKey: string;
  agentName: string;
  engine: SpecialistEngine['kind'];
  state: AgentState;
  /** Set when the agent refused the request outright; nothing was proposed or run. */
  refusal: string | null;
  message: string;
  results: CallResult[];
  /** Writes held for a person's yes. */
  proposals: HeldProposal[];
  /** Tools the engine named that this agent may not use. Logged, never run. */
  dropped: string[];
  /** One line per change that really happened and was not contradicted by its re-read. */
  done: string[];
};

function emptyReport(agentKey: string, engine: SpecialistEngine['kind'], state: AgentState, message: string, refusal: string | null): AgentReport {
  return {
    agentKey,
    agentName: SPECIALIST_AGENT_BY_KEY[agentKey]?.name ?? agentKey,
    engine,
    state,
    refusal,
    message,
    results: [],
    proposals: [],
    dropped: [],
    done: [],
  };
}

function fromOutcome(call: ToolProposal, tool: RunnerTool, outcome: ToolOutcome): CallResult {
  const base = { tool: call.tool, why: call.why };
  switch (outcome.status) {
    case 'ok':
      return tool.readOnly
        ? { ...base, status: 'looked_up', summary: outcome.summary }
        : { ...base, status: 'done', summary: outcome.summary, verified: outcome.verified ?? null };
    case 'pending_approval':
      return { ...base, status: 'held_by_family_settings', summary: outcome.summary, approvalId: outcome.approvalId };
    case 'denied':
      return { ...base, status: 'refused', reason: outcome.reason };
    case 'error':
      return { ...base, status: 'failed', error: outcome.error };
  }
}

export async function runSpecialist(input: SpecialistTurnInput, deps: RunnerDeps): Promise<AgentReport> {
  const { scope, agentKey, text, grantedLevel, settings, timezone } = input;
  const agent = SPECIALIST_AGENT_BY_KEY[agentKey];
  if (!agent) return emptyReport(agentKey, deps.engine.kind, 'off', 'There is no bot by that name.', 'Unknown bot.');

  const state = agentState(settings, agent);

  // 1. Hard limits, before the model sees anything.
  const check = checkRequest(agentKey, text);
  if (!check.ok) return emptyReport(agentKey, deps.engine.kind, state, check.reason, check.reason);

  // 2. The family's switch.
  if (state === 'off') {
    return emptyReport(agentKey, deps.engine.kind, state, 'Bubaly is switched off for your family, so I didn’t do anything.', null);
  }
  const paused = state === 'paused';

  // 3. Ask the engine, offering only this agent's tools.
  const toolbox = toolsForAgent(agentKey, deps.tools);
  const now = deps.now?.() ?? new Date();
  let raw: unknown;
  try {
    raw = await deps.engine.propose({
      agentKey,
      text,
      tools: toolbox.map((t) => ({ name: t.name, description: t.description, readOnly: t.readOnly })),
      timezone,
      now,
    });
  } catch {
    return emptyReport(agentKey, deps.engine.kind, state, 'I couldn’t reach my engine just now, so I didn’t do anything.', null);
  }
  const parsed = parseProposals(raw, toolbox.map((t) => t.name));
  const report = emptyReport(agentKey, deps.engine.kind, state, parsed.message, null);
  report.dropped = parsed.dropped;
  const byName = new Map(toolbox.map((t) => [t.name, t]));

  // 4 + 5. Decide each call; run only what may run.
  for (const call of parsed.calls) {
    const tool = byName.get(call.tool)!;
    // "Limited": some of the agent's domains are paused. A write in one of those is a suggestion only.
    const domainPaused = paused || (settings.categoryBehavior[tool.domain] ?? settings.behavior) === 'recommend';
    const decision: CallDecision = decideCall({ agentKey, tool, grantedLevel, paused: domainPaused });
    const base = { tool: call.tool, why: call.why };

    if (decision.kind === 'deny') { report.results.push({ ...base, status: 'refused', reason: decision.reason }); continue; }
    if (decision.kind === 'recommend_only') { report.results.push({ ...base, status: 'suggestion', reason: decision.reason }); continue; }
    if (decision.kind === 'needs_approval') {
      if (tool.input && !tool.input.safeParse(call.args).success) {
        report.results.push({ ...base, status: 'failed', error: `The details for ${call.tool} were incomplete, so I didn’t prepare it.` });
        continue;
      }
      report.proposals.push({ ...call, agentKey, familyId: scope.familyId, reason: decision.reason, createdAt: now.toISOString() });
      report.results.push({ ...base, status: 'needs_your_ok', reason: decision.reason });
      continue;
    }

    const outcome = await deps.execute(scope, call.tool, call.args);
    const result = fromOutcome(call, tool, outcome);
    report.results.push(result);
    if (result.status === 'done' && result.verified !== false) report.done.push(result.summary);
  }
  return report;
}

/** How long a held proposal stays good. Older ones are asked again rather than run on a stale yes. */
export const PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;

export type ApprovedRun =
  | { status: 'ran'; result: CallResult; done: string | null }
  | { status: 'refused'; reason: string };

/**
 * Run a held proposal after a person said yes to it.
 *
 * The yes is to THIS proposal: same family, same agent, same tool and
 * arguments, still fresh. The guardrails are checked again (a tool that buys
 * or moves money is refused even with a yes), and the executor's trust gate
 * stays ON, so the family's own settings for that domain still apply. That can
 * mean a second approval for high-stakes domains; being asked twice is safer
 * than acting once on the wrong authority.
 */
export async function runApprovedProposal(
  scope: ServiceScope,
  proposal: HeldProposal,
  approval: { approvedBy: string; grantedLevel: SpecialistLevel },
  deps: Pick<RunnerDeps, 'tools' | 'execute' | 'now'>,
): Promise<ApprovedRun> {
  if (!approval.approvedBy) return { status: 'refused', reason: 'Nobody approved this.' };
  if (proposal.familyId !== scope.familyId) return { status: 'refused', reason: 'This was prepared for another family.' };
  const now = deps.now?.() ?? new Date();
  const age = now.getTime() - Date.parse(proposal.createdAt);
  if (!Number.isFinite(age) || age < 0 || age > PROPOSAL_TTL_MS) {
    return { status: 'refused', reason: 'This was prepared too long ago. Ask again and I’ll prepare it fresh.' };
  }
  const tool = toolsForAgent(proposal.agentKey, deps.tools).find((t) => t.name === proposal.tool);
  if (!tool) return { status: 'refused', reason: 'That bot can’t use this tool.' };
  // A yes lifts the agent's own "ask first", never its hard limits.
  const decision = decideCall({ agentKey: proposal.agentKey, tool, grantedLevel: approval.grantedLevel });
  if (decision.kind === 'deny' || decision.kind === 'recommend_only') return { status: 'refused', reason: decision.reason };
  if (limitsFor(proposal.agentKey).ceiling === 'observe') return { status: 'refused', reason: 'This bot only observes.' };

  const outcome = await deps.execute(scope, proposal.tool, proposal.args);
  const result = fromOutcome(proposal, tool, outcome);
  const done = result.status === 'done' && result.verified !== false ? result.summary : null;
  return { status: 'ran', result, done };
}
