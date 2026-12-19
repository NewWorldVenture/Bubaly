// lib/grocery/instacart-send.ts — "send the grocery list to Instacart", for the
// grocery screen's button and for Bubaly's tool alike.
//
// One path, two callers, so the gates cannot drift apart:
//   * ROLE: a parent or an adult. A teen, child, caregiver or guest sees the
//     list but does not send the household's shopping to an outside service.
//   * FAMILY: items are read through `listOpen`, which filters `family_id`
//     itself, so a list id from another family reads as nothing.
//   * WHAT LEAVES: only cleaned item names and quantities, under a fixed title.
//     No list name, member name, note or id goes to Instacart.
//   * VOLUME: an in-memory limit per person and per family, like the library's
//     feed refresh, because every call spends the deployment's Instacart key.
//
// Without a key (INSTACART_API_KEY unset or a placeholder) nothing is called
// and the answer is `mode: 'search'` — one Instacart search link — which the
// screen shows as an ordinary button. The same graceful answer covers an
// Instacart outage, a rate limit and a request Bubaly is acting on for someone
// else's words. A family never sees "Instacart is not configured".
//
// Bubaly never orders or pays: the link opens a list on Instacart, where the
// family picks a store, checks out and pays in their own account.
import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { isManager } from '@/lib/constants/roles';
import {
  acceptInstacartLink, buildInstacartShoppingListRequest, instacartFallbackUrl,
  INSTACART_BASE_URLS, INSTACART_PRODUCTION_BASE_URL, INSTACART_PRODUCTS_LINK_PATH,
  type InstacartSourceItem,
} from '@/lib/grocery/instacart';
import { appBaseUrl } from '@/lib/server/app-url';
import { readBoundedResponseJson } from '@/lib/server/bounded-response-body';
import { configuredSecret } from '@/lib/server/configured-secret';
import { fetchWithDeadline } from '@/lib/server/fetch-with-deadline';
import { rateLimit } from '@/lib/server/rate-limit';
import { listOpen } from '@/lib/services/groceries';
import { fail, ok, SERVICE_CODES, type ServiceResult, type ServiceScope } from '@/lib/services/types';

export type InstacartConfig = { apiKey: string; baseUrl: string };

/**
 * The key and base URL, or null when the feature is off. The base URL may only
 * be one of the two hosts Instacart documents; anything else falls back to
 * production, so a typo cannot send the key somewhere else.
 */
export function instacartConfig(env: Record<string, string | undefined> = process.env): InstacartConfig | null {
  const apiKey = configuredSecret(env.INSTACART_API_KEY);
  if (!apiKey) return null;
  const wanted = (env.INSTACART_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const baseUrl = INSTACART_BASE_URLS.includes(wanted) ? wanted : INSTACART_PRODUCTION_BASE_URL;
  return { apiKey: apiKey.trim(), baseUrl };
}

export type InstacartFallbackReason = 'not_configured' | 'unavailable' | 'busy' | 'untrusted';

export type InstacartSendResult =
  | { mode: 'list'; url: string; itemCount: number; requestId: string }
  | { mode: 'search'; url: string; itemCount: number; requestId: string; reason: InstacartFallbackReason };

export type InstacartSendDeps = {
  env?: Record<string, string | undefined>;
  fetchImpl?: (input: string, init: RequestInit) => Promise<Response>;
  requestId?: string;
};

/** Per person: ten pages in ten minutes. Per family: thirty in an hour. */
const PER_USER = { limit: 10, windowMs: 10 * 60_000 };
const PER_FAMILY = { limit: 30, windowMs: 60 * 60_000 };
const MAX_ITEM_IDS = 200;
const MAX_RESPONSE_BYTES = 16 * 1024;

// The docs ask partners to cache the link and make a new one only when the list
// changes. Keyed on the family and the exact body, so a changed list is a miss.
const CACHE_MS = 6 * 60 * 60_000;
const MAX_CACHE = 500;
const linkCache = new Map<string, { url: string; expiresAt: number }>();

function cacheKey(familyId: string, baseUrl: string, body: unknown): string {
  return createHash('sha256').update(`${familyId}\n${baseUrl}\n${JSON.stringify(body)}`).digest('hex');
}

function cached(key: string, now: number): string | null {
  const hit = linkCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= now) { linkCache.delete(key); return null; }
  return hit.url;
}

