// A recipe link is a URL a parent chose, fetched by our server — the setup
// tests/user-urls-are-fetched-through-the-guard.test.ts exists for. The import
// must reach the page through `fetchPublicText` and nothing else, so an address
// that resolves inward is refused BEFORE any request, a public page cannot
// redirect the fetch inward, and an oversized or non-HTML answer is not read.
//
// The two seams are the guard's own: `lookup` stands in for DNS and `fetchImpl`
// for the pinned connection. Every refusal below is asserted by the fetch
// never being made (or being made exactly once, for the redirect).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readRecipeFromLink, RECIPE_PAGE_MAX_BYTES } from '@/lib/recipes/link-import';

type Call = { url: string; init?: RequestInit };

const RECIPE_HTML = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
  '@type': 'Recipe', name: 'Guarded Pancakes', recipeIngredient: ['1 cup flour', '1 egg'], recipeInstructions: 'Mix. Fry.',
})}</script></head><body></body></html>`;

/** DNS: every host public unless named here. */
function lookupWith(internal: Record<string, string> = {}) {
  const asked: string[] = [];
  const lookup = async (host: string) => {
    asked.push(host);
    const address = internal[host] ?? '93.184.216.34';
    return [{ address, family: address.includes(':') ? 6 : 4 }];
  };
  return { lookup, asked };
}

function fetchAnswering(answer: (url: string) => Response) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return answer(url);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });

describe('a recipe link reaches the page only through the public-URL guard', () => {
  it('reads a public recipe page', async () => {
    const { lookup } = lookupWith();
    const { fetchImpl, calls } = fetchAnswering(() => html(RECIPE_HTML));
    const read = await readRecipeFromLink('https://cooking.example.com/pancakes?utm_source=mail', { fetchImpl, lookup });
    expect(read).toEqual(expect.objectContaining({ ok: true }));
    if (read.ok) expect(read.recipe).toMatchObject({ title: 'Guarded Pancakes', sourceUrl: 'https://cooking.example.com/pancakes' });
    expect(calls).toHaveLength(1);
    // The guard was asked for a bounded read with a deadline and no redirect following.
    expect(calls[0].init?.redirect).toBe('manual');
    expect(calls[0].init?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['loopback', '127.0.0.1'], ['the cloud metadata address', '169.254.169.254'], ['a private network', '10.0.0.8'],
    ['an IPv6 loopback', '::1'], ['IPv4 mapped into IPv6', '::ffff:192.168.1.1'], ['NAT64 to loopback', '64:ff9b::7f00:1'],
  ])('refuses a host that resolves to %s, without fetching', async (_label, address) => {
    const { lookup } = lookupWith({ 'recipes.example.net': address });
    const { fetchImpl, calls } = fetchAnswering(() => html(RECIPE_HTML));
    const read = await readRecipeFromLink('https://recipes.example.net/soup', { fetchImpl, lookup });
    expect(read).toEqual({ ok: false, reason: 'unreachable', sourceUrl: 'https://recipes.example.net/soup' });
    expect(calls).toEqual([]);
  });

  it.each(['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1/', 'http://[::1]/', 'http://metadata.google.internal/'])(
    'refuses %s written into the link, without fetching',
    async (url) => {
      const { lookup } = lookupWith();
      const { fetchImpl, calls } = fetchAnswering(() => html(RECIPE_HTML));
      const read = await readRecipeFromLink(url, { fetchImpl, lookup });
      expect(read.ok).toBe(false);
      expect(calls).toEqual([]);
    },
  );

  it('refuses a link with credentials in it, and anything that is not http(s)', async () => {
    const { lookup } = lookupWith();
    const { fetchImpl, calls } = fetchAnswering(() => html(RECIPE_HTML));
    for (const url of ['https://user:pass@cooking.example.com/', 'file:///etc/passwd', 'gopher://cooking.example.com/', 'javascript:alert(1)']) {
      expect((await readRecipeFromLink(url, { fetchImpl, lookup })).ok, url).toBe(false);
    }
    expect(calls).toEqual([]);
  });

  it('does not follow a public page that redirects to an internal one', async () => {
    const { lookup } = lookupWith({ 'internal.example.net': '10.1.2.3' });
    const { fetchImpl, calls } = fetchAnswering((url) => (url.startsWith('https://cooking.example.com/')
      ? new Response(null, { status: 302, headers: { location: 'http://internal.example.net/admin' } })
      : html(RECIPE_HTML)));
    const read = await readRecipeFromLink('https://cooking.example.com/moved', { fetchImpl, lookup });
    expect(read.ok).toBe(false);
    expect(calls.map((c) => c.url)).toEqual(['https://cooking.example.com/moved']);
  });

  it('saves a recipe that was redirected to under the address it ended at', async () => {
    const { lookup } = lookupWith();
    const { fetchImpl } = fetchAnswering((url) => (url === 'http://cooking.example.com/p'
      ? new Response(null, { status: 301, headers: { location: 'https://www.cooking.example.com/pancakes' } })
      : html(RECIPE_HTML)));
    const read = await readRecipeFromLink('http://cooking.example.com/p', { fetchImpl, lookup });
    expect(read.ok && read.recipe.sourceUrl).toBe('https://www.cooking.example.com/pancakes');
  });

  it('does not read a page larger than its cap', async () => {
    const { lookup } = lookupWith();
    const { fetchImpl } = fetchAnswering(() => html(RECIPE_HTML, { 'content-length': String(RECIPE_PAGE_MAX_BYTES + 1) }));
    expect(await readRecipeFromLink('https://cooking.example.com/huge', { fetchImpl, lookup }))
      .toEqual({ ok: false, reason: 'too_large', sourceUrl: 'https://cooking.example.com/huge' });
  });

  it('does not read a file that is not a web page', async () => {
    const { lookup } = lookupWith();
    const { fetchImpl } = fetchAnswering(() => new Response('%PDF-1.7', { status: 200, headers: { 'content-type': 'application/pdf' } }));
    expect(await readRecipeFromLink('https://cooking.example.com/menu.pdf', { fetchImpl, lookup }))
      .toEqual({ ok: false, reason: 'not_a_page', sourceUrl: 'https://cooking.example.com/menu.pdf' });
  });

  it('says so politely when the page has no recipe on it, keeping the link for a pasted one', async () => {
    const { lookup } = lookupWith();
    const { fetchImpl } = fetchAnswering(() => html('<html><body><p>A story about soup.</p></body></html>'));
    expect(await readRecipeFromLink('https://blog.example.com/soup-story', { fetchImpl, lookup }))
      .toEqual({ ok: false, reason: 'no_recipe', sourceUrl: 'https://blog.example.com/soup-story' });
  });

  it('answers a page that will not load as unreachable, and a non-link as invalid', async () => {
    const { lookup } = lookupWith();
    const { fetchImpl } = fetchAnswering(() => new Response('nope', { status: 503 }));
    expect((await readRecipeFromLink('https://cooking.example.com/down', { fetchImpl, lookup }))).toMatchObject({ ok: false, reason: 'unreachable' });
    expect(await readRecipeFromLink('not a link at all', { fetchImpl, lookup })).toEqual({ ok: false, reason: 'invalid_url', sourceUrl: null });
  });
});

describe('nothing on the import path fetches a URL by itself', () => {
  const BARE_FETCH = /(?<![\w.])fetch\(/;
  it.each([
    'lib/recipes/link-import.ts',
    'lib/recipes/from-link.ts',
    'app/(app)/dashboard/recipes/link-actions.ts',
    'lib/ai/tools/meals.ts',
  ])('%s makes no bare fetch()', (file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(BARE_FETCH);
  });

  it('the import goes through fetchPublicText, the guard the repo-wide rule names', () => {
    const src = readFileSync('lib/recipes/link-import.ts', 'utf8');
    expect(src).toMatch(/import \{ fetchPublicText, type PublicUrlLookup \} from '@\/lib\/server\/public-calendar-fetch'/);
    expect(src).toContain('await fetchPublicText(url, {');
    expect(src).toContain('maxBytes: RECIPE_PAGE_MAX_BYTES');
  });

  it('the page is never rendered as HTML', () => {
    for (const file of ['components/modules/recipe-link-import.tsx', 'components/modules/recipes-module.tsx']) {
      expect(readFileSync(file, 'utf8'), file).not.toContain('dangerouslySetInnerHTML');
    }
  });
});
