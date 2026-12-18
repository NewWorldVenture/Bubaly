import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isKeySafeUrl } from '../scripts/lib/key-safe-url.mjs';

// The remote verifiers and the CI probe send the service key on every request.
describe('a service key goes only to a key-safe URL', () => {
  it.each([
    'https://example.supabase.co',
    'http://127.0.0.1:54321',
    'http://localhost:54321',
    'http://[::1]:54321',
  ])('accepts %s', (url) => expect(isKeySafeUrl(url)).toBe(true));

  it.each([
    'http://example.supabase.co',
    'http://10.0.0.5:54321',
    'http://kong:8000',
    'https://user:pass@example.supabase.co',
    'ftp://example.supabase.co',
    'not a url',
  ])('refuses %s', (url) => expect(isKeySafeUrl(url)).toBe(false));

  it.each([
    'scripts/verify-marketing-assets-remote.mjs',
    'scripts/verify-marketing-coverage-remote.mjs',
    'scripts/probe-supabase-rest.mjs',
  ])('%s checks the URL before its first request', (path) => {
    const source = readFileSync(path, 'utf8');
    const guard = source.indexOf('if (!isKeySafeUrl(url))');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(source.indexOf('await fetch('));
  });
});
