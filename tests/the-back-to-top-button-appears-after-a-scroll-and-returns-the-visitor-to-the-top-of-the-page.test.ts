// components/marketing/back-to-top.tsx — the round "Back to top" button every
// marketing page carries, fixed in the bottom corner. It has one control, the
// button itself: out of sight and out of the tab order until the visitor has
// scrolled past the fold, then one press returns the page to the top and puts
// focus on <main id="main-content">. It writes nothing and takes no role or
// plan, so there is nothing to refuse: every visitor gets it.
//
// The REAL BackToTop inside the REAL marketing layout that mounts it, rendered
// with tests/helpers/module-harness.tsx. Only boundaries are replaced:
//   - the browser: a window with a scroll position, listeners, scrollTo and
//     matchMedia; a document whose getElementById answers from the tree the
//     layout rendered; the custom properties on <html>, where the cookie
//     banner publishes its height; localStorage and navigator, where a cookie
//     choice and a privacy signal live;
//   - the locale provider (production's `translate` over exactly the strings
//     the marketing scope ships, with no English to fall back on) and the
//     request-reading ScopedLocaleProvider;
//   - the neighbours the layout merely places (header, footer, service worker,
//     exit offer, cookie banner).
// A cookie choice is written here with the real writer, the one ConsentManager
// calls (lib/marketing/visitor.ts). The button sits above the banner that is
// ON SCREEN, wherever that choice stands: it used to re-read the saved choice
// on each scroll instead, which left it hanging after the banner was answered
// and slid it under a banner another tab had answered.
import { readFileSync } from 'node:fs';
import { createElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocaleCode } from '@/lib/i18n/locales';
import { MARKETING_SCOPE } from '@/lib/i18n/scopes';
import { presetRejectNonEssential } from '@/lib/marketing/consent-ui';
import { writeLocalConsent } from '@/lib/marketing/visitor';
import { allByName, byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

const env = vi.hoisted(() => ({
  /** The language the request resolved to. */
  locale: 'en-US' as string,
  /** The strings the marketing layout's provider put in the browser. */
  messages: {} as Record<string, string>,
  /** What the layout asked its provider to ship. */
  namespaces: undefined as readonly string[] | 'all' | undefined,
  /** What each effect returned: its clean-up, which an unmount runs. */
  cleanups: [] as unknown[],
}));

vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    // The harness runs an effect and drops what it returns. Keep it, so a test
    // can unmount the button.
    useEffect: (run: () => unknown, deps?: readonly unknown[]) => react.useEffect(() => { env.cleanups.push(run()); }, deps),
  };
});
// The provider's own lookup: `translate` over what was shipped. A key the
// surface did not ship renders as the key.
vi.mock('@/components/i18n/locale-provider', async () => {
  const { translate } = await import('@/lib/i18n/translate');
  return { useTranslations: () => (key: string, params?: Record<string, string | number>) => translate(env.messages, key, params) };
});
// The real one reads the request's cookie and headers for the language; this
// takes it from the test and narrows the real catalogue exactly as it does.
vi.mock('@/components/i18n/scoped-locale-provider', async () => {
  const { getMessages } = await import('@/lib/i18n/messages');
  const { scopeMessages } = await import('@/lib/i18n/scopes');
  return {
    ScopedLocaleProvider: ({ namespaces, children }: { namespaces: readonly string[] | 'all'; children: ReactNode }) => {
      env.namespaces = namespaces;
      const all = getMessages(env.locale as LocaleCode);
      env.messages = namespaces === 'all' ? all : scopeMessages(all, namespaces);
      return children;
    },
  };
});
// The neighbours the marketing layout places around the button: a header and a
// footer that each hold tab stops, and three widgets that render nothing here.
vi.mock('@/components/marketing/site-header', async () => {
  const { createElement: el } = await import('react');
  return { SiteHeader: () => el('header', null, el('a', { href: '/' }, 'Bubaly'), el('a', { href: '/pricing' }, 'Pricing')) };
});
vi.mock('@/components/marketing/site-footer', async () => {
  const { createElement: el } = await import('react');
  return { SiteFooter: () => el('footer', null, el('a', { href: '/privacy' }, 'Privacy')) };
});
vi.mock('@/components/pwa/register-sw', () => ({ RegisterSW: () => null }));
vi.mock('@/components/marketing/exit-intent', () => ({ ExitIntent: () => null }));
vi.mock('@/components/marketing/consent-manager', () => ({ ConsentManager: () => null }));

