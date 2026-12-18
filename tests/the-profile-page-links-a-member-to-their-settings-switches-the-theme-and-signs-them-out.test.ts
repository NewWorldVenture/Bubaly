// components/modules/profile-module.tsx — the member's Profile page
// (/dashboard/profile). It shows who the member is, links each account and
// family row to its settings page, switches the app between dark and light,
// offers "Rate the app" when a real store listing is configured, and signs the
// member out after a confirmation sheet.
//
// The REAL ProfileModule, with its real Row, the real useTheme hook (against a
// stubbed localStorage, matchMedia and <html>), the real SignOutButton and the
// real SignOutForm, rendered with tests/helpers/module-harness.tsx. Only module
// boundaries are replaced: app context, the locale provider, the router, the
// browser-session sign-out (cookies and network) and the UI primitives.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
const session = vi.hoisted(() => ({
  capture: vi.fn(),
  signOut: vi.fn(),
  signedOut: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
// The harness Modal, plus the sheet's description, so its text is on screen.
vi.mock('@/components/ui/modal', async () => {
  const { createElement: el } = await import('react');
  return {
    Modal: (props: Record<string, unknown>) => (props.open === false ? null : el('div', {
      role: 'dialog', 'aria-label': props.title, onClose: props.onClose,
    }, el('p', null, props.description as string), props.children as never)),
  };
});
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('@/lib/auth/browser-signout', () => ({
  captureSignOutIntent: session.capture,
  signOutBrowserSession: session.signOut,
  isBrowserSignedOut: session.signedOut,
}));

const { ProfileModule } = await import('@/components/modules/profile-module');

type Props = Parameters<typeof ProfileModule>[0];

const MEMBER = {
  id: 'member-1', family_id: h.app.familyId, display_name: 'Ada Lovelace', role: 'parent', color: '#7c3aed',
} as unknown as Props['member'];

// ── browser stand-ins for the real useTheme ───────────────────────────────
let stored: Map<string, string>;
let osPrefersLight: boolean;
let htmlClasses: Set<string>;
let htmlStyle: Record<string, string>;
let opened: unknown[][];

function stubBrowser() {
  stored = new Map();
  osPrefersLight = false;
  htmlClasses = new Set();
  htmlStyle = {};
  opened = [];
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  });
  vi.stubGlobal('window', {
    matchMedia: (query: string) => ({
      matches: query === '(prefers-color-scheme: light)' ? osPrefersLight : false,
      addEventListener() {}, removeEventListener() {},
    }),
    open: (...args: unknown[]) => { opened.push(args); return null; },
  });
  vi.stubGlobal('document', {
    documentElement: {
      classList: {
        add: (...names: string[]) => { for (const n of names) htmlClasses.add(n); },
        remove: (...names: string[]) => { for (const n of names) htmlClasses.delete(n); },
      },
      style: htmlStyle,
    },
  });
}

function setApp(over: { role?: string; isSuperAdmin?: boolean } = {}) {
  Object.assign(h.app as Record<string, unknown>, { role: 'parent', isSuperAdmin: false, ...over });
}

function page(props: Partial<Props> = {}): ReactNode {
  return render(h.hooks, createElement(ProfileModule, {
    member: MEMBER, userId: 'user-1', userEmail: 'ada@example.test', ...props,
  }));
}

const links = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'a');
const themeSwitch = (tree: ReactNode) => byName(tree, 'Dark mode', 'button');
const signOutTrigger = (tree: ReactNode) => {
  // The page's own trigger: the button outside the dialog named "Sign out".
  const dialog = nodes(tree).find((n) => n.props.role === 'dialog');
  const inDialog = new Set(dialog ? nodes(dialog) : []);
  const found = allByName(tree, 'Sign out', 'button').filter((n) => !inDialog.has(n));
  expect(found).toHaveLength(1);
  return found[0];
};
const dialogOf = (tree: ReactNode): Node | undefined => nodes(tree).find((n) => n.props.role === 'dialog');

