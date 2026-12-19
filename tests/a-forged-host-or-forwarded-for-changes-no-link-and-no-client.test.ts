// SECURITY_CHECKLIST items 13 and 14: a request's Host / X-Forwarded-Host and
// the left-most X-Forwarded-For entry are written by the client. Neither may
// choose where a link the app builds points, or which client a limit counts.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clientIp, rateLimit } from '@/lib/server/rate-limit';
import { appBaseUrl } from '@/lib/server/app-url';

const ROOT = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

afterEach(() => vi.unstubAllEnvs());

describe('a forged X-Forwarded-For does not change the client', () => {
  it('ignores a client-written left-most entry and keeps the hop the proxy added', () => {
    const real = '198.51.100.7';
    const keys = ['203.0.113.1', '203.0.113.2', '203.0.113.3'].map(forged =>
      clientIp(new Headers({ 'x-forwarded-for': `${forged}, ${real}` })));
    expect(new Set(keys)).toEqual(new Set([real]));
  });

  it("prefers Vercel's own x-real-ip and x-vercel-forwarded-for over X-Forwarded-For", () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '198.51.100.7' }))).toBe('198.51.100.7');
    expect(clientIp(new Headers({ 'x-forwarded-for': '203.0.113.9', 'x-vercel-forwarded-for': '198.51.100.8' }))).toBe('198.51.100.8');
  });

  it('so rotating the forged entry does not escape a limit', () => {
    const scope = `forged-xff-${Date.now()}-${Math.random()}`;
    const results = Array.from({ length: 4 }, (_, i) =>
      rateLimit(`${scope}:${clientIp(new Headers({ 'x-forwarded-for': `203.0.113.${i + 1}, 198.51.100.7` }))}`, { limit: 2 }).ok);
    expect(results).toEqual([true, true, false, false]);
  });
});

describe('a forged Host header does not change a built link', () => {
  it('builds the base from configuration alone', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.invalid');
    expect(appBaseUrl()).toBe('https://app.example.invalid');
  });

  it('no page or action builds a link from Host or X-Forwarded-Host', () => {
    // Two readers remain, and neither builds a link: the privacy export compares
    // a Referer against the host the request came in on, and the Twilio check
    // offers the request's own URL as one candidate for a signature only Twilio
    // can produce.
    const allowed = new Set(['app/api/privacy/export/route.ts', 'lib/server/twilio-ingress.ts']);
    const readers = [...sourceFiles(join(ROOT, 'app')), ...sourceFiles(join(ROOT, 'lib'))]
      .filter(path => /get\(\s*['"](x-forwarded-host|host)['"]\s*\)/.test(readFileSync(path, 'utf8')))
      .map(path => relative(ROOT, path));
    expect(readers.filter(path => !allowed.has(path))).toEqual([]);
  });
});
