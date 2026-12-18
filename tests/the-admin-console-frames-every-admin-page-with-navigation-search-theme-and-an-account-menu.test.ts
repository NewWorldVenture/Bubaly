// components/admin/admin-shell.tsx — the frame around every /admin page
// (app/(app)/admin/layout.tsx, reached only by a super admin who passed the
// step-up): the desktop sidebar (console navigation, two links back to the
// family app, the profile card), the top bar (logo, user search, theme toggle,
// notification bell, account menu with sign-out) and the phone tab bar.
//
// The REAL AdminShell, rendered with tests/helpers/module-harness.tsx. What it
// composes is real too: AdminProfile, Avatar, Logo/LogoMark, ThemeToggle and
// useTheme, AdminNotificationBell, SignOutButton and SignOutForm, and
// useDismissOnEscape. Only boundaries are replaced: next/link, next/image and
// next/navigation, the locale provider, the Modal and Button primitives, the
// bell's server action, the browser's sign-out, and the document/window/storage
// the theme and the Escape listener touch.
import { existsSync, readFileSync } from 'node:fs';
import { createElement, type ComponentProps, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { ADMIN_NAV } from '@/lib/constants/navigation';
import { navLabel } from '@/lib/i18n/nav-label';
import { THEME_KEY } from '@/components/theme/theme-core';
import { click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

const env = vi.hoisted(() => {
  const keydown = new Set<(event: { key: string }) => void>();
  const rootClasses = new Set<string>();
  const values = new Map<string, string>();
  const local = {
    values,
    getItem: (key: string) => (values.has(key) ? values.get(key)! : null),
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  vi.stubGlobal('document', {
    addEventListener: (type: string, listener: (event: { key: string }) => void) => { if (type === 'keydown') keydown.add(listener); },
    removeEventListener: (type: string, listener: (event: { key: string }) => void) => { if (type === 'keydown') keydown.delete(listener); },
    documentElement: {
      classList: {
        add: (...names: string[]) => { for (const name of names) rootClasses.add(name); },
        remove: (...names: string[]) => { for (const name of names) rootClasses.delete(name); },
      },
      style: {} as Record<string, string>,
    },
    body: { style: {} },
  });
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: local });
  vi.stubGlobal('localStorage', local);
  return {
    keydown, rootClasses, local,
    nav: { pathname: '/admin' },
    router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
    signOut: vi.fn(),
    markRead: vi.fn(),
  };
});

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/image', async () => {
  const { createElement: el } = await import('react');
  return { default: ({ src, alt }: { src: string; alt: string }) => el('img', { src, alt }) };
});
vi.mock('next/navigation', () => ({
  usePathname: () => env.nav.pathname,
  useRouter: () => env.router,
}));
vi.mock('@/app/(app)/admin/notifications-actions', () => ({ markAdminNotesReadAction: () => env.markRead() }));
vi.mock('@/lib/auth/browser-signout', () => ({
  captureSignOutIntent: () => ({ kind: 'session', userId: 'admin-1', sessionId: 'session-1' }),
  signOutBrowserSession: (intent: unknown) => env.signOut(intent),
  isBrowserSignedOut: () => true,
}));

const { AdminShell } = await import('@/components/admin/admin-shell');

/** The en-US sentence for a key, which must exist in the catalogue. */
function t(key: string): string {
  const value = translate(SOURCE_MESSAGES, key);
  if (value === key) throw new Error(`no catalogue entry for ${key}`);
  return value;
}

const PAGE = 'the admin page inside the frame';
const ADMIN = 'Grace Hopper';
const EMAIL = 'grace@example.test';

beforeEach(() => {
  resetHookSlots(h.hooks);
  env.keydown.clear(); env.rootClasses.clear(); env.local.values.clear();
  env.router.push.mockReset(); env.router.replace.mockReset(); env.router.refresh.mockReset();
  env.signOut.mockReset().mockReturnValue({ status: 'signed-out' });
  env.markRead.mockReset().mockResolvedValue({ ok: true });
  env.nav.pathname = '/admin';
});

