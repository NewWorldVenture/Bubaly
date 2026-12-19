// components/app/sidebar-account.tsx — the account card at the bottom of the
// global sidebar (mounted by components/app/free-tier-sidebar.tsx). It shows
// who is signed in, offers a "View Profile" link, and ends with ThemeSwitch,
// the Dark/Light segmented control.
//
// The real SidebarAccount and the real ThemeSwitch + useTheme, rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are stood in for:
// the app context, the translator, next/link, and the browser globals useTheme
// touches (localStorage, matchMedia, <html>).
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/avatar', async () => ({ Avatar: (await import('./helpers/module-harness')).ui.Avatar }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { SidebarAccount } = await import('@/components/app/sidebar-account');

// The browser pieces useTheme reads and writes.
let stored: Map<string, string>;
let htmlClasses: Set<string>;
let colorScheme: string;
let prefersLight: boolean;

function installBrowser() {
  stored = new Map();
  htmlClasses = new Set(['dark']);
  colorScheme = 'dark';
  prefersLight = false;
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  });
  // ThemeSwitch tells the other switch on screen about a choice through a window event.
  const windowEvents = new EventTarget();
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: prefersLight, addEventListener() {}, removeEventListener() {} }),
    addEventListener: (type: string, listener: EventListener) => windowEvents.addEventListener(type, listener),
    removeEventListener: (type: string, listener: EventListener) => windowEvents.removeEventListener(type, listener),
    dispatchEvent: (event: Event) => windowEvents.dispatchEvent(event),
  });
  vi.stubGlobal('document', {
    documentElement: {
      classList: {
        add: (...names: string[]) => { for (const name of names) htmlClasses.add(name); },
        remove: (...names: string[]) => { for (const name of names) htmlClasses.delete(name); },
      },
      style: {
        get colorScheme() { return colorScheme; },
        set colorScheme(value: string) { colorScheme = value; },
      },
    },
  });
}

function setApp(extra: Record<string, unknown>) {
  Object.assign(h.app as Record<string, unknown>, {
    userEmail: 'ada@example.test',
    role: 'parent',
    planLevel: 2,
    isSuperAdmin: false,
    ...extra,
  });
}

const card = () => render(h.hooks, createElement(SidebarAccount));
const pressed = (tree: ReturnType<typeof card>, name: string) => byName(tree, name, 'button').props['aria-pressed'];

beforeEach(() => {
  resetHookSlots(h.hooks);
  installBrowser();
  h.app.selfMember = { id: 'member-1', display_name: 'Ada Lovelace', role: 'parent', is_active: true, color: '#ff00aa', birthday: null };
  setApp({});
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the sidebar account card', () => {
  it('CONTROL-A4B5DE1098C8 the View Profile link is one named link to the profile page under the signed-in member', () => {
    const tree = card();
    // Reachable: the card for the signed-in member, their role and plan.
    expect(text(tree)).toContain('Ada Lovelace');
    expect(text(tree)).toContain('Parent / Admin · All features');
    expect(text(tree)).toContain('ada@example.test');

    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const profile = byName(tree, 'View Profile', 'a');
    expect(profile).toBe(links[0]);
    expect(profile.props.href).toBe('/dashboard/profile');
    expect(existsSync('app/(app)/dashboard/profile/page.tsx')).toBe(true);
    // A single tab stop: no button nested in the link.
    expect(nodes(profile).filter((node) => node.type === 'button')).toHaveLength(0);
  });

  it('CONTROL-A4B5DE1098C8 a super admin still gets the View Profile link, under a Full Access badge', () => {
    setApp({ isSuperAdmin: true, planLevel: 0 });
    const tree = card();
    expect(text(tree)).toContain('Super Administrator');
    expect(text(tree)).toContain('Full Access');
    expect(byName(tree, 'View Profile', 'a').props.href).toBe('/dashboard/profile');
  });

  it('CONTROL-A94ACC20854E the theme switch Light button stores and applies light, and the pressed state moves to Light', async () => {
    let tree = card();
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(2);
    const light = byName(tree, 'Light', 'button');
    const dark = byName(tree, 'Dark', 'button');
    expect(light.props.type).toBe('button');
    expect(dark.props.type).toBe('button');
    // Nothing stored: the product default, dark, is the pressed half.
    expect(pressed(tree, 'Dark')).toBe(true);
    expect(pressed(tree, 'Light')).toBe(false);

    await click(light);
    expect(stored.get('bubaly-theme')).toBe('light');
    expect([...htmlClasses]).toEqual(['light']);
    expect(colorScheme).toBe('light');

    tree = card();
    expect(pressed(tree, 'Light')).toBe(true);
    expect(pressed(tree, 'Dark')).toBe(false);
  });

  it('CONTROL-A94ACC20854E the theme switch Dark button stores and applies dark over a stored light choice', async () => {
    stored.set('bubaly-theme', 'light');
    let tree = card();
    expect(pressed(tree, 'Light')).toBe(true);
    expect(pressed(tree, 'Dark')).toBe(false);

    await click(byName(tree, 'Dark', 'button'));
    expect(stored.get('bubaly-theme')).toBe('dark');
    expect([...htmlClasses]).toEqual(['dark']);
    expect(colorScheme).toBe('dark');

    tree = card();
    expect(pressed(tree, 'Dark')).toBe(true);
    expect(pressed(tree, 'Light')).toBe(false);
  });

  it('CONTROL-A94ACC20854E a stored system choice shows the OS preference as the pressed half', () => {
    stored.set('bubaly-theme', 'system');
    prefersLight = true;
    const tree = card();
    expect(pressed(tree, 'Light')).toBe(true);
    expect(pressed(tree, 'Dark')).toBe(false);
  });
});
