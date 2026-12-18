import { describe, it, expect, vi } from 'vitest';

const googleRefresh = vi.hoisted(() => vi.fn());
vi.mock('@/lib/sync/providers/google', async (original) => ({
  ...(await original<typeof import('@/lib/sync/providers/google')>()),
  refreshAccessToken: googleRefresh,
}));
import {
  listLinkedAccounts, readOwnCalendar, readOwnBusyTimes, readOwnRecentMail,
  type Admin, type Owner, type ReadDeps,
} from '@/lib/linked-accounts/read';
import { SyncApiError, type NormalizedEvent, type SyncProviderAdapter } from '@/lib/sync/adapter';

// ── a tiny fake of the supabase admin client ────────────────────────────────
// Supports exactly the chain the reader uses: from(t).select(cols).eq(c, v)…
// and .in(c, values), awaited for { data, error }.
type Row = Record<string, unknown>;
function fakeAdmin(tables: Record<string, Row[]>) {
  const queried: string[] = [];
  const admin = {
    from(table: string) {
      queried.push(table);
      let rows = [...(tables[table] ?? [])];
      const builder = {
        select() { return builder; },
        eq(col: string, value: unknown) { rows = rows.filter((r) => r[col] === value); return builder; },
        in(col: string, values: unknown[]) { rows = rows.filter((r) => values.includes(r[col])); return builder; },
        then<T>(resolve: (v: { data: Row[]; error: null }) => T) { return Promise.resolve({ data: rows, error: null }).then(resolve); },
      };
      return builder;
    },
  };
  return { admin: admin as unknown as Admin, queried };
}

const OWNER: Owner = { userId: 'user-a', familyId: 'fam-1' };
const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/calendar.readonly', 'openid', 'email'];

function account(id: string, over: Row = {}): Row {
  return {
    id, user_id: OWNER.userId, family_id: OWNER.familyId, provider: 'google', external_id: `${id}@example.test`,
    display_name: null, scopes: GMAIL_SCOPES, last_synced_at: '2026-12-18T10:00:00.000Z',
    metadata: { linkedAccount: { version: 1, purposes: ['calendar', 'email'], kind: 'personal' } },
    ...over,
  };
}
function token(accountId: string, over: Row = {}): Row {
  return { account_id: accountId, user_id: OWNER.userId, family_id: OWNER.familyId, provider: 'google', scope: null, ...over };
}

function fakeAdapter(provider: 'google' | 'microsoft', events: Record<string, NormalizedEvent[] | Error> = {}): SyncProviderAdapter {
  return {
    provider,
    listCalendars: vi.fn(async (tok: string) => [
      { externalId: `${tok}-other`, name: 'Other', primary: false, timezone: null, color: null },
      { externalId: `${tok}-primary`, name: 'Main', primary: true, timezone: null, color: null },
    ]),
    pullCalendarWindow: vi.fn(async (tok: string, cal: string) => {
      expect(cal).toBe(`${tok}-primary`);
      const result = events[tok] ?? [];
      if (result instanceof Error) throw result;
      return result;
    }),
  } as unknown as SyncProviderAdapter;
}

