// Read-only linked accounts (lib/linked-accounts): the pure permission rules and
// the two OAuth legs that reuse the calendar-sync callback paths.
//
// What must hold:
//   - a link only ever asks for READ scopes, exactly the purposes ticked;
//   - what the provider actually GRANTED decides what is stored, not what was asked;
//   - the shared callback hands a request to the link flow only when the flow
//     cookie names the very state the provider sent back, so a stale cookie
//     never hijacks a later two-way sync or onboarding callback.
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  context: vi.fn(),
  adapter: null as unknown,
  connect: vi.fn(),
  audit: vi.fn(),
  googleExchange: vi.fn(),
  googleEmail: vi.fn(),
  msExchange: vi.fn(),
  identity: vi.fn(),
  admin: { tag: 'service-client' } as unknown,
}));

vi.mock('@/lib/supabase/auth', () => ({ requireUserContext: mock.context, getUserContext: mock.context }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => mock.admin, createServer: async () => mock.admin }));
vi.mock('@/lib/sync/registry', () => ({ getAdapter: () => mock.adapter, configuredAdapters: () => (mock.adapter ? [mock.adapter] : []) }));
vi.mock('@/lib/sync/audit', () => ({ logSyncAudit: mock.audit, logSyncProviderError: vi.fn() }));
vi.mock('@/lib/sync/accounts', async (original) => ({
  ...(await original<typeof import('@/lib/sync/accounts')>()),
  connectAccount: mock.connect,
}));
vi.mock('@/lib/sync/providers/google', async (original) => ({
  ...(await original<typeof import('@/lib/sync/providers/google')>()),
  exchangeCode: mock.googleExchange,
  getGoogleUserEmail: mock.googleEmail,
}));
vi.mock('@/lib/sync/providers/microsoft', async (original) => ({
  ...(await original<typeof import('@/lib/sync/providers/microsoft')>()),
  exchangeMicrosoftCodeWithScopes: mock.msExchange,
}));
// The real oauth module, with its two callback entry points wrapped so the
// route tests can see whether the callback delegated.
vi.mock('@/lib/linked-accounts/oauth', async (original) => {
  const actual = await original<typeof import('@/lib/linked-accounts/oauth')>();
  return {
    ...actual,
    isLinkedAccountCallback: vi.fn(actual.isLinkedAccountCallback),
    finishLinkedAccountOAuth: vi.fn(actual.finishLinkedAccountOAuth),
  };
});

const {
  allowedPurposes, grantedPurposes, guessAccountKind, linkClientFor, loginHintFrom, providerOrderFor, linkScopes, normalizePurposes, purposesFromSearchParams, readLinkedMarker, renewBy,
} = await import('@/lib/linked-accounts/purposes');
const oauth = await import('@/lib/linked-accounts/oauth');
const {
  decodeFlow, encodeFlow, finishLinkedAccountOAuth, isLinkedAccountCallback, linkAuthUrl, linkedAccountFlowCookie,
  startLinkedAccountOAuth, LINKED_ACCOUNTS_PATH,
} = oauth;
const { AccountAlreadySyncedError, AccountConnectedElsewhereError } = await import('@/lib/sync/accounts');
const { syncOAuthStateCookie } = await import('@/lib/sync/oauth-state');
const { calendarContinuationCookie } = await import('@/lib/onboarding/calendar-state');
const { GET: googleCallback } = await import('@/app/api/sync/google/callback/route');
const { GET: providerCallback } = await import('@/app/api/sync/[provider]/callback/route');

const ORIGIN = 'https://bubaly.test';
const USER = '10000000-0000-4000-8000-000000000001';
const FAMILY = '20000000-0000-4000-8000-000000000001';
const STATE = 'state-abcdefghijklmnopqrstuvwxyz0123456789';

const G = {
  calendar: 'https://www.googleapis.com/auth/calendar.readonly',
  gmail: 'https://www.googleapis.com/auth/gmail.readonly',
};
const WRITE_SCOPES = [
  'calendar.events', 'auth/calendar ', 'Calendars.ReadWrite', 'Mail.Send', 'Mail.ReadWrite', 'gmail.send', 'gmail.modify',
  'Tasks.ReadWrite', 'mail.google.com',
];

function req(path: string, cookies: Record<string, string> = {}): NextRequest {
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  return new NextRequest(`${ORIGIN}${path}`, { method: 'GET', headers: cookie ? { cookie } : undefined });
}
function location(res: Response): URL {
  const loc = res.headers.get('location');
  expect(loc).toBeTruthy();
  return new URL(loc as string);
}
function flowCookies(provider: 'google' | 'microsoft', purposes: Array<'calendar' | 'email'>, state = STATE) {
  return { [linkedAccountFlowCookie(provider)]: encodeFlow(state, purposes), [syncOAuthStateCookie(provider)]: state };
}

