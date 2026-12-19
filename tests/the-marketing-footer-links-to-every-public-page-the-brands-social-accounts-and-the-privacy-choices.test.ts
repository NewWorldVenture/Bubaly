// components/marketing/site-footer.tsx — the footer every public marketing
// page renders (app/(marketing)/layout.tsx). It has one row of social profile
// links (an admin-saved URL per platform, the brand's canonical handle
// otherwise), four groups of page links, and a bottom legal bar with Privacy,
// Terms, Acceptable Use, Cookies and the "Privacy choices" button that reopens
// the consent preference centre. Nothing in it writes, and it is public, so
// there is no role to refuse.
//
// The REAL async SiteFooter runs here, with the real getTranslations (fed
// request cookies and headers through a next/headers mock), the real
// resolveSocialLinks sanitising, and the real ConsentReopenLink. Mocked are the
// boundaries: next/headers, the cached database read of the saved social
// links, next/link, the client locale provider, and the logo and language
// picker (separate components, with their own tests, that are not controls of
// this footer). Rendered with tests/helpers/module-harness.tsx.
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const request = vi.hoisted(() => ({ cookies: new Map<string, string>(), saved: {} as Record<string, string> }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (request.cookies.has(name) ? { value: request.cookies.get(name)! } : undefined) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('@/lib/server/social-links', () => ({ getCachedSocialLinks: async () => ({ ...request.saved }) }));
vi.mock('@/components/brand/logo', async () => {
  const { createElement } = await import('react');
  return { Logo: () => createElement('span', { 'data-stub': 'logo' }) };
});
vi.mock('@/components/i18n/language-picker', async () => {
  const { createElement } = await import('react');
  return { LanguageBar: () => createElement('span', { 'data-stub': 'language-bar' }) };
});

const { SiteFooter } = await import('@/components/marketing/site-footer');
const { OPEN_CONSENT_EVENT } = await import('@/components/marketing/consent-manager');

async function footer() {
  return render(h.hooks, await SiteFooter());
}

function navNamed(tree: ReturnType<typeof render>, label: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'nav' && node.props['aria-label'] === label);
  expect(found).toHaveLength(1);
  return found[0];
}

const anchors = (node: Node) => nodes(node).filter((n) => n.type === 'a');

/** Where a marketing href lands in the app router, so a link to nowhere fails. */
const pageFor = (href: string) => `app/${href === '/signup' || href === '/login' ? '(auth)' : href.startsWith('/dashboard') ? '(app)' : '(marketing)'}${href.split('#')[0]}/page.tsx`;

beforeEach(() => {
  resetHookSlots(h.hooks);
  request.cookies = new Map();
  request.saved = {};
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the marketing footer', () => {
  it('CONTROL-501C67E138DF each social icon is a named link that opens the saved profile, or the brand handle, in a new tab', async () => {
    // One platform saved by the admin, one saved value the footer must refuse
    // to put in an href, the rest unset.
    request.saved = { facebook: 'https://www.facebook.com/bubaly.family', x: 'javascript:alert(1)' };
    const tree = await footer();
    const social = navNamed(tree, 'Bubaly on social media');
    const links = anchors(social);

    expect(links.map((a) => a.props['aria-label'])).toEqual([
      'Bubaly on Facebook', 'Bubaly on YouTube', 'Bubaly on X', 'Bubaly on Instagram', 'Bubaly on LinkedIn', 'Bubaly on TikTok',
    ]);
    expect(links.map((a) => a.props.href)).toEqual([
      'https://www.facebook.com/bubaly.family',
      'https://www.youtube.com/@bubaly',
      'https://x.com/bubaly',
      'https://www.instagram.com/bubaly',
      'https://www.linkedin.com/company/bubaly',
      'https://www.tiktok.com/@bubaly',
    ]);
    expect(links.map((a) => a.props.target)).toEqual(Array(6).fill('_blank'));
    expect(links.map((a) => a.props.rel)).toEqual(Array(6).fill('me noopener noreferrer'));
    expect(byName(tree, 'Bubaly on X', 'a').props.href).not.toContain('javascript');
    // Each icon draws an svg, and that svg is the only content: the name comes
    // from aria-label, not from text that would be read twice.
    expect(links.map((a) => nodes(a).some((n) => n.type === 'svg'))).toEqual(Array(6).fill(true));
    expect(links.map((a) => text(a).trim())).toEqual(Array(6).fill(''));
  });

  it('CONTROL-5B76E08A2C42 the four link groups name every public page and point at a route that exists', async () => {
    const tree = await footer();
    const headings = nodes(tree).filter((n) => n.type === 'h4').map((n) => text(n));
    expect(headings).toEqual(['Product', 'Company', 'Get started', 'Legal']);

    const grouped = nodes(tree).filter((n) => n.type === 'ul').map((ul) => anchors(ul).map((a) => [text(a).trim(), a.props.href]));
    expect(grouped).toEqual([
      [
        ['What Bubaly handles', '/features'],
        ['How it works', '/how-it-works'],
        ['Pricing', '/pricing'],
        ['On your phone', '/mobile'],
        ['Kitchen Mode', '/features#kitchen-mode'],
        ['Bubaly Bot', '/ai'],
      ],
      [
        ['Trust Center', '/security'],
        ['Blog', '/blog'],
        ['Contact', '/contact'],
        ['FAQ', '/faq'],
      ],
      [
        ['Create account', '/signup'],
        ['Log in', '/login'],
        ['Switch to Bubaly', '/dashboard/migrate'],
      ],
      [
        ['Privacy Policy', '/privacy'],
        ['Terms of Service', '/terms'],
        ['Acceptable Use', '/acceptable-use'],
        ['Cookie Policy', '/cookies'],
      ],
    ]);
    const hrefs = grouped.flat().map(([, href]) => String(href));
    expect(hrefs.filter((href) => !existsSync(pageFor(href)))).toEqual([]);
    // No label is a raw catalogue key.
    expect(grouped.flat().filter(([label]) => String(label).startsWith('siteFooter.'))).toEqual([]);
  });

  it('CONTROL-EFD1CC233B80 the legal bar Privacy link goes to the privacy policy', async () => {
    const tree = await footer();
    const legal = navNamed(tree, 'Legal and privacy links');
    const privacy = byName(legal, 'Privacy', 'a');
    expect(privacy.props.href).toBe('/privacy');
    expect(existsSync('app/(marketing)/privacy/page.tsx')).toBe(true);
    expect(anchors(legal)[0]).toBe(privacy);
  });

  it('CONTROL-D389C957DAA9 the legal bar Terms link goes to the terms of service', async () => {
    const tree = await footer();
    const legal = navNamed(tree, 'Legal and privacy links');
    const terms = byName(legal, 'Terms', 'a');
    expect(terms.props.href).toBe('/terms');
    expect(existsSync('app/(marketing)/terms/page.tsx')).toBe(true);
    expect(anchors(legal)[1]).toBe(terms);
  });

  it('CONTROL-99ABB3C6948C the legal bar Acceptable Use link goes to the acceptable use policy', async () => {
    const tree = await footer();
    const legal = navNamed(tree, 'Legal and privacy links');
    const aup = byName(legal, 'Acceptable Use', 'a');
    expect(aup.props.href).toBe('/acceptable-use');
    expect(existsSync('app/(marketing)/acceptable-use/page.tsx')).toBe(true);
    expect(anchors(legal)[2]).toBe(aup);
  });

  it('CONTROL-6BC497513F9A the legal bar Cookies link goes to the cookie policy', async () => {
    const tree = await footer();
    const legal = navNamed(tree, 'Legal and privacy links');
    const cookies = byName(legal, 'Cookies', 'a');
    expect(cookies.props.href).toBe('/cookies');
    expect(existsSync('app/(marketing)/cookies/page.tsx')).toBe(true);
    expect(anchors(legal)).toHaveLength(4);
    expect(anchors(legal)[3]).toBe(cookies);
  });

  it('CONTROL-05E81AAF2142 Privacy choices is a button that asks the consent manager to reopen the preference centre', async () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    const heard: string[] = [];
    win.addEventListener(OPEN_CONSENT_EVENT, (event) => { heard.push(event.type); });

    const tree = await footer();
    const legal = navNamed(tree, 'Legal and privacy links');
    const buttons = nodes(legal).filter((n) => n.type === 'button');
    expect(buttons).toHaveLength(1);
    const reopen = byName(legal, 'Privacy choices', 'button');
    expect(reopen).toBe(buttons[0]);
    // A real button, so it does not submit anything and takes keyboard focus.
    expect(reopen.props.type).toBe('button');
    // Styled like the links beside it, and a 44px target on a touch screen.
    expect(String(reopen.props.className).split(' ')).toEqual(expect.arrayContaining(['transition', 'hover:text-fg', 'coarse:min-h-11']));
    expect(allByName(tree, 'Privacy choices')).toHaveLength(1);

    expect(heard).toEqual([]);
    await click(reopen);
    expect(heard).toEqual(['bubaly:open-consent']);
  });

  it('follows the visitor language: a German visitor reads the footer in German', async () => {
    request.cookies.set('bubaly-locale', 'de-DE');
    const tree = await footer();
    expect(byName(tree, 'Bubaly auf Facebook', 'a').props.href).toBe('https://www.facebook.com/bubaly');
    const legal = navNamed(tree, 'Rechts- und Datenschutz-Links');
    expect(byName(legal, 'Datenschutz', 'a').props.href).toBe('/privacy');
    expect(byName(tree, 'So funktioniert’s', 'a').props.href).toBe('/how-it-works');
  });
});