function ev(title: string, starts: string, ends: string | null, over: Partial<NormalizedEvent> = {}): NormalizedEvent {
  return {
    external_id: title, uid: null, title, description: 'secret notes', location: 'Somewhere', starts_at: starts, ends_at: ends,
    all_day: false, recurrence_rule: null, status: 'confirmed', etag: null, cancelled: false, ...over,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function deps(over: Partial<ReadDeps> & { adapters?: Record<string, SyncProviderAdapter> } = {}) {
  const getAccessToken = vi.fn(async (_admin: Admin, accountId: string) => `tok-${accountId}`);
  const fetch = vi.fn(async (_url: string, _init: RequestInit): Promise<Response> => json({}));
  const adapters = over.adapters ?? { google: fakeAdapter('google'), microsoft: fakeAdapter('microsoft') };
  return {
    getAccessToken: over.getAccessToken ?? getAccessToken,
    fetch: over.fetch ?? fetch,
    getAdapter: over.getAdapter ?? ((p: string) => adapters[p] ?? null),
  } as Required<ReadDeps> & { getAccessToken: ReturnType<typeof vi.fn>; fetch: ReturnType<typeof vi.fn> };
}

const HOUR = 3_600_000;

// ── ownership ───────────────────────────────────────────────────────────────

describe('ownership is confirmed on both sync_accounts and sync_tokens', () => {
  it('refuses an account whose sync_tokens.user_id is someone else (no token, no network)', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [account('acc-1')],
      sync_tokens: [token('acc-1', { user_id: 'user-b' })],
    });
    const d = deps();
    const mail = await readOwnRecentMail(admin, OWNER, {}, d);
    const cal = await readOwnCalendar(admin, OWNER, { from: '2026-12-18T00:00:00Z', to: '2026-12-19T00:00:00Z' }, d);
    expect(mail).toEqual({ items: [], failures: [] });
    expect(cal).toEqual({ items: [], failures: [] });
    expect(d.getAccessToken).not.toHaveBeenCalled();
    expect(d.fetch).not.toHaveBeenCalled();
    expect(await listLinkedAccounts(admin, OWNER)).toEqual([]);
  });

  it('refuses a token row in another family, a missing token row, and a sync_accounts row edited to the owner', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [account('acc-1'), account('acc-2'), account('acc-3', { family_id: 'fam-2' })],
      sync_tokens: [token('acc-1', { family_id: 'fam-2' }), token('acc-3', { family_id: 'fam-2' })],
    });
    const d = deps();
    expect(await listLinkedAccounts(admin, OWNER)).toEqual([]);
    await readOwnRecentMail(admin, OWNER, {}, d);
    expect(d.getAccessToken).not.toHaveBeenCalled();
  });

  it('lists an owned account with kind, email and last check', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [account('acc-1', { metadata: { linkedAccount: { version: 1, purposes: ['email', 'calendar'], kind: 'work' } } }),
        account('acc-x', { metadata: {} }), account('acc-apple', { provider: 'apple' })],
      sync_tokens: [token('acc-1'), token('acc-x'), token('acc-apple', { provider: 'apple' })],
    });
    expect(await listLinkedAccounts(admin, OWNER)).toEqual([{
      id: 'acc-1', provider: 'google', email: 'acc-1@example.test', kind: 'work',
      purposes: ['calendar', 'email'], lastCheckedAt: '2026-12-18T10:00:00.000Z', renewBy: null,
    }]);
  });
});

// ── Gmail test-group links ──────────────────────────────────────────────────