beforeEach(() => {
  vi.stubEnv('SYNC_TOKEN_KEY', '12'.repeat(32));
  vi.stubEnv('GOOGLE_SYNC_CLIENT_ID', 'google-client');
  vi.stubEnv('GOOGLE_SYNC_CLIENT_SECRET', 'google-secret');
  vi.stubEnv('GOOGLE_SYNC_REDIRECT_URI', '');
  vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_ID', '');
  vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_SECRET', '');
  vi.stubEnv('MICROSOFT_SYNC_CLIENT_ID', 'ms-client');
  vi.stubEnv('MICROSOFT_SYNC_CLIENT_SECRET', 'ms-secret');
  vi.stubEnv('MICROSOFT_SYNC_REDIRECT_URI', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mock.context.mockReset().mockResolvedValue({ user: { id: USER }, active: { familyId: FAMILY } });
  mock.connect.mockReset().mockResolvedValue('account-1');
  mock.audit.mockReset().mockResolvedValue(undefined);
  mock.identity.mockReset().mockResolvedValue('ada@gmail.com');
  mock.googleEmail.mockReset().mockResolvedValue('ada@gmail.com');
  mock.googleExchange.mockReset().mockResolvedValue({
    accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 3600_000, scope: `${G.calendar} ${G.gmail} openid email`,
  });
  mock.msExchange.mockReset().mockResolvedValue({
    accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 3600_000, scope: 'Calendars.Read Mail.Read User.Read openid email',
  });
  mock.adapter = { provider: 'google', isConfigured: () => true, getAccountIdentity: mock.identity, exchangeCode: mock.googleExchange };
  vi.mocked(oauth.finishLinkedAccountOAuth).mockClear();
  vi.mocked(oauth.isLinkedAccountCallback).mockClear();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

// ── purposes ────────────────────────────────────────────────────────────────
describe('linkScopes asks for exactly the read scope of each purpose ticked', () => {
  it.each([
    ['google', ['calendar'], `${G.calendar} openid email`],
    ['google', ['email'], `${G.gmail} openid email`],
    ['google', ['calendar', 'email'], `${G.calendar} ${G.gmail} openid email`],
    ['google', ['email', 'calendar', 'email'], `${G.calendar} ${G.gmail} openid email`],
    ['microsoft', ['calendar'], 'Calendars.Read User.Read offline_access openid email'],
    ['microsoft', ['email'], 'Mail.Read User.Read offline_access openid email'],
    ['microsoft', ['calendar', 'email'], 'Calendars.Read Mail.Read User.Read offline_access openid email'],
  ] as const)('%s %j', (provider, purposes, expected) => {
    expect(linkScopes(provider, purposes)).toBe(expected);
  });

  it('never includes a write scope for any combination', () => {
    for (const provider of ['google', 'microsoft'] as const) {
      for (const purposes of [[], ['calendar'], ['email'], ['calendar', 'email']] as const) {
        const scopes = `${linkScopes(provider, purposes)} `;
        for (const write of WRITE_SCOPES) expect(scopes).not.toContain(write);
      }
    }
  });

  it('drops unknown purposes', () => {
    expect(normalizePurposes(['send', 'email', 'calendar', 42])).toEqual(['calendar', 'email']);
    expect(linkScopes('google', ['send' as never])).toBe('openid email');
  });
});

describe('grantedPurposes reads what the provider actually granted', () => {
  it('a Google user who unticks Gmail on the consent screen grants only the calendar', () => {
    expect(grantedPurposes('google', `${G.calendar} openid email https://www.googleapis.com/auth/userinfo.email`)).toEqual(['calendar']);
  });
  it('Google: both, neither, nothing at all', () => {
    expect(grantedPurposes('google', `openid ${G.gmail}  ${G.calendar}`)).toEqual(['calendar', 'email']);
    expect(grantedPurposes('google', 'openid email')).toEqual([]);
    expect(grantedPurposes('google', '')).toEqual([]);
    expect(grantedPurposes('google', null)).toEqual([]);
    expect(grantedPurposes('google', undefined)).toEqual([]);
  });
  it('Google: a broader scope held from two-way sync still counts as read', () => {
    expect(grantedPurposes('google', 'https://www.googleapis.com/auth/calendar.events')).toEqual(['calendar']);
    expect(grantedPurposes('google', 'https://www.googleapis.com/auth/gmail.modify')).toEqual(['email']);
  });
  it('Google scopes are not matched by a look-alike suffix', () => {
    expect(grantedPurposes('google', 'calendar.readonly gmail.readonly')).toEqual([]);
  });
  it('Microsoft: bare, URL-form and any case', () => {
    expect(grantedPurposes('microsoft', 'Calendars.Read Mail.Read User.Read')).toEqual(['calendar', 'email']);
    expect(grantedPurposes('microsoft', 'https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/User.Read')).toEqual(['email']);
    expect(grantedPurposes('microsoft', 'calendars.read profile openid')).toEqual(['calendar']);
    expect(grantedPurposes('microsoft', 'Calendars.ReadWrite')).toEqual(['calendar']);
    expect(grantedPurposes('microsoft', 'User.Read offline_access')).toEqual([]);
  });
});

describe('guessAccountKind', () => {
  it.each([
    ['ada@gmail.com', 'personal'],
    ['ada@outlook.com', 'personal'],
    ['ada@icloud.com', 'personal'],
    ['Ada@Hotmail.com', 'personal'],
    ['ada@acme-widgets.example', 'work'],
    ['ada@school.example.edu', 'work'],
    ['no-at-sign', 'personal'],
    ['', 'personal'],
    [null, 'personal'],
  ])('%s → %s', (email, kind) => {
    expect(guessAccountKind(email)).toBe(kind);
  });
});

describe('purposesFromSearchParams', () => {
  it('reads ticked checkboxes in a stable order', () => {
    expect(purposesFromSearchParams(new URLSearchParams('email=on&calendar=1'))).toEqual(['calendar', 'email']);
    expect(purposesFromSearchParams(new URLSearchParams('calendar=true'))).toEqual(['calendar']);
  });
  it('ignores unticked, empty and unknown values', () => {
    expect(purposesFromSearchParams(new URLSearchParams('calendar=0&email=&send=1'))).toEqual([]);
    expect(purposesFromSearchParams(new URLSearchParams(''))).toEqual([]);
  });
});

describe('readLinkedMarker', () => {
  const good = { version: 1, purposes: ['email', 'calendar'], kind: 'work' };
  it('accepts a valid marker and normalizes its purposes', () => {
    expect(readLinkedMarker({ other: true, linkedAccount: good })).toEqual({ version: 1, purposes: ['calendar', 'email'], kind: 'work' });
  });
  it.each([
    ['no metadata', null],
    ['metadata is an array', [good]],
    ['no marker', { onboardingCalendar: { version: 1 } }],
    ['marker is an array', { linkedAccount: [good] }],
    ['version 2', { linkedAccount: { ...good, version: 2 } }],
    ['version as text', { linkedAccount: { ...good, version: '1' } }],
    ['unknown kind', { linkedAccount: { ...good, kind: 'shared' } }],
    ['missing kind', { linkedAccount: { version: 1, purposes: ['calendar'] } }],
    ['empty purposes', { linkedAccount: { ...good, purposes: [] } }],
    ['only unknown purposes', { linkedAccount: { ...good, purposes: ['send'] } }],
    ['purposes not a list', { linkedAccount: { ...good, purposes: 'calendar' } }],
  ])('rejects %s', (_name, metadata) => {
    expect(readLinkedMarker(metadata)).toBeNull();
  });
});

// ── oauth helpers ───────────────────────────────────────────────────────────
describe('encodeFlow / decodeFlow', () => {
  it('round trips', () => {
    expect(decodeFlow(encodeFlow(STATE, ['email', 'calendar']))).toEqual({ state: STATE, purposes: ['calendar', 'email'] });
    expect(decodeFlow(encodeFlow(STATE, ['email']))).toEqual({ state: STATE, purposes: ['email'] });
  });
  it.each([
    [undefined], [null], [''], ['no-separator'], ['~calendar'], [`${STATE}~`], [`${STATE}~send,write`],
  ])('rejects %j', (value) => {
    expect(decodeFlow(value)).toBeNull();
  });
});

describe('linkAuthUrl', () => {
  it('Google: exact read scopes, account picker and consent, offline, no incremental grants', () => {
    const url = new URL(linkAuthUrl('google', `${ORIGIN}/api/sync/google/callback`, STATE, ['calendar']));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('scope')).toBe(`${G.calendar} openid email`);
    expect(url.searchParams.get('prompt')).toBe('consent select_account');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.has('include_granted_scopes')).toBe(false);
    expect(url.searchParams.get('state')).toBe(STATE);
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/sync/google/callback`);
    expect(url.searchParams.get('client_id')).toBe('google-client');
    expect(url.searchParams.get('response_type')).toBe('code');
  });
  it('Microsoft: exact read scopes and the account picker', () => {
    const url = new URL(linkAuthUrl('microsoft', `${ORIGIN}/api/sync/microsoft/callback`, STATE, ['calendar', 'email']));
    expect(url.hostname).toBe('login.microsoftonline.com');
    expect(url.searchParams.get('scope')).toBe('Calendars.Read Mail.Read User.Read offline_access openid email');
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(url.searchParams.get('state')).toBe(STATE);
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/sync/microsoft/callback`);
    expect(url.searchParams.get('client_id')).toBe('ms-client');
    expect(url.searchParams.get('scope')).not.toMatch(/ReadWrite|Send/);
  });
});

