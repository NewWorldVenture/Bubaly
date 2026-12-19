// How a read-only linked account is stored, and how it stays apart from two-way
// calendar sync: the link never takes over a two-way account, two-way sync never
// takes over a linked one, and turning two-way sync off leaves linked accounts be.
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';

const mock = vi.hoisted(() => ({ db: null as unknown, revoke: vi.fn(), adapter: null as unknown }));
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({ user: { id: '10000000-0000-4000-8000-000000000001' }, active: { familyId: '20000000-0000-4000-8000-00000000000a' } }),
}));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => mock.db, createServer: async () => mock.db }));
vi.mock('@/lib/sync/providers/google', async (original) => ({
  ...(await original<typeof import('@/lib/sync/providers/google')>()),
  revokeToken: mock.revoke,
}));
vi.mock('@/lib/sync/registry', () => ({ getAdapter: () => mock.adapter, configuredAdapters: () => [] }));

const { AccountAlreadyLinkedError, AccountAlreadySyncedError, AccountConnectedElsewhereError, connectAccount } = await import('@/lib/sync/accounts');
const { readLinkedMarker } = await import('@/lib/linked-accounts/purposes');
const { POST: googleDisconnect } = await import('@/app/api/sync/google/disconnect/route');
const { POST: providerDisconnect } = await import('@/app/api/sync/[provider]/disconnect/route');

const userId = '10000000-0000-4000-8000-000000000001';
const familyA = '20000000-0000-4000-8000-00000000000a';
const familyB = '20000000-0000-4000-8000-00000000000b';
const accountId = '30000000-0000-4000-8000-000000000001';
const otherAccountId = '30000000-0000-4000-8000-000000000002';
const EMAIL = 'me@example.test';

let db: InMemorySupabase;
const tokens = { accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 3600_000, scope: 'https://www.googleapis.com/auth/calendar.readonly openid email' };
const linked = { version: 1 as const, purposes: ['calendar' as const, 'email' as const], kind: 'personal' as const };

function seedAccount(row: Record<string, unknown>) {
  const id = (row.id as string) ?? accountId;
  db.seed('sync_accounts', [{ id, user_id: userId, family_id: familyA, provider: 'google', external_id: EMAIL, sync_direction: 'two_way', metadata: {}, ...row }]);
  db.seed('sync_tokens', [{ account_id: id, user_id: userId, family_id: familyA, provider: 'google', external_id: row.external_id ?? EMAIL, access_token_enc: 'old', refresh_token_enc: null, sync_direction: row.sync_direction ?? 'two_way' }]);
  db.seed('sync_connections', [{ account_id: id, user_id: userId, family_id: familyA, provider: 'google', external_id: row.external_id ?? EMAIL, item_types: ['calendar', 'reminder'], sync_direction: row.sync_direction ?? 'two_way' }]);
}
function snapshot() {
  return JSON.stringify(['sync_accounts', 'sync_tokens', 'sync_connections'].map((t) => db.table(t)));
}

