// N20 — the weekly briefing endpoint checked "plan level >= 2" and nothing
// else, while its page resolves the admin-overridable tier
// (`requireFeature('/dashboard/weekly-briefing')`). With the feature switched
// Off, a Family+ member's direct POST still made the 2,600-token model call;
// with the tier lowered to Family Basic, the page admitted a Basic family and
// every call it made answered 402.
//
// The endpoint now asks the page's own question (`refuseUnlessEntitled`).
// Driven through the real route and the real entitlement resolution: the
// family's plan from the service client, the admin's tier from `app_settings`.
//
// One plan (owner's rule, 2026-12-18): every family that is not locked gets
// every feature, whatever plan its subscription row names, so no unlocked
// family is below the tier any more. What still refuses the briefing is the
// lock: a trial that ended unpaid answers the paywall's 403.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { entitledServiceClient } from './helpers/entitled-service-client';

const h = vi.hoisted(() => ({ db: null as unknown, plan: 'plus', trialEndsAt: null as string | null, complete: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ 'accept-language': 'en-US' }),
}));
vi.mock('@/lib/supabase/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase/auth')>()),
  requireUserContext: async () => ({
    user: { id: 'auth-parent', email: 'parent@example.test' },
    active: { familyId: 'family', role: 'parent', member: { id: 'm-parent', display_name: 'Alex' }, family: { name: 'Family', timezone: 'UTC' } },
  }),
  isSuperAdmin: async () => false,
}));
vi.mock('@/lib/supabase/server', () => ({
  createServer: async () => h.db,
  createServiceClient: () => serviceClient(),
}));
vi.mock('@/lib/ai/provider', () => ({
  isAIConfigured: async () => true,
  resolveProvider: async () => ({ complete: h.complete }),
  describeAIError: () => ({ code: 'unknown', message: 'unknown' }),
}));
vi.mock('@/lib/ai/observability', () => ({ withAiRequest: async (_s: unknown, _i: unknown, fn: (obs: { used: () => void; failed: () => void }) => unknown) => fn({ used: () => {}, failed: () => {} }) }));
vi.mock('@/lib/server/ai-rate-limit', () => ({ enforceAIRateLimit: async () => ({ ok: true }) }));

const { POST } = await import('@/app/api/ai/weekly-briefing/route');

/**
 * The entitled stub, except that the family's row carries `h.trialEndsAt`, so a
 * family whose trial clock has run out unpaid can be driven through the real lock.
 */
function serviceClient(): SupabaseClient<Database> {
  const base = entitledServiceClient(h.plan);
  if (h.trialEndsAt === null) return base;
  const family = { data: { trial_ends_at: h.trialEndsAt, closed_at: null }, error: null };
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'is', 'not', 'gte', 'lte', 'neq', 'order', 'limit', 'abortSignal', 'maybeSingle', 'single']) {
    chain[method] = () => chain;
  }
  chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(family).then(resolve);
  return { from: (table: string) => (table === 'families' ? chain : base.from(table)) } as unknown as SupabaseClient<Database>;
}

let db: InMemorySupabase;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-07T12:00:00Z'));
  db = createInMemorySupabase<SupabaseClient<Database>>();
  h.db = db;
  h.plan = 'plus';
  h.trialEndsAt = null;
  h.complete.mockReset();
  h.complete.mockResolvedValue({ text: JSON.stringify({ headline: 'A steady week.', dayByDay: [] }), toolCalls: [] });
  db.seed('families', [{ id: 'family', timezone: 'UTC' }]);
  db.seed('family_members', [{ id: 'm-parent', family_id: 'family', user_id: 'auth-parent', display_name: 'Alex', role: 'parent', is_active: true }]);
  db.seed('grocery_lists', [{ id: 'l-open', family_id: 'family', name: 'Groceries', is_archived: false, archived_at: null }]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('External requests forbidden'); }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const post = () => POST(new NextRequest('http://localhost/api/ai/weekly-briefing', { method: 'POST', body: '{}' }));
const tier = (value: string) => db.seed('app_settings', [{ key: 'feature_tiers', value: { 'weekly-briefing': value } }]);

describe('the weekly briefing endpoint and its page agree', () => {
  it('answers 404 and calls no model when an admin has switched the feature Off', async () => {
    tier('off');

    const res = await post();

    expect(res.status).toBe(404);
    expect(h.complete).not.toHaveBeenCalled();
  });

  it('serves a Family Basic family once an admin lowers the feature to Family Basic', async () => {
    tier('basic');
    h.plan = 'basic';

    const res = await post();

    expect(res.status).toBe(200);
    expect(h.complete).toHaveBeenCalledTimes(1);
  });

  it('one plan: a family on an old Family Basic or free plan row gets the briefing at its default tier', async () => {
    for (const plan of ['basic', 'free']) {
      h.plan = plan;

      const res = await post();

      expect(res.status).toBe(200);
    }
    expect(h.complete).toHaveBeenCalledTimes(2);
  });

  it('control: a family whose trial ended unpaid is refused with the paywall’s 403, and no model is called', async () => {
    h.plan = 'free';
    h.trialEndsAt = '2026-08-31T00:00:00Z';

    const res = await post();

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'trial_expired' });
    expect(h.complete).not.toHaveBeenCalled();
  });
});