// ── start leg ───────────────────────────────────────────────────────────────
describe('startLinkedAccountOAuth', () => {
  it('nothing ticked → back to the page with nothing_chosen', async () => {
    const res = await startLinkedAccountOAuth(req('/api/linked-accounts/google/start'), 'google');
    const to = location(res);
    expect(to.pathname).toBe(LINKED_ACCOUNTS_PATH);
    expect(to.searchParams.get('error')).toBe('nothing_chosen');
    expect(res.cookies.get(linkedAccountFlowCookie('google'))).toBeUndefined();
  });

  it('a provider that is not linkable → not_configured', async () => {
    const res = await startLinkedAccountOAuth(req('/api/linked-accounts/apple/start?calendar=1'), 'apple');
    expect(location(res).searchParams.get('error')).toBe('not_configured');
  });

  it('a provider without OAuth keys → not_configured for that provider', async () => {
    mock.adapter = { provider: 'microsoft', isConfigured: () => false };
    const res = await startLinkedAccountOAuth(req('/api/linked-accounts/microsoft/start?calendar=1'), 'microsoft');
    const to = location(res);
    expect(to.searchParams.get('error')).toBe('not_configured');
    expect(to.searchParams.get('provider')).toBe('microsoft');
  });

  it('no token encryption key → unavailable', async () => {
    vi.stubEnv('SYNC_TOKEN_KEY', '');
    const res = await startLinkedAccountOAuth(req('/api/linked-accounts/google/start?calendar=1'), 'google');
    expect(location(res).searchParams.get('error')).toBe('unavailable');
  });

  it('requires a signed-in person', async () => {
    mock.context.mockRejectedValueOnce(new Error('redirect:/login'));
    await expect(startLinkedAccountOAuth(req('/api/linked-accounts/google/start?calendar=1'), 'google')).rejects.toThrow(/login/);
  });

  it.each(['google', 'microsoft'] as const)('%s: sends to consent with the state and flow cookies on the callback path', async (provider) => {
    vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_ID', 'email-test-client');
    vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_SECRET', 'email-test-secret');
    const res = await startLinkedAccountOAuth(req(`/api/linked-accounts/${provider}/start?calendar=1&email=on`), provider);
    const to = location(res);
    const state = to.searchParams.get('state');
    expect(state).toBeTruthy();
    expect(to.searchParams.get('scope')).toBe(linkScopes(provider, ['calendar', 'email']));
    expect(to.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/sync/${provider}/callback`);

    const stateCookie = res.cookies.get(syncOAuthStateCookie(provider));
    expect(stateCookie).toMatchObject({ value: state, path: `/api/sync/${provider}`, httpOnly: true, sameSite: 'lax', maxAge: 600 });
    const flow = res.cookies.get(linkedAccountFlowCookie(provider));
    expect(flow).toMatchObject({ path: `/api/sync/${provider}`, httpOnly: true, sameSite: 'lax', maxAge: 600 });
    expect(decodeFlow(flow?.value)).toEqual({ state, purposes: ['calendar', 'email'] });
    // An onboarding continuation left on the path would claim the callback first.
    expect(res.cookies.get(calendarContinuationCookie(provider))).toMatchObject({ value: '', path: `/api/sync/${provider}`, maxAge: 0 });
  });
});

// ── callback routing ────────────────────────────────────────────────────────
describe('isLinkedAccountCallback', () => {
  it('true only when the flow cookie names the returned state', () => {
    expect(isLinkedAccountCallback(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['calendar'])), 'google')).toBe(true);
  });
  it('a stale flow cookie from an abandoned link does not claim a later callback', () => {
    const r = req(`/api/sync/google/callback?state=fresh-two-way-state&code=c`, flowCookies('google', ['calendar'], 'old-abandoned-state'));
    expect(isLinkedAccountCallback(r, 'google')).toBe(false);
  });
  it('false without a cookie, without a state, or for the other provider', () => {
    expect(isLinkedAccountCallback(req(`/api/sync/google/callback?state=${STATE}`), 'google')).toBe(false);
    expect(isLinkedAccountCallback(req('/api/sync/google/callback?code=c', flowCookies('google', ['calendar'])), 'google')).toBe(false);
    expect(isLinkedAccountCallback(req(`/api/sync/google/callback?state=${STATE}`, flowCookies('google', ['calendar'])), 'microsoft')).toBe(false);
  });
  it('false for a flow cookie with no valid purposes', () => {
    const r = req(`/api/sync/google/callback?state=${STATE}`, { [linkedAccountFlowCookie('google')]: `${STATE}~send` });
    expect(isLinkedAccountCallback(r, 'google')).toBe(false);
  });
});

// ── finish leg ──────────────────────────────────────────────────────────────
describe('finishLinkedAccountOAuth', () => {
  function expectCleared(res: Response, provider: string) {
    const r = res as unknown as import('next/server').NextResponse;
    for (const name of [linkedAccountFlowCookie(provider), syncOAuthStateCookie(provider)]) {
      expect(r.cookies.get(name)).toMatchObject({ value: '', path: `/api/sync/${provider}`, maxAge: 0 });
    }
  }

  it('a state that does not match the cookies → expired, nothing exchanged', async () => {
    const res = await finishLinkedAccountOAuth(req('/api/sync/google/callback?state=forged&code=c', flowCookies('google', ['calendar'])), 'google');
    expect(location(res).searchParams.get('error')).toBe('expired');
    expect(mock.googleExchange).not.toHaveBeenCalled();
    expect(mock.connect).not.toHaveBeenCalled();
    expectCleared(res, 'google');
  });

  it('the flow cookie matches but the state cookie does not → expired', async () => {
    const cookies = { ...flowCookies('google', ['calendar']), [syncOAuthStateCookie('google')]: 'other-state' };
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=c`, cookies), 'google');
    expect(location(res).searchParams.get('error')).toBe('expired');
    expect(mock.connect).not.toHaveBeenCalled();
  });

  it('the person pressed Cancel → cancelled', async () => {
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&error=access_denied`, flowCookies('google', ['calendar'])), 'google');
    expect(location(res).searchParams.get('error')).toBe('cancelled');
    expect(mock.googleExchange).not.toHaveBeenCalled();
    expectCleared(res, 'google');
  });

  it('another provider error (admin approval needed) → needs_admin', async () => {
    const res = await finishLinkedAccountOAuth(req(`/api/sync/microsoft/callback?state=${STATE}&error=consent_required`, flowCookies('microsoft', ['email'])), 'microsoft');
    expect(location(res).searchParams.get('error')).toBe('needs_admin');
  });

  it('every purpose refused on the consent screen → no_permission, nothing stored', async () => {
    mock.googleExchange.mockResolvedValueOnce({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600_000, scope: 'openid email' });
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['calendar', 'email'])), 'google');
    expect(location(res).searchParams.get('error')).toBe('no_permission');
    expect(mock.connect).not.toHaveBeenCalled();
    expectCleared(res, 'google');
  });

  it('a granted scope the person did not ask for is not stored as a purpose', async () => {
    // Asked for email only; Google also reports an older calendar grant.
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['email'])), 'google');
    expect(location(res).searchParams.get('linked')).toBe('google');
    expect(mock.connect.mock.calls[0][1].linked).toEqual({ version: 1, purposes: ['email'], kind: 'personal' });
  });

  it('happy path: connects read-only with granted ∩ requested and the guessed kind', async () => {
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=the-code`, flowCookies('google', ['calendar', 'email'])), 'google');
    const to = location(res);
    expect(to.pathname).toBe(LINKED_ACCOUNTS_PATH);
    expect(to.searchParams.get('linked')).toBe('google');
    expect(to.searchParams.has('partial')).toBe(false);
    expect(mock.googleExchange).toHaveBeenCalledWith('the-code', `${ORIGIN}/api/sync/google/callback`, null);
    expect(mock.connect).toHaveBeenCalledTimes(1);
    const [admin, input] = mock.connect.mock.calls[0];
    expect(admin).toBe(mock.admin);
    expect(input).toMatchObject({
      userId: USER, familyId: FAMILY, provider: 'google', externalId: 'ada@gmail.com',
      linked: { version: 1, purposes: ['calendar', 'email'], kind: 'personal' },
    });
    expect(input.onboardingCalendar).toBeUndefined();
    expect(mock.audit).toHaveBeenCalledWith(mock.admin, expect.objectContaining({ action: 'link', provider: 'google', detail: { purposes: ['calendar', 'email'] } }));
    expectCleared(res, 'google');
  });

  it('a Google user who unticked Gmail: linked with calendar only, flagged partial', async () => {
    mock.googleExchange.mockResolvedValueOnce({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600_000, scope: `${G.calendar} openid email` });
    mock.identity.mockResolvedValueOnce('ada@acme-widgets.example');
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['calendar', 'email'])), 'google');
    const to = location(res);
    expect(to.searchParams.get('linked')).toBe('google');
    expect(to.searchParams.get('partial')).toBe('1');
    expect(mock.connect.mock.calls[0][1].linked).toEqual({ version: 1, purposes: ['calendar'], kind: 'work' });
    expectCleared(res, 'google');
  });

  it('Microsoft redeems the code with exactly the requested read scopes', async () => {
    mock.adapter = { provider: 'microsoft', isConfigured: () => true, getAccountIdentity: mock.identity };
    mock.identity.mockResolvedValueOnce('ada@outlook.com');
    const res = await finishLinkedAccountOAuth(req(`/api/sync/microsoft/callback?state=${STATE}&code=ms-code`, flowCookies('microsoft', ['calendar'])), 'microsoft');
    expect(location(res).searchParams.get('linked')).toBe('microsoft');
    expect(mock.msExchange).toHaveBeenCalledWith('ms-code', `${ORIGIN}/api/sync/microsoft/callback`, 'Calendars.Read User.Read offline_access openid email');
    expect(mock.connect.mock.calls[0][1].linked).toEqual({ version: 1, purposes: ['calendar'], kind: 'personal' });
  });

  it('no identity → failed, nothing stored', async () => {
    mock.identity.mockRejectedValueOnce(new Error('graph down'));
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['calendar'])), 'google');
    expect(location(res).searchParams.get('error')).toBe('failed');
    expect(mock.connect).not.toHaveBeenCalled();
  });

  it('an account that already runs two-way sync → already_synced', async () => {
    mock.connect.mockRejectedValueOnce(new AccountAlreadySyncedError());
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['calendar'])), 'google');
    expect(location(res).searchParams.get('error')).toBe('already_synced');
    expect(mock.audit).not.toHaveBeenCalled();
    expectCleared(res, 'google');
  });

  it('an account held by another family → connected_elsewhere', async () => {
    mock.connect.mockRejectedValueOnce(new AccountConnectedElsewhereError());
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['calendar'])), 'google');
    expect(location(res).searchParams.get('error')).toBe('connected_elsewhere');
  });

  it('a failed code exchange → failed', async () => {
    mock.googleExchange.mockRejectedValueOnce(new Error('invalid_grant'));
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['calendar'])), 'google');
    expect(location(res).searchParams.get('error')).toBe('failed');
    expectCleared(res, 'google');
  });
});

