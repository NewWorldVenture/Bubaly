// The server wiring for specialist agents: the real tool registry, the real
// executor (trust gate on) and the family's own Bubaly settings.
import 'server-only';
import type { ServiceScope } from '@/lib/services/types';
import { executeTool } from '@/lib/ai/tools/execute';
import { listTools } from '@/lib/ai/tools/registry';
import { loadAISettings } from '@/lib/services/ai-settings';
import { defaultSpecialistEngine, type SpecialistEngine } from './engine';
import { specialistEngineFor } from './runtime-server';
import type { SpecialistLevel } from './guardrails';
import {
  runApprovedProposal, runSpecialist,
  type AgentReport, type ApprovedRun, type HeldProposal, type RunnerDeps,
} from './runner';

function deps(engine?: SpecialistEngine): RunnerDeps {
  return {
    engine: engine ?? defaultSpecialistEngine(),
    tools: listTools(),
    // Never `skipTrust`: the family's trust settings apply to every call a specialist makes.
    execute: (scope, name, args) => executeTool(scope, name, args),
  };
}

/** One specialist turn for the person in `scope`, read against the family's current Bubaly settings. */
export async function runSpecialistForFamily(
  scope: ServiceScope,
  agentKey: string,
  text: string,
  grantedLevel: SpecialistLevel,
  engine?: SpecialistEngine,
): Promise<AgentReport | { error: string }> {
  const settings = await loadAISettings(scope);
  if (!settings.ok) return { error: 'Couldn’t read your family’s Bubaly settings, so nothing was done.' };
  return runSpecialist(
    { scope, agentKey, text, grantedLevel, settings: settings.data, timezone: scope.tz },
    deps(engine ?? await specialistEngineFor(scope)),
  );
}

/** Run a held proposal after `approvedBy` said yes to it. */
export function runApprovedSpecialistProposal(
  scope: ServiceScope,
  proposal: HeldProposal,
  approval: { approvedBy: string; grantedLevel: SpecialistLevel },
): Promise<ApprovedRun> {
  return runApprovedProposal(scope, proposal, approval, deps());
}