describe('Gmail test-group links', () => {
  const testMarker = { linkedAccount: { version: 1, purposes: ['calendar', 'email'], kind: 'personal', client: 'google_email_test', linkedAt: '2026-12-18T15:00:00.000Z' } };

  it('lists the client and the day the link must be renewed by', async () => {
    const { admin } = fakeAdmin({ sync_accounts: [account('acc-t', { metadata: testMarker })], sync_tokens: [token('acc-t')] });
    expect(await listLinkedAccounts(admin, OWNER)).toEqual([expect.objectContaining({
      id: 'acc-t', client: 'google_email_test', renewBy: '2026-12-25T15:00:00.000Z',
    })]);
  });

  it('refreshes with the test client that issued the token', async () => {
    vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_ID', 'email-test-client');
    vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_SECRET', 'email-test-secret');
    googleRefresh.mockReset().mockResolvedValue({ accessToken: 'fresh', refreshToken: 'rt', expiresAt: Date.now() + 3600_000 });
    const { admin } = fakeAdmin({ sync_accounts: [account('acc-t', { metadata: testMarker })], sync_tokens: [token('acc-t')] });
    const d = deps({ getAccessToken: vi.fn(async (_a: Admin, _id: string, adapter: SyncProviderAdapter) => (await adapter.refreshAccessToken('rt')).accessToken) });
    const result = await readOwnRecentMail(admin, OWNER, { sinceHours: 24 }, d);
    expect(result.failures).toEqual([]);
    expect(googleRefresh).toHaveBeenCalledWith('rt', { id: 'email-test-client', secret: 'email-test-secret' });
    vi.unstubAllEnvs();
  });

  it('asks for a reconnect when the test client is no longer set up', async () => {
    vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_ID', '');
    vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_SECRET', '');
    googleRefresh.mockReset();
    const { admin } = fakeAdmin({ sync_accounts: [account('acc-t', { metadata: testMarker })], sync_tokens: [token('acc-t')] });
    const d = deps({ getAccessToken: vi.fn(async (_a: Admin, _id: string, adapter: SyncProviderAdapter) => (await adapter.refreshAccessToken('rt')).accessToken) });
    const result = await readOwnRecentMail(admin, OWNER, { sinceHours: 24 }, d);
    expect(result.failures).toEqual([{ accountId: 'acc-t', accountEmail: 'acc-t@example.test', reason: 'reconnect' }]);
    expect(googleRefresh).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('a refresh Google refuses after the 7 days asks for a reconnect', async () => {
    vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_ID', 'email-test-client');
    vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_SECRET', 'email-test-secret');
    const { GoogleApiError } = await import('@/lib/sync/providers/google');
    googleRefresh.mockReset().mockRejectedValue(new GoogleApiError(400, 'Token refresh failed: invalid_grant'));
    const { admin } = fakeAdmin({ sync_accounts: [account('acc-t', { metadata: testMarker })], sync_tokens: [token('acc-t')] });
    const d = deps({ getAccessToken: vi.fn(async (_a: Admin, _id: string, adapter: SyncProviderAdapter) => (await adapter.refreshAccessToken('rt')).accessToken) });
    const result = await readOwnRecentMail(admin, OWNER, { sinceHours: 24 }, d);
    expect(result.failures).toEqual([{ accountId: 'acc-t', accountEmail: 'acc-t@example.test', reason: 'reconnect' }]);
    vi.unstubAllEnvs();
  });
});

// ── purposes ────────────────────────────────────────────────────────────────

describe('purposes decide what is read', () => {
  it('does not read mail from an account linked only for calendar', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [account('acc-1', { metadata: { linkedAccount: { version: 1, purposes: ['calendar'], kind: 'personal' } } })],
      sync_tokens: [token('acc-1')],
    });
    const d = deps();
    const res = await readOwnRecentMail(admin, OWNER, {}, d);
    expect(res).toEqual({ items: [], failures: [] });
    expect(d.getAccessToken).not.toHaveBeenCalled();
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('intersects the marker with granted scopes: email in marker but no gmail.readonly → not read', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [account('acc-1', { scopes: ['https://www.googleapis.com/auth/calendar.readonly', 'openid', 'email'] })],
      sync_tokens: [token('acc-1')],
    });
    const d = deps();
    expect((await listLinkedAccounts(admin, OWNER))[0].purposes).toEqual(['calendar']);
    expect(await readOwnRecentMail(admin, OWNER, {}, d)).toEqual({ items: [], failures: [] });
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('narrows further by the token row scope when one was recorded', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [account('acc-1')],
      sync_tokens: [token('acc-1', { scope: 'https://www.googleapis.com/auth/calendar.readonly openid email' })],
    });
    expect((await listLinkedAccounts(admin, OWNER))[0].purposes).toEqual(['calendar']);
  });
});

// ── mail parsing ────────────────────────────────────────────────────────────

