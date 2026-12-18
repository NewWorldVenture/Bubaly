// The family's bots, as the Family OS dashboard shows them (spec §4, §7, §15).
//
// Three tiers, as the spec's orchestration section names them:
//   1. Bubaly, the family's Chief of Staff — one per family.
//   2. A personal bot for each family member.
//   3. Specialist agents (Calendar, School, Health, ...) that work under Bubaly.
//
// A specialist agent is not a new runtime object. It is a named group of TRUST
// DOMAINS — the same strings the tool registry stamps on every tool and the
// trust engine evaluates. That is what makes "pause this bot" real: pausing an
// agent sets each of its domains to `recommend` in `family_ai_settings`
// (0257), and the trust engine denies every write in a `recommend` domain
// (lib/trust/engine.ts). Nothing here invents a second switch the gate does
// not read.
//
// Pure: no database, no React. The page and the server action both use it,
// and the tests cover it without a server.
import type { AISettings } from '@/lib/ai/family-settings';
import type { AutonomyBehavior } from '@/lib/trust/engine';

export type SpecialistAgent = {
  key: string;
  name: string;
  /** One sentence on what it looks after, in the family's words. */
  purpose: string;
  /** The trust domains it acts in. Pausing the agent sets each to `recommend`. */
  domains: string[];
  /** Where its work lives in the app today. */
  href: string;
};

/** Spec §4's ten agents, each mapped onto the trust domains its work already uses. */
export const SPECIALIST_AGENTS: SpecialistAgent[] = [
  { key: 'calendar', name: 'Calendar Bot', purpose: 'Events, clashes, finding times and reminders.', domains: ['calendar', 'scheduling'], href: '/dashboard/calendar' },
  { key: 'school', name: 'School Bot', purpose: 'School dates, forms, homework and activities.', domains: ['education', 'school_forms', 'homework'], href: '/dashboard/homework' },
  { key: 'health', name: 'Health Bot', purpose: 'Appointments, refills and health records. Never diagnoses.', domains: ['medical', 'dental', 'vision', 'mental_health'], href: '/dashboard/health' },
  { key: 'finance', name: 'Finance Bot', purpose: 'Bills, budgets and subscriptions. Never moves money on its own.', domains: ['finances', 'banking', 'subscriptions'], href: '/dashboard/bills' },
  { key: 'travel', name: 'Travel Bot', purpose: 'Trips, itineraries, packing and travel documents.', domains: ['travel', 'passports'], href: '/dashboard/trips' },
  { key: 'home', name: 'Home Bot', purpose: 'Repairs, contractors, warranties and upkeep.', domains: ['home_maintenance', 'insurance'], href: '/dashboard/home' },
  { key: 'shopping', name: 'Shopping Bot', purpose: 'Grocery lists, meal plans and household supplies. Never buys on its own.', domains: ['shopping', 'meal_planning'], href: '/dashboard/grocery' },
  { key: 'transport', name: 'Transportation Bot', purpose: 'Pickups, drivers and vehicle upkeep.', domains: ['transportation', 'driving', 'vehicles'], href: '/dashboard/locator' },
  { key: 'assistant', name: 'Personal Assistant Bot', purpose: 'To-dos, chores, follow-ups and daily plans.', domains: ['tasks', 'chores', 'messaging'], href: '/dashboard/todos' },
  { key: 'memory', name: 'Family Memory Bot', purpose: 'Milestones, birthdays, traditions, photos and documents.', domains: ['photos', 'documents'], href: '/dashboard/memories' },
];

export const SPECIALIST_AGENT_BY_KEY: Record<string, SpecialistAgent> =
  Object.fromEntries(SPECIALIST_AGENTS.map((agent) => [agent.key, agent]));

/**
 * What an agent is doing right now, read from the family's settings.
 *
 *  - `off`     Bubaly is switched off for the family, so no agent acts.
 *  - `paused`  every one of the agent's domains is set to `recommend`.
 *  - `limited` some of its domains are paused and some are not.
 *  - `active`  none are paused.
 */
export type AgentState = 'active' | 'limited' | 'paused' | 'off';

export function agentState(settings: Pick<AISettings, 'enabled' | 'behavior' | 'categoryBehavior'>, agent: Pick<SpecialistAgent, 'domains'>): AgentState {
  if (!settings.enabled) return 'off';
  const paused = agent.domains.filter((domain) => (settings.categoryBehavior[domain] ?? settings.behavior) === 'recommend');
  if (paused.length === 0) return 'active';
  if (paused.length === agent.domains.length) return 'paused';
  return 'limited';
}

/**
 * The `categoryBehavior` that pauses an agent: each of its domains set to
 * `recommend`, every other domain left exactly as the family had it.
 */
export function pauseAgentBehavior(
  current: Record<string, AutonomyBehavior>,
  agent: Pick<SpecialistAgent, 'domains'>,
): Record<string, AutonomyBehavior> {
  const next = { ...current };
  for (const domain of agent.domains) next[domain] = 'recommend';
  return next;
}

/**
 * The `categoryBehavior` that resumes an agent: its domains go back to the
 * family's default (the override is removed). A domain the family had set to
 * `prepare` on purpose comes back as the default too — resuming is "undo the
 * pause", and a pause overwrote that setting, so the settings page is where a
 * finer dial is set again.
 */
export function resumeAgentBehavior(
  current: Record<string, AutonomyBehavior>,
  agent: Pick<SpecialistAgent, 'domains'>,
): Record<string, AutonomyBehavior> {
  const next = { ...current };
  for (const domain of agent.domains) {
    if (next[domain] === 'recommend') delete next[domain];
  }
  return next;
}

/** Catalogue keys for a state's plain words, for badges and screen readers. */
export const AGENT_STATE_LABEL: Record<AgentState, string> = {
  active: 'familyOsAgents.stateActive',
  limited: 'familyOsAgents.statePartlyPaused',
  paused: 'familyOsAgents.statePaused',
  off: 'familyOsAgents.stateOff',
};

/** Catalogue keys for a bot's name and purpose; `name`/`purpose` above stay as the English source. */
export function agentNameKey(agent: Pick<SpecialistAgent, 'key'>): string {
  return `familyOsAgents.${agent.key}Name`;
}
export function agentPurposeKey(agent: Pick<SpecialistAgent, 'key'>): string {
  return `familyOsAgents.${agent.key}Purpose`;
}
