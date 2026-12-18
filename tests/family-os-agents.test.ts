import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOMAIN_LABELS } from '@/lib/trust/engine';
import {
  SPECIALIST_AGENTS, SPECIALIST_AGENT_BY_KEY, agentState, pauseAgentBehavior, resumeAgentBehavior,
} from '@/lib/family-os/agents';

// Family OS → "pause any bot" (spec §15). A specialist bot is a named group of
// trust domains, and pausing it writes `recommend` for those domains: the
// value the trust engine already refuses writes for. These tests pin that the
// pause is that, and nothing wider.
const calendar = SPECIALIST_AGENT_BY_KEY.calendar;
const base = { enabled: true, behavior: 'execute' as const, categoryBehavior: {} as Record<string, 'recommend' | 'prepare' | 'execute'> };

describe('Family OS specialist bots', () => {
  it('names only trust domains the engine knows', () => {
    for (const agent of SPECIALIST_AGENTS) {
      for (const domain of agent.domains) expect(Object.keys(DOMAIN_LABELS)).toContain(domain);
    }
  });

  it('gives every bot one key and a link to a page that exists', () => {
    const keys = SPECIALIST_AGENTS.map((a) => a.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const agent of SPECIALIST_AGENTS) {
      const route = agent.href.replace(/^\/dashboard\//, '');
      expect(existsSync(`app/(app)/dashboard/${route}/page.tsx`), agent.href).toBe(true);
    }
  });

  it('reads a bot as off when Bubaly is off, whatever its domains say', () => {
    expect(agentState({ ...base, enabled: false }, calendar)).toBe('off');
  });

  it('reads a bot as paused only when every one of its domains suggests only', () => {
    expect(agentState(base, calendar)).toBe('active');
    expect(agentState({ ...base, categoryBehavior: { calendar: 'recommend' } }, calendar)).toBe('limited');
    expect(agentState({ ...base, categoryBehavior: { calendar: 'recommend', scheduling: 'recommend' } }, calendar)).toBe('paused');
    // A family-wide "suggest only" pauses every bot without any override.
    expect(agentState({ ...base, behavior: 'recommend' }, calendar)).toBe('paused');
  });

  it('pauses one bot without touching any other domain', () => {
    const current = { finances: 'prepare' as const, travel: 'execute' as const };
    const next = pauseAgentBehavior(current, calendar);
    expect(next).toEqual({ finances: 'prepare', travel: 'execute', calendar: 'recommend', scheduling: 'recommend' });
    expect(current).toEqual({ finances: 'prepare', travel: 'execute' });
    expect(agentState({ ...base, categoryBehavior: next }, calendar)).toBe('paused');
    expect(agentState({ ...base, categoryBehavior: next }, SPECIALIST_AGENT_BY_KEY.travel)).toBe('active');
  });

  it('resumes by removing the pause and keeps every other setting', () => {
    const paused = pauseAgentBehavior({ finances: 'prepare' }, calendar);
    const next = resumeAgentBehavior(paused, calendar);
    expect(next).toEqual({ finances: 'prepare' });
    expect(agentState({ ...base, categoryBehavior: next }, calendar)).toBe('active');
  });

  it('writes the pause through the settings service and checks it landed', () => {
    const src = readFileSync('app/(app)/dashboard/family-os/controls/actions.ts', 'utf8');
    expect(src).toContain("'use server'");
    expect(src).toContain('isManager(ctx.active.role)');
    expect(src).toContain('updateAISettings(');
    expect(src).toContain('loadAISettings(scope)');
    expect(src).toContain('logAudit(');
  });
});
