// The boundary between a specialist agent and the model behind it.
//
// Every Family OS bot runs on Bubaly_Bot's own runtime (OpenRouter by default),
// configured once there with its keys kept server-side. This file is the one
// question a specialist asks it: "given this request and these tools, what
// would you call?" The answer is UNTRUSTED input, validated by
// `parseProposals` before anything acts on it, because a model's output is no
// more trustworthy than the email or message that prompted it.
//
// `MockSpecialistEngine` is deterministic and offline. Tests, the demo and any
// deployment without the runtime use it, and it says so in its `kind`, so no
// screen or report can present a mock answer as the real engine's.
//
// PURE: no database, no network.

export type EngineTool = { name: string; description: string; readOnly: boolean };

export type SpecialistAsk = {
  agentKey: string;
  /** The person's words, exactly as they wrote them. */
  text: string;
  /** Only the tools this agent may use (./toolbox). The engine never sees the rest. */
  tools: EngineTool[];
  /** Family-local context the engine needs to resolve "tomorrow". */
  timezone: string;
  now: Date;
};

export interface SpecialistEngine {
  readonly kind: 'mock' | 'bubaly_bot_runtime';
  propose(ask: SpecialistAsk): Promise<unknown>;
}

export type ToolProposal = {
  tool: string;
  args: Record<string, unknown>;
  /** Why the agent wants to call it, in a sentence a family member reads. */
  why: string;
};

export type ProposalSet = {
  /** What the agent says back, before any tool runs. */
  message: string;
  calls: ToolProposal[];
};

export const MAX_CALLS_PER_TURN = 5;

/**
 * Validate an engine answer against the tools this agent was offered.
 * Anything malformed is dropped, never repaired, and a call to a tool outside
 * the allowlist is dropped and noted, so a confused or manipulated model can't
 * reach a tool the agent was never given.
 */
export function parseProposals(raw: unknown, allowed: readonly string[]): ProposalSet & { dropped: string[] } {
  const dropped: string[] = [];
  const empty = (message: string) => ({ message, calls: [], dropped });
  if (!raw || typeof raw !== 'object') return empty('I couldn’t work out what to do with that.');
  const value = raw as Record<string, unknown>;
  const message = typeof value.message === 'string' && value.message.trim()
    ? value.message.trim().slice(0, 600)
    : '';
  const allow = new Set(allowed);
  const calls: ToolProposal[] = [];
  const rawCalls = Array.isArray(value.calls) ? value.calls : [];
  for (const item of rawCalls) {
    if (calls.length >= MAX_CALLS_PER_TURN) { dropped.push('(over the per-turn limit)'); continue; }
    if (!item || typeof item !== 'object') { dropped.push('(malformed call)'); continue; }
    const call = item as Record<string, unknown>;
    if (typeof call.tool !== 'string' || !allow.has(call.tool)) {
      dropped.push(typeof call.tool === 'string' ? call.tool.slice(0, 80) : '(unnamed tool)');
      continue;
    }
    const args = call.args && typeof call.args === 'object' && !Array.isArray(call.args)
      ? call.args as Record<string, unknown>
      : {};
    const why = typeof call.why === 'string' ? call.why.trim().slice(0, 200) : '';
    calls.push({ tool: call.tool, args, why });
  }
  return { message: message || (calls.length ? 'Here’s what I’d do.' : 'I don’t have a way to help with that yet.'), calls, dropped };
}

/**
 * Offline stand-in for the runtime. It answers a small, fixed set of request
 * shapes with READ calls only, so a mock can show what an agent would look up
 * but can never be the reason something in the family changes.
 */
export class MockSpecialistEngine implements SpecialistEngine {
  readonly kind = 'mock' as const;

  async propose({ agentKey, text, tools }: SpecialistAsk): Promise<ProposalSet> {
    const has = (name: string) => tools.some((t) => t.name === name && t.readOnly);
    const lower = text.toLowerCase();
    const calls: ToolProposal[] = [];
    const add = (tool: string, args: Record<string, unknown>, why: string) => { if (has(tool)) calls.push({ tool, args, why }); };

    switch (agentKey) {
      case 'calendar':
        add('calendar.findConflicts', {}, 'Check the coming days for clashes.');
        break;
      case 'school':
        if (/homework|due/.test(lower)) add('school.listHomeworkDue', {}, 'See what homework is due.');
        else add('school.listClasses', {}, 'See each child’s classes.');
        break;
      case 'finance':
        if (/subscription|recurring/.test(lower)) add('finances.recurringChanges', {}, 'Look for recurring charges that changed.');
        else add('finances.spendingByCategory', {}, 'Sum this month’s spending by category.');
        break;
      case 'travel':
        add('documents.expiringBefore', {}, 'Check for passports or documents that expire soon.');
        break;
      case 'home':
        add('home.listOpenMaintenance', {}, 'List open home maintenance.');
        break;
      case 'shopping':
        add('groceries.listOpen', {}, 'Read the open grocery list.');
        break;
      case 'assistant':
        add('reminders.listDue', {}, 'See which reminders are due.');
        break;
      case 'memory':
        add('memory.recall', { query: text.slice(0, 200) }, 'Look for what the family saved about this.');
        break;
      default:
        break;
    }
    return {
      message: calls.length ? 'Here’s what I’d check first (demo engine).' : 'The demo engine can’t help with that yet.',
      calls,
    };
  }
}

/** The offline engine. ./runtime-server picks the runtime engine instead when it is switched on and the person may use it. */
export function defaultSpecialistEngine(): SpecialistEngine {
  return new MockSpecialistEngine();
}
