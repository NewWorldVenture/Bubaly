// The Chief of Staff reads a family request on Bubaly_Bot's runtime through the
// bridge's `propose` action, with one tool on offer: plan_family_event. The
// answer is untrusted; parseFamilyIntent decides what it may become.

import { describe, expect, it } from 'vitest';
import { createChiefOfStaff } from '@/lib/family-os/chief-of-staff';
import { DEMO_SARAH_ID, demoFamily } from '@/lib/family-os/demo';
import { parseFamilyIntent } from '@/lib/family-os/engine';
import {
  CHIEF_OF_STAFF_AGENT_KEY, PLAN_FAMILY_EVENT, RuntimeFamilyBotEngine, intentFromProposal, toInterpretRequest,
} from '@/lib/family-os/runtime-family-engine';
import type { ProposeRequest } from '@/lib/family-os/specialists/runtime-engine';
import { InMemoryFamilyOsStore } from '@/lib/family-os/store';

const NOW = new Date('2026-12-18T14:00:00Z');
const INPUT = { text: 'Bubaly, schedule a family dinner next Friday', now: NOW, timezone: 'America/New_York' };
const PLAN = {
  tool: PLAN_FAMILY_EVENT,
  why: 'They asked for a dinner.',
  args: { title: 'Family dinner', dayKey: '2026-12-25', startHour: 17, endHour: 21, durationMin: 90, participants: 'adults' },
};

describe('what crosses the bridge', () => {
  it('asks as the Chief of Staff with one tool, and stays inside the bridge limits', () => {
    const request = toInterpretRequest({ ...INPUT, text: 'x'.repeat(5000) });
    expect(request.agentKey).toBe(CHIEF_OF_STAFF_AGENT_KEY);
    expect(request.agentKey).toMatch(/^[a-z][a-z_]{1,31}$/);
    expect(request.tools.map((t) => t.name)).toEqual([PLAN_FAMILY_EVENT]);
    expect(request.tools[0].description.length).toBeLessThanOrEqual(300);
    expect(request.text).toHaveLength(2000);
    expect(request.now).toBe(NOW.toISOString());
  });
});

describe('reading the answer', () => {
  it('turns a plan into an event that still has to pass validation', () => {
    expect(parseFamilyIntent(intentFromProposal({ message: 'ok', calls: [PLAN] }))).toEqual({
      kind: 'schedule_family_event', title: 'Family dinner', dayKey: '2026-12-25',
      window: { startHour: 17, endHour: 21 }, durationMin: 90, participants: 'adults',
    });
  });

  it('sends a request with no plan to the specialists', () => {
    expect(intentFromProposal({ message: 'Not an event', calls: [] })).toEqual({ kind: 'other' });
    expect(intentFromProposal({ calls: [{ tool: 'something_else', args: {} }] })).toEqual({ kind: 'other' });
  });

  it('never lets a bad plan through', () => {
    const bad = { ...PLAN, args: { ...PLAN.args, dayKey: 'next friday', startHour: 30 } };
    expect(parseFamilyIntent(intentFromProposal({ calls: [bad] })).kind).toBe('unsupported');
    expect(parseFamilyIntent(intentFromProposal(null)).kind).toBe('unsupported');
    expect(parseFamilyIntent(intentFromProposal({ calls: [{ ...PLAN, args: 'drop table' }] })).kind).toBe('unsupported');
  });
});

describe('the engine', () => {
  it('reports the runtime when the runtime answered', async () => {
    const sent: ProposeRequest[] = [];
    const engine = new RuntimeFamilyBotEngine(async (r) => { sent.push(r); return { calls: [PLAN] }; });
    const intent = parseFamilyIntent(await engine.interpret(INPUT));
    expect(intent.kind).toBe('schedule_family_event');
    expect(engine.kind).toBe('bubaly_bot_runtime');
    expect(sent).toHaveLength(1);
  });

  it('falls back to the offline engine, and says so, when the runtime is down', async () => {
    const engine = new RuntimeFamilyBotEngine(async () => { throw new Error('bridge down'); });
    const intent = parseFamilyIntent(await engine.interpret(INPUT));
    expect(engine.kind).toBe('mock');
    expect(intent).toMatchObject({ kind: 'schedule_family_event', dayKey: '2026-12-25' });
  });

  it('drives the dinner flow end to end and records which engine read the request', async () => {
    const store = new InMemoryFamilyOsStore();
    const family = demoFamily();
    store.addFamily(family);
    const engine = new RuntimeFamilyBotEngine(async () => ({ calls: [PLAN] }));
    const chief = createChiefOfStaff({ store, engine, now: () => NOW });
    const result = await chief.handleRequest({ familyId: family.id, requestedBy: DEMO_SARAH_ID, text: INPUT.text });
    const interpreted = result.workflow.steps.find((s) => s.kind === 'request_interpreted');
    expect(interpreted?.actor).toBe('bubaly_bot_runtime');
    expect(result.status).not.toBe('refused');
  });
});
