// lib/ai/free-gateway.ts — the free AI route on Vercel.
//
// Vercel's AI Gateway needs no key in the project: a deployment proves who it
// is with the short-lived identity (OIDC) token Vercel hands every function
// call. Every team's gateway comes with a monthly free credit and is prepaid,
// so when that credit runs out a call is refused rather than billed.
//
// The owner chose this route over buying OpenAI credit (Dec 18 2026), so on a
// Vercel deployment the app's AI features use it by default. Setting
// AI_ROUTE=openai sends them back to the OpenAI key instead.

export const GATEWAY_CHAT_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';

/**
 * The one model the app's features use through the gateway: low-cost and
 * OpenAI-shaped, so the tool calls, strict JSON output and image inputs the
 * features were written for keep working. Not admin-selectable, so no setting
 * can make the free credit run out faster.
 */
export const GATEWAY_APP_MODEL = 'openai/gpt-4o-mini';
/** The same model without the gateway's provider prefix, for capability lookups. */
export const GATEWAY_APP_MODEL_BARE = 'gpt-4o-mini';

/**
 * The identity token Vercel passes each function call, read the way
 * @vercel/oidc reads it: from the request context Vercel's runtime keeps,
 * then the build/runtime env var. Null off Vercel (local dev, tests) or when
 * the project has OIDC switched off.
 */
export function vercelIdentityToken(): string | null {
  const holder = (globalThis as Record<symbol, unknown>)[Symbol.for('@vercel/request-context')] as
    | { get?: () => { headers?: Record<string, string | string[] | undefined> } | undefined }
    | undefined;
  let header: string | string[] | undefined;
  try {
    header = holder?.get?.()?.headers?.['x-vercel-oidc-token'];
  } catch {
    header = undefined;
  }
  const token = Array.isArray(header) ? header[0] : header;
  if (typeof token === 'string' && token.trim()) return token.trim();
  const fromEnv = process.env.VERCEL_OIDC_TOKEN?.trim();
  return fromEnv || null;
}

/** True on a Vercel deployment. */
export function onVercel(): boolean {
  return Boolean(process.env.VERCEL_ENV);
}

/** Whether the app's AI features should use the free gateway rather than OpenAI. */
export function freeGatewayActive(): boolean {
  if ((process.env.AI_ROUTE ?? '').trim().toLowerCase() === 'openai') return false;
  return onVercel();
}

export type ChatTarget = { url: string; token: string; model: string };

/**
 * Where a hand-written OpenAI-style chat call goes: the free gateway with its
 * fixed model on Vercel, otherwise OpenAI with the given key and model.
 * Null when neither is available.
 */
export function openAIChatTarget(apiKey: string | null | undefined, model: string): ChatTarget | null {
  if (freeGatewayActive()) {
    const token = vercelIdentityToken();
    return token ? { url: GATEWAY_CHAT_URL, token, model: GATEWAY_APP_MODEL } : null;
  }
  return apiKey ? { url: 'https://api.openai.com/v1/chat/completions', token: apiKey, model } : null;
}
