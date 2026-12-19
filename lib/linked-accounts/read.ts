import 'server-only';
// lib/linked-accounts/read.ts — READ-ONLY views of a person's own linked
// Google / Microsoft accounts, for that person's own Bubaly bot.
//
// What this module does:
//   - lists the accounts a person linked (personal and work, several each),
//   - reads their events across every calendar-purpose account,
//   - reduces those events to bare busy times (no titles) — the only calendar
//     view a family Chief of Staff bot may see,
//   - reads recent inbox headers + previews across every email-purpose account.
//
// What it never does: send, modify, delete, mark read, or anything but GET.
//
// Ownership. RLS on sync_accounts lets any family member edit any family row,
// user_id included, so that table alone cannot prove whose account a row is.
// sync_tokens is service-role only, so an account counts as the owner's only
// when BOTH its sync_accounts row and its sync_tokens row carry the owner's
// user_id and family_id (and the same provider). No token is fetched, and no
// network call made, for any account that fails that check.
//
// Failures are per account: one broken link is reported in `failures` while
// every other account still returns its items. Results and failures never carry
// tokens or raw provider error bodies, and this module logs nothing.

import type { createServiceClient } from '@/lib/supabase/server';
import type { SyncProviderAdapter, NormalizedEvent } from '@/lib/sync/adapter';
import { SyncApiError } from '@/lib/sync/adapter';
import { GoogleApiError, googleLinkEmailClient, refreshAccessToken as refreshGoogleToken } from '@/lib/sync/providers/google';
import { getProviderAccessToken } from '@/lib/sync/access-token';
import { getAdapter as registryGetAdapter } from '@/lib/sync/registry';
import { fetchWithDeadline } from '@/lib/server/fetch-with-deadline';
import { readBoundedResponseText } from '@/lib/server/bounded-response-body';
import {
  grantedPurposes, isLinkProvider, readLinkedMarker, renewBy,
  type AccountKind, type LinkClient, type LinkProvider, type LinkPurpose,
} from '@/lib/linked-accounts/purposes';

// ── public types ─────────────────────────────────────────────────────────────

export type Owner = { userId: string; familyId: string };
export type Admin = ReturnType<typeof createServiceClient>;

export type ReadDeps = {
  /** Replaces the network for provider mail reads (tests). */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Replaces the token read/refresh (tests). Called only after ownership is confirmed. */
  getAccessToken?: (admin: Admin, accountId: string, adapter: SyncProviderAdapter) => Promise<string>;
  /** Replaces the adapter registry (tests). */
  getAdapter?: (provider: LinkProvider) => SyncProviderAdapter | null;
};

export type ReadFailure = { accountId: string; accountEmail: string; reason: 'reconnect' | 'unavailable' };
export type ReadResult<T> = { items: T[]; failures: ReadFailure[] };

export type LinkedAccount = {
  id: string;
  provider: LinkProvider;
  email: string;
  kind: AccountKind;
  purposes: LinkPurpose[];
  lastCheckedAt: string | null;
  /** Set when the tokens belong to the Gmail test-group client. */
  client?: LinkClient;
  /** ISO time the link stops working unless renewed (test-group links only). */
  renewBy: string | null;
};

export type OwnCalendarEvent = {
  accountId: string;
  accountEmail: string;
  kind: AccountKind;
  title: string;
  location: string | null;
  startsAt: string;
  endsAt: string | null;
  allDay: boolean;
};

export type BusyTime = { startsAt: string; endsAt: string; allDay: boolean };

export type OwnMailMessage = {
  accountId: string;
  accountEmail: string;
  kind: AccountKind;
  from: string;
  subject: string;
  receivedAt: string;
  preview: string;
};

// ── limits ───────────────────────────────────────────────────────────────────

export const MAX_WINDOW_DAYS = 31;
export const MAX_MAIL_ITEMS = 50;
export const MAX_MAIL_SINCE_HOURS = 168;
const DAY_MS = 86_400_000;
const FETCH_DEADLINE_MS = 15_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const GRAPH = 'https://graph.microsoft.com/v1.0';

// ── ownership ────────────────────────────────────────────────────────────────

type OwnedAccount = LinkedAccount;

/**
 * The owner's linked accounts, confirmed on BOTH sync_accounts and sync_tokens.
 * Selects no token columns; the token is read later, per account, only for
 * accounts that pass here.
 */