const { BackToTop } = await import('@/components/marketing/back-to-top');
const { default: MarketingLayout } = await import('@/app/(marketing)/layout');
// The stand-in above, typed as what it is: synchronous, children optional.
const Shipped = (await import('@/components/i18n/scoped-locale-provider')).ScopedLocaleProvider as unknown as
  (props: { namespaces: readonly string[]; children?: ReactNode }) => ReactNode;

// ── the browser ──────────────────────────────────────────────────────────────

type Listener = { type: string; run: () => void; options: unknown };

const page = {
  /** How far down the visitor has scrolled. */
  scrollY: 0,
  listeners: [] as Listener[],
  /** Every window.scrollTo the page asked for. */
  scrolls: [] as unknown[],
  /** The visitor's "reduce motion" setting. */
  reducedMotion: false,
  /** Whether this browser has window.matchMedia at all. */
  hasMatchMedia: true,
  /** The browser's Global Privacy Control signal. */
  gpc: false,
  storage: new Map<string, string>(),
  /** Custom properties on <html>, where the cookie banner publishes its height. */
  rootStyle: new Map<string, string>(),
  /** What is on screen: the tree document.getElementById answers from. */
  tree: null as ReactNode,
  /** What was done to elements found by id, in order. */
  dom: [] as string[],
};

function openBrowser(): void {
  vi.stubGlobal('window', {
    get scrollY() { return page.scrollY; },
    addEventListener: (type: string, run: () => void, options?: unknown) => { page.listeners.push({ type, run, options }); },
    removeEventListener: (type: string, run: () => void) => {
      page.listeners = page.listeners.filter((listener) => !(listener.type === type && listener.run === run));
    },
    // The page moves; the browser reports the scroll afterwards (see `arrive`).
    scrollTo: (options: { top: number }) => { page.scrolls.push(options); page.scrollY = options.top; },
    get matchMedia() {
      return page.hasMatchMedia
        ? (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' && page.reducedMotion })
        : undefined;
    },
  });
  vi.stubGlobal('document', {
    getElementById: (id: string) => {
      const found = nodes(page.tree).find((node) => node.props.id === id);
      if (!found) return null;
      const tag = `${String(found.type)}#${id}`;
      return {
        setAttribute: (name: string, value: string) => { page.dom.push(`${tag} ${name}="${value}"`); },
        focus: (options?: unknown) => { page.dom.push(`${tag} focus ${JSON.stringify(options)}`); },
      };
    },
  });
  vi.stubGlobal('navigator', { get globalPrivacyControl() { return page.gpc; } });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => page.storage.get(key) ?? null,
    setItem: (key: string, value: string) => { page.storage.set(key, value); },
  });
}

/** The browser telling the page something happened: the one listener for it runs. */
function fire(type: 'scroll' | 'resize'): void {
  const heard = page.listeners.filter((listener) => listener.type === type);
  expect(heard, `the ${type} listener`).toHaveLength(1);
  heard[0].run();
}

// ── the page ─────────────────────────────────────────────────────────────────

/** A marketing page: a heading and one link of its own, inside the real layout. */
const marketingPage = createElement(MarketingLayout, null,
  createElement('section', null,
    createElement('h1', null, 'Plans for every household'),
    createElement('a', { href: '/signup' }, 'Start free')));

/** The button on its own, under the marketing site's strings but outside its layout. */
const alone = (props: { threshold?: number } = {}) =>
  createElement(Shipped, { namespaces: MARKETING_SCOPE }, createElement(BackToTop, props));

/** Paint `element` as it stands now. */
function show(element: ReactElement = marketingPage): ReactNode {
  page.tree = render(h.hooks, element);
  return page.tree;
}