function remember(key: string, url: string, now: number): void {
  if (linkCache.size >= MAX_CACHE) {
    const oldest = linkCache.keys().next().value;
    if (oldest !== undefined) linkCache.delete(oldest);
  }
  linkCache.set(key, { url, expiresAt: now + CACHE_MS });
}

/** Tests only: start each case with an empty cache. */
export function resetInstacartLinkCacheForTests(): void {
  linkCache.clear();
}

/** Who may send the list out. The executor and the server action both land here. */
export function maySendToInstacart(scope: Pick<ServiceScope, 'role'>): boolean {
  return isManager(scope.role);
}

export async function sendGroceryListToInstacart(
  scope: ServiceScope,
  input: { listId?: string | null; itemIds?: string[] | null } = {},
  deps: InstacartSendDeps = {},
): Promise<ServiceResult<InstacartSendResult>> {
  const requestId = deps.requestId ?? scope.requestId ?? randomUUID();
  if (!maySendToInstacart(scope)) {
    return fail('Only a parent or an adult in the family can send the list to Instacart.', { code: SERVICE_CODES.denied });
  }

  const open = await listOpen(scope, { listId: input.listId ?? null, limit: 500 });
  if (!open.ok) return open;

  let rows = open.data.items;
  const ids = Array.isArray(input.itemIds)
    ? input.itemIds.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, MAX_ITEM_IDS)
    : [];
  if (ids.length > 0) {
    const wanted = new Set(ids);
    rows = rows.filter((row) => wanted.has(row.id));
  }
  const items: InstacartSourceItem[] = rows.map((row) => ({ name: row.name, quantity: row.quantity }));
  const body = buildInstacartShoppingListRequest(items, { linkbackUrl: `${appBaseUrl()}/dashboard/grocery` });
  const itemCount = body.line_items.length;
  if (itemCount === 0) {
    return fail('There is nothing left to buy on this list.', { code: SERVICE_CODES.invalidInput });
  }

  const fallback = (reason: InstacartFallbackReason): ServiceResult<InstacartSendResult> =>
    ok({ mode: 'search', url: instacartFallbackUrl(items), itemCount, requestId, reason });

  const config = instacartConfig(deps.env ?? process.env);
  if (!config) return fallback('not_configured');
  // Words from outside the family (an inbox message handed to Bubaly) do not
  // spend the household's key; the asker still gets the search link.
  if (scope.untrustedRequest) return fallback('untrusted');

  const now = Date.now();
  const key = cacheKey(scope.familyId, config.baseUrl, body);
  const hit = cached(key, now);
  if (hit) return ok({ mode: 'list', url: hit, itemCount, requestId });

  if (!rateLimit(`instacart-link:user:${scope.userId ?? scope.memberId ?? 'none'}`, PER_USER).ok
    || !rateLimit(`instacart-link:family:${scope.familyId}`, PER_FAMILY).ok) {
    console.warn('[instacart] rate limited', { requestId, familyId: scope.familyId });
    return fallback('busy');
  }

  const doFetch = deps.fetchImpl ?? ((url: string, init: RequestInit) => fetchWithDeadline(url, init, 10_000));
  try {
    const res = await doFetch(`${config.baseUrl}${INSTACART_PRODUCTS_LINK_PATH}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'error',
    });
    if (!res.ok) {
      console.error('[instacart] products_link refused', { requestId, status: res.status, itemCount });
      return fallback('unavailable');
    }
    const json = await readBoundedResponseJson<{ products_link_url?: unknown }>(res, MAX_RESPONSE_BYTES);
    const url = acceptInstacartLink(json?.products_link_url);
    if (!url) {
      console.error('[instacart] products_link answered without a usable link', { requestId });
      return fallback('unavailable');
    }
    remember(key, url, now);
    return ok({ mode: 'list', url, itemCount, requestId });
  } catch (err) {
    console.error('[instacart] products_link failed', { requestId, error: err instanceof Error ? err.message : 'unknown' });
    return fallback('unavailable');
  }
}