async function loadOwnedAccounts(admin: Admin, owner: Owner): Promise<OwnedAccount[]> {
  if (!owner?.userId || !owner?.familyId) return [];
  const accounts = await admin.from('sync_accounts')
    .select('id, user_id, family_id, provider, external_id, scopes, metadata, last_synced_at')
    .eq('user_id', owner.userId)
    .eq('family_id', owner.familyId);
  if (accounts.error) throw new Error('Linked accounts could not be read');

  const candidates = (accounts.data ?? []).filter((row) =>
    row.user_id === owner.userId && row.family_id === owner.familyId && isLinkProvider(row.provider)
    && readLinkedMarker(row.metadata) !== null);
  if (candidates.length === 0) return [];

  const tokens = await admin.from('sync_tokens')
    .select('account_id, user_id, family_id, provider, scope')
    .in('account_id', candidates.map((row) => row.id));
  if (tokens.error) throw new Error('Linked accounts could not be read');
  const tokenByAccount = new Map<string, { user_id: string; family_id: string | null; provider: string; scope: string | null }>();
  const duplicated = new Set<string>();
  for (const t of tokens.data ?? []) {
    if (tokenByAccount.has(t.account_id)) duplicated.add(t.account_id);
    tokenByAccount.set(t.account_id, t);
  }

  const out: OwnedAccount[] = [];
  for (const row of candidates) {
    const token = tokenByAccount.get(row.id);
    if (!token || duplicated.has(row.id)) continue;
    if (token.user_id !== owner.userId || token.family_id !== owner.familyId || token.provider !== row.provider) continue;
    const provider = row.provider as LinkProvider;
    const marker = readLinkedMarker(row.metadata)!;
    const fromAccount = new Set(grantedPurposes(provider, (Array.isArray(row.scopes) ? row.scopes : []).join(' ')));
    // The token row's own scope string (service-role only) narrows further when it was recorded.
    const tokenScope = typeof token.scope === 'string' && token.scope.trim() ? new Set(grantedPurposes(provider, token.scope)) : null;
    const purposes = marker.purposes.filter((p) => fromAccount.has(p) && (!tokenScope || tokenScope.has(p)));
    out.push({
      id: row.id,
      provider,
      email: row.external_id ?? '',
      kind: marker.kind,
      purposes,
      lastCheckedAt: row.last_synced_at ?? null,
      ...(marker.client ? { client: marker.client } : {}),
      renewBy: renewBy(marker),
    });
  }
  return out;
}

export async function listLinkedAccounts(admin: Admin, owner: Owner): Promise<LinkedAccount[]> {
  return loadOwnedAccounts(admin, owner);
}

// ── shared per-account plumbing ──────────────────────────────────────────────

/** Thrown for a provider HTTP failure; carries the status only, never the body. */
class ProviderReadError extends Error {
  constructor(public status: number) {
    super(`Provider read failed (${status})`);
    this.name = 'ProviderReadError';
  }
}

/** Token missing / expired without a refresh / refresh refused → the person must reconnect. */
class ReconnectNeeded extends Error {
  constructor() {
    super('Account needs to be reconnected');
    this.name = 'ReconnectNeeded';
  }
}

function classify(error: unknown): ReadFailure['reason'] {
  if (error instanceof ReconnectNeeded) return 'reconnect';
  if ((error instanceof SyncApiError || error instanceof ProviderReadError) && (error.status === 401 || error.status === 403)) return 'reconnect';
  return 'unavailable';
}

async function tokenFor(admin: Admin, account: OwnedAccount, adapter: SyncProviderAdapter, deps: ReadDeps): Promise<string> {
  const get = deps.getAccessToken ?? getProviderAccessToken;
  try {
    const token = await get(admin, account.id, adapter);
    if (!token) throw new ReconnectNeeded();
    return token;
  } catch (error) {
    if (error instanceof ReconnectNeeded) throw error;
    // getProviderAccessToken says "needs to be renewed" when there is no usable
    // token and no refresh token; a refresh the provider refuses (400
    // invalid_grant, 401) means the grant was revoked. Both need a reconnect.
    if (error instanceof SyncApiError && [400, 401, 403].includes(error.status)) throw new ReconnectNeeded();
    if (error instanceof Error && /needs to be renewed/i.test(error.message)) throw new ReconnectNeeded();
    throw new Error('Token unavailable');
  }
}

async function perAccount<T>(
  accounts: OwnedAccount[],
  run: (account: OwnedAccount) => Promise<T[]>,
): Promise<ReadResult<T>> {
  const settled = await Promise.all(accounts.map(async (account) => {
    try {
      return { account, items: await run(account) };
    } catch (error) {
      return { account, error };
    }
  }));
  const items: T[] = [];
  const failures: ReadFailure[] = [];
  for (const result of settled) {
    if ('items' in result && result.items) items.push(...result.items);
    else failures.push({ accountId: result.account.id, accountEmail: result.account.email, reason: classify((result as { error: unknown }).error) });
  }
  return { items, failures };
}

