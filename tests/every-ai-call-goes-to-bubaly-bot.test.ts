import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, generateKeyPairSync, verify, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { askBubalyBot, bubalyBotChatTransport, isBubalyBotConfigured } from '@/lib/ai/bubaly-bot-chat';
import { BubalyBotProvider, isAIConfigured, type ToolSpec } from '@/lib/ai/provider';

// The owner decided on 2026-12-18: bubaly.com stops using OpenAI and uses only
// Bubaly_Bot. Every model call is signed with the bot bridge key and sent to the
// bot server's /api/bubaly/model/complete (Bubaly_Bot apps/api/src/bubaly/model-api.ts).

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

function stubBot() {
  vi.stubEnv('BOT_RUNTIME_ORIGIN', 'https://bubaly-bot.test');
  vi.stubEnv('BOT_RUNTIME_KEY_ID', 'bubaly-vercel-1');
  vi.stubEnv('BOT_RUNTIME_PRIVATE_KEY', PEM);
  vi.stubEnv('AI_PROVIDER_STUB', '0');
}

function answer(text: string, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(status === 200 ? { text, model: 'free/model' } : { error: text }), { status, headers: { 'content-type': 'application/json' } }));
}

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('the Bubaly_Bot model call', () => {
  it('signs the exact body for the model path with the bridge key', async () => {
    stubBot();
    const send = answer('hello there');
    const out = await askBubalyBot({ purpose: 'Contact Center/Email', system: 'be kind', prompt: 'hi', maxTokens: 99_999 }, send as unknown as typeof fetch);
    expect(out).toEqual({ text: 'hello there', model: 'free/model' });
    const [url, init] = send.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://bubaly-bot.test/api/bubaly/model/complete');
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({ purpose: 'contact-center-email', system: 'be kind', prompt: 'hi', maxTokens: 4000 });
    const [kid, encoded, signature] = String((init.headers as Record<string, string>)['x-bubaly-assertion']).split('.');
    expect(kid).toBe('bubaly-vercel-1');
    expect(verify(null, Buffer.from(encoded), createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })), Buffer.from(signature, 'base64url'))).toBe(true);
    const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    expect(claims).toMatchObject({ version: 1, iss: 'bubaly-app', aud: 'bubaly-bot', path: '/api/bubaly/model/complete' });
    expect(claims.exp - claims.iat).toBe(60);
    expect(claims.bodyHash).toBe(createHash('sha256').update(String(init.body)).digest('hex'));
  });

  it('is not configured, and calls nothing, without the bridge settings', async () => {
    vi.stubEnv('BOT_RUNTIME_ORIGIN', '');
    vi.stubEnv('AI_PROVIDER_STUB', '0');
    expect(isBubalyBotConfigured()).toBe(false);
    expect(await isAIConfigured()).toBe(false);
    const send = answer('x');
    await expect(askBubalyBot({ purpose: 'x', system: '', prompt: 'hi' }, send as unknown as typeof fetch)).rejects.toThrow(/not configured/);
    expect(send).not.toHaveBeenCalled();
  });

  it('carries the bot status, so a rate limit reads as one', async () => {
    stubBot();
    await expect(askBubalyBot({ purpose: 'x', system: '', prompt: 'hi' }, answer('rate_limited', 429) as unknown as typeof fetch)).rejects.toMatchObject({ status: 429 });
  });
});

describe('the provider runs its tool loop on Bubaly_Bot', () => {
  it('turns a tool-call answer into a call, runs it, and returns the final reply', async () => {
    stubBot();
    const replies = ['{"tool_calls":[{"name":"groceries_add","arguments":{"item":"milk"}}]}', 'Added milk to your list.'];
    const prompts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      prompts.push(body.system + '\n' + body.prompt);
      return new Response(JSON.stringify({ text: replies.shift(), model: 'free/model' }), { status: 200 });
    }));
    const execute = vi.fn(async () => ({ ok: true }));
    const tool: ToolSpec = { name: 'groceries_add', description: 'Add a grocery item', input_schema: { type: 'object' }, execute };
    const out = await new BubalyBotProvider().runTools({ system: 'You help a family.', messages: [{ role: 'user', content: 'add milk' }], tools: [tool] });
    expect(execute).toHaveBeenCalledWith({ item: 'milk' });
    expect(out.text).toBe('Added milk to your list.');
    expect(out.actions).toHaveLength(1);
    expect(prompts[0]).toContain('groceries_add');
    expect(prompts[1]).toContain('Tool result');
  });

  it('lifts the JSON object out of a structured answer', async () => {
    stubBot();
    vi.stubGlobal('fetch', answer('Sure! ```json\n{"ok": true}\n```'));
    const out = await new BubalyBotProvider().structuredCompletion({ system: '', messages: [{ role: 'user', content: 'x' }], schemaName: 's', jsonSchema: { type: 'object' } });
    expect(JSON.parse(out.text)).toEqual({ ok: true });
  });

  it('refuses a photo before calling, since the bot reads text only', async () => {
    stubBot();
    const send = answer('x');
    const res = await bubalyBotChatTransport(JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'text', text: 'what is this' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } }] }] }), undefined, send as unknown as typeof fetch);
    expect(res.status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('no OpenAI call is left in the app', () => {
  it('names no OpenAI endpoint in the provider, the guardian checks or the AI routes', () => {
    for (const file of [
      'lib/ai/provider.ts', 'lib/ai/routing.ts', 'lib/guardian/ai-screen.ts', 'lib/guardian/scam-ai.ts',
      'lib/guardian/message-classify-ai.ts', 'lib/marketing/platform.ts', 'lib/marketing-bots/openrouter.ts',
      'app/api/ai/flyer/route.ts', 'app/api/ai/pantry-chef/route.ts', 'app/api/ai/voice/speak/route.ts',
      'app/api/ai/voice/transcribe/route.ts',
    ]) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/api\.openai\.com|@anthropic-ai\/sdk/);
    }
  });
});
