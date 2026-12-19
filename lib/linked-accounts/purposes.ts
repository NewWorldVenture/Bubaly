// lib/linked-accounts/purposes.ts — what a linked account is FOR, and the
// smallest set of provider permissions that purpose needs.
//
// A family member links their own Google or Microsoft account (personal or
// work, as many as they like) so their own Bubaly bot can see their real day.
// Two purposes exist, and both are READ-ONLY on purpose:
//   - calendar: the bot reads the person's events to plan around them.
//   - email:    the bot reads recent message headers and previews.
// Bubaly never sends, deletes or changes anything in a linked account; the
// person's bot has its own bubaly.com address for mail it sends.
//
// Pure: no network, no database. Unit-tested in tests/linked-accounts.test.ts.

export type LinkProvider = 'google' | 'microsoft';
export type LinkPurpose = 'calendar' | 'email';
export type AccountKind = 'personal' | 'work';

export const LINK_PROVIDERS: readonly LinkProvider[] = ['google', 'microsoft'];
export const LINK_PURPOSES: readonly LinkPurpose[] = ['calendar', 'email'];

/** Brand names, never translated. */
export const LINK_PROVIDER_NAME: Record<LinkProvider, string> = { google: 'Google', microsoft: 'Microsoft' };

export function isLinkProvider(value: unknown): value is LinkProvider {
  return value === 'google' || value === 'microsoft';
}

const GOOGLE_SCOPE: Record<LinkPurpose, string> = {
  calendar: 'https://www.googleapis.com/auth/calendar.readonly',
  email: 'https://www.googleapis.com/auth/gmail.readonly',
};
const MICROSOFT_SCOPE: Record<LinkPurpose, string> = {
  calendar: 'Calendars.Read',
  email: 'Mail.Read',
};
/** Identity only: who the account is, and (Microsoft) a refresh token. */
const IDENTITY_SCOPES: Record<LinkProvider, string[]> = {
  google: ['openid', 'email'],
  microsoft: ['User.Read', 'offline_access', 'openid', 'email'],
};

/** Purposes in a stable order with duplicates and unknown values dropped. */
export function normalizePurposes(values: Iterable<unknown>): LinkPurpose[] {
  const set = new Set<unknown>(values);
  return LINK_PURPOSES.filter((p) => set.has(p));
}

/** Reads `?calendar=1&email=1` (checkbox form) into purposes. */
export function purposesFromSearchParams(params: URLSearchParams): LinkPurpose[] {
  return LINK_PURPOSES.filter((p) => {
    const v = params.get(p);
    return v === '1' || v === 'on' || v === 'true';
  });
}

/** The space-separated scope string to request for these purposes. */
export function linkScopes(provider: LinkProvider, purposes: readonly LinkPurpose[]): string {
  const table = provider === 'google' ? GOOGLE_SCOPE : MICROSOFT_SCOPE;
  return [...normalizePurposes(purposes).map((p) => table[p]), ...IDENTITY_SCOPES[provider]].join(' ');
}

/**
 * The purposes a token response actually GRANTS. Google lets a person untick a
 * permission on its consent screen, and Microsoft reports scopes either bare
 * (`Mail.Read`) or as URLs (`https://graph.microsoft.com/Mail.Read`), so the
 * granted scope string, not what was asked for, decides what the bot may read.
 * A broader scope that includes the read one also counts (an account linked
 * earlier for two-way sync holds `calendar.events`, which can read events).
 */
export function grantedPurposes(provider: LinkProvider, grantedScope: string | null | undefined): LinkPurpose[] {
  const granted = new Set(
    (grantedScope ?? '').split(/\s+/).filter(Boolean).map((s) => {
      const bare = s.replace(/^https:\/\/graph\.microsoft\.com\//i, '');
      return provider === 'microsoft' ? bare.toLowerCase() : bare;
    }),
  );
  const has = (...scopes: string[]) => scopes.some((s) => granted.has(provider === 'microsoft' ? s.toLowerCase() : s));
  const out: LinkPurpose[] = [];
  if (provider === 'google') {
    if (has(GOOGLE_SCOPE.calendar, 'https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/calendar.events.readonly')) out.push('calendar');
    if (has(GOOGLE_SCOPE.email, 'https://www.googleapis.com/auth/gmail.modify', 'https://mail.google.com/')) out.push('email');
  } else {
    if (has('Calendars.Read', 'Calendars.ReadWrite')) out.push('calendar');
    if (has('Mail.Read', 'Mail.ReadWrite')) out.push('email');
  }
  return out;
}

// Consumer mail domains. Anything else is most likely an employer's or school's
// account. This is only the starting label; the person can switch it.
const PERSONAL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com',
  'mac.com', 'yahoo.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.de', 'web.de', 'hotmail.co.uk',
  'outlook.fr', 'hotmail.fr', 'live.co.uk', 'yahoo.co.uk', 'comcast.net', 'verizon.net', 'att.net',
]);