function adapterFor(account: OwnedAccount, deps: ReadDeps): SyncProviderAdapter {
  const adapter = (deps.getAdapter ?? registryGetAdapter)(account.provider);
  if (!adapter) throw new Error('Provider unavailable');
  if (account.client !== 'google_email_test') return adapter;
  // A refresh must use the client that issued the token: the Gmail test-group one.
  return {
    ...adapter,
    refreshAccessToken: async (refreshToken) => {
      const credentials = googleLinkEmailClient();
      if (!credentials) throw new ReconnectNeeded();
      try {
        return await refreshGoogleToken(refreshToken, credentials);
      } catch (error) {
        if (error instanceof GoogleApiError) throw new SyncApiError(error.status, error.message);
        throw error;
      }
    },
  };
}

// ── calendar ─────────────────────────────────────────────────────────────────

function boundedWindow(range: { from: string | Date; to: string | Date }): { from: string; to: string } | null {
  const from = new Date(range.from).getTime();
  let to = new Date(range.to).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw new RangeError('Invalid calendar window');
  if (to <= from) return null;
  to = Math.min(to, from + MAX_WINDOW_DAYS * DAY_MS);
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

function toEvent(account: OwnedAccount, event: NormalizedEvent): OwnCalendarEvent | null {
  if (event.cancelled || event.status === 'cancelled' || !event.starts_at) return null;
  if (!Number.isFinite(Date.parse(event.starts_at))) return null;
  return {
    accountId: account.id,
    accountEmail: account.email,
    kind: account.kind,
    title: event.title ?? '',
    location: event.location ?? null,
    startsAt: event.starts_at,
    endsAt: event.ends_at ?? null,
    allDay: event.all_day === true,
  };
}

export async function readOwnCalendar(
  admin: Admin,
  owner: Owner,
  range: { from: string | Date; to: string | Date },
  deps: ReadDeps = {},
): Promise<ReadResult<OwnCalendarEvent>> {
  const window = boundedWindow(range);
  if (!window) return { items: [], failures: [] };
  const accounts = (await loadOwnedAccounts(admin, owner)).filter((a) => a.purposes.includes('calendar'));
  const result = await perAccount(accounts, async (account) => {
    const adapter = adapterFor(account, deps);
    if (typeof adapter.pullCalendarWindow !== 'function') throw new Error('Calendar window unsupported');
    const token = await tokenFor(admin, account, adapter, deps);
    const calendars = await adapter.listCalendars(token);
    const calendar = calendars.find((c) => c.primary) ?? calendars[0];
    if (!calendar) return [];
    const events = await adapter.pullCalendarWindow(token, calendar.externalId, window.from, window.to);
    return events.map((e) => toEvent(account, e)).filter((e): e is OwnCalendarEvent => e !== null);
  });
  result.items.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return result;
}

/**
 * Busy blocks only — no titles, locations or accounts. This is the calendar
 * view a family Chief of Staff bot may see. Overlapping blocks of the same
 * kind (timed / all-day) are merged.
 */
export async function readOwnBusyTimes(
  admin: Admin,
  owner: Owner,
  range: { from: string | Date; to: string | Date },
  deps: ReadDeps = {},
): Promise<ReadResult<BusyTime>> {
  const own = await readOwnCalendar(admin, owner, range, deps);
  const blocks = own.items.map((e) => {
    const start = Date.parse(e.startsAt);
    const parsedEnd = e.endsAt ? Date.parse(e.endsAt) : NaN;
    const end = Number.isFinite(parsedEnd) && parsedEnd >= start ? parsedEnd : start + (e.allDay ? DAY_MS : 0);
    return { start, end, allDay: e.allDay };
  });
  const merged: BusyTime[] = [];
  for (const allDay of [true, false]) {
    const list = blocks.filter((b) => b.allDay === allDay).sort((a, b) => a.start - b.start);
    let current: { start: number; end: number } | null = null;
    for (const b of list) {
      if (current && b.start <= current.end) { current.end = Math.max(current.end, b.end); continue; }
      if (current) merged.push({ startsAt: new Date(current.start).toISOString(), endsAt: new Date(current.end).toISOString(), allDay });
      current = { start: b.start, end: b.end };
    }
    if (current) merged.push({ startsAt: new Date(current.start).toISOString(), endsAt: new Date(current.end).toISOString(), allDay });
  }
  merged.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || Number(b.allDay) - Number(a.allDay));
  return { items: merged, failures: own.failures };
}

// ── mail ─────────────────────────────────────────────────────────────────────