describe('mail', () => {
  it('parses Gmail list + metadata, GET only, filters by internalDate', async () => {
    const { admin } = fakeAdmin({ sync_accounts: [account('acc-1')], sync_tokens: [token('acc-1')] });
    const now = Date.now();
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(init.method).toBe('GET');
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-acc-1');
      if (url.includes('/messages?')) {
        const q = new URL(url).searchParams;
        expect(q.get('q')).toBe('in:inbox newer_than:2d');
        expect(q.get('maxResults')).toBe('5');
        return json({ messages: [{ id: 'm1' }, { id: 'm2' }, { id: 'bad/id' }] });
      }
      expect(url).toContain('format=metadata');
      if (url.includes('/messages/m1?')) {
        return json({ id: 'm1', internalDate: String(now - 2 * HOUR), snippet: 'See you at 3 &amp; don&#39;t be late',
          payload: { headers: [{ name: 'From', value: 'Coach <coach@example.test>' }, { name: 'Subject', value: 'Practice' }] } });
      }
      return json({ id: 'm2', internalDate: String(now - 40 * HOUR), snippet: 'too old',
        payload: { headers: [{ name: 'From', value: 'x@example.test' }, { name: 'Subject', value: 'Old' }] } });
    });
    const res = await readOwnRecentMail(admin, OWNER, { sinceHours: 30, max: 5 }, deps({ fetch }));
    expect(res.failures).toEqual([]);
    expect(res.items).toEqual([{
      accountId: 'acc-1', accountEmail: 'acc-1@example.test', kind: 'personal', from: 'Coach <coach@example.test>',
      subject: 'Practice', receivedAt: new Date(now - 2 * HOUR).toISOString(), preview: "See you at 3 & don't be late",
    }]);
    expect(fetch.mock.calls.some(([u]) => String(u).includes('bad'))).toBe(false);
  });

  it('parses Microsoft Graph inbox messages', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [account('acc-ms', { provider: 'microsoft', scopes: ['Mail.Read', 'User.Read'],
        metadata: { linkedAccount: { version: 1, purposes: ['email'], kind: 'work' } } })],
      sync_tokens: [token('acc-ms', { provider: 'microsoft' })],
    });
    const now = Date.now();
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(init.method).toBe('GET');
      expect(url.startsWith('https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=20')).toBe(true);
      expect(decodeURIComponent(url)).toContain('$filter=receivedDateTime ge ');
      expect(decodeURIComponent(url)).toContain('$orderby=receivedDateTime desc');
      return json({ value: [
        { subject: 'Q4 review', receivedDateTime: new Date(now - HOUR).toISOString(), bodyPreview: 'Agenda\r\nattached',
          from: { emailAddress: { name: 'Pat Lee', address: 'pat@work.example' } } },
        { subject: 'Ancient', receivedDateTime: new Date(now - 100 * HOUR).toISOString(), bodyPreview: '',
          from: { emailAddress: { address: 'old@work.example' } } },
      ] });
    });
    const res = await readOwnRecentMail(admin, OWNER, {}, deps({ fetch }));
    expect(res.items).toEqual([{
      accountId: 'acc-ms', accountEmail: 'acc-ms@example.test', kind: 'work', from: 'Pat Lee <pat@work.example>',
      subject: 'Q4 review', receivedAt: new Date(now - HOUR).toISOString(), preview: 'Agenda attached',
    }]);
  });

  it('reports a failing account while another account still returns, without provider bodies', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [
        account('acc-1'),
        account('acc-ms', { provider: 'microsoft', scopes: ['Mail.Read'], metadata: { linkedAccount: { version: 1, purposes: ['email'], kind: 'work' } } }),
      ],
      sync_tokens: [token('acc-1'), token('acc-ms', { provider: 'microsoft' })],
    });
    const now = Date.now();
    const fetch = vi.fn(async (url: string) => {
      if (url.startsWith('https://graph.microsoft.com')) return json({ error: { message: 'InvalidAuthenticationToken secret-detail' } }, 401);
      if (url.includes('/messages?')) return json({ messages: [{ id: 'm1' }] });
      return json({ id: 'm1', internalDate: String(now - HOUR), snippet: 'hi', payload: { headers: [{ name: 'Subject', value: 'Hello' }] } });
    });
    const res = await readOwnRecentMail(admin, OWNER, {}, deps({ fetch }));
    expect(res.items.map((m) => m.subject)).toEqual(['Hello']);
    expect(res.failures).toEqual([{ accountId: 'acc-ms', accountEmail: 'acc-ms@example.test', reason: 'reconnect' }]);
    expect(JSON.stringify(res)).not.toContain('secret-detail');
    expect(JSON.stringify(res)).not.toContain('tok-');
  });

  it('maps an expired token without refresh to reconnect and a 500 to unavailable', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [account('acc-1'), account('acc-2')],
      sync_tokens: [token('acc-1'), token('acc-2')],
    });
    const getAccessToken = vi.fn(async (_a: Admin, id: string) => {
      if (id === 'acc-1') throw new Error('The calendar connection needs to be renewed');
      return 'tok-acc-2';
    });
    const fetch = vi.fn(async () => json({ error: 'boom' }, 500));
    const res = await readOwnRecentMail(admin, OWNER, {}, deps({ getAccessToken, fetch }));
    expect(res.failures).toEqual([
      { accountId: 'acc-1', accountEmail: 'acc-1@example.test', reason: 'reconnect' },
      { accountId: 'acc-2', accountEmail: 'acc-2@example.test', reason: 'unavailable' },
    ]);
  });

  it('caps max at 50 and sinceHours at 168 days-worth', async () => {
    const { admin } = fakeAdmin({ sync_accounts: [account('acc-1'), account('acc-2')], sync_tokens: [token('acc-1'), token('acc-2')] });
    const now = Date.now();
    const urls: string[] = [];
    const fetch = vi.fn(async (url: string) => {
      urls.push(url);
      if (url.includes('/messages?')) {
        const n = Number(new URL(url).searchParams.get('maxResults'));
        return json({ messages: Array.from({ length: n }, (_, i) => ({ id: `m${i}` })) });
      }
      const id = url.match(/messages\/(m\d+)\?/)![1];
      return json({ id, internalDate: String(now - Number(id.slice(1)) * 60_000), snippet: '', payload: { headers: [] } });
    });
    const res = await readOwnRecentMail(admin, OWNER, { max: 500, sinceHours: 10_000 }, deps({ fetch }));
    const listUrls = urls.filter((u) => u.includes('/messages?'));
    expect(listUrls).toHaveLength(2);
    for (const u of listUrls) {
      expect(new URL(u).searchParams.get('maxResults')).toBe('50');
      expect(new URL(u).searchParams.get('q')).toBe('in:inbox newer_than:7d');
    }
    expect(res.items).toHaveLength(50);
    for (let i = 1; i < res.items.length; i++) expect(Date.parse(res.items[i - 1].receivedAt)).toBeGreaterThanOrEqual(Date.parse(res.items[i].receivedAt));
  });
});

