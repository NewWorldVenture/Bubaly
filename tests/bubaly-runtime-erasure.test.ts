import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import type { ServiceScope } from '../lib/services/types';

const peer = vi.hoisted(() => ({ client: null as unknown, config: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('../lib/supabase/server', () => ({ createServiceClient: () => peer.client }));
vi.mock('../lib/server/child-account', () => ({ isChildLoginAccount: async () => false }));
vi.mock('../lib/bubaly-runtime/personal-server', () => ({ personalBotEligible: async () => true }));
vi.mock('../lib/bubaly-runtime/personal-client', () => ({
  personalRuntimeConfig: () => peer.config,
  createPersonalRuntimeClient: () => ({ identity: async () => ({
    runtimeActorId: 'synthetic-runtime-actor', runtimeSpaceId: 'synthetic-runtime-space',
    runtimeBotId: 'synthetic-runtime-bot', agentId: '11111111-1111-4111-8111-111111111111',
  }) }),
}));
import { admitRuntimeTool } from '../lib/bubaly-runtime/dispatch-client';

// Fault-inject only the native response boundary. A successful control validates
// the exact envelope; deletion must refuse the same acknowledgment, not merely
// happen to fail on invalid response bytes. Real FK/cascade behavior is tested
// separately by docs/audit/bubaly-runtime-erasure-check.sql.
describe('an in-flight runtime operation cannot survive parent erasure', () => {
  let scope: ServiceScope;
  let row: Record<string, unknown> | null;
  let deleted: 'account' | 'family' | null;
  let inserts: number;
  let started: Promise<void>;
  let notifyStarted: () => void;
  let release: () => void;
  let pending: Promise<void>;
  let send: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    row = null; deleted = null; inserts = 0;
    scope = { db: {} as ServiceScope['db'], familyId: randomUUID(), userId: randomUUID(),
      memberId: randomUUID(), runId: randomUUID(), stepId: randomUUID(), requestId: randomUUID(),
      role: 'parent', actorKind: 'ai', tz: 'UTC' };
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', scope.familyId);
    peer.config = { origin: 'http://127.0.0.1:3100', keyId: 'synthetic-erasure-test',
      privateKey: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) };
    peer.client = {
      auth: { admin: { getUserById: async () => ({ data: { user: deleted === 'account' ? null : { email: 'fixture@synthetic.test' } }, error: null }) } },
      from: (table: string) => {
        let updating = false;
        const q = {
          select: () => q, eq: () => q, is: () => q,
          limit: async () => ({ data: [{ id: '22222222-2222-4222-8222-222222222222' }], error: null }),
          insert: (value: Record<string, unknown>) => { inserts++; row = { ...value, runtime_task_id: null }; return q; },
          update: (value: Record<string, unknown>) => { updating = true; if (row) row = { ...row, ...value }; return q; },
          maybeSingle: async () => ({ data: table === 'family_members' ? (deleted ? null : { id: scope.memberId, role: 'parent' }) : row, error: null }),
          single: async () => ({ data: row, error: updating && !row ? { code: 'PGRST116' } : null }),
        };
        return q;
      },
    };
    started = new Promise(resolve => { notifyStarted = resolve; });
    pending = new Promise(resolve => { release = resolve; });
    send = vi.fn(async (_url: unknown, init: RequestInit) => {
      const envelope = JSON.parse(init.body as string);
      notifyStarted();
      await pending;
      return Response.json({ kind: 'proposed', operationKey: envelope.idempotency_key,
        operationHash: envelope.operation_hash, operation: envelope.body.operation,
        runtimeTaskId: 'synthetic-native-task', task: { id: 'synthetic-native-task', bot_id: 'synthetic-runtime-bot', status: 'completed' } });
    });
    vi.stubGlobal('fetch', send);
  });
  afterEach(() => { release(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('accepts and binds the native response while its parents still exist', async () => {
    const result = admitRuntimeTool(scope, 'groceries.addItems', { items: [{ name: 'Oat milk' }] });
    await started; release();
    await expect(result).resolves.toMatchObject({ runtimeTaskId: 'synthetic-native-task' });
    expect(row).toMatchObject({ runtime_task_id: 'synthetic-native-task' });
  });

  it.each(['account', 'family'] as const)('refuses late acknowledgment and retry after %s deletion', async kind => {
    const result = admitRuntimeTool(scope, 'groceries.addItems', { items: [{ name: 'Oat milk' }] });
    await started;
    // Mirrors the real cascading DELETE, while the peer response is withheld.
    deleted = kind; row = null; release();
    await expect(result).rejects.toThrow('Runtime task acknowledgement is unconfirmed');
    await expect(admitRuntimeTool(scope, 'groceries.addItems', { items: [{ name: 'Oat milk' }] })).rejects.toThrow();
    expect(row).toBeNull();
    expect(inserts).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