/** The visitor scrolls to `y`; the browser reports it and the page repaints. */
function scrollTo(y: number, element: ReactElement = marketingPage): ReactNode {
  page.scrollY = y;
  fire('scroll');
  return show(element);
}

const NAME = 'Back to top';
const theButton = (tree: ReactNode) => byName(tree, NAME, 'button');

const classes = (node: Node) => String(node.props.className).split(/\s+/);
/** Shown: reachable by pointer, by Tab and by a screen reader. */
function expectShown(button: Node): void {
  expect(button.props.tabIndex).toBe(0);
  expect(button.props['aria-hidden']).toBe(false);
  expect(classes(button)).toEqual(expect.arrayContaining(['pointer-events-auto', 'opacity-100']));
  expect(classes(button)).not.toEqual(expect.arrayContaining(['opacity-0']));
  expect(classes(button)).not.toEqual(expect.arrayContaining(['pointer-events-none']));
}
/** Hidden: invisible, not clickable, skipped by Tab and by a screen reader. */
function expectHidden(button: Node): void {
  expect(button.props.tabIndex).toBe(-1);
  expect(button.props['aria-hidden']).toBe(true);
  expect(classes(button)).toEqual(expect.arrayContaining(['pointer-events-none', 'opacity-0']));
  expect(classes(button)).not.toEqual(expect.arrayContaining(['opacity-100']));
  expect(classes(button)).not.toEqual(expect.arrayContaining(['pointer-events-auto']));
}

const TAB_STOPS = new Set(['a', 'button', 'input', 'select', 'textarea']);
/** What the Tab key walks, in document order, by accessible name. */
const tabStops = (tree: ReactNode) => nodes(tree)
  .filter((node) => typeof node.type === 'string' && TAB_STOPS.has(node.type) && node.props.tabIndex !== -1)
  .map((node) => (typeof node.props['aria-label'] === 'string' ? node.props['aria-label'] : text(node)));

// ── where the button sits ────────────────────────────────────────────────────

/** The custom property the cookie banner publishes its height in, on <html>. */
const BANNER_SPACE = '--consent-banner-space';
/** The button's resting place, 24px from the bottom edge. */
const CORNER = '1.5rem';

/**
 * The `bottom` CSS gives the button, as the cascade works it out: an inline
 * `bottom` wins, a var() of a custom property on <html> filled in with what the
 * root holds NOW or else with the fallback it names; with no inline value it
 * is the `bottom-N` utility on the button (N quarter-rems).
 */
function bottomOf(button: Node): string {
  const { bottom } = button.props.style as { bottom?: string };
  if (bottom === undefined) {
    const utility = classes(button).filter((name) => /^bottom-\d+$/.test(name));
    expect(utility, 'one bottom utility').toHaveLength(1);
    return `${Number(utility[0].slice('bottom-'.length)) / 4}rem`;
  }
  const reference = /^var\((--[a-z-]+), ([^)]+)\)$/.exec(bottom);
  expect(reference, `a var() with a fallback, got "${bottom}"`).not.toBeNull();
  const [, property, fallback] = reference as RegExpExecArray;
  return page.rootStyle.get(property) ?? fallback;
}

/** The cookie banner is on screen: ConsentManager measured it and reserved its height. */
function bannerUp(space: string): void { page.rootStyle.set(BANNER_SPACE, space); }

