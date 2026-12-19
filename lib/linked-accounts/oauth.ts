// lib/linked-accounts/oauth.ts — the two legs of linking a read-only account.
//
// Reuses the redirect URIs already registered for calendar sync
// (/api/sync/google/callback and /api/sync/microsoft/callback), so linking needs
// no new entry in Google's or Microsoft's console. The start leg leaves a flow
// cookie on that callback path; the callback hands the request here only when
// that cookie carries the same state the provider sent back.
//
// SERVER ONLY.

import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServiceClient } from '@/lib/supabase/server';
import { getAdapter } from '@/lib/sync/registry';
import { hasEncryptionKey } from '@/lib/sync/crypto';
import {
  AccountAlreadySyncedError,
  AccountConnectedElsewhereError,
  connectAccount,
} from '@/lib/sync/accounts';
import { createSyncOAuthState, syncOAuthStateCookie, syncOAuthStatePath, verifySyncOAuthState } from '@/lib/sync/oauth-state';
import { calendarContinuationCookie } from '@/lib/onboarding/calendar-state';
import { exchangeCode as exchangeGoogleCode, googleAuthUrl, googleLinkEmailClient, googleSyncRedirectUri, type GoogleClientCredentials } from '@/lib/sync/providers/google';
import { exchangeMicrosoftCodeWithScopes, microsoftAuthUrlWithScopes, microsoftRedirectUri } from '@/lib/sync/providers/microsoft';
import { logSyncAudit } from '@/lib/sync/audit';
import {
  grantedPurposes,
  guessAccountKind,
  allowedPurposes,
  isLinkProvider,
  linkClientFor,
  loginHintFrom,
  linkScopes,
  normalizePurposes,
  purposesFromSearchParams,
  type LinkClient,
  type LinkProvider,
  type LinkPurpose,
} from '@/lib/linked-accounts/purposes';

export const LINKED_ACCOUNTS_PATH = '/dashboard/linked-accounts';

/** Marks an in-flight link on the shared callback path. Value: `<state>~<purposes>`. */
export function linkedAccountFlowCookie(provider: string): string {
  return `linked_account_${provider}`;
}

export function encodeFlow(state: string, purposes: readonly LinkPurpose[]): string {
  return `${state}~${normalizePurposes(purposes).join(',')}`;
}

export function decodeFlow(value: string | null | undefined): { state: string; purposes: LinkPurpose[] } | null {
  if (!value) return null;
  const at = value.lastIndexOf('~');
  if (at <= 0) return null;
  const purposes = normalizePurposes(value.slice(at + 1).split(','));
  if (purposes.length === 0) return null;
  return { state: value.slice(0, at), purposes };
}

/**
 * True when this callback request belongs to a link started on
 * /dashboard/linked-accounts: the flow cookie is present AND names the state
 * the provider returned. A stale cookie from an abandoned link never hijacks a
 * later calendar-sync or onboarding callback.
 */
export function isLinkedAccountCallback(req: NextRequest, provider: string): boolean {
  const flow = decodeFlow(req.cookies.get(linkedAccountFlowCookie(provider))?.value);
  return !!flow && verifySyncOAuthState(req.nextUrl.searchParams.get('state'), flow.state);
}

export function redirectUriFor(provider: LinkProvider, origin: string): string {
  return provider === 'google' ? googleSyncRedirectUri(origin) : microsoftRedirectUri(origin);
}

/** Which client a link uses, and that client's credentials (null = the default sync client). */
export function linkClient(provider: LinkProvider, purposes: readonly LinkPurpose[]): { client?: LinkClient; credentials: GoogleClientCredentials | null } {
  const emailClient = provider === 'google' ? googleLinkEmailClient() : null;
  const client = linkClientFor(provider, purposes, !!emailClient);
  return { client, credentials: client ? emailClient : null };
}

/** The provider consent URL for exactly these purposes, read-only. */
export function linkAuthUrl(provider: LinkProvider, redirectUri: string, state: string, purposes: readonly LinkPurpose[], loginHint?: string | null): string {
  const scopes = linkScopes(provider, purposes);
  if (provider === 'microsoft') {
    const ms = new URL(microsoftAuthUrlWithScopes(redirectUri, state, scopes));
    if (loginHint) ms.searchParams.set('login_hint', loginHint);
    return ms.toString();
  }
  const url = new URL(googleAuthUrl(redirectUri, state));
  // Pre-fills the account picker with the person's own sign-in address; they
  // can still pick another (people link several accounts).
  if (loginHint) url.searchParams.set('login_hint', loginHint);
  const { credentials } = linkClient(provider, purposes);
  if (credentials) url.searchParams.set('client_id', credentials.id);
  url.searchParams.set('scope', scopes);
  // Ask which account every time (people link several), and always ask for
  // consent so Google returns a refresh token. No incremental grants: the
  // token must carry only what the person ticked.
  url.searchParams.set('prompt', 'consent select_account');
  url.searchParams.delete('include_granted_scopes');
  return url.toString();
}

function page(origin: string, query: string): NextResponse {
  return NextResponse.redirect(new URL(`${LINKED_ACCOUNTS_PATH}?${query}`, origin), 303);
}

