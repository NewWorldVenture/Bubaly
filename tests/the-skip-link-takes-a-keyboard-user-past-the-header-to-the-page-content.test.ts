// components/a11y/skip-link.tsx — the "Skip to content" link (WCAG 2.4.1). It
// is the first thing in the two frames that mount it, the marketing layout and
// the signed-in app shell: out of sight until the keyboard reaches it, then
// shown top-left, and it jumps past the header and the navigation to
// <main id="main-content">.
//
// It has one control, the link itself. It writes nothing and takes no role or
// plan, so there is nothing to refuse: every visitor and every member gets it.
// A link has no handler to call, so "following" it here is what the browser
// does with a same-page fragment: land on the one element whose id it names.
//
// The REAL SkipLink, and the REAL marketing layout around it, rendered with
// tests/helpers/module-harness.tsx. Only boundaries are replaced: the locale
// provider (production's `translate` over the strings the surface ships), the
// request-reading ScopedLocaleProvider (the real `scopeMessages` over the real
// catalogue, for the language the test sets), and the neighbouring widgets the
// layout merely places (header, footer, service worker, exit offer, cookie
// banner, back-to-top). The link's look is read from the CSS the repo's own
// Tailwind config emits for its class string. The app shell's own render of the
// link is in tests/the-app-shell-frames-every-signed-in-page-….test.ts.
import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES, type LocaleCode } from '@/lib/i18n/locales';
import { getMessages, getRawMessages } from '@/lib/i18n/messages';
import { MARKETING_SCOPE, ROOT_CHROME_SCOPE, scopeMessages } from '@/lib/i18n/scopes';
import tailwindConfig from '../tailwind.config';
import { contrast, THEMES, tokensOf } from './helpers/faded-text';
import { sourceFiles } from './helpers/hover-reveals';
import { allByName, byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at, bodyOf } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

