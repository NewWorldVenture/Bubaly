import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ServiceScope } from '@/lib/services/types';
import type { ToolOutcome } from '@/lib/ai/tools/types';
import { createPersonalRuntimeClient } from '@/lib/bubaly-runtime/personal-client';
import {
  MAX_TOOLS_SENT, RuntimeSpecialistEngine, runSpecialist, toProposeRequest,
  type ProposeRequest, type RunnerTool,
} from '@/lib/family-os/specialists';

// The specialist agents on Bubaly_Bot's own engine: the request crosses the
// signed bridge's `propose` action, and whatever comes back is held to the
// same limits as the mock's answer.

const tool = (name: string, domain: string, readOnly: boolean): RunnerTool => ({
  name, domain, readOnly, description: name, capability: readOnly ? 'view' : 'create', risk: 'low',
});
const TOOLS: RunnerTool[] = [
  tool('groceries.listOpen', 'shopping', true),
  tool('groceries.addItems', 'shopping', false),
  tool('groceries.orderDelivery', 'shopping', false),
  tool('calendar.deleteEvent', 'calendar', false),
];
const scope = { familyId: 'fam-1', userId: 'u-1', memberId: 'm-1', role: 'parent', actorKind: 'ai', tz: 'UTC', db: {} } as unknown as ServiceScope;
const on = { enabled: true, behavior: 'execute' as const, categoryBehavior: {} as Record<string, 'recommend' | 'prepare' | 'execute'> };
const NOW = new Date('2026-12-18T15:00:00Z');
const ok = (summary: string): ToolOutcome => ({ status: 'ok', data: {}, summary, toolCallId: null });

function recorder() {
  const calls: string[] = [];
  return { calls, execute: async (_s: ServiceScope, name: string) => { calls.push(name); return ok(`${name} ran`); } };
}

describe('specialist agents on the Bubaly_Bot runtime', () => {
  it('sends only the agent’s own tools, trimmed, with the time as text', () => {
    const request = toProposeRequest({
      agentKey: 'shopping', text: '  We need milk  ', timezone: 'America/New_York', now: NOW,
      tools: Array.from({ length: MAX_TOOLS_SENT + 5 }, (_, i) => ({ name: `t.n${i}`, description: 'd'.repeat(400), readOnly: true })),
    });
    expect(request.text).toBe('We need milk');
    expect(request.now).toBe('2026-12-18T15:00:00.000Z');
    expect(request.tools).toHaveLength(MAX_TOOLS_SENT);
    expect(request.tools[0].description).toHaveLength(300);
  });

  it('holds the runtime’s answer to the same limits: reads run, writes wait, buying and foreign tools are refused', async () => {
    const sent: ProposeRequest[] = [];
    const engine = new RuntimeSpecialistEngine(async (request) => {
      sent.push(request);
      return {
        engine: 'bubaly_bot_runtime',
        message: 'Here’s what I’d do.',
        calls: [
          { tool: 'groceries.listOpen', args: {}, why: 'see the list' },
          { tool: 'groceries.addItems', args: { items: ['milk'] }, why: 'add milk' },
          { tool: 'groceries.orderDelivery', args: {}, why: 'order it' },
          { tool: 'calendar.deleteEvent', args: {}, why: 'not this agent’s tool' },
        ],
      };
    });
    const rec = recorder();
    const report = await runSpecialist(
      { scope, agentKey: 'shopping', text: 'We need milk', grantedLevel: 'execute_with_approval', settings: on, timezone: 'UTC' },
      { engine, tools: TOOLS, execute: rec.execute, now: () => NOW },
    );
    expect(report.engine).toBe('bubaly_bot_runtime');
    expect(sent[0].tools.map((t) => t.name)).not.toContain('calendar.deleteEvent');
    expect(rec.calls).toEqual(['groceries.listOpen']);
    expect(report.results.map((r) => [r.tool, r.status])).toEqual([
      ['groceries.listOpen', 'looked_up'],
      ['groceries.addItems', 'needs_your_ok'],
      ['groceries.orderDelivery', 'refused'],
    ]);
    expect(report.dropped).toEqual(['calendar.deleteEvent']);
  });

  it('does nothing and says so when the runtime cannot be reached', async () => {
    const engine = new RuntimeSpecialistEngine(async () => { throw new Error('Bot runtime request failed (503)'); });
    const rec = recorder();
    const report = await runSpecialist(
      { scope, agentKey: 'shopping', text: 'We need milk', grantedLevel: 'preauthorized', settings: on, timezone: 'UTC' },
      { engine, tools: TOOLS, execute: rec.execute, now: () => NOW },
    );
    expect(rec.calls).toEqual([]);
    expect(report.engine).toBe('bubaly_bot_runtime');
    expect(report.message).toMatch(/couldn’t reach my engine/);
  });

  it('crosses the bridge as a signed propose request for the server-resolved account', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const config = { origin: 'http://127.0.0.1:55430', keyId: 'fixture-key', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
    const authority = { accountId: '11111111-1111-4111-8111-111111111111', email: 'parent@synthetic.test', scopeKey: 'a'.repeat(64) };
    const send = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ message: 'ok', calls: [] }));
    const client = createPersonalRuntimeClient(config, send);
    const request = toProposeRequest({ agentKey: 'school', text: 'homework?', tools: [], timezone: 'UTC', now: NOW });
    await expect(client.propose(authority, request)).resolves.toEqual({ message: 'ok', calls: [] });
    const [url, init] = send.mock.calls[0];
    expect(String(url)).toBe(config.origin + '/api/bubaly/personal/propose');
    const [, encoded, signature] = (init?.headers as Record<string, string>)['x-bubaly-assertion'].split('.');
    expect(verify(null, Buffer.from(encoded), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
    const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString());
    expect(claims.path).toBe('/api/bubaly/personal/propose');
    expect(claims.bodyHash).toBe(createHash('sha256').update(String(init?.body)).digest('hex'));
    expect(JSON.parse(String(init?.body))).toEqual({ ...authority, payload: request });
  });
});
