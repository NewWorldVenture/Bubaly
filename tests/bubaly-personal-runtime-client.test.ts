import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createPersonalRuntimeClient } from '@/lib/bubaly-runtime/personal-client';
import { DEFAULT_PERSONALIZATION } from '@/lib/bots/personalization';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const config = { origin: 'http://127.0.0.1:55430', keyId: 'fixture-key', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
const authority = { accountId: '11111111-1111-4111-8111-111111111111', email: 'parent@synthetic.test', scopeKey: 'a'.repeat(64) };
const target = { scopeKey: authority.scopeKey, runtimeBotId: 'c000000000000000000000001', revision: 'b'.repeat(64), profile: DEFAULT_PERSONALIZATION };

describe('server-only personal runtime client', () => {
  it('signs the server-resolved account and fixed endpoint, with a fresh assertion on retry', async () => {
    const send = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(target));
    const client = createPersonalRuntimeClient(config, send);
    await client.ensure(authority);
    await client.ensure(authority);
    const tokens = send.mock.calls.map(([url, init]) => {
      expect(String(url)).toBe(config.origin + '/api/bubaly/personal/ensure');
      expect(init?.redirect).toBe('error');
      const [kid, encoded, signature] = (init?.headers as Record<string, string>)['x-bubaly-assertion'].split('.');
      expect(kid).toBe(config.keyId);
      expect(verify(null, Buffer.from(encoded), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
      const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString());
      expect(claims.bodyHash).toBe(createHash('sha256').update(String(init?.body)).digest('hex'));
      expect(JSON.parse(String(init?.body))).toEqual({ ...authority, payload: null });
      return claims.jti;
    });
    expect(tokens[0]).not.toBe(tokens[1]);
  });

  it('rejects wrong-session readback and does not claim an HTTP failure was a saved bot', async () => {
    const wrong = createPersonalRuntimeClient(config, async () => Response.json({ ...target, scopeKey: 'wrong' }));
    await expect(wrong.read(authority)).rejects.toThrow('readback mismatch');
    const unavailable = createPersonalRuntimeClient(config, async () => new Response(null, { status: 503 }));
    await expect(unavailable.ensure(authority)).rejects.toThrow('(503)');
  });

  it('rejects credential-bearing and path-selected runtime origins', () => {
    expect(() => createPersonalRuntimeClient({ ...config, origin: 'https://user:pass@example.test' })).toThrow();
    expect(() => createPersonalRuntimeClient({ ...config, origin: 'https://example.test/other' })).toThrow();
  });
});
