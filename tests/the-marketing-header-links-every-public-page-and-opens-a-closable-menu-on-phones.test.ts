// components/marketing/site-header.tsx — the header every public marketing
// page mounts (app/(marketing)/layout.tsx). It links the public pages, the log
// in and sign up routes, toggles the colour theme, and on phones opens a menu
// that closes on Escape, on a tap or focus outside it, on following one of its
// links, on a route change, and when the window grows to desktop width.
//
// The real SiteHeader, with its real ThemeToggle, useTheme and Logo, rendered
// with tests/helpers/module-harness.tsx. The module boundaries mocked are the
// router (usePathname), next/link, next/image and the browser globals the
// node test environment lacks (window.matchMedia, document, localStorage).
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { Menu, X } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, expand, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const route = vi.hoisted(() => ({ pathname: '/' }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/image', async () => {
  const { createElement: el } = await vi.importActual<typeof import('react')>('react');
  return { default: ({ src, alt }: { src: string; alt: string }) => el('img', { src, alt }) };
});
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

const { SiteHeader } = await import('@/components/marketing/site-header');

// ── the browser, as far as the header and the theme toggle reach into it ─────

class FakeNode {
  children: FakeNode[] = [];
  focused = 0;
  constructor(public parent: FakeNode | null = null) { parent?.children.push(this); }
  contains(other: unknown): boolean {
    for (let n = other instanceof FakeNode ? other : null; n; n = n.parent) if (n === this) return true;
    return false;
  }
  focus() { this.focused += 1; }
}

type Listener = (event: unknown) => void;
let docListeners: Record<string, Listener[]>;
let queries: Map<string, { matches: boolean; listeners: Listener[] }>;
let storage: Map<string, string>;
let rootClasses: Set<string>;
let rootStyle: Record<string, string>;