// ── calendar ────────────────────────────────────────────────────────────────

describe('calendar', () => {
  const from = '2026-12-18T00:00:00.000Z';
  const to = '2026-12-19T00:00:00.000Z';

  it('reads the primary calendar of every calendar account, skips cancelled, sorts by start', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [
        account('acc-1'),
        account('acc-ms', { provider: 'microsoft', scopes: ['Calendars.Read'], metadata: { linkedAccount: { version: 1, purposes: ['calendar'], kind: 'work' } } }),
        account('acc-mail', { metadata: { linkedAccount: { version: 1, purposes: ['email'], kind: 'personal' } } }),
      ],
      sync_tokens: [token('acc-1'), token('acc-ms', { provider: 'microsoft' }), token('acc-mail')],
    });
    const adapters = {
      google: fakeAdapter('google', {
        'tok-acc-1': [ev('Soccer', '2026-12-18T17:00:00.000Z', '2026-12-18T18:00:00.000Z'),
          ev('Gone', '2026-12-18T08:00:00.000Z', null, { cancelled: true, status: 'cancelled' })],
      }),
      microsoft: fakeAdapter('microsoft', { 'tok-acc-ms': [ev('Standup', '2026-12-18T09:00:00.000Z', '2026-12-18T09:15:00.000Z')] }),
    };
    const d = deps({ adapters });
    const res = await readOwnCalendar(admin, OWNER, { from, to }, d);
    expect(res.failures).toEqual([]);
    expect(res.items).toEqual([
      { accountId: 'acc-ms', accountEmail: 'acc-ms@example.test', kind: 'work', title: 'Standup', location: 'Somewhere',
        startsAt: '2026-12-18T09:00:00.000Z', endsAt: '2026-12-18T09:15:00.000Z', allDay: false },
      { accountId: 'acc-1', accountEmail: 'acc-1@example.test', kind: 'personal', title: 'Soccer', location: 'Somewhere',
        startsAt: '2026-12-18T17:00:00.000Z', endsAt: '2026-12-18T18:00:00.000Z', allDay: false },
    ]);
    expect(d.getAccessToken).not.toHaveBeenCalledWith(expect.anything(), 'acc-mail', expect.anything());
  });

  it('caps the window at 31 days', async () => {
    const { admin } = fakeAdmin({ sync_accounts: [account('acc-1')], sync_tokens: [token('acc-1')] });
    const adapter = fakeAdapter('google');
    await readOwnCalendar(admin, OWNER, { from, to: '2027-06-01T00:00:00.000Z' }, deps({ adapters: { google: adapter } }));
    expect(adapter.pullCalendarWindow).toHaveBeenCalledWith('tok-acc-1', 'tok-acc-1-primary', from, '2027-01-18T00:00:00.000Z');
  });

  it('busy times carry no titles and merge overlaps; a failing account is reported', async () => {
    const { admin } = fakeAdmin({
      sync_accounts: [account('acc-1'), account('acc-2')],
      sync_tokens: [token('acc-1'), token('acc-2')],
    });
    const adapters = {
      google: fakeAdapter('google', {
        'tok-acc-1': [
          ev('Private doctor visit', '2026-12-18T10:00:00.000Z', '2026-12-18T11:00:00.000Z'),
          ev('Lunch', '2026-12-18T10:30:00.000Z', '2026-12-18T12:00:00.000Z'),
          ev('Holiday', '2026-12-18T00:00:00.000Z', '2026-12-19T00:00:00.000Z', { all_day: true }),
          ev('Call', '2026-12-18T15:00:00.000Z', '2026-12-18T15:30:00.000Z'),
        ],
        'tok-acc-2': new SyncApiError(403, 'forbidden', 'raw provider body'),
      }),
    };
    const res = await readOwnBusyTimes(admin, OWNER, { from, to }, deps({ adapters }));
    expect(res.items).toEqual([
      { startsAt: '2026-12-18T00:00:00.000Z', endsAt: '2026-12-19T00:00:00.000Z', allDay: true },
      { startsAt: '2026-12-18T10:00:00.000Z', endsAt: '2026-12-18T12:00:00.000Z', allDay: false },
      { startsAt: '2026-12-18T15:00:00.000Z', endsAt: '2026-12-18T15:30:00.000Z', allDay: false },
    ]);
    const text = JSON.stringify(res.items);
    for (const word of ['doctor', 'Lunch', 'Somewhere', 'acc-1', 'title', 'location']) expect(text).not.toContain(word);
    expect(res.failures).toEqual([{ accountId: 'acc-2', accountEmail: 'acc-2@example.test', reason: 'reconnect' }]);
    expect(JSON.stringify(res)).not.toContain('raw provider body');
  });
});
