import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SPECIALIST_AGENTS, SPECIALIST_AGENT_BY_KEY, pauseAgentBehavior } from '@/lib/family-os/agents';
import { DASHBOARD_TABS } from '@/lib/family-os/dashboard';
import type { DashboardMember } from '@/lib/family-os/dashboard';
import { botChannels, buildFamilyTree, familyBotState, memberBotState, type BotIdentityRow } from '@/lib/family-os/tree';

// Family OS → family tree (spec §7). Parents and the Chief of Staff on top,
// then each member beside their own bot. These tests pin that every state the
// tree shows comes from the family's own rows: a bot is "on" only when the
// settings the tool gate reads let it act, and an address is "live" only when
// the provider confirmed it. Names are placeholders.

const member = (id: string, role: string, user = true): DashboardMember => ({
  id, display_name: `Member ${id}`, role, color: null, avatar_url: null, user_id: user ? `user-${id}` : null,
});
const on = { enabled: true, behavior: 'execute' as const, categoryBehavior: {} as Record<string, 'recommend' | 'prepare' | 'execute'> };
const allPaused = { ...on, categoryBehavior: SPECIALIST_AGENTS.reduce((acc, a) => pauseAgentBehavior(acc, a), {} as Record<string, 'recommend' | 'prepare' | 'execute'>) };
const onePaused = { ...on, categoryBehavior: pauseAgentBehavior({}, SPECIALIST_AGENT_BY_KEY.finance) };

describe('family tree: bot state', () => {
  it('reads the family state from the settings the gate enforces', () => {
    expect(familyBotState(on)).toBe('on');
    expect(familyBotState(onePaused)).toBe('partly_paused');
    expect(familyBotState(allPaused)).toBe('paused');
    expect(familyBotState({ ...on, enabled: false })).toBe('off');
    expect(familyBotState(null)).toBe('unknown');
  });

  it('turns every member bot off when Bubaly is off', () => {
    expect(memberBotState({ role: 'parent', user_id: 'u' }, 'off', true)).toBe('off');
    expect(memberBotState({ role: 'child', user_id: null }, 'off', false)).toBe('off');
  });

  it('shows a bot with an address as following the family state, even for a child', () => {
    expect(memberBotState({ role: 'child', user_id: null }, 'paused', true)).toBe('paused');
  });

  it('says who a bot without an address waits on', () => {
    expect(memberBotState({ role: 'adult', user_id: 'u' }, 'on', false)).toBe('on');
    expect(memberBotState({ role: 'child', user_id: null }, 'on', false)).toBe('parent_sets_up');
    expect(memberBotState({ role: 'adult', user_id: null }, 'on', false)).toBe('needs_login');
    expect(memberBotState({ role: 'guest', user_id: 'u' }, 'on', false)).toBe('not_offered');
  });
});

describe('family tree: bot addresses', () => {
  const rows: BotIdentityRow[] = [
    { member_id: 'a', kind: 'email', address: 'member-a@bubaly.com', status: 'active' },
    { member_id: 'a', kind: 'phone', address: '+15550100', status: 'demo' },
    { member_id: 'b', kind: 'email', address: 'member-b@bubaly.com', status: 'requested' },
    { member_id: 'c', kind: 'email', address: 'member-c@bubaly.com', status: 'released' },
    { member_id: 'c', kind: 'phone', address: '+15550101', status: 'failed' },
  ];

  it('marks a confirmed address live, a demo one as a sample, and a requested one as being set up', () => {
    expect(botChannels(rows, 'a')).toEqual({
      email: { address: 'member-a@bubaly.com', state: 'live' },
      phone: { address: '+15550100', state: 'sample' },
    });
    expect(botChannels(rows, 'b').email).toEqual({ address: 'member-b@bubaly.com', state: 'being_set_up' });
  });

  it('never shows a released or failed address', () => {
    expect(botChannels(rows, 'c')).toEqual({ email: null, phone: null });
  });
});

describe('family tree: shape', () => {
  it('puts parents first and gives every member a bot row', () => {
    const members = [member('k1', 'child', false), member('p1', 'parent'), member('t1', 'teen'), member('p2', 'parent')];
    const tree = buildFamilyTree(members, on, []);
    expect(tree.parents.map((m) => m.id)).toEqual(['p1', 'p2']);
    expect(tree.rows.map((r) => r.member.id)).toEqual(['p1', 'p2', 'k1', 't1']);
    expect(tree.rows.every((r) => r.bot)).toBe(true);
    expect(tree.chiefState).toBe('on');
  });

  it('falls back to the family managers when no one has the parent role', () => {
    const tree = buildFamilyTree([member('x', 'adult'), member('y', 'child', false)], on, []);
    expect(tree.parents.map((m) => m.id)).toEqual(['x']);
  });

  it('is a tab on the Family OS page, read from real rows', () => {
    expect(DASHBOARD_TABS).toContain('tree');
    const load = readFileSync('lib/family-os/load.ts', 'utf8');
    // No query names a table the migrations do not create: the addresses arrive with that table.
    expect(load).not.toContain("from('member_bot_identities')");
    expect(load).toContain('async function readBotIdentities(): Promise<Section<BotIdentityRow[]>> {\n  return ok([]);');
    const sections = readFileSync('components/family-os/family-os-sections.tsx', 'utf8');
    expect(sections).toContain('buildFamilyTree(members, snap.settings.data, snap.botIdentities.data ?? [])');
  });
});