beforeEach(() => {
  resetHookSlots(h.hooks);
  stubBrowser();
  setApp();
  nav.replace.mockReset(); nav.refresh.mockReset(); nav.push.mockReset();
  session.capture.mockReset().mockReturnValue({ kind: 'session', userId: 'user-1', sessionId: 'session-1' });
  session.signOut.mockReset().mockReturnValue({ status: 'signed-out' });
  session.signedOut.mockReset().mockReturnValue(true);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the profile page', () => {
  it('shows the member, their family and role, and their month at a glance', () => {
    const tree = page({ stats: { points30d: 42, choresDone30d: 7, upcoming7d: 3, milestones: 2 } });
    const shown = text(tree);
    expect(shown).toContain('Ada Lovelace');
    expect(shown).toContain('ada@example.test');
    expect(shown).toContain('Fixture family · Parent');
    expect(shown).toMatch(/42.*7.*3.*2/);
  });

  it('CONTROL-64C5B194FCCE each account and family row is a named link to its existing settings page', () => {
    const tree = page();
    const expected: [string, string, string][] = [
      ['Edit Profile', '/dashboard/settings#profile', 'app/(app)/dashboard/settings/page.tsx'],
      ['Notifications', '/dashboard/settings#notifications', 'app/(app)/dashboard/settings/page.tsx'],
      ['Subscription & Billing', '/dashboard/billing', 'app/(app)/dashboard/billing/page.tsx'],
      ['Family Members', '/dashboard/settings#members', 'app/(app)/dashboard/settings/page.tsx'],
      ['Health & Medical', '/dashboard/health', 'app/(app)/dashboard/health/page.tsx'],
      ['More', '/dashboard/more', 'app/(app)/dashboard/more/page.tsx'],
      ['All Settings', '/dashboard/settings', 'app/(app)/dashboard/settings/page.tsx'],
      ['Help & Support', '/dashboard/settings#support', 'app/(app)/dashboard/settings/page.tsx'],
    ];
    for (const [label, href, route] of expected) {
      const row = links(tree).find((a) => text(a).trim() === label);
      expect(row, label).toBeDefined();
      expect(row!.props.href).toBe(href);
      expect(existsSync(route), route).toBe(true);
      // A link, not a button nested in a link: one tab stop per row.
      expect(nodes(row!).filter((n) => n.type === 'button')).toHaveLength(0);
      expect(String(row!.props.className)).toContain('focus-visible:ring-2');
    }
    // A member who is not a site admin is not offered the site admin console.
    expect(links(tree).some((a) => a.props.href === '/admin')).toBe(false);
    expect(text(tree)).not.toContain('Site Admin');
  });

  it('CONTROL-64C5B194FCCE a site admin also gets the Site Admin row, badged, linking to /admin', () => {
    setApp({ isSuperAdmin: true });
    const tree = page();
    const admin = links(tree).find((a) => a.props.href === '/admin');
    expect(admin).toBeDefined();
    expect(text(admin!)).toContain('Site Admin');
    expect(text(admin!)).toContain('Admin');
    expect(existsSync('app/(app)/admin/page.tsx')).toBe(true);
  });

  it('CONTROL-4A1B7E7C0DFB a row without a link is a full-width plain button named by its label', () => {
    const tree = page({ storeListing: 'https://apps.apple.com/app/id1234567890' });
    const rate = byName(tree, 'Rate the App', 'button');
    expect(rate.props.type).toBe('button');
    expect(typeof rate.props.onClick).toBe('function');
    expect(String(rate.props.className)).toContain('w-full');
    expect(String(rate.props.className)).toContain('focus-visible:ring-2');
    // Not inside a link.
    expect(links(tree).some((a) => nodes(a).includes(rate))).toBe(false);
  });

  it('CONTROL-2B2D66112F2F Rate the App opens the configured store listing in a new tab without an opener', async () => {
    const listing = 'https://play.google.com/store/apps/details?id=app.bubaly';
    const tree = page({ storeListing: listing });
    expect(opened).toHaveLength(0);
    await click(byName(tree, 'Rate the App', 'button'));
    expect(opened).toEqual([[listing, '_blank', 'noopener,noreferrer']]);
  });

  it('CONTROL-2B2D66112F2F Rate the App is hidden with no listing or with a listing that is not a web link', () => {
    expect(allByName(page(), 'Rate the App')).toHaveLength(0);
    resetHookSlots(h.hooks);
    expect(allByName(page({ storeListing: 'javascript:alert(1)' }), 'Rate the App')).toHaveLength(0);
    resetHookSlots(h.hooks);
    expect(allByName(page({ storeListing: 'https://apps.apple.com/app/id1' }), 'Rate the App')).toHaveLength(1);
  });

  it('CONTROL-66F2FC3B4F17 the Dark mode switch turns the app light and back, saving the choice', async () => {
    let tree = page();
    let toggle = themeSwitch(tree);
    expect(toggle.props.type).toBe('button');
    expect(toggle.props.role).toBe('switch');
    expect(toggle.props['aria-checked']).toBe(true);
    expect(text(tree)).toContain('Dark Mode');

    await click(toggle);
    tree = page();
    toggle = themeSwitch(tree);
    expect(toggle.props['aria-checked']).toBe(false);
    expect(text(tree)).toContain('Light Mode');
    expect(stored.get('bubaly-theme')).toBe('light');
    expect([...htmlClasses]).toEqual(['light']);
    expect(htmlStyle.colorScheme).toBe('light');

    await click(toggle);
    tree = page();
    expect(themeSwitch(tree).props['aria-checked']).toBe(true);
    expect(text(tree)).toContain('Dark Mode');
    expect(stored.get('bubaly-theme')).toBe('dark');
    expect([...htmlClasses]).toEqual(['dark']);
  });

  it('CONTROL-66F2FC3B4F17 the Dark mode switch shows a saved light theme as off, and one tap turns the app dark', async () => {
    stored.set('bubaly-theme', 'light');
    let tree = page();
    let toggle = themeSwitch(tree);
    expect(toggle.props['aria-checked']).toBe(false);
    expect(text(tree)).toContain('Light Mode');

    await click(toggle);
    tree = page();
    toggle = themeSwitch(tree);
    expect(stored.get('bubaly-theme')).toBe('dark');
    expect([...htmlClasses]).toEqual(['dark']);
    expect(toggle.props['aria-checked']).toBe(true);
    expect(text(tree)).toContain('Dark Mode');
  });

  it('CONTROL-66F2FC3B4F17 the Dark mode switch follows the system theme on a light device, and a tap picks dark', async () => {
    stored.set('bubaly-theme', 'system');
    osPrefersLight = true;
    let tree = page();
    expect(themeSwitch(tree).props['aria-checked']).toBe(false);
    expect(text(tree)).toContain('Light Mode');

    await click(themeSwitch(tree));
    tree = page();
    expect(stored.get('bubaly-theme')).toBe('dark');
    expect(themeSwitch(tree).props['aria-checked']).toBe(true);
  });

  it('CONTROL-64C5B194FCCE the AI Engine row, which opens the site admin console, is offered only to a site admin', () => {
    expect(links(page()).some((a) => a.props.href === '/admin/ai')).toBe(false);
    expect(text(page())).not.toContain('AI Engine');

    resetHookSlots(h.hooks);
    setApp({ isSuperAdmin: true });
    const ai = links(page()).find((a) => a.props.href === '/admin/ai');
    expect(ai).toBeDefined();
    expect(text(ai!)).toContain('AI Engine');
    expect(existsSync('app/(app)/admin/ai/page.tsx')).toBe(true);
  });

  it('CONTROL-C57D587F69F0 Sign out asks first; closing or cancelling the sheet keeps the member signed in', async () => {
    let tree = page();
    expect(dialogOf(tree)).toBeUndefined();
    const trigger = signOutTrigger(tree);
    expect(trigger.props.type).toBe('button');

    await click(trigger);
    tree = page();
    const dialog = dialogOf(tree)!;
    expect(dialog.props['aria-label']).toBe('Sign out');
    expect(text(dialog)).toContain('You’ll need to sign in again to get back to your family.');

    // The Modal's own close (Escape / backdrop).
    (dialog.props.onClose as () => void)();
    tree = page();
    expect(dialogOf(tree)).toBeUndefined();

    await click(signOutTrigger(tree));
    tree = page();
    await click(byName(dialogOf(tree)!, 'Cancel', 'button'));
    tree = page();
    expect(dialogOf(tree)).toBeUndefined();
    expect(session.signOut).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('CONTROL-C57D587F69F0 confirming Sign out ends this session and goes to the login page', async () => {
    let tree = page();
    await click(signOutTrigger(tree));
    tree = page();
    const dialog = dialogOf(tree)!;
    const confirm = allByName(dialog, 'Sign out', 'button');
    expect(confirm).toHaveLength(1);
    expect(confirm[0].props.type).toBe('submit');
    const sheetForm = nodes(dialog).find((n) => n.type === 'form')!;
    expect(sheetForm.props.action).toBe('/auth/signout');
    expect(sheetForm.props.method).toBe('post');
    expect(nodes(sheetForm)).toContain(confirm[0]);

    await submit(sheetForm);
    expect(session.signOut).toHaveBeenCalledWith({ kind: 'session', userId: 'user-1', sessionId: 'session-1' });
    expect(nav.replace).toHaveBeenCalledWith('/login');
    tree = page();
    expect(nodes(dialogOf(tree)!).find((n) => n.type === 'form')!.props['aria-busy']).toBe(true);
  });

  it('CONTROL-C57D587F69F0 a sign-out that finds the session changed says so and stays on the page', async () => {
    session.signOut.mockReturnValue({ status: 'session-changed' });
    let tree = page();
    await click(signOutTrigger(tree));
    tree = page();
    await submit(nodes(dialogOf(tree)!).find((n) => n.type === 'form')!);
    tree = page();
    const alert = nodes(dialogOf(tree)!).find((n) => n.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(text(alert!)).toContain('Your sign-in changed while this control was open.');
    expect(nav.replace).not.toHaveBeenCalled();
  });
});