// ── the shared callback routes ──────────────────────────────────────────────
describe('the Google sync callback delegates only a link it recognises', () => {
  it('a matching flow cookie → handled by the link flow', async () => {
    const res = await googleCallback(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['calendar'])));
    expect(oauth.finishLinkedAccountOAuth).toHaveBeenCalledTimes(1);
    expect(location(res).pathname).toBe(LINKED_ACCOUNTS_PATH);
    expect(mock.connect.mock.calls[0][1].linked).toBeDefined();
  });

  it('a stale flow cookie → the normal two-way connect runs', async () => {
    const cookies = {
      [linkedAccountFlowCookie('google')]: encodeFlow('old-abandoned-state', ['calendar']),
      [syncOAuthStateCookie('google')]: STATE,
    };
    const res = await googleCallback(req(`/api/sync/google/callback?state=${STATE}&code=c`, cookies));
    expect(oauth.isLinkedAccountCallback).toHaveBeenCalled();
    expect(oauth.finishLinkedAccountOAuth).not.toHaveBeenCalled();
    const to = location(res);
    expect(to.pathname).toBe('/dashboard/sync/accounts/google');
    expect(to.searchParams.get('connected')).toBe('1');
    expect(mock.connect).toHaveBeenCalledTimes(1);
    expect(mock.connect.mock.calls[0][1].linked).toBeUndefined();
  });

  it('no flow cookie → the normal path (and its own state check)', async () => {
    const res = await googleCallback(req('/api/sync/google/callback?state=forged&code=c', { [syncOAuthStateCookie('google')]: STATE }));
    expect(oauth.finishLinkedAccountOAuth).not.toHaveBeenCalled();
    expect(location(res).searchParams.get('error')).toBe('state_mismatch');
  });
});