beforeEach(() => {
  resetHookSlots(h.hooks);
  env.locale = 'en-US';
  env.messages = {};
  env.namespaces = undefined;
  env.cleanups = [];
  Object.assign(page, {
    scrollY: 0, listeners: [], scrolls: [], reducedMotion: false, hasMatchMedia: true, gpc: false,
    storage: new Map(), rootStyle: new Map(), tree: null, dom: [],
  });
  openBrowser();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the back to top button on a marketing page', () => {
  it('CONTROL-4E76E41F23F7 pressing Back to top scrolls the window to the top and puts focus on the main content', async () => {
    show();
    const tree = scrollTo(1200);
    // Reachable: the marketing layout mounts it, with the strings it ships.
    expect(env.namespaces).toBe(MARKETING_SCOPE);
    expect(text(tree)).toContain('Plans for every household');

    // One control, a real button named by its label: its only child is a decorative icon.
    expect(allByName(tree, NAME)).toHaveLength(1);
    const button = theButton(tree);
    expect(button.props.type).toBe('button');
    expect(button.props.title).toBe(NAME);
    expect(text(button)).toBe('');
    expect(nodes(button.props.children as ReactNode).map((icon) => icon.props['aria-hidden'])).toEqual([true]);
    // A 44px target.
    expect(classes(button)).toEqual(expect.arrayContaining(['h-11', 'w-11']));
    expectShown(button);

    expect(page.scrolls).toEqual([]);
    expect(page.dom).toEqual([]);
    await click(button);

    // One animated scroll to the very top.
    expect(page.scrolls).toEqual([{ top: 0, behavior: 'smooth' }]);
    // Focus lands on the layout's own <main>, made focusable first, without a
    // second jump fighting the animated scroll.
    expect(page.dom).toEqual(['main#main-content tabindex="-1"', 'main#main-content focus {"preventScroll":true}']);

    // The page arrives at the top; the button has done its job and leaves.
    expect(page.scrollY).toBe(0);
    fire('scroll');
    expectHidden(theButton(show()));
  });

  it('the button is hidden and out of the tab order until the visitor scrolls past 400px, and hides again near the top', () => {
    const atTop = show();
    expectHidden(theButton(atTop));
    expect(tabStops(atTop)).toEqual(['Skip to content', 'Bubaly', 'Pricing', 'Start free', 'Privacy']);

    // Exactly at the fold is not past it.
    expectHidden(theButton(scrollTo(400)));

    const past = scrollTo(401);
    expectShown(theButton(past));
    // It is the last stop on the page, after the footer.
    expect(tabStops(past)).toEqual(['Skip to content', 'Bubaly', 'Pricing', 'Start free', 'Privacy', NAME]);

    const back = scrollTo(120);
    expectHidden(theButton(back));
    expect(tabStops(back)).toEqual(['Skip to content', 'Bubaly', 'Pricing', 'Start free', 'Privacy']);
  });

  it('a page that opens already scrolled, or is resized, shows the button without waiting for a scroll', () => {
    // A reload restores the scroll position before any scroll event.
    page.scrollY = 900;
    expectShown(theButton(show()));

    // A rotated phone reflows the page to a shorter scroll offset: a resize, no scroll.
    page.scrollY = 80;
    fire('resize');
    expectHidden(theButton(show()));
  });

  it('a visitor who asked for reduced motion is taken to the top in one jump', async () => {
    page.reducedMotion = true;
    show();
    await click(theButton(scrollTo(2000)));
    expect(page.scrolls).toEqual([{ top: 0, behavior: 'auto' }]);
    expect(page.dom).toEqual(['main#main-content tabindex="-1"', 'main#main-content focus {"preventScroll":true}']);
  });

  it('a browser without matchMedia still takes the visitor to the top', async () => {
    page.hasMatchMedia = false;
    show();
    await click(theButton(scrollTo(2000)));
    expect(page.scrolls).toEqual([{ top: 0, behavior: 'smooth' }]);
    expect(page.dom).toEqual(['main#main-content tabindex="-1"', 'main#main-content focus {"preventScroll":true}']);
  });

  it('on a page with no main landmark the button still scrolls to the top and touches no other element', async () => {
    const bare = alone();
    show(bare);
    expect(nodes(page.tree).map((node) => node.type)).not.toContain('main');
    const button = theButton(scrollTo(2000, bare));
    expectShown(button);
    await click(button);
    expect(page.scrolls).toEqual([{ top: 0, behavior: 'smooth' }]);
    expect(page.dom).toEqual([]);
  });

  it('the threshold prop moves the point where the button appears', () => {
    const late = alone({ threshold: 1000 });
    show(late);
    expectHidden(theButton(scrollTo(999, late)));
    expectHidden(theButton(scrollTo(1000, late)));
    expectShown(theButton(scrollTo(1001, late)));
  });

  it('the button listens passively to scroll and resize, and stops listening when the page is left', () => {
    show();
    expect(page.listeners.map((listener) => [listener.type, listener.options])).toEqual([
      ['scroll', { passive: true }],
      ['resize', { passive: true }],
    ]);
    // Repainting does not subscribe a second time.
    scrollTo(700);
    expect(page.listeners).toHaveLength(2);

    // Leaving the marketing site unmounts the layout: React runs the effect's clean-up.
    expect(env.cleanups).toHaveLength(1);
    (env.cleanups[0] as () => void)();
    expect(page.listeners).toEqual([]);
  });

  it('while the cookie banner is up the button sits just above the space the banner reserved', () => {
    // ConsentManager publishes the banner's height here, and takes it back when the banner closes.
    const manager = readFileSync('components/marketing/consent-manager.tsx', 'utf8');
    expect(manager).toContain(`root.style.setProperty('${BANNER_SPACE}', \`\${space}px\`)`);
    expect(manager).toContain(`root.style.removeProperty('${BANNER_SPACE}')`);

    // A first visit: no choice recorded, no privacy signal, so the banner shows.
    bannerUp('164px');
    show();
    const button = theButton(scrollTo(1200));
    expectShown(button);
    expect(bottomOf(button)).toBe('164px');
    // Clear of the phone's home indicator either way.
    expect((button.props.style as { marginBottom?: string }).marginBottom).toBe('env(safe-area-inset-bottom)');
  });

  it('a visitor who has already answered the cookie banner finds the button in the bottom corner', () => {
    writeLocalConsent(presetRejectNonEssential(), true);
    show();
    const button = theButton(scrollTo(1200));
    expectShown(button);
    expect(bottomOf(button)).toBe(CORNER);
    expect((button.props.style as { marginBottom?: string }).marginBottom).toBe('env(safe-area-inset-bottom)');
  });

  it('a browser sending Global Privacy Control gets no banner, so the button is in the bottom corner', () => {
    page.gpc = true;
    show();
    const button = theButton(scrollTo(1200));
    expectShown(button);
    expect(bottomOf(button)).toBe(CORNER);
  });

  it('answering the cookie banner drops the button back to the corner at once, without waiting for a scroll', () => {
    bannerUp('164px');
    show();
    const button = theButton(scrollTo(1200));
    expectShown(button);
    expect(bottomOf(button)).toBe('164px');

    // The visitor presses a button on the banner: ConsentManager saves the
    // choice, closes the banner and takes its space back. Nothing scrolls and
    // nothing here repaints, so what is on screen is the SAME button, placed
    // by CSS alone.
    writeLocalConsent(presetRejectNonEssential(), true);
    page.rootStyle.delete(BANNER_SPACE);
    expect(bottomOf(button)).toBe(CORNER);

    // And it stays there once the visitor does scroll.
    expect(bottomOf(theButton(scrollTo(1300)))).toBe(CORNER);
  });

  it('a cookie choice saved from another tab leaves the button above the banner still showing in this one', () => {
    bannerUp('164px');
    show();
    expect(bottomOf(theButton(scrollTo(1200)))).toBe('164px');

    // Another tab records the choice in the storage both tabs share. This
    // tab's banner is still on screen, over the corner, until it is answered.
    writeLocalConsent(presetRejectNonEssential(), true);
    const button = theButton(scrollTo(1300));
    expectShown(button);
    expect(bottomOf(button)).toBe('164px');
  });

  it('the button is named in the visitor\'s language from the strings the marketing site ships', () => {
    const names: [LocaleCode, string][] = [
      ['en-US', 'Back to top'],
      ['de-DE', 'Nach oben'],
      ['es-ES', 'Volver arriba'],
      ['fr-FR', 'Retour en haut'],
      ['it-IT', 'Torna su'],
      ['nl-NL', 'Terug naar boven'],
      ['pt-PT', 'Voltar ao topo'],
    ];
    expect(names).toHaveLength(7);
    for (const [locale, name] of names) {
      resetHookSlots(h.hooks);
      page.listeners = [];
      env.locale = locale;
      show();
      const button = byName(scrollTo(1200), name, 'button');
      expect(button.props.title, locale).toBe(name);
      expect(button.props.onClick, locale).toBeTypeOf('function');
      expectShown(button);
    }
  });
});
