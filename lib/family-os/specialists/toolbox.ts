// Which of Bubaly's tools each specialist agent may reach for.
//
// PURE. A specialist is a named group of trust domains (lib/family-os/agents.ts),
// and every registry tool already carries one (lib/ai/tools/types.ts). So an
// agent's toolbox is simply the tools in its domains, plus a few shared reads
// every agent needs to know who is in the family. Nothing here grants a write:
// `decideCall` in ./guardrails still decides what happens to each call, and the
// executor's trust gate decides after that.
import { SPECIALIST_AGENT_BY_KEY } from '../agents';
import type { ToolFacts } from './guardrails';

export type ToolInfo = ToolFacts & { description: string };

/** Reads every agent may use: who is in the family. */
export const SHARED_READS = ['family.listMembers', 'family.resolveMember'] as const;

/**
 * Tools in another agent's domain that this agent's job needs to READ. Writes
 * are never borrowed: an agent changes only what its own domains cover.
 */
const BORROWED_READS: Record<string, string[]> = {
  school: ['calendar.searchEvents', 'calendar.findConflicts'],
  transport: ['calendar.searchEvents', 'calendar.findConflicts', 'calendar.findFreeSlots', 'sports.listPracticesBetween', 'school.listEventsBetween'],
  travel: ['calendar.searchEvents', 'calendar.findFreeSlots', 'documents.expiringBefore'],
  health: ['calendar.searchEvents', 'calendar.findFreeSlots'],
  finance: ['documents.expiringBefore'],
  memory: ['calendar.searchEvents', 'memory.recall'],
  assistant: ['calendar.searchEvents', 'reminders.listDue'],
  home: ['calendar.findFreeSlots'],
  shopping: ['meals.getMealPlan', 'meals.foodProfile'],
};

/**
 * Writes an agent owns although the tool's domain belongs to another group.
 * Some agents have few or no tools in their own domains yet (transportation,
 * photos), and a reminder or a calendar hold is how they get their work done.
 * The executor still evaluates each call in the TOOL's own domain, so the
 * family's setting for that domain decides, not this list.
 */
const OWN_TOOLS: Record<string, string[]> = {
  transport: ['reminders.create', 'calendar.createEvent'],
  health: ['reminders.create', 'calendar.createEvent'],
  school: ['reminders.create'],
  finance: ['reminders.create'],
  memory: ['memory.remember', 'memory.forget', 'notes.create'],
};

/** The tools an agent may propose, in registry order. An unknown agent gets the shared reads only. */
export function toolsForAgent<T extends ToolInfo>(agentKey: string, tools: readonly T[]): T[] {
  const agent = SPECIALIST_AGENT_BY_KEY[agentKey];
  const domains = new Set(agent?.domains ?? []);
  const borrowed = new Set(BORROWED_READS[agentKey] ?? []);
  const own = new Set(OWN_TOOLS[agentKey] ?? []);
  const shared = new Set<string>(SHARED_READS);
  return tools.filter((tool) =>
    domains.has(tool.domain)
    || shared.has(tool.name)
    || own.has(tool.name)
    || (tool.readOnly && borrowed.has(tool.name)));
}

/** True when `toolName` is in this agent's toolbox. The runner checks every proposal with it. */
export function agentMayUse(agentKey: string, toolName: string, tools: readonly ToolInfo[]): boolean {
  return toolsForAgent(agentKey, tools).some((tool) => tool.name === toolName);
}