function mediaQuery(query: string) {
  if (!queries.has(query)) queries.set(query, { matches: false, listeners: [] });
  const q = queries.get(query)!;
  return {
    get matches() { return q.matches; },
    addEventListener: (_: string, fn: Listener) => { q.listeners.push(fn); },
    removeEventListener: (_: string, fn: Listener) => { q.listeners = q.listeners.filter((l) => l !== fn); },
  };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  route.pathname = '/';
  docListeners = {};
  queries = new Map();
  storage = new Map();
  rootClasses = new Set(['dark']);
  rootStyle = {};
  vi.stubGlobal('Node', FakeNode);
  vi.stubGlobal('window', { matchMedia: mediaQuery });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); },
  });
  vi.stubGlobal('document', {
    addEventListener: (type: string, fn: Listener) => { (docListeners[type] ??= []).push(fn); },
    removeEventListener: (type: string, fn: Listener) => { docListeners[type] = (docListeners[type] ?? []).filter((l) => l !== fn); },
    documentElement: {
      classList: { add: (c: string) => rootClasses.add(c), remove: (...cs: string[]) => cs.forEach((c) => rootClasses.delete(c)) },
      style: rootStyle,
    },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

// ── helpers ──────────────────────────────────────────────────────────────────

const header = () => render(h.hooks, createElement(SiteHeader));
const one = (tree: ReactNode, pick: (n: Node) => boolean) => {
  const found = nodes(tree).filter(pick);
  expect(found).toHaveLength(1);
  return found[0];
};
const nav = (tree: ReactNode, label: string) => one(tree, (n) => n.type === 'nav' && n.props['aria-label'] === label);
const drawer = (tree: ReactNode) => one(tree, (n) => n.props.id === 'mobile-navigation');
const menuButton = (tree: ReactNode) => byName(tree, 'Toggle menu', 'button');
const isOpen = (tree: ReactNode) => {
  const button = menuButton(tree);
  const hidden = drawer(tree).props.hidden as boolean;
  // The button's aria-expanded and the drawer's hidden must always agree.
  expect(button.props['aria-expanded']).toBe(!hidden);
  return !hidden;
};
const fire = (type: string, event: unknown) => { for (const fn of docListeners[type] ?? []) fn(event); };

/** Mount, wire the header's and the menu button's refs to fake DOM nodes. */
function mount() {
  const tree = header();
  const page = new FakeNode();
  const headerEl = new FakeNode(page);
  const buttonEl = new FakeNode(headerEl);
  const headerNode = one(tree, (n) => n.type === 'header');
  (headerNode.props.ref as { current: unknown }).current = headerEl;
  (menuButton(tree).props.ref as { current: unknown }).current = buttonEl;
  return { page, headerEl, buttonEl };
}

async function openMenu() {
  const tree = header();
  expect(isOpen(tree)).toBe(false);
  await click(menuButton(tree));
  const opened = header();
  expect(isOpen(opened)).toBe(true);
  return opened;
}

const NAV = [
  ['What Bubaly handles', '/features'],
  ['How It Works', '/how-it-works'],
  ['Pricing', '/pricing'],
  ['FAQ', '/faq'],
  ['Trust Center', '/security'],
  ['Blog', '/blog'],
] as const;

// ── tests ────────────────────────────────────────────────────────────────────

describe('the marketing site header', () => {
  it('CONTROL-AAEAA404696A the header closes the open menu when focus leaves it, and keeps it open when focus moves within it', async () => {
    const { page, headerEl } = mount();
    let tree: ReactNode = await openMenu();
    const headerNode = () => one(header(), (n) => n.type === 'header');
    const blur = (relatedTarget: unknown) =>
      (headerNode().props.onBlur as (e: unknown) => void)({ currentTarget: headerEl, relatedTarget });

    // Focus moving from the menu button to a drawer link stays inside: still open.
    blur(new FakeNode(headerEl));
    tree = header();
    expect(isOpen(tree)).toBe(true);

    // Focus moving to the page's main content: closed.
    blur(new FakeNode(page));
    tree = header();
    expect(isOpen(tree)).toBe(false);

    // Focus leaving the window (relatedTarget null) closes it too.
    await click(menuButton(tree));
    expect(isOpen(header())).toBe(true);
    blur(null);
    expect(isOpen(header())).toBe(false);
  });

  it('CONTROL-AAEAA404696A Escape closes the open menu and returns focus to the menu button; a tap outside closes it, a tap inside does not', async () => {
    const { page, headerEl, buttonEl } = mount();
    // Closed: the header listens for nothing on the document.
    expect(docListeners.keydown ?? []).toHaveLength(0);
    expect(docListeners.pointerdown ?? []).toHaveLength(0);

    await openMenu();
    const prevented = vi.fn();
    fire('keydown', { key: 'Enter', preventDefault: prevented });
    expect(isOpen(header())).toBe(true);
    expect(prevented).not.toHaveBeenCalled();

    fire('keydown', { key: 'Escape', preventDefault: prevented });
    expect(prevented).toHaveBeenCalledTimes(1);
    expect(buttonEl.focused).toBe(1);
    expect(isOpen(header())).toBe(false);

    await click(menuButton(header()));
    expect(isOpen(header())).toBe(true);
    fire('pointerdown', { target: new FakeNode(headerEl) });
    expect(isOpen(header())).toBe(true);
    fire('pointerdown', { target: new FakeNode(page) });
    expect(isOpen(header())).toBe(false);
  });

  it('CONTROL-AAEAA404696A the menu closes on a route change and when the window grows to desktop width', async () => {
    mount();
    await openMenu();
    route.pathname = '/pricing';
    expect(isOpen(header())).toBe(false);

    await click(menuButton(header()));
    expect(isOpen(header())).toBe(true);
    const desktop = queries.get('(min-width: 1024px)')!;
    expect(desktop.listeners).toHaveLength(1);
    // Narrowing (still not desktop) leaves it open; reaching 1024px closes it.
    desktop.listeners[0]({});
    expect(isOpen(header())).toBe(true);
    desktop.matches = true;
    desktop.listeners[0]({});
    expect(isOpen(header())).toBe(false);
  });

  it('CONTROL-07A2B19D6304 the desktop navigation links each public page by name and marks the current one, including its sub-pages', () => {
    route.pathname = '/pricing/family';
    const tree = header();
    const main = nav(tree, 'Main navigation');
    expect(String(main.props.className)).toContain('lg:flex');
    const links = nodes(main).filter((n) => n.type === 'a');
    expect(links.map((a) => [text(a), a.props.href])).toEqual(NAV);
    for (const [, href] of NAV) expect(existsSync(`app/(marketing)${href}/page.tsx`)).toBe(true);

    const pricing = byName(main, 'Pricing', 'a');
    expect(pricing.props['aria-current']).toBe('page');
    expect(String(pricing.props.className)).toContain('text-brand-text');
    expect(nodes(pricing).filter((n) => n.type === 'span')).toHaveLength(1);
    expect(links.filter((a) => a.props['aria-current'] === 'page')).toEqual([pricing]);

    // A path that merely starts with the same letters is not the page.
    route.pathname = '/pricingx';
    resetHookSlots(h.hooks);
    const other = nav(header(), 'Main navigation');
    expect(nodes(other).filter((n) => n.type === 'a' && n.props['aria-current'] === 'page')).toHaveLength(0);
  });

  it('CONTROL-65EAFE0C4FFE the theme toggle switches the site from dark to light and back, saves the choice and renames itself', async () => {
    let tree = header();
    let toggle = byName(tree, 'Switch to light mode', 'button');
    expect(toggle.props.type).toBe('button');
    expect(String(toggle.props.className)).toContain('coarse:min-h-11');

    await click(toggle);
    expect(storage.get('bubaly-theme')).toBe('light');
    expect([...rootClasses]).toEqual(['light']);
    expect(rootStyle.colorScheme).toBe('light');
    tree = header();
    expect(allByName(tree, 'Switch to light mode')).toHaveLength(0);
    toggle = byName(tree, 'Switch to dark mode', 'button');

    await click(toggle);
    expect(storage.get('bubaly-theme')).toBe('dark');
    expect([...rootClasses]).toEqual(['dark']);
    expect(byName(header(), 'Switch to light mode', 'button')).toBeTruthy();
  });

  it('CONTROL-E80FD92005CF the phone-only Get started pill goes to sign-up and is the first sign-up link on the page', () => {
    const tree = header();
    const pill = byName(tree, 'Get started', 'a');
    expect(pill.props.href).toBe('/welcome');
    expect(String(pill.props.className)).toContain('sm:hidden');
    expect(String(pill.props.className)).toContain('coarse:min-h-11');
    expect(existsSync('app/(auth)/welcome/page.tsx')).toBe(true);
    const signUps = nodes(tree).filter((n) => n.type === 'a' && n.props.href === '/welcome');
    expect(signUps[0]).toBe(pill);
    // It sits outside the drawer: visible with the menu closed.
    expect(nodes(drawer(tree))).not.toContain(pill);
  });

  it('CONTROL-8D27A114B538 the header Log in link goes to the login page on tablets and desktops', () => {
    const tree = header();
    const logins = allByName(tree, 'Log in', 'a');
    expect(logins).toHaveLength(2);
    const top = logins.find((a) => !nodes(drawer(tree)).includes(a))!;
    expect(top.props.href).toBe('/login');
    expect(String(top.props.className)).toContain('sm:inline-flex');
    expect(String(top.props.className)).toMatch(/(^|\s)hidden(\s|$)/);
    expect(existsSync('app/(auth)/login/page.tsx')).toBe(true);
  });

  it('CONTROL-9C4AD17BD214 the header Get Started Free link goes to sign-up on tablets and desktops', () => {
    const tree = header();
    const frees = allByName(tree, 'Get Started Free', 'a');
    expect(frees).toHaveLength(2);
    const top = frees.find((a) => !nodes(drawer(tree)).includes(a))!;
    expect(top.props.href).toBe('/welcome');
    expect(String(top.props.className)).toContain('sm:inline-flex');
  });

  it('CONTROL-A7578672549D the menu button is disabled until the page is interactive, then opens and closes the phone drawer', async () => {
    // The server-rendered (pre-effect) markup: the button is there but inert.
    const first = expand(createElement(SiteHeader), h.hooks);
    h.hooks.pending = [];
    const inert = byName(first, 'Toggle menu', 'button');
    expect(inert.props.disabled).toBe(true);

    resetHookSlots(h.hooks);
    const tree = header();
    const button = menuButton(tree);
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    expect(button.props['aria-controls']).toBe('mobile-navigation');
    expect(drawer(tree).props.id).toBe('mobile-navigation');
    expect(String(button.props.className)).toContain('lg:hidden');
    expect(isOpen(tree)).toBe(false);

    await click(button);
    expect(isOpen(header())).toBe(true);
    await click(menuButton(header()));
    expect(isOpen(header())).toBe(false);
  });

  it('CONTROL-180BCB8E71F0 the menu button shows a menu icon when closed and a close icon when open', async () => {
    let tree = header();
    expect(nodes(menuButton(tree)).map((n) => n.type)).toContain(Menu);
    await click(menuButton(tree));
    tree = header();
    const types = nodes(menuButton(tree)).map((n) => n.type);
    expect(types).toContain(X);
    expect(types).not.toContain(Menu);
  });

  it('CONTROL-0AFB751B41B6 the phone drawer links each public page, marks the current one, and closes when one is followed', async () => {
    route.pathname = '/faq';
    const tree = await openMenu();
    const mobile = nav(tree, 'Mobile navigation');
    const links = nodes(mobile).filter((n) => n.type === 'a' && NAV.some(([, href]) => href === n.props.href));
    expect(links.map((a) => [text(a), a.props.href])).toEqual(NAV);
    const faq = byName(mobile, 'FAQ', 'a');
    expect(faq.props['aria-current']).toBe('page');
    expect(String(faq.props.className)).toContain('bg-brand/15');
    expect(links.filter((a) => a.props['aria-current'] === 'page')).toEqual([faq]);

    // Following the CURRENT page's link changes no route, so only the link's
    // own handler can close the drawer.
    await click(faq);
    expect(isOpen(header())).toBe(false);

    await click(menuButton(header()));
    await click(byName(nav(header(), 'Mobile navigation'), 'Blog', 'a'));
    expect(isOpen(header())).toBe(false);
  });

  it('CONTROL-FA5F666288F5 the drawer Log in button goes to the login page and closes the drawer', async () => {
    const tree = await openMenu();
    const login = byName(nav(tree, 'Mobile navigation'), 'Log in', 'a');
    expect(login.props.href).toBe('/login');
    expect(String(login.props.className)).toContain('min-h-11');
    await click(login);
    expect(isOpen(header())).toBe(false);
  });

  it('CONTROL-EC628377C7B9 the drawer Get Started Free button goes to sign-up and closes the drawer', async () => {
    const tree = await openMenu();
    const signUp = byName(nav(tree, 'Mobile navigation'), 'Get Started Free', 'a');
    expect(signUp.props.href).toBe('/welcome');
    await click(signUp);
    expect(isOpen(header())).toBe(false);
  });
});
