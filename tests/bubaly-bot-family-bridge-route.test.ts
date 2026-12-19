import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  role: 'parent' as string,
  signedIn: true,
  offered: true,
  enabled: false,
  writes: [] as Record<string, unknown>[],
  writeFails: false,
}));

vi.mock('@/lib/supabase/auth', () => ({
  getUserContext: async () => state.signedIn
    ? { user: { id: 'user-1', email: null }, memberships: [], active: { familyId: 'family-1', role: state.role } }
    : null,
}));
vi.mock('@/lib/bubaly-runtime/dispatch-client', () => ({
  bridgeEnrollment: () => (state.offered ? 'family-opt-in' : 'off'),
  familyBridgeEnabled: async () => state.enabled,
}));
vi.mock('@/lib/bubaly-runtime/personal-client', () => ({ personalRuntimeConfig: () => ({}) }));
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: () => ({
    from: (table: string) => ({
      upsert: async (row: Record<string, unknown>) => {
        expect(table).toBe('bubaly_bot_family_bridge');
        if (state.writeFails) return { error: new Error('down') };
        state.writes.push(row);
        return { error: null };
      },
    }),
  }),
}));

import { GET, POST } from '@/app/api/bot/bridge/route';

const url = 'https://bubaly.test/api/bot/bridge';
const post = (body: unknown, origin = 'https://bubaly.test') => POST(new Request(url, {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
}));

beforeEach(() => {
  Object.assign(state, { role: 'parent', signedIn: true, offered: true, enabled: false, writes: [], writeFails: false });
});

describe('a parent turns Bubaly Bot on for the family', () => {
  it('shows the setting off by default, and changeable only by a parent', async () => {
    expect(await (await GET()).json()).toEqual({ ok: true, available: true, enabled: false, canChange: true });
    state.role = 'teen';
    expect(await (await GET()).json()).toEqual({ ok: true, available: true, enabled: false, canChange: false });
  });

  it('reads as off and unchangeable where the deployment does not offer it', async () => {
    state.offered = false;
    state.enabled = true;
    expect(await (await GET()).json()).toEqual({ ok: true, available: false, enabled: false, canChange: false });
    expect((await post({ enabled: true })).status).toBe(409);
    expect(state.writes).toEqual([]);
  });

  it('saves a parent\'s choice for the active family and records who made it', async () => {
    const response = await post({ enabled: true });
    expect(response.status).toBe(200);
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0]).toMatchObject({ family_id: 'family-1', enabled: true, changed_by: 'user-1' });
  });

  it('refuses anyone but a parent, a signed-out caller, another site and a malformed body', async () => {
    for (const role of ['adult', 'teen', 'child', 'caregiver', 'guest']) {
      state.role = role;
      expect((await post({ enabled: true })).status).toBe(403);
    }
    state.role = 'parent';
    expect((await post({ enabled: true }, 'https://evil.test')).status).toBe(403);
    expect((await post({ enabled: 'yes' })).status).toBe(400);
    expect((await post({ enabled: true, family_id: 'family-2' })).status).toBe(400);
    expect((await post(null)).status).toBe(400);
    state.signedIn = false;
    expect((await post({ enabled: true })).status).toBe(401);
    expect(state.writes).toEqual([]);
  });

  it('says so when the choice could not be saved', async () => {
    state.writeFails = true;
    expect((await post({ enabled: false })).status).toBe(503);
  });
});