function clearFlow(response: NextResponse, provider: string): NextResponse {
  for (const name of [linkedAccountFlowCookie(provider), syncOAuthStateCookie(provider)]) {
    response.cookies.set(name, '', { path: syncOAuthStatePath(provider), maxAge: 0 });
  }
  return response;
}

/** GET /api/linked-accounts/<provider>/start?calendar=1&email=1 */
export async function startLinkedAccountOAuth(req: NextRequest, rawProvider: string): Promise<NextResponse> {
  const origin = req.nextUrl.origin;
  const ctx = await requireUserContext();
  if (!isLinkProvider(rawProvider)) return page(origin, 'error=not_configured');
  const provider = rawProvider;
  const adapter = getAdapter(provider);
  if (!adapter?.isConfigured()) return page(origin, `error=not_configured&provider=${provider}`);
  if (!hasEncryptionKey()) return page(origin, 'error=unavailable');
  const purposes = allowedPurposes(provider, purposesFromSearchParams(req.nextUrl.searchParams), !!googleLinkEmailClient());
  if (purposes.length === 0) return page(origin, 'error=nothing_chosen');
  // `me=1` (the one-tap card) suggests the person's own sign-in address. The
  // hint is only ever their own email, never a value from the query.
  const loginHint = req.nextUrl.searchParams.get('me') === '1' ? loginHintFrom(ctx.user.email) : null;

  const state = createSyncOAuthState();
  const response = NextResponse.redirect(linkAuthUrl(provider, redirectUriFor(provider, origin), state, purposes, loginHint));
  const cookie = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: syncOAuthStatePath(provider),
    maxAge: 600,
  };
  // An onboarding continuation left on this path would claim the callback first.
  response.cookies.set(calendarContinuationCookie(provider), '', { path: syncOAuthStatePath(provider), maxAge: 0 });
  response.cookies.set(syncOAuthStateCookie(provider), state, cookie);
  response.cookies.set(linkedAccountFlowCookie(provider), encodeFlow(state, purposes), cookie);
  return response;
}

/** Called from the existing sync callback routes when isLinkedAccountCallback. */
export async function finishLinkedAccountOAuth(req: NextRequest, provider: LinkProvider): Promise<NextResponse> {
  const origin = req.nextUrl.origin;
  const done = (query: string) => clearFlow(page(origin, query), provider);
  const params = req.nextUrl.searchParams;
  const flow = decodeFlow(req.cookies.get(linkedAccountFlowCookie(provider))?.value);
  const state = params.get('state');
  if (!flow || !verifySyncOAuthState(state, flow.state) ||
    !verifySyncOAuthState(state, req.cookies.get(syncOAuthStateCookie(provider))?.value ?? null)) {
    return done('error=expired');
  }
  if (params.get('error')) {
    // access_denied is the person pressing Cancel; consent_required /
    // admin-approval cases come back as other codes.
    const code = params.get('error');
    // A Google email link outside the test group is refused on Google's own
    // page (it may never come back here); when it does, name the likely cause.
    if (code === 'access_denied') {
      return done(linkClient(provider, flow.purposes).client ? 'error=cancelled&hint=test_group' : 'error=cancelled');
    }
    return done('error=needs_admin');
  }
  const code = params.get('code');
  if (!code) return done('error=expired');
  const adapter = getAdapter(provider);
  if (!adapter?.isConfigured() || !hasEncryptionKey()) return done('error=unavailable');

  try {
    const ctx = await requireUserContext();
    const redirectUri = redirectUriFor(provider, origin);
    const { client, credentials } = linkClient(provider, flow.purposes);
    const tokens = provider === 'google'
      ? await exchangeGoogleCode(code, redirectUri, credentials)
      : await exchangeMicrosoftCodeWithScopes(code, redirectUri, linkScopes(provider, flow.purposes));
    const granted = grantedPurposes(provider, tokens.scope ?? '').filter((p) => flow.purposes.includes(p));
    if (granted.length === 0) return done('error=no_permission');
    const identity = await adapter.getAccountIdentity(tokens.accessToken).catch(() => null);
    if (!identity) return done('error=failed');

    const admin = createServiceClient();
    await connectAccount(admin, {
      userId: ctx.user.id,
      familyId: ctx.active.familyId,
      provider,
      externalId: identity,
      displayName: identity,
      scope: tokens.scope ?? null,
      tokens,
      linked: {
        version: 1, purposes: granted, kind: guessAccountKind(identity),
        ...(client ? { client, linkedAt: new Date().toISOString() } : {}),
      },
    });
    await logSyncAudit(admin, {
      user_id: ctx.user.id, family_id: ctx.active.familyId, provider, action: 'link',
      detail: { purposes: granted },
    });
    const partial = granted.length < flow.purposes.length ? '&partial=1' : '';
    return done(`linked=${provider}${partial}`);
  } catch (err) {
    if (err instanceof AccountConnectedElsewhereError) return done('error=connected_elsewhere');
    if (err instanceof AccountAlreadySyncedError) return done('error=already_synced');
    console.error(`[linked-accounts] ${provider} link failed`);
    return done('error=failed');
  }
}
