// The family tree view (spec §7): the parents, the family's Chief of Staff, and
// each member beside their own Bubaly bot.
//
// The shape follows the family's design: parents talk to the Chief of Staff,
// people outside the family reach the Chief of Staff by phone or email, the
// Chief of Staff sends work down to every member's bot, and every bot reports
// back up to it. Bots never message each other.
//
// Pure shaping, so the rules are tested without a database. Every state here is
// read from rows that exist: a bot shows as on only when the family's settings
// let it act, and an address shows as live only when the provider confirmed it.
import type { AISettings } from '@/lib/ai/family-settings';
import { MANAGER_ROLES } from '@/lib/constants/roles';
import { SPECIALIST_AGENTS, agentState } from './agents';
import { memberBotEligibility, type DashboardMember } from './dashboard';

/** One row of member_bot_identities, as the family's RLS client reads it. */
export type BotIdentityRow = {
  member_id: string;
  kind: string;
  address: string;
  status: string;
};

/** How far along a bot's own address or number is. */
export type ChannelState = 'live' | 'sample' | 'being_set_up';
export type BotChannel = { address: string; state: ChannelState } | null;

/** The Chief of Staff's state, from the settings the tool gate enforces. */
export type FamilyBotState = 'on' | 'partly_paused' | 'paused' | 'off' | 'unknown';

/** A member's own bot. Beside the family states, a bot may not be set up yet. */
export type MemberBotState = FamilyBotState | 'parent_sets_up' | 'needs_login' | 'not_offered';

export type TreeRow = {
  member: DashboardMember;
  isParent: boolean;
  bot: { state: MemberBotState; email: BotChannel; phone: BotChannel };
};

export type FamilyTree = {
  parents: DashboardMember[];
  chiefState: FamilyBotState;
  rows: TreeRow[];
};

const CHANNEL_STATE: Record<string, ChannelState | undefined> = {
  active: 'live',
  demo: 'sample',
  requested: 'being_set_up',
  provisioning: 'being_set_up',
};

/** Whether the bots may act at all: off, paused everywhere, paused in some areas, or on. */
export function familyBotState(settings: Pick<AISettings, 'enabled' | 'behavior' | 'categoryBehavior'> | null): FamilyBotState {
  if (!settings) return 'unknown';
  if (!settings.enabled) return 'off';
  const states = SPECIALIST_AGENTS.map((agent) => agentState(settings, agent));
  if (states.every((s) => s === 'paused')) return 'paused';
  if (states.every((s) => s === 'active')) return 'on';
  return 'partly_paused';
}

/** A member's bot email and number. Failed and released rows are history and never show. */
export function botChannels(rows: BotIdentityRow[], memberId: string): { email: BotChannel; phone: BotChannel } {
  const pick = (kind: 'email' | 'phone'): BotChannel => {
    const row = rows.find((r) => r.member_id === memberId && r.kind === kind && CHANNEL_STATE[r.status]);
    return row ? { address: row.address, state: CHANNEL_STATE[row.status] as ChannelState } : null;
  };
  return { email: pick('email'), phone: pick('phone') };
}

/**
 * A member's bot state. When Bubaly is off, every bot is off. A bot that already
 * has an address or number exists, so it follows the family's state. Otherwise
 * the admission rules decide whether it is ready or still waits on someone.
 */
export function memberBotState(member: Pick<DashboardMember, 'role' | 'user_id'>, family: FamilyBotState, hasChannel: boolean): MemberBotState {
  if (family === 'off') return 'off';
  if (hasChannel) return family;
  switch (memberBotEligibility(member)) {
    case 'eligible': return family;
    case 'held_for_child': return 'parent_sets_up';
    case 'needs_login': return 'needs_login';
    default: return 'not_offered';
  }
}

/** Parents are the family's parent role; a family with none falls back to its managers. */
function isParentRole(role: string, members: DashboardMember[]): boolean {
  if (members.some((m) => m.role === 'parent')) return role === 'parent';
  return (MANAGER_ROLES as string[]).includes(role);
}

/** The whole tree: parents first, then everyone else, each in the order they joined. */
export function buildFamilyTree(
  members: DashboardMember[],
  settings: Pick<AISettings, 'enabled' | 'behavior' | 'categoryBehavior'> | null,
  identities: BotIdentityRow[],
): FamilyTree {
  const chiefState = familyBotState(settings);
  const parents = members.filter((m) => isParentRole(m.role, members));
  const ordered = [...parents, ...members.filter((m) => !isParentRole(m.role, members))];
  const rows = ordered.map((member): TreeRow => {
    const channels = botChannels(identities, member.id);
    return {
      member,
      isParent: isParentRole(member.role, members),
      bot: { state: memberBotState(member, chiefState, !!(channels.email || channels.phone)), ...channels },
    };
  });
  return { parents, chiefState, rows };
}