describe('the provider sync callback delegates a Microsoft link only', () => {
  const params = (provider: string) => ({ params: Promise.resolve({ provider }) });

  it('microsoft with a matching flow cookie → handled by the link flow', async () => {
    mock.adapter = { provider: 'microsoft', isConfigured: () => true, getAccountIdentity: mock.identity };
    const res = await providerCallback(req(`/api/sync/microsoft/callback?state=${STATE}&code=c`, flowCookies('microsoft', ['email'])), params('microsoft'));
    expect(oauth.finishLinkedAccountOAuth).toHaveBeenCalledWith(expect.anything(), 'microsoft');
    expect(location(res).searchParams.get('linked')).toBe('microsoft');
  });

  it('microsoft with a stale flow cookie → the normal two-way connect', async () => {
    const adapterExchange = vi.fn().mockResolvedValue({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600_000 });
    mock.adapter = { provider: 'microsoft', isConfigured: () => true, getAccountIdentity: mock.identity, exchangeCode: adapterExchange };
    const cookies = { [linkedAccountFlowCookie('microsoft')]: encodeFlow('old-abandoned-state', ['email']), [syncOAuthStateCookie('microsoft')]: STATE };
    const res = await providerCallback(req(`/api/sync/microsoft/callback?state=${STATE}&code=c`, cookies), params('microsoft'));
    expect(oauth.finishLinkedAccountOAuth).not.toHaveBeenCalled();
    expect(location(res).searchParams.get('connected')).toBe('1');
    expect(mock.connect.mock.calls[0][1].linked).toBeUndefined();
  });

  it('a non-Microsoft provider never enters the link flow, even with a matching cookie', async () => {
    mock.adapter = { provider: 'apple', isConfigured: () => false };
    await providerCallback(req(`/api/sync/apple/callback?state=${STATE}&code=c`, flowCookies('microsoft', ['email'])), params('apple'));
    expect(oauth.finishLinkedAccountOAuth).not.toHaveBeenCalled();
  });
});