beforeEach(() => {
  vi.stubEnv('SYNC_TOKEN_KEY', '12'.repeat(32));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mock.revoke.mockReset().mockResolvedValue(undefined);
  db = createInMemorySupabase({ uniques: { sync_accounts: [['user_id', 'provider', 'external_id']], sync_tokens: [['account_id']], sync_connections: [['account_id']] } });
  mock.db = db;
  db.seed('family_members', [
    { id: 'm-a', user_id: userId, family_id: familyA, is_active: true },
    { id: 'm-b', user_id: userId, family_id: familyB, is_active: true },
  ]);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('linking a new account', () => {
  it('stores it read-only: manual direction everywhere, the marker on the account, calendar-only connection', async () => {
    const id = await connectAccount(db as never, { userId, familyId: familyA, provider: 'google', externalId: EMAIL, displayName: EMAIL, scope: tokens.scope, tokens, linked });
    const [account] = db.table('sync_accounts');
    expect(account).toMatchObject({ id, user_id: userId, family_id: familyA, external_id: EMAIL, sync_direction: 'manual', sync_status: 'synced' });
    expect(account.metadata).toEqual({ linkedAccount: linked });
    expect(readLinkedMarker(account.metadata)).toEqual(linked);
    expect(account.scopes).toEqual(['https://www.googleapis.com/auth/calendar.readonly', 'openid', 'email']);

    const [token] = db.table('sync_tokens');
    expect(token).toMatchObject({ account_id: id, sync_direction: 'manual', scope: tokens.scope });
    expect(token.access_token_enc).not.toBe('access');

    const [connection] = db.table('sync_connections');
    expect(connection).toMatchObject({ account_id: id, sync_direction: 'manual' });
    expect(connection.item_types).toEqual(['calendar']);
  });

  it('a normal connect still writes the two-way shape (the linked fields are opt-in)', async () => {
    await connectAccount(db as never, { userId, familyId: familyA, provider: 'google', externalId: EMAIL, tokens });
    expect(db.table('sync_accounts')[0].sync_direction).toBeUndefined();
    expect(db.table('sync_accounts')[0].metadata).toBeUndefined();
    expect(db.table('sync_tokens')[0].sync_direction).toBeUndefined();
    expect(db.table('sync_connections')[0].item_types).toEqual(['calendar', 'reminder']);
  });

  it('cannot be both onboarding and linked', async () => {
    await expect(connectAccount(db as never, { userId, familyId: familyA, provider: 'google', externalId: EMAIL, tokens, linked, onboardingCalendar: true }))
      .rejects.toThrow(/either onboarding or linked/);
    expect(db.table('sync_accounts')).toHaveLength(0);
  });
});

describe('linking an account that already runs two-way sync', () => {
  it('refuses with AccountAlreadySyncedError and writes nothing', async () => {
    seedAccount({ sync_direction: 'two_way', metadata: { other: 'kept' } });
    const before = snapshot();
    const err = await connectAccount(db as never, { userId, familyId: familyA, provider: 'google', externalId: EMAIL, tokens, linked }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AccountAlreadySyncedError);
    expect(snapshot()).toBe(before);
  });

  it('a two-way row with no metadata at all is refused too', async () => {
    seedAccount({ metadata: null });
    const before = snapshot();
    await expect(connectAccount(db as never, { userId, familyId: familyA, provider: 'google', externalId: EMAIL, tokens, linked }))
      .rejects.toBeInstanceOf(AccountAlreadySyncedError);
    expect(snapshot()).toBe(before);
  });

  it('an account held by another family is refused as connected elsewhere, not moved', async () => {
    seedAccount({ family_id: familyB, sync_direction: 'manual', metadata: { linkedAccount: linked } });
    const before = snapshot();
    await expect(connectAccount(db as never, { userId, familyId: familyA, provider: 'google', externalId: EMAIL, tokens, linked }))
      .rejects.toBeInstanceOf(AccountConnectedElsewhereError);
    expect(snapshot()).toBe(before);
  });
});

describe('re-linking an account already linked in this family', () => {
  it('updates purposes and tokens but keeps the personal/work choice the person made', async () => {
    seedAccount({ sync_direction: 'manual', metadata: { note: 'kept', linkedAccount: { version: 1, purposes: ['calendar'], kind: 'work' } } });
    const id = await connectAccount(db as never, { userId, familyId: familyA, provider: 'google', externalId: EMAIL, tokens, linked: { ...linked, kind: 'personal' } });
    expect(id).toBe(accountId);
    expect(db.table('sync_accounts')).toHaveLength(1);
    const [account] = db.table('sync_accounts');
    expect(account.metadata).toEqual({ note: 'kept', linkedAccount: { version: 1, purposes: ['calendar', 'email'], kind: 'work' } });
    expect(account.sync_direction).toBe('manual');
    expect(db.table('sync_tokens')[0].access_token_enc).not.toBe('old');
  });
});

describe('a two-way connect of an account that is linked read-only', () => {
  it('refuses with AccountAlreadyLinkedError and writes nothing', async () => {
    seedAccount({ sync_direction: 'manual', metadata: { linkedAccount: linked } });
    const before = snapshot();
    const err = await connectAccount(db as never, { userId, familyId: familyA, provider: 'google', externalId: EMAIL, tokens }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AccountAlreadyLinkedError);
    expect(snapshot()).toBe(before);
  });

  it('an invalid marker is not treated as linked (the normal reconnect proceeds)', async () => {
    seedAccount({ metadata: { linkedAccount: { version: 2, purposes: ['calendar'], kind: 'personal' } } });
    await expect(connectAccount(db as never, { userId, familyId: familyA, provider: 'google', externalId: EMAIL, tokens })).resolves.toBe(accountId);
  });
});

describe('turning two-way sync off leaves linked accounts alone', () => {
  function post(path: string) {
    return new NextRequest(`https://bubaly.test${path}`, { method: 'POST' });
  }

  it('google: deletes the two-way row, keeps the linked row', async () => {
    seedAccount({ id: accountId, external_id: 'two-way@example.test' });
    seedAccount({ id: otherAccountId, external_id: 'linked@example.test', sync_direction: 'manual', metadata: { linkedAccount: linked } });
    const res = await googleDisconnect(post('/api/sync/google/disconnect'));
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get('location') as string).pathname).toBe('/dashboard/sync/accounts/google');
    expect(db.table('sync_accounts').map((a) => a.id)).toEqual([otherAccountId]);
    expect(db.table('sync_audit_logs')).toHaveLength(1);
  });

  it('google: with only a linked account, nothing is deleted and nothing is claimed revoked', async () => {
    seedAccount({ id: otherAccountId, external_id: 'linked@example.test', sync_direction: 'manual', metadata: { linkedAccount: linked } });
    const res = await googleDisconnect(post('/api/sync/google/disconnect'));
    expect(new URL(res.headers.get('location') as string).searchParams.get('disconnected')).toBe('kept');
    expect(db.table('sync_accounts')).toHaveLength(1);
    expect(mock.revoke).not.toHaveBeenCalled();
  });

  it('provider route (microsoft): deletes the two-way row, keeps the linked row', async () => {
    mock.adapter = { provider: 'microsoft', revokeToken: vi.fn().mockResolvedValue(undefined) };
    seedAccount({ id: accountId, provider: 'microsoft', external_id: 'two-way@example.test' });
    seedAccount({ id: otherAccountId, provider: 'microsoft', external_id: 'linked@example.test', sync_direction: 'manual', metadata: { linkedAccount: linked } });
    const res = await providerDisconnect(post('/api/sync/microsoft/disconnect'), { params: Promise.resolve({ provider: 'microsoft' }) });
    expect(res.status).toBe(303);
    expect(db.table('sync_accounts').map((a) => a.id)).toEqual([otherAccountId]);
  });
});