async function getJson<T>(url: string, token: string, deps: ReadDeps, headers: Record<string, string> = {}): Promise<T> {
  const init: RequestInit = { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...headers } };
  const res = deps.fetch
    ? await deps.fetch(url, { ...init, signal: AbortSignal.timeout(FETCH_DEADLINE_MS) })
    : await fetchWithDeadline(url, init, FETCH_DEADLINE_MS);
  if (!res.ok) {
    // Drain nothing into the error: the provider's body never leaves this module.
    try { await res.body?.cancel(); } catch { /* ignore */ }
    throw new ProviderReadError(res.status);
  }
  const bounded = await readBoundedResponseText(res, MAX_BODY_BYTES);
  if (!bounded.ok) throw new ProviderReadError(502);
  try {
    return (bounded.text ? JSON.parse(bounded.text) : {}) as T;
  } catch {
    throw new ProviderReadError(502);
  }
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
function clean(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL, '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Gmail snippets arrive HTML-entity encoded. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

type GmailList = { messages?: { id?: string }[] };
type GmailMessage = { id?: string; internalDate?: string; snippet?: string; payload?: { headers?: { name?: string; value?: string }[] } };

async function readGmail(account: OwnedAccount, token: string, sinceMs: number, sinceHours: number, max: number, deps: ReadDeps): Promise<OwnMailMessage[]> {
  // Gmail's newer_than takes d/m/y only, so round hours up to days and filter by internalDate.
  const days = Math.max(1, Math.ceil(sinceHours / 24));
  const query = new URLSearchParams({ maxResults: String(max), q: `in:inbox newer_than:${days}d` });
  const list = await getJson<GmailList>(`${GMAIL}/messages?${query}`, token, deps);
  const ids = (list.messages ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id)).slice(0, max);
  const out: OwnMailMessage[] = [];
  const metadata = 'format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date';
  for (let i = 0; i < ids.length; i += 10) {
    const batch = await Promise.all(ids.slice(i, i + 10).map((id) =>
      getJson<GmailMessage>(`${GMAIL}/messages/${encodeURIComponent(id)}?${metadata}`, token, deps)));
    for (const msg of batch) {
      const received = Number(msg.internalDate);
      if (!Number.isFinite(received) || received < sinceMs) continue;
      const header = (name: string) => msg.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value;
      out.push({
        accountId: account.id,
        accountEmail: account.email,
        kind: account.kind,
        from: clean(header('From'), 200),
        subject: clean(header('Subject'), 300),
        receivedAt: new Date(received).toISOString(),
        preview: clean(decodeEntities(typeof msg.snippet === 'string' ? msg.snippet : ''), 500),
      });
    }
  }
  return out;
}

type GraphMessage = { subject?: string; receivedDateTime?: string; bodyPreview?: string; from?: { emailAddress?: { name?: string; address?: string } } };

async function readGraphMail(account: OwnedAccount, token: string, sinceMs: number, max: number, deps: ReadDeps): Promise<OwnMailMessage[]> {
  const since = new Date(sinceMs).toISOString();
  const url = `${GRAPH}/me/mailFolders/inbox/messages?$top=${max}`
    + `&$select=${encodeURIComponent('subject,from,receivedDateTime,bodyPreview')}`
    + `&$filter=${encodeURIComponent(`receivedDateTime ge ${since}`)}`
    + `&$orderby=${encodeURIComponent('receivedDateTime desc')}`;
  const data = await getJson<{ value?: GraphMessage[] }>(url, token, deps);
  const out: OwnMailMessage[] = [];
  for (const msg of (data.value ?? []).slice(0, max)) {
    const received = Date.parse(msg.receivedDateTime ?? '');
    if (!Number.isFinite(received) || received < sinceMs) continue;
    const name = clean(msg.from?.emailAddress?.name, 120);
    const address = clean(msg.from?.emailAddress?.address, 200);
    out.push({
      accountId: account.id,
      accountEmail: account.email,
      kind: account.kind,
      from: name && address && name !== address ? `${name} <${address}>` : (address || name),
      subject: clean(msg.subject, 300),
      receivedAt: new Date(received).toISOString(),
      preview: clean(msg.bodyPreview, 500),
    });
  }
  return out;
}

function clampInt(value: unknown, fallback: number, min: number, maxValue: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(maxValue, Math.max(min, n));
}

export async function readOwnRecentMail(
  admin: Admin,
  owner: Owner,
  options: { sinceHours?: number; max?: number } = {},
  deps: ReadDeps = {},
): Promise<ReadResult<OwnMailMessage>> {
  const sinceHours = clampInt(options.sinceHours, 24, 1, MAX_MAIL_SINCE_HOURS);
  const max = clampInt(options.max, 20, 1, MAX_MAIL_ITEMS);
  const sinceMs = Date.now() - sinceHours * 3_600_000;
  const accounts = (await loadOwnedAccounts(admin, owner)).filter((a) => a.purposes.includes('email'));
  const result = await perAccount(accounts, async (account) => {
    const adapter = adapterFor(account, deps);
    const token = await tokenFor(admin, account, adapter, deps);
    return account.provider === 'google'
      ? readGmail(account, token, sinceMs, sinceHours, max, deps)
      : readGraphMail(account, token, sinceMs, max, deps);
  });
  result.items.sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
  return { items: result.items.slice(0, max), failures: result.failures };
}