// ── Gmail test group: a separate Testing-mode Google client ─────────────────
describe('Gmail test-group client', () => {
  function useTestClient() {
    vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_ID', ' email-test-client ');
    vi.stubEnv('GOOGLE_LINK_EMAIL_CLIENT_SECRET', 'email-test-secret');
  }

  it('only a Google link that reads email goes to the test client, and only when it is set up', () => {
    expect(linkClientFor('google', ['email'], true)).toBe('google_email_test');
    expect(linkClientFor('google', ['calendar', 'email'], true)).toBe('google_email_test');
    expect(linkClientFor('google', ['calendar'], true)).toBeUndefined();
    expect(linkClientFor('google', ['email'], false)).toBeUndefined();
    expect(linkClientFor('microsoft', ['email'], true)).toBeUndefined();
  });

  it('the consent URL names the test client for email and the main client for calendar only', () => {
    useTestClient();
    const cb = `${ORIGIN}/api/sync/google/callback`;
    expect(new URL(linkAuthUrl('google', cb, STATE, ['calendar', 'email'])).searchParams.get('client_id')).toBe('email-test-client');
    expect(new URL(linkAuthUrl('google', cb, STATE, ['calendar'])).searchParams.get('client_id')).toBe('google-client');
  });

  it('the callback redeems with the test client and records it with the consent time', async () => {
    useTestClient();
    const before = Date.now();
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['email'])), 'google');
    expect(location(res).searchParams.get('linked')).toBe('google');
    expect(mock.googleExchange).toHaveBeenCalledWith('c', `${ORIGIN}/api/sync/google/callback`, { id: 'email-test-client', secret: 'email-test-secret' });
    const linked = mock.connect.mock.calls[0][1].linked;
    expect(linked).toMatchObject({ version: 1, purposes: ['email'], kind: 'personal', client: 'google_email_test' });
    expect(Date.parse(linked.linkedAt)).toBeGreaterThanOrEqual(before);
  });

  it('a calendar-only link stays on the main client with no renewal', async () => {
    useTestClient();
    await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&code=c`, flowCookies('google', ['calendar'])), 'google');
    expect(mock.googleExchange).toHaveBeenCalledWith('c', `${ORIGIN}/api/sync/google/callback`, null);
    expect(mock.connect.mock.calls[0][1].linked).toEqual({ version: 1, purposes: ['calendar'], kind: 'personal' });
  });

  it('Google refusing an email link points at the test group', async () => {
    useTestClient();
    const res = await finishLinkedAccountOAuth(req(`/api/sync/google/callback?state=${STATE}&error=access_denied`, flowCookies('google', ['email'])), 'google');
    expect(location(res).searchParams.get('error')).toBe('cancelled');
    expect(location(res).searchParams.get('hint')).toBe('test_group');
  });

  it('the marker keeps the client and consent time, and drops anything else', () => {
    const at = '2026-12-18T15:00:00.000Z';
    expect(readLinkedMarker({ linkedAccount: { version: 1, purposes: ['email'], kind: 'personal', client: 'google_email_test', linkedAt: at } }))
      .toEqual({ version: 1, purposes: ['email'], kind: 'personal', client: 'google_email_test', linkedAt: at });
    expect(readLinkedMarker({ linkedAccount: { version: 1, purposes: ['email'], kind: 'personal', client: 'other', linkedAt: 'soon' } }))
      .toEqual({ version: 1, purposes: ['email'], kind: 'personal' });
  });

  it('a test-client link must be renewed 7 days after consent; others never', () => {
    expect(renewBy({ client: 'google_email_test', linkedAt: '2026-12-18T15:00:00.000Z' })).toBe('2026-12-25T15:00:00.000Z');
    expect(renewBy({ linkedAt: '2026-12-18T15:00:00.000Z' })).toBeNull();
    expect(renewBy({ client: 'google_email_test' })).toBeNull();
  });
});

// ── one tap: provider order, Gmail gate and account hint ────────────────────
describe('one-tap linking', () => {
  it('offers Microsoft first for consumer Microsoft addresses and Google otherwise, configured providers only', () => {
    const both = ['google', 'microsoft'] as const;
    expect(providerOrderFor('ada@outlook.com', both)).toEqual(['microsoft', 'google']);
    expect(providerOrderFor('ada@HOTMAIL.com', both)).toEqual(['microsoft', 'google']);
    expect(providerOrderFor('ada@gmail.com', both)).toEqual(['google', 'microsoft']);
    expect(providerOrderFor('ada@acme.example', both)).toEqual(['google', 'microsoft']);
    expect(providerOrderFor(null, both)).toEqual(['google', 'microsoft']);
    expect(providerOrderFor('ada@outlook.com', ['google'])).toEqual(['google']);
    expect(providerOrderFor('ada@gmail.com', [])).toEqual([]);
  });

  it('a Google link asks for Gmail only when the test-group client is set up', () => {
    expect(allowedPurposes('google', ['calendar', 'email'], false)).toEqual(['calendar']);
    expect(allowedPurposes('google', ['email'], false)).toEqual([]);
    expect(allowedPurposes('google', ['email', 'calendar'], true)).toEqual(['calendar', 'email']);
    expect(allowedPurposes('microsoft', ['calendar', 'email'], false)).toEqual(['calendar', 'email']);
  });

  it('only a plausible email becomes the account hint', () => {
    expect(loginHintFrom(' ada@gmail.com ')).toBe('ada@gmail.com');
    expect(loginHintFrom('not-an-email')).toBeNull();
    expect(loginHintFrom('a b@c.d')).toBeNull();
    expect(loginHintFrom(null)).toBeNull();
  });

  it('without the test client, a Google start drops Gmail and still links the calendar', async () => {
    const res = await startLinkedAccountOAuth(req('/api/linked-accounts/google/start?calendar=1&email=1'), 'google');
    const to = location(res);
    expect(to.searchParams.get('scope')).toBe(`${G.calendar} openid email`);
    expect(decodeFlow(res.cookies.get(linkedAccountFlowCookie('google'))?.value)?.purposes).toEqual(['calendar']);
  });

  it('without the test client, a Gmail-only Google start goes back with nothing chosen', async () => {
    const res = await startLinkedAccountOAuth(req('/api/linked-accounts/google/start?email=1'), 'google');
    expect(location(res).searchParams.get('error')).toBe('nothing_chosen');
  });

  it('me=1 pre-fills the account picker with the person\'s own sign-in email, never a query value', async () => {
    mock.context.mockResolvedValue({ user: { id: USER, email: 'ada@gmail.com' }, active: { familyId: FAMILY } });
    const google = location(await startLinkedAccountOAuth(req('/api/linked-accounts/google/start?calendar=1&me=1&login_hint=evil@example.test'), 'google'));
    expect(google.searchParams.get('login_hint')).toBe('ada@gmail.com');
    const ms = location(await startLinkedAccountOAuth(req('/api/linked-accounts/microsoft/start?calendar=1&me=1'), 'microsoft'));
    expect(ms.searchParams.get('login_hint')).toBe('ada@gmail.com');
    const none = location(await startLinkedAccountOAuth(req('/api/linked-accounts/google/start?calendar=1&login_hint=evil@example.test'), 'google'));
    expect(none.searchParams.has('login_hint')).toBe(false);
  });
});
