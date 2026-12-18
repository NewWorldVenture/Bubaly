import { describe, expect, it } from 'vitest';
import { PROTECTED, PUBLIC, matchesPrefix } from '@/lib/auth/route-access';

/**
 * A HELPER PASS LINK IS PUBLIC, AND NOTHING ELSE IS.
 *
 * A babysitter opens /h/<token> with no account, so the page and its API must
 * pass the middleware without a session: the token is the authorization, and
 * lib/helpers/server.ts checks it on every request. The parents' half
 * (/dashboard/helpers) is the opposite: it must stay behind sign-in. The
 * prefixes are matched by segment, so neither may open a neighbour by accident
 * (/help is not /h, /api/helper-passes is not /api/helper-pass).
 */
// /h has no other route under it, and no PROTECTED prefix covers it.
const HELPER_PAGE = '/h/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';
describe('a helper pass link is public and nothing else is', () => {
  it('the helper page and its API need no sign-in', () => {
    for (const path of [
      '/h/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ',
      '/api/helper-pass/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ',
      '/api/helper-pass/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ/ask',
      '/api/helper-pass/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ/forward',
      '/api/helper-pass/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ/note',
      '/api/helper-pass/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ/end',
    ]) {
      // middleware.ts reads PUBLIC first; a public path is never redirected.
      expect(matchesPrefix(path, PUBLIC), path).toBe(true);
    }
  });

  it('no protected prefix claims the helper page', () => {
    expect(matchesPrefix(HELPER_PAGE, PROTECTED)).toBe(false);
  });

  it('the parents\' screen for helper passes stays behind sign-in', () => {
    expect(matchesPrefix('/dashboard/helpers', PROTECTED)).toBe(true);
    expect(matchesPrefix('/dashboard/helpers', PUBLIC)).toBe(false);
  });

  it('the prefixes open no neighbouring path', () => {
    for (const path of ['/help', '/home', '/hx/abc', '/api/helper-passes', '/api/helper-pass-admin/x']) {
      expect(PUBLIC.includes(path as never)).toBe(false);
      expect(matchesPrefix(path, ['/h', '/api/helper-pass']), path).toBe(false);
    }
  });
});