const env = vi.hoisted(() => ({
  /** The language the request resolved to. */
  locale: 'en-US' as LocaleCode,
  /** The strings the surface's provider put in the browser. */
  messages: {} as Record<string, string>,
  /** What the layout asked its provider to ship. */
  namespaces: undefined as readonly string[] | 'all' | undefined,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
// The provider's own lookup: `translate` over what was shipped, with no English
// to fall back on. A key the surface did not ship renders as the key.
vi.mock('@/components/i18n/locale-provider', async () => {
  const { translate } = await import('@/lib/i18n/translate');
  return { useTranslations: () => (key: string, params?: Record<string, string | number>) => translate(env.messages, key, params) };
});
// The real one reads the request's cookie and headers for the language; this
// takes it from the test and narrows the real catalogue exactly as it does.
vi.mock('@/components/i18n/scoped-locale-provider', async () => {
  const { getMessages: catalogue } = await import('@/lib/i18n/messages');
  const { scopeMessages: narrow } = await import('@/lib/i18n/scopes');
  return {
    ScopedLocaleProvider: ({ namespaces, children }: { namespaces: readonly string[] | 'all'; children: ReactNode }) => {
      env.namespaces = namespaces;
      env.messages = namespaces === 'all' ? catalogue(env.locale) : narrow(catalogue(env.locale), namespaces);
      return children;
    },
  };
});
// The neighbours the marketing layout places around the link: a header and a
// footer that each hold tab stops, and four widgets that render nothing here.
vi.mock('@/components/marketing/site-header', async () => {
  const { createElement: el } = await import('react');
  return {
    SiteHeader: () => el('header', null,
      el('a', { href: '/' }, 'Bubaly'),
      el('a', { href: '/pricing' }, 'Pricing'),
      el('button', { type: 'button', 'aria-label': 'Open menu' })),
  };
});
vi.mock('@/components/marketing/site-footer', async () => {
  const { createElement: el } = await import('react');
  return { SiteFooter: () => el('footer', null, el('a', { href: '/privacy' }, 'Privacy')) };
});
vi.mock('@/components/pwa/register-sw', () => ({ RegisterSW: () => null }));
vi.mock('@/components/marketing/exit-intent', () => ({ ExitIntent: () => null }));
vi.mock('@/components/marketing/consent-manager', () => ({ ConsentManager: () => null }));
vi.mock('@/components/marketing/back-to-top', () => ({ BackToTop: () => null }));

const { SkipLink } = await import('@/components/a11y/skip-link');
const { default: MarketingLayout } = await import('@/app/(marketing)/layout');

const KEY = 'skipLink.skipToContent';

/** Put in the browser what a surface's provider ships for a language. */
function ship(locale: LocaleCode, namespaces: readonly string[] | 'all'): void {
  const all = getMessages(locale);
  env.messages = namespaces === 'all' ? all : scopeMessages(all, namespaces);
}

/** The link on its own. */
const alone = () => render(h.hooks, createElement(SkipLink));
/** The link on its own, as the signed-in app names it in English. */
function englishLink(): Node {
  ship('en-US', 'all');
  return byName(alone(), 'Skip to content', 'a');
}

/** A marketing page: a heading and one link of its own, inside the real layout. */
function marketingPage(): ReactNode {
  const page = createElement('section', null,
    createElement('h1', null, 'Plans for every household'),
    createElement('a', { href: '/signup' }, 'Start free'));
  return render(h.hooks, createElement(MarketingLayout, null, page));
}

function one<T>(found: T[], what: string): T {
  expect(found, what).toHaveLength(1);
  return found[0];
}

const TAB_STOPS = new Set(['a', 'button', 'input', 'select', 'textarea']);
/** What the Tab key walks, in document order. */
const tabStops = (tree: ReactNode) => nodes(tree).filter((node) =>
  typeof node.type === 'string' && TAB_STOPS.has(node.type) && node.props.tabIndex !== -1 && !node.props.disabled
  && (node.type !== 'a' || typeof node.props.href === 'string'));
const nameOf = (node: Node) => (typeof node.props['aria-label'] === 'string' ? node.props['aria-label'] : text(node));

/** Where the browser lands on following a same-page link: the one element whose id is the fragment. */
function landing(tree: ReactNode, link: Node): Node {
  const href = String(link.props.href);
  expect(href.startsWith('#'), 'a same-page link').toBe(true);
  const id = decodeURIComponent(href.slice(1));
  return one(nodes(tree).filter((node) => node.props.id === id), `the element with id "${id}"`);
}

// ── the link's look, from the repo's own Tailwind build ───────────────────────

type Sheet = { selector: string; declarations: [string, string][] }[];

/** The rules the repo's Tailwind config emits for one class string. */
async function stylesheet(className: string): Promise<Sheet> {
  const built = await postcss([tailwindcss({ ...tailwindConfig, content: [{ raw: `<a class="${className}"></a>`, extension: 'html' }] })])
    .process('@tailwind utilities;', { from: undefined });
  // Flat rules only: nothing here sits behind a breakpoint or a theme.
  expect(built.root.nodes.map((node) => node.type)).not.toContain('atrule');
  const sheet: Sheet = [];
  built.root.walkRules((rule) => {
    const declarations: [string, string][] = [];
    rule.walkDecls((declaration) => { declarations.push([declaration.prop, declaration.value]); });
    sheet.push({ selector: rule.selector, declarations });
  });
  return sheet;
}

const cssName = (cls: string) => `.${cls.replace(/[^\w-]/g, '\\$&')}`;
/** The selector Tailwind writes for a class: `focus:` classes apply only to the focused element. */
const selectorOf = (cls: string) => (cls.startsWith('focus:') ? `${cssName(cls)}:focus` : cssName(cls));

/** What the cascade leaves on an element carrying `classes`, at rest or focused. */
function computed(sheet: Sheet, classes: string[], focused: boolean): Record<string, string> {
  const applies = new Set(classes.filter((cls) => focused || !cls.startsWith('focus:')).map(selectorOf));
  // A `.class:focus` rule outranks a bare `.class`; among equals the later rule wins.
  const weight = (selector: string) => (selector.endsWith(':focus') ? 2 : 1);
  const ordered = sheet.map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => applies.has(rule.selector))
    .sort((a, b) => weight(a.rule.selector) - weight(b.rule.selector) || a.index - b.index);
  const style: Record<string, string> = {};
  for (const { rule } of ordered) {
    for (const [property, value] of rule.declarations) {
      // A shorthand resets the longhands set before it.
      for (const earlier of Object.keys(style)) if (earlier.startsWith(`${property}-`)) delete style[earlier];
      style[property] = value;
    }
  }
  return style;
}

/** The layer of a frame's sticky header, from its class string. */
function stickyLayer(file: string): number {
  const found = one([...readFileSync(file, 'utf8').matchAll(/"[^"\n]*\bsticky top-0 z-(\d+)[^"\n]*"/g)], `the sticky header in ${file}`);
  return Number(found[1]);
}

// The link's name in every language the site offers. en-GB, es-MX, es-US and
// fr-CA are overlays that inherit it (lib/i18n/messages.ts FALLBACK_CHAIN).
const NAMES: Record<LocaleCode, string> = {
  'en-US': 'Skip to content',
  'en-GB': 'Skip to content',
  'de-DE': 'Zum Inhalt springen',
  'es-ES': 'Saltar al contenido',
  'es-MX': 'Saltar al contenido',
  'es-US': 'Saltar al contenido',
  'fr-FR': 'Aller au contenu',
  'fr-CA': 'Aller au contenu',
  'it-IT': 'Vai al contenuto',
  'nl-NL': 'Naar de inhoud',
  'pt-PT': 'Saltar para o conteúdo',
};
/** The seven catalogues that carry their own translation rather than inherit one. */
const OWN_TRANSLATION: LocaleCode[] = ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'];

beforeEach(() => {
  resetHookSlots(h.hooks);
  env.locale = 'en-US';
  env.messages = {};
  env.namespaces = undefined;
});

describe('the skip link', () => {
  it('CONTROL-96C6439565EB Skip to content is the first tab stop on a marketing page and lands on the main region that holds the page, past the header', () => {
    const tree = marketingPage();
    // The name reached the link through the scope the layout itself declares.
    expect(env.namespaces).toBe(MARKETING_SCOPE);
    const all = nodes(tree);
    const stops = tabStops(tree);

    const skip = byName(tree, 'Skip to content', 'a');
    expect(allByName(tree, 'Skip to content')).toHaveLength(1);
    // One Tab from the top of the page reaches it, before anything in the header.
    expect(stops[0]).toBe(skip);
    const header = one(all.filter((node) => node.type === 'header'), 'the site header');
    expect(nodes(header)).not.toContain(skip);
    expect(at(all, skip)).toBeLessThan(at(all, header));

    // Following it lands on the one main region, which holds the page.
    const main = landing(tree, skip);
    expect(main.type).toBe('main');
    expect(one(all.filter((node) => node.type === 'main'), 'the main region')).toBe(main);
    expect(text(main)).toContain('Plans for every household');
    expect(nodes(main)).not.toContain(skip);

    // What it skipped is the whole header, and nothing of the page.
    const skipped = stops.filter((stop) => at(all, stop) > at(all, skip) && at(all, stop) < at(all, main));
    expect(skipped.map(nameOf)).toEqual(['Bubaly', 'Pricing', 'Open menu']);
    expect(skipped.every((stop) => nodes(header).includes(stop))).toBe(true);
    // The next Tab from there is the page's own first link, not the header's.
    const next = stops.filter((stop) => at(all, stop) > at(all, main))[0];
    expect(nameOf(next)).toBe('Start free');
    expect(nodes(main)).toContain(next);
  });

  it('CONTROL-96C6439565EB the link is one plain same-page anchor in the tab order, named by its own text, with nothing that could cancel the jump', () => {
    ship('en-US', 'all');
    const tree = alone();
    const anchor = one(nodes(tree), 'the only element the component renders');
    expect(anchor.type).toBe('a');
    expect(byName(tree, 'Skip to content', 'a')).toBe(anchor);
    expect(text(anchor)).toBe('Skip to content');

    // A fragment of the page it is on: whatever the address, only the hash changes.
    expect(anchor.props.href).toBe('#main-content');
    const followed = new URL(String(anchor.props.href), 'https://www.bubaly.com/pricing?plan=family');
    expect(followed.href).toBe('https://www.bubaly.com/pricing?plan=family#main-content');

    // The browser does the jump; nothing here can swallow the click or the key.
    expect(anchor.props.onClick).toBeUndefined();
    expect(anchor.props.onKeyDown).toBeUndefined();
    expect(anchor.props.target).toBeUndefined();
    expect(anchor.props.download).toBeUndefined();
    // In the tab order and exposed, under the name a sighted keyboard user reads.
    expect(anchor.props.tabIndex).toBeUndefined();
    expect(anchor.props['aria-hidden']).toBeUndefined();
    expect(anchor.props['aria-label']).toBeUndefined();
    expect(anchor.props.role).toBeUndefined();
  });

  it('CONTROL-96C6439565EB the link is clipped to a pixel until it has focus, then is fixed top-left above both sticky headers with a readable label', async () => {
    ship('en-US', 'all');
    const anchor = byName(alone(), 'Skip to content', 'a');
    const classes = String(anchor.props.className).split(/\s+/);
    const sheet = await stylesheet(classes.join(' '));
    // Every class on the link is a utility Tailwind knows: one rule each, none ignored.
    expect(sheet.map((rule) => rule.selector).sort()).toEqual(classes.map(selectorOf).sort());

    // At rest: in the document for the keyboard and the screen reader, but not painted.
    const resting = computed(sheet, classes, false);
    expect(resting).toMatchObject({ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0, 0, 0, 0)' });
    expect(resting['background-color']).toBeUndefined();

    // Focused: un-clipped, pinned to the viewport's top-left corner, padded, filled.
    const focused = computed(sheet, classes, true);
    expect(focused).toMatchObject({
      position: 'fixed', top: '1rem', left: '1rem', 'z-index': '100',
      width: 'auto', height: 'auto', overflow: 'visible', clip: 'auto',
      'padding-left': '1rem', 'padding-right': '1rem', 'padding-top': '0.5rem', 'padding-bottom': '0.5rem',
    });
    expect(focused['background-color']).toContain('var(--brand)');
    expect(focused.color).toContain('var(--brand-fg)');

    // Above the header each frame pins to the top of the viewport.
    const layer = Number(focused['z-index']);
    expect(stickyLayer('components/marketing/site-header.tsx')).toBe(50);
    expect(stickyLayer('components/app/app-shell.tsx')).toBe(30);
    expect(layer).toBeGreaterThan(stickyLayer('components/marketing/site-header.tsx'));
    expect(layer).toBeGreaterThan(stickyLayer('components/app/app-shell.tsx'));

    // And its words read on its fill, in the light theme and the dark (WCAG 1.4.3).
    expect(THEMES.map(([name]) => name)).toEqual(['light', 'dark']);
    for (const [name, selector] of THEMES) {
      const tokens = tokensOf(selector);
      expect(contrast(tokens['brand-fg'], tokens.brand), `${name} theme`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('CONTROL-96C6439565EB the link is named in the reader’s language on the marketing site and in the app, in all eleven the site offers', () => {
    expect(LOCALES.map((locale) => locale.code).sort()).toEqual(Object.keys(NAMES).sort());
    expect(Object.keys(NAMES)).toHaveLength(11);
    for (const code of Object.keys(NAMES) as LocaleCode[]) {
      // The marketing site ships only its own scope; the app ships everything.
      ship(code, MARKETING_SCOPE);
      expect(text(byName(alone(), NAMES[code], 'a')), `${code} on the marketing site`).toBe(NAMES[code]);
      ship(code, 'all');
      expect(text(byName(alone(), NAMES[code], 'a')), `${code} in the app`).toBe(NAMES[code]);
    }
    // Seven catalogues word it themselves, and six of those are not the English.
    expect(OWN_TRANSLATION).toHaveLength(7);
    for (const code of OWN_TRANSLATION) expect(getRawMessages(code)[KEY], code).toBe(NAMES[code]);
    expect(new Set(OWN_TRANSLATION.map((code) => NAMES[code])).size).toBe(7);

    // The scope is what carries it: a surface that ships only the root chrome
    // would hand the reader the key, so this test would see a missing scope.
    ship('en-US', ROOT_CHROME_SCOPE);
    expect(text(one(nodes(alone()), 'the link'))).toBe(KEY);

    // Through the real layout, a French visitor's link is French and lands on the same region.
    env.locale = 'fr-FR';
    const tree = marketingPage();
    const skip = byName(tree, 'Aller au contenu', 'a');
    expect(tabStops(tree)[0]).toBe(skip);
    expect(landing(tree, skip).type).toBe('main');
    expect(allByName(tree, 'Skip to content')).toHaveLength(0);
  });

  it('CONTROL-96C6439565EB each of the two frames that mount the link puts it ahead of its header and carries the one main region it jumps to', () => {
    const mounts = [...sourceFiles('app'), ...sourceFiles('components')]
      .filter((file) => readFileSync(file, 'utf8').includes('<SkipLink')).sort();
    expect(mounts).toEqual(['app/(marketing)/layout.tsx', 'components/app/app-shell.tsx']);
    const target = `id="${String(englishLink().props.href).slice(1)}"`;
    expect(target).toBe('id="main-content"');

    const marketing = readFileSync('app/(marketing)/layout.tsx', 'utf8');
    expect(marketing.split('<SkipLink').length - 1).toBe(1);
    expect(marketing.split(target).length - 1).toBe(1);
    const marketingFrame = bodyOf(marketing, 'export default function MarketingLayout', '</main>');
    expect(at(marketingFrame, '<SkipLink />')).toBeLessThan(at(marketingFrame, '<SiteHeader />'));
    expect(at(marketingFrame, '<SiteHeader />')).toBeLessThan(at(marketingFrame, `<main ${target}`));

    // The signed-in shell: ahead of the sidebar and the top bar. Its render is
    // driven in the app shell's own test (CONTROL-0F0DD90DBAFC).
    const shell = readFileSync('components/app/app-shell.tsx', 'utf8');
    expect(shell.split('<SkipLink').length - 1).toBe(1);
    expect(shell.split(target).length - 1).toBe(1);
    const shellFrame = bodyOf(shell, 'export function AppShell', '</main>');
    expect(at(shellFrame, '<SkipLink />')).toBeLessThan(at(shellFrame, '<aside'));
    expect(at(shellFrame, '<aside')).toBeLessThan(at(shellFrame, '<header'));
    expect(at(shellFrame, '<header')).toBeLessThan(at(shellFrame, `<main ${target}`));
  });
});
