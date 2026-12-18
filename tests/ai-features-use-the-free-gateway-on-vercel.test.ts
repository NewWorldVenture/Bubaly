import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { OpenAIProvider } from '@/lib/ai/provider';
import { openAIChatTarget, freeGatewayActive, vercelIdentityToken } from '@/lib/ai/free-gateway';

// The owner chose the free Vercel AI Gateway over buying OpenAI credit
// (Dec 18 2026). On a Vercel deployment the app's AI features go there with the
// deployment's own identity token and one fixed low-cost model; nowhere does a
// configured model or key change that.

const CONTEXT = Symbol.for('@vercel/request-context');

function setIdentity(token: string | null) {
  (globalThis as Record<symbol, unknown>)[CONTEXT] = token
    ? { get: () => ({ headers: { 'x-vercel-oidc-token': token } }) }
    : undefined;
}

function okChat(content = 'hello') {
  return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('AI_ROUTE', '');
  vi.stubEnv('VERCEL_OIDC_TOKEN', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setIdentity(null);
});

describe('on Vercel, AI calls go to the free gateway', () => {
  it('sends the chat call to the gateway with the identity token and the fixed model', async () => {
    setIdentity('oidc-token-1');
    const fetchMock = vi.fn().mockResolvedValue(okChat('a reply'));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new OpenAIProvider('gpt-4o', 'sk-out-of-credit');
    const out = await provider.complete({ system: '', messages: [{ role: 'user', content: 'hi' }], tools: [] });

    expect(out.text).toBe('a reply');
    expect(out.model).toBe('gpt-4o-mini');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://ai-gateway.vercel.sh/v1/chat/completions');
    expect((init as RequestInit).headers).toMatchObject({ authorization: 'Bearer oidc-token-1' });
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.model).toBe('openai/gpt-4o-mini');
    expect(body.max_tokens).toBe(1024);
  });

  it('needs no OpenAI key there', async () => {
    setIdentity('oidc-token-2');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okChat()));
    const provider = new OpenAIProvider('gpt-4o', '');
    await expect(provider.complete({ system: '', messages: [{ role: 'user', content: 'hi' }], tools: [] })).resolves.toBeTruthy();
  });

  it('says so plainly when the identity token is missing, and calls nothing', async () => {
    setIdentity(null);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const provider = new OpenAIProvider('gpt-4o', 'sk-x');
    await expect(provider.complete({ system: '', messages: [{ role: 'user', content: 'hi' }], tools: [] })).rejects.toThrow(/AI Gateway/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('AI_ROUTE=openai sends calls back to OpenAI with the key', async () => {
    vi.stubEnv('AI_ROUTE', 'openai');
    setIdentity('oidc-token-3');
    const fetchMock = vi.fn().mockResolvedValue(okChat());
    vi.stubGlobal('fetch', fetchMock);
    const provider = new OpenAIProvider('gpt-4o', 'sk-real');
    await provider.complete({ system: '', messages: [{ role: 'user', content: 'hi' }], tools: [] });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect((init as RequestInit).headers).toMatchObject({ authorization: 'Bearer sk-real' });
    expect(JSON.parse(String((init as RequestInit).body)).model).toBe('gpt-4o');
  });

  it('off Vercel nothing changes: OpenAI with the key', () => {
    vi.stubEnv('VERCEL_ENV', '');
    setIdentity('oidc-token-4');
    expect(freeGatewayActive()).toBe(false);
    expect(openAIChatTarget('sk-k', 'gpt-4o')).toEqual({ url: 'https://api.openai.com/v1/chat/completions', token: 'sk-k', model: 'gpt-4o' });
    expect(openAIChatTarget('', 'gpt-4o')).toBeNull();
  });

  it('the hand-written chat calls use the same target', () => {
    setIdentity('oidc-token-5');
    expect(vercelIdentityToken()).toBe('oidc-token-5');
    expect(openAIChatTarget('', 'gpt-4o')).toEqual({ url: 'https://ai-gateway.vercel.sh/v1/chat/completions', token: 'oidc-token-5', model: 'openai/gpt-4o-mini' });
    for (const file of ['app/api/ai/flyer/route.ts', 'app/api/ai/pantry-chef/route.ts', 'lib/guardian/ai-screen.ts', 'lib/guardian/scam-ai.ts']) {
      const src = readFileSync(file, 'utf8');
      expect(src, file).toContain('openAIChatTarget(');
      expect(src, file).not.toContain("'https://api.openai.com/v1/chat/completions'");
    }
  });
});
