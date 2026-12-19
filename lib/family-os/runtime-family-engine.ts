// The Chief of Staff's reading of a family request, on Bubaly_Bot's own
// runtime (OpenRouter by default), through the same signed bridge action the
// specialists use, `propose` (Bubaly_Bot apps/api/src/bubaly/propose.ts).
//
// The Chief of Staff offers the runtime exactly one "tool", `plan_family_event`.
// The runtime never runs it: if it names that tool, its arguments become the
// intent, which `parseFamilyIntent` then validates as untrusted input like any
// other engine answer. If it names nothing, the request is not a family event
// and goes to the specialists.
//
// If the runtime can't be reached, the offline engine answers instead and the
// workflow records `mock`, so a demo answer is never shown as the runtime's.
//
// PURE: the transport is injected (./server wires the real one).
import { MockBotEngine, type BotEngine, type InterpretInput } from './engine';
import type { ProposeRequest, ProposeTransport } from './specialists/runtime-engine';

export const CHIEF_OF_STAFF_AGENT_KEY = 'chief_of_staff';
export const PLAN_FAMILY_EVENT = 'plan_family_event';

const PLAN_DESCRIPTION =
  'Schedule ONE family meal or get-together on one day. args: {"title": short name, "dayKey": "YYYY-MM-DD" in the family time zone, '
  + '"startHour": 0-23, "endHour": 1-24 (local hours to search), "durationMin": 15-720, "participants": "adults" or "everyone"}.';

export function toInterpretRequest(input: InterpretInput): ProposeRequest {
  return {
    agentKey: CHIEF_OF_STAFF_AGENT_KEY,
    text: input.text.trim().slice(0, 2000),
    tools: [{ name: PLAN_FAMILY_EVENT, description: PLAN_DESCRIPTION.slice(0, 300), readOnly: false }],
    timezone: input.timezone,
    now: input.now.toISOString(),
  };
}

/** The runtime's answer, read as an intent. `parseFamilyIntent` validates the result. */
export function intentFromProposal(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return { kind: 'unsupported', reason: 'The engine returned nothing usable.' };
  const calls = Array.isArray((raw as Record<string, unknown>).calls) ? (raw as { calls: unknown[] }).calls : [];
  const plan = calls.find((c): c is { tool: string; args?: unknown } =>
    !!c && typeof c === 'object' && (c as Record<string, unknown>).tool === PLAN_FAMILY_EVENT);
  if (!plan) return { kind: 'other' };
  const args = plan.args && typeof plan.args === 'object' && !Array.isArray(plan.args) ? plan.args as Record<string, unknown> : {};
  return {
    kind: 'schedule_family_event',
    title: args.title,
    dayKey: args.dayKey,
    window: { startHour: args.startHour, endHour: args.endHour },
    durationMin: args.durationMin,
    participants: args.participants,
  };
}

export class RuntimeFamilyBotEngine implements BotEngine {
  /** Becomes `mock` when the runtime could not be reached and the offline engine answered. */
  kind: 'mock' | 'bubaly_bot_runtime' = 'bubaly_bot_runtime';

  constructor(private readonly send: ProposeTransport, private readonly fallback: BotEngine = new MockBotEngine()) {}

  async interpret(input: InterpretInput): Promise<unknown> {
    try {
      const answer = await this.send(toInterpretRequest(input));
      this.kind = 'bubaly_bot_runtime';
      return intentFromProposal(answer);
    } catch {
      this.kind = 'mock';
      return this.fallback.interpret(input);
    }
  }
}
