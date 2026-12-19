import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A MALFORMED HELPER TOKEN READS NOTHING.
 *
 * Every public helper-pass route is reachable by anyone. A path whose token is
 * not 43 base64url characters cannot be a real link, so it is refused with a
 * plain 404 before a database client is made, before the rate limiter (which
 * itself writes to the database) runs, and before any body is read. The answer
 * is never cached and never leaks the link as a referrer.
 */

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), enforceRequestRateLimit: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient, createServer: vi.fn() }));
vi.mock('@/lib/server/request-rate-limit', () => ({ enforceRequestRateLimit: mocks.enforceRequestRateLimit }));

import { GET } from '@/app/api/helper-pass/[token]/route';
import { POST as ask } from '@/app/api/helper-pass/[token]/ask/route';
import { POST as forward } from '@/app/api/helper-pass/[token]/forward/route';
import { POST as note } from '@/app/api/helper-pass/[token]/note/route';
import { POST as end } from '@/app/api/helper-pass/[token]/end/route';

type Handler = (req: NextRequest, ctx: { params: Promise<{ token: string }> }) => Promise<Response>;

const ROUTES: [string, 'GET' | 'POST', Handler][] = [
  ['open', 'GET', GET as Handler],
  ['ask', 'POST', ask as Handler],
  ['forward', 'POST', forward as Handler],
  ['note', 'POST', note as Handler],
  ['end', 'POST', end as Handler],
];

const BAD_TOKENS = [
  'short',
  'a'.repeat(42),
  'a'.repeat(44),
  `${'a'.repeat(42)}=`,
  `${'a'.repeat(42)}%`,
  "' or 1=1 --",
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServiceClient.mockImplementation(() => { throw new Error('no database client for a malformed token'); });
  mocks.enforceRequestRateLimit.mockRejectedValue(new Error('no rate-limit write for a malformed token'));
});

describe('a malformed helper token reads nothing', () => {
  for (const [name, method, handler] of ROUTES) {
    it(`${name}: 404, no database client, no rate-limit write`, async () => {
      for (const token of BAD_TOKENS) {
        const req = new NextRequest(`https://bubaly.test/api/helper-pass/x/${name}`, {
          method,
          ...(method === 'POST' ? { body: JSON.stringify({ question: 'Is it bedtime?', text: 'hi' }), headers: { 'content-type': 'application/json' } } : {}),
        });
        const res = await handler(req, { params: Promise.resolve({ token }) });
        expect(res.status, token).toBe(404);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(res.headers.get('referrer-policy')).toBe('no-referrer');
        expect(await res.json()).toEqual({ error: 'not_found' });
      }
      expect(mocks.createServiceClient).not.toHaveBeenCalled();
      expect(mocks.enforceRequestRateLimit).not.toHaveBeenCalled();
    });
  }
});
