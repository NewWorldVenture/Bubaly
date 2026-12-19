import 'server-only';

// The marketing bots' model call. First choice: OpenRouter, free models only,
// the same engine Bubaly_Bot runs on, when OPENROUTER_API_KEY is set.
//
// Without that key, on a Vercel deployment, the bots use Vercel's AI Gateway
// instead. It needs no key in the project: the deployment proves who it is with
// the short-lived identity token Vercel hands every function call. Every team's
// gateway comes with a monthly free credit, and the gateway is prepaid, so when
// that credit runs out a call is refused rather than billed. The gateway model
// is fixed here (one of its cheapest) and an admin cannot change it, so a whole
// day's round of bots costs a few cents of that credit.
//
// There is deliberately no fallback to the paid OpenAI key the rest of the app
// uses: a bot that cannot reach either route fails its run and says so.

import { fetchWithDeadline } from '@/lib/server/fetch-with-deadline';
import { readBoundedResponseJson } from '@/lib/server/bounded-response-body';
import { isFreeModel } from './validate';
import type { RunError } from './types';

const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const GATEWAY_CHAT_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';
/** The one model the gateway route may use: low-cost, and not admin-selectable. */
export const GATEWAY_MODEL = 'google/gemini-2.5-flash-lite';
const GATEWAY_MAX_TOKENS = 4000;
const DEADLINE_MS = 90_000;
const MAX_RESPONSE_BYTES = 512 * 1024;

function openRouterKey(): string | null {
  return process.env.OPENROUTER_API_KEY?.trim() || null;
}

/**
 * The identity token Vercel passes each function call, read the way
 * @vercel/oidc reads it: from the request context Vercel's runtime keeps.
 * Null off Vercel (local dev, tests) or when the project has OIDC switched off.
 */
export function vercelIdentityToken(): string | null {
  const holder = (globalThis as Record<symbol, unknown>)[Symbol.for('@vercel/request-context')] as
    | { get?: () => { headers?: Record<string, string | string[] | undefined> } | undefined }
    | undefined;
  const header = holder?.get?.()?.headers?.['x-vercel-oidc-token'];
  const token = Array.isArray(header) ? header[0] : header;
  return typeof token === 'string' && token.trim() ? token.trim() : null;
}

function onVercel(): boolean {
  return Boolean(process.env.VERCEL_ENV);
}

/** Whether a bot run can reach a model: the OpenRouter key, or the gateway on Vercel. */
export function isModelConfigured(): boolean {
  return Boolean(openRouterKey()) || onVercel();
}

type ChatResponse = { model?: string; choices?: { message?: { content?: unknown } }[] };

type Route = { url: string; token: string; model: string; maxTokens: number; headers: Record<string, string> };

function pickRoute(model: string, maxTokens: number): Route | null {
  const key = openRouterKey();
  if (key) {
    if (!isFreeModel(model)) return null;
    return {
      url: OPENROUTER_CHAT_URL,
      token: key,
      model,
      maxTokens,
      headers: { 'HTTP-Referer': 'https://bubaly.com', 'X-Title': 'Bubaly Marketing Bots' },
    };
  }
  const identity = vercelIdentityToken();
  if (!identity) return null;
  return {
    url: GATEWAY_CHAT_URL,
    token: identity,
    model: GATEWAY_MODEL,
    maxTokens: Math.min(maxTokens, GATEWAY_MAX_TOKENS),
    headers: { 'http-referer': 'https://bubaly.com', 'x-title': 'Bubaly Marketing Bots' },
  };
}

export async function callFreeModel(input: {
  model: string;
  system: string;
  user: string;
  maxTokens?: number;
}): Promise<{ ok: true; text: string; model: string } | { ok: false; error: RunError }> {
  const route = pickRoute(input.model, input.maxTokens ?? 4000);
  if (!route) return { ok: false, error: 'not_configured' };
  try {
    const res = await fetchWithDeadline(
      route.url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${route.token}`,
          'Content-Type': 'application/json',
          ...route.headers,
        },
        body: JSON.stringify({
          model: route.model,
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.user },
          ],
          temperature: 0.7,
          max_tokens: route.maxTokens,
        }),
      },
      DEADLINE_MS,
    );
    if (!res.ok) {
      console.error('[marketing-bots] model call refused', res.status);
      return { ok: false, error: 'provider_error' };
    }
    const json = await readBoundedResponseJson<ChatResponse>(res, MAX_RESPONSE_BYTES);
    const content = json.choices?.[0]?.message?.content;
    const text = typeof content === 'string' ? content.trim() : '';
    if (!text) return { ok: false, error: 'empty_output' };
    // Record the model that actually answered: OpenRouter names it, and the
    // gateway route only ever asks for GATEWAY_MODEL.
    const answered = route.url === GATEWAY_CHAT_URL
      ? GATEWAY_MODEL
      : typeof json.model === 'string' && json.model ? json.model : route.model;
    return { ok: true, text, model: answered };
  } catch (error) {
    console.error('[marketing-bots] model call failed', error instanceof Error ? error.name : 'unknown');
    return { ok: false, error: 'provider_error' };
  }
}