export function guessAccountKind(email: string | null | undefined): AccountKind {
  const domain = (email ?? '').split('@')[1]?.trim().toLowerCase();
  if (!domain) return 'personal';
  return PERSONAL_DOMAINS.has(domain) ? 'personal' : 'work';
}

// Consumer Microsoft mail domains: a person signed in with one of these most
// likely keeps their calendar in Outlook.
const MICROSOFT_DOMAINS = new Set([
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'hotmail.co.uk', 'live.co.uk', 'outlook.fr', 'hotmail.fr',
  'outlook.de', 'hotmail.de', 'outlook.es', 'hotmail.es', 'outlook.it', 'hotmail.it', 'live.nl', 'outlook.pt',
]);

/**
 * Which provider to offer first for a sign-in email: Microsoft for consumer
 * Microsoft domains, Google for everything else (Gmail and most work domains
 * on Google Workspace). Only configured providers are returned.
 */
export function providerOrderFor(email: string | null | undefined, configured: readonly LinkProvider[]): LinkProvider[] {
  const domain = (email ?? '').split('@')[1]?.trim().toLowerCase() ?? '';
  const order: LinkProvider[] = MICROSOFT_DOMAINS.has(domain) ? ['microsoft', 'google'] : ['google', 'microsoft'];
  return order.filter((p) => configured.includes(p));
}

/**
 * The purposes a link may ask for right now. Gmail is read only through the
 * test-group client: without it, a Google link asks for calendar only, so the
 * main Google project (sign-in and two-way sync) never requests Gmail.
 */
export function allowedPurposes(provider: LinkProvider, purposes: readonly LinkPurpose[], emailTestClientConfigured: boolean): LinkPurpose[] {
  const normalized = normalizePurposes(purposes);
  return provider === 'google' && !emailTestClientConfigured ? normalized.filter((p) => p !== 'email') : normalized;
}

/** A plausible email to pass as the provider's account hint, or null. */
export function loginHintFrom(email: string | null | undefined): string | null {
  const value = (email ?? '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254 ? value : null;
}

export function isAccountKind(value: unknown): value is AccountKind {
  return value === 'personal' || value === 'work';
}

/**
 * Which Google OAuth client holds a link's tokens. `google_email_test` is the
 * separate Testing-mode client for Gmail (lib/sync/providers/google.ts,
 * googleLinkEmailClient): its links last 7 days and must be renewed.
 */
export type LinkClient = 'google_email_test';

/** The marker stored in sync_accounts.metadata.linkedAccount. */
export type LinkedAccountMarker = {
  version: 1;
  purposes: LinkPurpose[];
  kind: AccountKind;
  client?: LinkClient;
  /** ISO time the person last gave consent; drives the weekly renewal date. */
  linkedAt?: string;
};

/** A Google link that reads email goes to the test-group client when one is set up. */
export function linkClientFor(provider: LinkProvider, purposes: readonly LinkPurpose[], emailTestClientConfigured: boolean): LinkClient | undefined {
  return provider === 'google' && emailTestClientConfigured && purposes.includes('email') ? 'google_email_test' : undefined;
}

/** Google's Testing mode ends a non-basic grant 7 days after consent. */
export const TEST_CLIENT_LINK_DAYS = 7;

export function renewBy(marker: Pick<LinkedAccountMarker, 'client' | 'linkedAt'>): string | null {
  if (marker.client !== 'google_email_test' || !marker.linkedAt) return null;
  const at = Date.parse(marker.linkedAt);
  if (!Number.isFinite(at)) return null;
  return new Date(at + TEST_CLIENT_LINK_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export function readLinkedMarker(metadata: unknown): LinkedAccountMarker | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const raw = (metadata as Record<string, unknown>).linkedAccount;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  if (m.version !== 1 || !Array.isArray(m.purposes) || !isAccountKind(m.kind)) return null;
  const purposes = normalizePurposes(m.purposes);
  if (purposes.length === 0) return null;
  const marker: LinkedAccountMarker = { version: 1, purposes, kind: m.kind };
  if (m.client === 'google_email_test') marker.client = 'google_email_test';
  if (typeof m.linkedAt === 'string' && Number.isFinite(Date.parse(m.linkedAt))) marker.linkedAt = m.linkedAt;
  return marker;
}