type ShellProps = ComponentProps<typeof AdminShell>;
/** The shell as the admin layout draws it, around a page. */
function shell(props: Omit<ShellProps, 'children'>, page: ReactNode): ReactNode {
  const all: ShellProps = { ...props, children: page };
  return render(h.hooks, createElement(AdminShell, all));
}
const screen = () => shell(
  { adminName: ADMIN, adminEmail: EMAIL, pendingInviteCount: 0, unreadCount: 0, notifications: [] },
  createElement('p', { 'data-page': true }, PAGE),
);

const cls = (node: Node) => String(node.props.className ?? '');
const ofType = (tree: ReactNode, type: string) => nodes(tree).filter((node) => node.type === type);
const one = (found: Node[], what: string): Node => {
  if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`);
  return found[0];
};
const aside = (tree: ReactNode) => one(ofType(tree, 'aside'), 'desktop sidebar');
const header = (tree: ReactNode) => one(ofType(tree, 'header'), 'top bar');
const sidebarNav = (tree: ReactNode) => one(ofType(aside(tree), 'nav'), 'sidebar navigation');
const tabBar = (tree: ReactNode) => one(nodes(tree).filter((node) => cls(node) === 'tab-bar'), 'phone tab bar');
const byHref = (tree: ReactNode, href: string) => one(ofType(tree, 'a').filter((node) => node.props.href === href), `link to ${href}`);
const withText = (tree: ReactNode, type: string, value: string) =>
  one(ofType(tree, type).filter((node) => text(node).trim() === value), `${type} reading ${value}`);
const labelled = (tree: ReactNode, label: string, type: string) =>
  one(ofType(tree, type).filter((node) => node.props['aria-label'] === label), `${type} labelled ${label}`);
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');

/** The account menu's popover, or null while it is closed. */
const menu = (tree: ReactNode) => nodes(header(tree)).find((node) => cls(node).includes('popover-surface')) ?? null;
function openMenu(tree: ReactNode): Node {
  const popover = menu(tree);
  if (!popover) throw new Error('the account menu is closed');
  return popover;
}
/** The account-menu trigger: the top-bar button that shows the admin's avatar and first name. */
const trigger = (tree: ReactNode) => one(ofType(header(tree), 'button').filter((node) => text(node).includes('Grace')), 'account menu button');
async function withMenuOpen(): Promise<ReactNode> {
  await click(trigger(screen()));
  return screen();
}

describe('the admin console frame', () => {
  it('renders the admin page inside the main region', () => {
    const main = one(ofType(screen(), 'main'), 'main region');
    expect(text(main)).toContain(PAGE);
  });

  describe('the desktop sidebar', () => {
    it('CONTROL-364086DC4BB5 lists one link per console section and highlights only the section in force, sub-pages included', () => {
      env.nav.pathname = '/admin/users/42';
      const tree = screen();
      const links = ofType(sidebarNav(tree), 'a');
      expect(links.map((link) => link.props.href)).toEqual(ADMIN_NAV.map((item) => item.href));
      // Each label in the viewer's language (the en-US catalogue here).
      expect(links.map((link) => text(link).trim())).toEqual(ADMIN_NAV.map((item) => navLabel(t, item.label)));
      for (const item of ADMIN_NAV) expect(existsSync(`app/(app)${item.href}/page.tsx`), item.href).toBe(true);

      const active = links.filter((link) => cls(link).includes('bg-brand/15'));
      expect(active.map((link) => link.props.href)).toEqual(['/admin/users']);
      // The console home is active on /admin itself only, not under every section.
      expect(cls(byHref(sidebarNav(tree), '/admin'))).toContain('text-muted');

      env.nav.pathname = '/admin';
      resetHookSlots(h.hooks);
      const home = ofType(sidebarNav(screen()), 'a').filter((link) => cls(link).includes('bg-brand/15'));
      expect(home.map((link) => link.props.href)).toEqual(['/admin']);

      // A path that merely starts with a section's letters is not that section.
      env.nav.pathname = '/admin/usersx';
      resetHookSlots(h.hooks);
      expect(ofType(sidebarNav(screen()), 'a').filter((link) => cls(link).includes('bg-brand/15'))).toHaveLength(0);
    });

    it('CONTROL-18FF49DE1894 the sidebar link Go to Parent Dashboard goes to the parent briefing', () => {
      const link = withText(aside(screen()), 'a', t('adminShell.goToParentDashboard'));
      expect(link.props.href).toBe('/dashboard/briefing');
      expect(existsSync('app/(app)/dashboard/briefing/page.tsx')).toBe(true);
      // A 24 px target (WCAG 2.5.8), as tests/the-app-shell-passes-axe-on-a-phone.test.ts requires.
      expect(cls(link)).toContain('min-h-6');
    });

    it('CONTROL-877F2203188A the sidebar link Go to Family Dashboard goes to the family dashboard', () => {
      const link = withText(aside(screen()), 'a', t('adminShell.goToFamilyDashboard'));
      expect(link.props.href).toBe('/dashboard');
      expect(existsSync('app/(app)/dashboard/page.tsx')).toBe(true);
      expect(cls(link)).toContain('min-h-6');
    });

    it('CONTROL-30F7ABFDDD99 the profile card names the admin and its View Profile link goes to the settings page', () => {
      const card = one(nodes(aside(screen())).filter((node) => cls(node) === 'sidebar-card'), 'profile card');
      expect(text(card)).toContain(ADMIN);
      expect(text(card)).toContain(EMAIL);
      expect(text(card)).toContain(t('adminShell.superAdministrator'));
      expect(text(card)).toContain(t('adminShell.fullAccess'));
      const link = withText(card, 'a', t('adminShell.viewProfile'));
      expect(link.props.href).toBe('/dashboard/settings');
      expect(existsSync('app/(app)/dashboard/settings/page.tsx')).toBe(true);
    });
  });

  describe('the top bar', () => {
    it('CONTROL-5DBF68AF271B the logo is a link named Home that goes to the home page', () => {
      const logo = labelled(header(screen()), t('nav.home'), 'a');
      expect(logo.props.href).toBe('/home');
      expect(existsSync('app/(app)/home/page.tsx')).toBe(true);
      // The mark inside is decorative: the name comes from the link.
      expect(text(logo)).toBe('');
    });

    it('CONTROL-42A0108C7AC4 CONTROL-4EB834DCED80 CONTROL-A9574F0957D2 the search box sends what is typed to the Users & Families search as ?q=', () => {
      const tree = header(screen());
      const search = one(ofType(tree, 'form'), 'search form');
      expect(search.props.action).toBe('/admin/users');
      expect(search.props.method).toBe('GET');
      // No script handler: the browser submits it on Enter, which it may do
      // without a submit button because the form holds a single text field.
      expect(search.props.onSubmit).toBeUndefined();
      const fields = nodes(search).filter((node) => typeof node.props.name === 'string');
      expect(fields).toHaveLength(1);

      // The field, found through the label that wraps it.
      const label = one(ofType(search, 'label'), 'search label');
      const input = one(ofType(label, 'input'), 'search field');
      expect(fields[0]).toBe(input);
      expect(input.props.name).toBe('q');
      expect(input.props.placeholder).toBe(t('adminShell.searchUsersFamiliesSettings'));
      // A focused field shows it on the box around it.
      expect(cls(label)).toContain('focus-within:ring-2');

      // What a GET submit of "grace@example.test" requests, from the form's own fields.
      const query = new URLSearchParams(fields.map((field) => [String(field.props.name), 'grace@example.test']));
      expect(`${search.props.action}?${query}`).toBe('/admin/users?q=grace%40example.test');
      // …and that page filters by it.
      expect(existsSync('app/(app)/admin/users/page.tsx')).toBe(true);
      const page = readFileSync('app/(app)/admin/users/page.tsx', 'utf8');
      expect(page).toContain("const q = (sp.q ?? '').trim().toLowerCase();");
      expect(page).toContain('if (!hay.includes(q)) return false;');
    });

    it('CONTROL-C8B2C0C6FFFD the theme toggle is named for what it does and switches the console to light, then back to dark, remembering each', async () => {
      const toggle = () => one(ofType(header(screen()), 'button').filter((node) => String(node.props['aria-label'] ?? '').startsWith('Switch to')), 'theme toggle');
      // Dark is the product default.
      expect(toggle().props['aria-label']).toBe(t('root.switchToLightMode'));
      expect(toggle().props.type).toBe('button');

      await click(toggle());
      expect(env.local.values.get(THEME_KEY)).toBe('light');
      expect([...env.rootClasses]).toEqual(['light']);
      expect(toggle().props['aria-label']).toBe(t('root.switchToDarkMode'));

      await click(toggle());
      expect(env.local.values.get(THEME_KEY)).toBe('dark');
      expect([...env.rootClasses]).toEqual(['dark']);
      expect(toggle().props['aria-label']).toBe(t('root.switchToLightMode'));
    });
  });

  describe('the account menu', () => {
    it('CONTROL-AD958FDE6B79 the avatar button opens the menu and a second press closes it', async () => {
      const closed = screen();
      expect(menu(closed)).toBeNull();
      const button = trigger(closed);
      // It shows the admin's initials and first name.
      expect(text(button)).toContain('GH');
      expect(text(button)).toContain('Grace');
      expect(text(button)).not.toContain('Hopper');

      await click(button);
      const popover = openMenu(screen());
      expect(text(popover)).toContain(t('adminShell.goToParentDashboard'));
      expect(text(popover)).toContain(t('adminShell.signOut'));

      await click(trigger(screen()));
      expect(menu(screen())).toBeNull();
    });

    it('CONTROL-3A66852545A7 a click outside the open menu closes it, and so does Escape', async () => {
      const tree = await withMenuOpen();
      const backdrop = one(nodes(header(tree)).filter((node) => node.type === 'div' && cls(node) === 'fixed inset-0 z-10'), 'click-away layer');
      // Nothing for a keyboard or a screen reader to land on.
      expect(backdrop.props['aria-hidden']).toBe('true');
      await click(backdrop);
      expect(menu(screen())).toBeNull();

      await withMenuOpen();
      expect(env.keydown.size).toBeGreaterThan(0);
      for (const listener of [...env.keydown]) listener({ key: 'a' });
      expect(menu(screen())).not.toBeNull();
      for (const listener of [...env.keydown]) listener({ key: 'Escape' });
      expect(menu(screen())).toBeNull();
    });

    it('CONTROL-55CE2D43994F the menu entry Go to Parent Dashboard goes to the parent briefing and closes the menu', async () => {
      const link = withText(openMenu(await withMenuOpen()), 'a', t('adminShell.goToParentDashboard'));
      expect(link.props.href).toBe('/dashboard/briefing');
      await click(link);
      expect(menu(screen())).toBeNull();
    });

    it('CONTROL-77DF5AE1AA6D the menu entry Go to Family Dashboard goes to the family dashboard and closes the menu', async () => {
      const link = withText(openMenu(await withMenuOpen()), 'a', t('adminShell.goToFamilyDashboard'));
      expect(link.props.href).toBe('/dashboard');
      await click(link);
      expect(menu(screen())).toBeNull();
    });

    it('CONTROL-8888745C4CF6 Sign out asks first: the dialog can be dismissed or cancelled, and confirming signs this browser out and goes to the login page', async () => {
      const name = t('signOutButton.signOut');
      const dialog = (tree: ReactNode) => one(dialogs(tree).filter((node) => node.props['aria-label'] === name), 'sign-out dialog');
      const ask = async () => {
        await click(withText(openMenu(screen()), 'button', t('adminShell.signOut')));
        return dialog(screen());
      };
      const tree = await withMenuOpen();
      expect(dialogs(tree)).toHaveLength(0);
      expect(withText(openMenu(tree), 'button', t('adminShell.signOut')).props.type).toBe('button');

      // The Modal's own close.
      ((await ask()).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(env.signOut).not.toHaveBeenCalled();

      // Cancel.
      const cancel = withText(await ask(), 'button', t('signOutButton.cancel'));
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(env.signOut).not.toHaveBeenCalled();

      // Confirm: the dialog's Sign out is the form's submit.
      const form = one(ofType(await ask(), 'form'), 'sign-out form');
      const confirm = withText(form, 'button', name);
      expect(confirm.props.type).toBe('submit');
      expect(confirm.props.disabled).toBe(false);
      await (form.props.onSubmit as (e: unknown) => unknown)({ preventDefault() {} });
      await settle();
      expect(env.signOut).toHaveBeenCalledTimes(1);
      expect(env.signOut).toHaveBeenCalledWith({ kind: 'session', userId: 'admin-1', sessionId: 'session-1' });
      expect(env.router.replace).toHaveBeenCalledWith('/login');
      expect(env.router.refresh).toHaveBeenCalledTimes(1);
      // While it leaves, the confirm button is busy and Cancel is off.
      const leaving = dialog(screen());
      expect(withText(leaving, 'button', name).props.disabled).toBe(true);
      expect(withText(leaving, 'button', t('signOutButton.cancel')).props.disabled).toBe(true);
    });
  });

  describe('the phone tab bar', () => {
    it('CONTROL-53124FF2FEF7 lists one tab per console section and marks only the section in force', () => {
      env.nav.pathname = '/admin/security/sessions';
      const links = ofType(tabBar(screen()), 'a');
      expect(links.map((link) => link.props.href)).toEqual(ADMIN_NAV.map((item) => item.href));
      // Each label in the viewer's language (the en-US catalogue here).
      expect(links.map((link) => text(link).trim())).toEqual(ADMIN_NAV.map((item) => navLabel(t, item.label)));
      const active = links.filter((link) => cls(link).includes('tab-item-active'));
      expect(active.map((link) => link.props.href)).toEqual(['/admin/security']);
      expect(links.filter((link) => cls(link).includes('tab-item-inactive'))).toHaveLength(ADMIN_NAV.length - 1);
    });
  });

  describe('the console-wide notices', () => {
    it('explains a rejected service key above the page and lists partial read failures below it', () => {
      const tree = shell({
        adminName: ADMIN, adminEmail: EMAIL, pendingInviteCount: null, unreadCount: null, notifications: null,
        credentialFault: 'The service-role key was rejected.',
        dataWarnings: ['Pending invites could not be read.'],
      }, createElement('p', null, PAGE));
      const main = one(ofType(tree, 'main'), 'main region');
      const alert = one(nodes(main).filter((node) => node.props.role === 'alert'), 'credential alert');
      expect(text(alert)).toContain(t('adminCredential.heading'));
      expect(text(alert)).toContain('The service-role key was rejected.');
      const status = one(nodes(main).filter((node) => node.props.role === 'status'), 'data health');
      expect(status.props['aria-label']).toBe(t('adminShell.adminDataHealth'));
      expect(text(status)).toContain('Pending invites could not be read.');
      const order = text(main);
      expect(at(order, 'The service-role key')).toBeLessThan(at(order, PAGE));
      expect(at(order, PAGE)).toBeLessThan(at(order, 'Pending invites could not be read.'));
    });
  });
});
