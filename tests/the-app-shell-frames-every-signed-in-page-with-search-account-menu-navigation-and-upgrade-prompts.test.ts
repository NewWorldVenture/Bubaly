// components/app/app-shell.tsx — the frame around every signed-in page: the
// skip link, the desktop sidebar, the top bar (menu button, logo, "Ask
// anything" search, feedback link, account menu), the mobile drawer, the five
// bottom tabs and the upgrade prompt a locked destination opens.
//
// The REAL AppShell, rendered with tests/helpers/module-harness.tsx. Its own
// sub-components (HeaderSearch, UserMenu) and the pieces it composes directly
// (IntentLink, Logo, SkipLink, ThemeSwitch, SignOutButton and its form,
// UpgradeModal, ActionError, useDismissOnEscape, useTheme) are real too. Only
// boundaries are replaced: the server action, the router, app context, the
// locale provider, the browser's sign-out and storage, the UI primitives, and
// the neighbouring widgets the shell merely places (the sidebar body, the
// notification bell, the blog launcher, quick capture, the command bar, the
// orb, the offline banner, the language bar).
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { navLabel } from '@/lib/i18n/nav-label';
import { PLANS } from '@/lib/constants/plans';
import { ASSISTANT_HANDOFF_KEY } from '@/lib/ai/prefill';
import { THEME_KEY } from '@/components/theme/theme-core';
import { change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

// The browser the shell touches: the document's key listeners and root class,
// the two storages, the OS colour preference and a document navigation.
const env = vi.hoisted(() => {
  const keydown = new Set<(event: { key: string }) => void>();
  const rootClasses = new Set<string>();
  const store = () => {
    const values = new Map<string, string>();
    return {
      values,
      getItem: (key: string) => (values.has(key) ? values.get(key)! : null),
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
  };
  const local = store();
  const session = store();
  const assign = vi.fn();
  const documentStub = {
    addEventListener: (type: string, listener: (event: { key: string }) => void) => { if (type === 'keydown') keydown.add(listener); },
    removeEventListener: (type: string, listener: (event: { key: string }) => void) => { if (type === 'keydown') keydown.delete(listener); },
    documentElement: {
      classList: {
        add: (...names: string[]) => { for (const name of names) rootClasses.add(name); },
        remove: (...names: string[]) => { for (const name of names) rootClasses.delete(name); },
      },
      style: {} as Record<string, string>,
    },
    activeElement: null,
    body: { style: {} },
  };
  // ThemeSwitch tells the other switch on screen about a choice through a window event.
  const windowEvents = new EventTarget();
  const windowStub = {
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener: (type: string, listener: EventListener) => windowEvents.addEventListener(type, listener),
    removeEventListener: (type: string, listener: EventListener) => windowEvents.removeEventListener(type, listener),
    dispatchEvent: (event: Event) => windowEvents.dispatchEvent(event),
    location: { assign },
    sessionStorage: session,
    localStorage: local,
  };
  vi.stubGlobal('document', documentStub);
  vi.stubGlobal('window', windowStub);
  vi.stubGlobal('localStorage', local);
  return {
    keydown, rootClasses, local, session, assign,
    nav: { pathname: '/home', search: '' },
    router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
    setActiveFamily: vi.fn(),
    signOut: vi.fn(),
    /** What the mobile drawer last told the dialog hook. */
    drawer: { open: false, onClose: undefined as (() => void) | undefined },
    // Two destinations the sidebar body reports as locked: one on Family+,
    // one on Family Basic.
    lockedPlus: { href: '/dashboard/budgets', label: 'Budget Planner', icon: () => null },
    lockedBasic: { href: '/dashboard/todos', label: 'Tasks', icon: () => null },
  };
});

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', () => ({ Avatar: () => null }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/image', async () => {
  const { createElement: el } = await import('react');
  return { default: ({ src, alt }: { src: string; alt: string }) => el('img', { src, alt }) };
});
vi.mock('next/navigation', () => ({
  usePathname: () => env.nav.pathname,
  useSearchParams: () => new URLSearchParams(env.nav.search),
  useRouter: () => env.router,
}));
vi.mock('@/app/(app)/actions', () => ({ setActiveFamilyAction: (familyId: string) => env.setActiveFamily(familyId) }));
vi.mock('@/lib/auth/browser-signout', () => ({
  captureSignOutIntent: () => ({ kind: 'session', userId: 'user-1', sessionId: 'session-1' }),
  signOutBrowserSession: (intent: unknown) => env.signOut(intent),
  isBrowserSignedOut: () => true,
}));
vi.mock('@/lib/auth/step-up-client', () => ({ reportRefusal: () => {} }));
// The focus trap needs a real DOM node; what the shell hands it is recorded.
vi.mock('@/lib/a11y/use-dialog-behavior', () => ({
  useDialogBehavior: (_ref: unknown, open: boolean, options: { onClose?: () => void }) => {
    env.drawer.open = open;
    env.drawer.onClose = options.onClose;
  },
}));
// The sidebar body: the shell gives it one thing, `onLocked`.
vi.mock('@/components/app/free-tier-sidebar', async () => {
  const { createElement: el } = await import('react');
  return {
    FreeTierSidebar: ({ onLocked }: { onLocked: (item: unknown) => void }) => el('nav', { 'data-stub': 'sidebar-body' },
      el('button', { type: 'button', onClick: () => onLocked(env.lockedPlus) }, 'locked: Budget Planner'),
      el('button', { type: 'button', onClick: () => onLocked(env.lockedBasic) }, 'locked: Tasks')),
  };
});
vi.mock('@/components/marketplace/marketplace-nav', async () => {
  const { createElement: el } = await import('react');
  return { MarketplaceNav: () => el('nav', { 'data-stub': 'marketplace-rail' }) };
});
vi.mock('@/components/app/sidebar-account', () => ({ SidebarAccount: () => null }));
vi.mock('@/components/app/notification-bell', () => ({ NotificationBell: () => null }));
vi.mock('@/components/app/blog-launcher', () => ({ BlogLauncher: () => null }));
vi.mock('@/components/app/quick-capture', () => ({ QuickCapture: () => null }));
vi.mock('@/components/app/command-bar', () => ({ CommandBar: () => null }));
vi.mock('@/components/app/ai-orb', () => ({ AIOrb: () => null }));
vi.mock('@/components/app/offline-banner', () => ({ OfflineBanner: () => null }));
vi.mock('@/components/app/role-density', () => ({ RoleDensity: () => null }));
vi.mock('@/components/i18n/language-picker', () => ({ LanguageBar: () => null }));
vi.mock('@/components/billing/family-delivered-value', () => ({ FamilyDeliveredValue: () => null }));

const { AppShell } = await import('@/components/app/app-shell');

/** The en-US sentence for a key, which must exist in the catalogue. */
function t(key: string, params?: Record<string, string | number>): string {
  const value = translate(SOURCE_MESSAGES, key, params);
  if (value === key) throw new Error(`no catalogue entry for ${key}`);
  return value;
}

const HOME_FAMILY = { familyId: h.app.familyId, name: 'Fixture family' };
const OTHER_FAMILY = { familyId: 'family-2', name: 'Second home' };
const BASIC = PLANS.find((plan) => plan.id === 'basic')!;
const PLUS = PLANS.find((plan) => plan.id === 'plus')!;

function setApp(patch: Record<string, unknown>) { Object.assign(h.app, patch); }

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  env.keydown.clear(); env.rootClasses.clear(); env.local.values.clear(); env.session.values.clear();
  env.assign.mockReset();
  env.router.push.mockReset(); env.router.replace.mockReset(); env.router.refresh.mockReset();
  env.setActiveFamily.mockReset().mockResolvedValue({ ok: true });
  env.signOut.mockReset().mockReturnValue({ status: 'signed-out' });
  env.nav.pathname = '/home'; env.nav.search = '';
  env.drawer.open = false; env.drawer.onClose = undefined;
  setApp({
    userEmail: 'ada@example.test', role: 'parent', isSuperAdmin: false, defaultDashboard: 'personal',
    planLevel: 0, featureTiers: {}, families: [HOME_FAMILY],
    selfMember: { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null },
  });
});

const PAGE = 'the page inside the frame';
const screen = () => render(h.hooks, createElement(AppShell, null, createElement('p', { 'data-page': true }, PAGE)));

const cls = (node: Node) => String(node.props.className ?? '');
const ofType = (tree: ReactNode, type: string) => nodes(tree).filter((node) => node.type === type);
const one = (found: Node[], what: string): Node => {
  if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`);
  return found[0];
};
const header = (tree: ReactNode) => one(ofType(tree, 'header'), 'top bar');
const aside = (tree: ReactNode) => one(ofType(tree, 'aside'), 'desktop sidebar');
const tabBar = (tree: ReactNode) => one(ofType(tree, 'nav').filter((node) => cls(node).includes('safe-bottom')), 'bottom tab bar');
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialog = (tree: ReactNode, name: string) => one(dialogs(tree).filter((node) => node.props['aria-label'] === name), `dialog named ${name}`);
const dialogNames = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const labelled = (tree: ReactNode, label: string, type: string) =>
  one(ofType(tree, type).filter((node) => node.props['aria-label'] === label), `${type} labelled ${label}`);
const withText = (tree: ReactNode, type: string, value: string) =>
  one(ofType(tree, type).filter((node) => text(node).trim() === value), `${type} reading ${value}`);
const byHref = (tree: ReactNode, href: string) => one(ofType(tree, 'a').filter((node) => node.props.href === href), `link to ${href}`);
const checked = (node: Node) => nodes(node).some((child) => child.type === Check);

/** The account menu's popover, or null while it is closed. */
const menu = (tree: ReactNode) => nodes(header(tree)).find((node) => cls(node).includes('popover-surface')) ?? null;
function openMenu(tree: ReactNode): Node {
  const popover = menu(tree);
  if (!popover) throw new Error('the account menu is closed');
  return popover;
}
async function withMenuOpen(): Promise<ReactNode> {
  await click(labelled(header(screen()), t('nav.accountMenu'), 'button'));
  return screen();
}
/** Follow a menu link the way a click does, and return the screen after it. */
async function follow(link: Node): Promise<ReactNode> {
  await click(link);
  return screen();
}
const upgradeTitle = (label: string) => t('upgradeModal.unlockFeature', { feature: navLabel(t, label) });
/** The plan the open upgrade prompt is selling. */
const promptPlan = (prompt: Node) => text(one(ofType(prompt, 'p').filter((node) => cls(node) === 'font-semibold'), 'plan name'));
/** Close the dialog through the Modal's own onClose (Escape, the X, the backdrop). */
function closeModal(prompt: Node): void {
  (prompt.props.onClose as () => void)();
}

describe('the app shell', () => {
  describe('the frame', () => {
    it('CONTROL-0F0DD90DBAFC the skip link is the first link and jumps to the main region that holds the page', () => {
      const tree = screen();
      const first = ofType(tree, 'a')[0];
      expect(first.props.href).toBe('#main-content');
      expect(text(first)).toBe(t('skipLink.skipToContent'));
      const main = one(ofType(tree, 'main'), 'main region');
      expect(main.props.id).toBe('main-content');
      expect(text(main)).toContain(PAGE);
    });

    it('CONTROL-BB22C2ED7A9A the top-bar logo is a link named Home that goes to the home page', () => {
      const logo = labelled(header(screen()), t('nav.home'), 'a');
      expect(logo.props.href).toBe('/home');
      expect(existsSync('app/(app)/home/page.tsx')).toBe(true);
      // The mark inside is decorative: the name comes from the link.
      expect(text(logo)).toBe('');
    });

    it('CONTROL-54C4D6CAD755 the gift link is named Share an idea and goes to the feedback page', () => {
      const idea = labelled(header(screen()), t('shell.shareIdea'), 'a');
      expect(idea.props.href).toBe('/feedback');
      expect(idea.props.title).toBe('Share an idea');
      expect(existsSync('app/(app)/feedback/page.tsx')).toBe(true);
    });

    it('CONTROL-870E41BEFA26 CONTROL-B39EC9E0A807 the desktop sidebar holds the navigation body, whose locked entry opens the upgrade prompt for that feature and its plan; on the marketplace it holds the marketplace rail', async () => {
      setApp({ featureTiers: { '/dashboard/budgets': 'plus', '/dashboard/todos': 'basic' } });
      const tree = screen();
      const rail = aside(tree);
      expect(nodes(rail).filter((node) => node.props['data-stub'] === 'sidebar-body')).toHaveLength(1);
      expect(nodes(rail).filter((node) => node.props['data-stub'] === 'marketplace-rail')).toHaveLength(0);
      expect(labelled(rail, t('logo.bubalyHome'), 'a').props.href).toBe('/home');
      expect(dialogs(tree)).toHaveLength(0);

      await click(withText(rail, 'button', 'locked: Budget Planner'));
      const plus = dialog(screen(), upgradeTitle('Budget Planner'));
      expect(plus.props['aria-label']).toBe('Unlock Budget Planner');
      expect(promptPlan(plus)).toBe(PLUS.name);

      closeModal(plus);
      expect(dialogs(screen())).toHaveLength(0);
      await click(withText(aside(screen()), 'button', 'locked: Tasks'));
      const basic = dialog(screen(), upgradeTitle('Tasks'));
      expect(promptPlan(basic)).toBe(BASIC.name);
      expect(BASIC.name).not.toBe(PLUS.name);

      resetHookSlots(h.hooks);
      env.nav.pathname = '/marketplace/listing-1';
      const market = aside(screen());
      expect(nodes(market).filter((node) => node.props['data-stub'] === 'marketplace-rail')).toHaveLength(1);
      expect(nodes(market).filter((node) => node.props['data-stub'] === 'sidebar-body')).toHaveLength(0);
    });
  });

  describe('the header search', () => {
    it('CONTROL-645547ADF56E the search box is named for the assistant and holds what is typed', () => {
      const box = labelled(header(screen()), t('shell.askAssistant'), 'input');
      expect(box.props['aria-label']).toBe('Ask the AI assistant');
      expect(box.props.placeholder).toBe(t('shell.askPlaceholder'));
      expect(box.props.value).toBe('');
      change(box, 'when is the dentist');
      expect(labelled(header(screen()), t('shell.askAssistant'), 'input').props.value).toBe('when is the dentist');
    });

    it('CONTROL-54A9EA7777E1 submitting the search hands the trimmed question to the assistant and empties the box; a blank question goes nowhere', async () => {
      const search = () => one(nodes(header(screen())).filter((node) => node.type === 'form' && node.props.role === 'search'), 'search form');
      const box = () => one(ofType(search(), 'input'), 'search box');
      const submitSearch = async () => {
        const event = { preventDefault: vi.fn() };
        await (search().props.onSubmit as (e: unknown) => unknown)(event);
        return event;
      };

      change(box(), '   ');
      const blank = await submitSearch();
      expect(blank.preventDefault).toHaveBeenCalledTimes(1);
      expect(env.router.push).not.toHaveBeenCalled();
      expect(env.session.values.size).toBe(0);

      change(box(), '  what is for dinner  ');
      const asked = await submitSearch();
      expect(asked.preventDefault).toHaveBeenCalledTimes(1);
      // The question travels in this tab's storage under a one-time nonce; the
      // URL carries only the nonce.
      const staged = JSON.parse(env.session.values.get(ASSISTANT_HANDOFF_KEY) ?? 'null') as { nonce: string; text: string };
      expect(staged.text).toBe('what is for dinner');
      expect(staged.nonce.length).toBeGreaterThan(8);
      expect(env.router.push).toHaveBeenCalledTimes(1);
      expect(env.router.push).toHaveBeenCalledWith(`/dashboard/assistant?handoff=${encodeURIComponent(staged.nonce)}`);
      expect(existsSync('app/(app)/dashboard/assistant/page.tsx')).toBe(true);
      expect(box().props.value).toBe('');
    });
  });

  describe('the account menu', () => {
    it('CONTROL-6287C8C7552F CONTROL-F2B767678347 the avatar button is named Account menu and opens and closes the menu, which shows who is signed in', async () => {
      const closed = screen();
      expect(menu(closed)).toBeNull();
      const trigger = labelled(header(closed), t('nav.accountMenu'), 'button');
      expect(trigger.props['aria-label']).toBe('Account menu');

      await click(trigger);
      const popover = openMenu(screen());
      expect(text(popover)).toContain('Ada');
      expect(text(popover)).toContain('ada@example.test');

      await click(labelled(header(screen()), t('nav.accountMenu'), 'button'));
      expect(menu(screen())).toBeNull();
    });

    it('CONTROL-AC9E85DE3440 a click outside the menu closes it, and so does Escape', async () => {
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

    it('CONTROL-E42E7676DD8B the Home entry goes to the home page, is ticked there and only there, and closes the menu', async () => {
      const home = byHref(openMenu(await withMenuOpen()), '/home');
      expect(text(home)).toBe(`${t('nav.home')}${t('shell.default')}`);
      expect(checked(home)).toBe(true);
      expect(menu(await follow(home))).toBeNull();

      env.nav.pathname = '/dashboard';
      expect(checked(byHref(openMenu(await withMenuOpen()), '/home'))).toBe(false);
    });

    it('CONTROL-D775E9B33824 the two dashboard entries are named for the role, link to the default and the other view, tick the one on screen, and close the menu', async () => {
      env.nav.pathname = '/dashboard';
      const popover = openMenu(await withMenuOpen());
      const personal = byHref(popover, '/dashboard');
      const family = byHref(popover, '/dashboard?view=family');
      expect(text(personal)).toBe('Parent Dashboard');
      expect(text(family)).toBe('Family Dashboard');
      expect(existsSync('app/(app)/dashboard/page.tsx')).toBe(true);
      // No ?view= on /dashboard is the default view.
      expect(checked(personal)).toBe(true);
      expect(checked(family)).toBe(false);
      expect(menu(await follow(family))).toBeNull();

      env.nav.search = 'view=family';
      const onFamily = openMenu(await withMenuOpen());
      expect(checked(byHref(onFamily, '/dashboard'))).toBe(false);
      expect(checked(byHref(onFamily, '/dashboard?view=family'))).toBe(true);
      expect(menu(await follow(byHref(onFamily, '/dashboard')))).toBeNull();

      // A caregiver whose default is the family view: the plain link is the
      // family one, and the personal one carries the role's name.
      resetHookSlots(h.hooks);
      env.nav.search = '';
      setApp({ role: 'caregiver', defaultDashboard: 'family' });
      const swapped = openMenu(await withMenuOpen());
      expect(text(byHref(swapped, '/dashboard'))).toBe('Family Dashboard');
      expect(text(byHref(swapped, '/dashboard?view=personal'))).toBe('Caregiver Dashboard');
      expect(checked(byHref(swapped, '/dashboard'))).toBe(true);
    });

    it('CONTROL-70C7F8A102A5 a member of two families can switch: the other family is made active and the app reloads at home; the current one only closes the menu', async () => {
      // One family: nothing to switch between.
      const single = openMenu(await withMenuOpen());
      expect(ofType(single, 'button').filter((node) => text(node).trim() === HOME_FAMILY.name)).toHaveLength(0);

      resetHookSlots(h.hooks);
      setApp({ families: [HOME_FAMILY, OTHER_FAMILY] });
      const popover = openMenu(await withMenuOpen());
      expect(text(popover)).toContain(t('nav.family'));
      const current = withText(popover, 'button', HOME_FAMILY.name);
      const other = withText(popover, 'button', OTHER_FAMILY.name);
      expect(checked(current)).toBe(true);
      expect(checked(other)).toBe(false);
      expect(other.props.disabled).toBe(false);

      await click(current);
      expect(env.setActiveFamily).not.toHaveBeenCalled();
      expect(env.assign).not.toHaveBeenCalled();
      expect(menu(screen())).toBeNull();

      await click(withText(openMenu(await withMenuOpen()), 'button', OTHER_FAMILY.name));
      expect(env.setActiveFamily).toHaveBeenCalledTimes(1);
      expect(env.setActiveFamily).toHaveBeenCalledWith(OTHER_FAMILY.familyId);
      expect(env.assign).toHaveBeenCalledTimes(1);
      expect(env.assign).toHaveBeenCalledWith('/home');
      expect(menu(screen())).toBeNull();
    });

    it('CONTROL-70C7F8A102A5 a switch the server refuses or that fails stays on this family and says why in the reopened menu; a later switch that works clears it', async () => {
      setApp({ families: [HOME_FAMILY, OTHER_FAMILY] });
      const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map((node) => text(node));
      const switchAway = async () => {
        await click(withText(openMenu(await withMenuOpen()), 'button', OTHER_FAMILY.name));
        return screen();
      };

      // The action's own refusal: it answers { ok: false }, it does not throw.
      env.setActiveFamily.mockResolvedValue({ ok: false, error: 'You are not a member of that family.' });
      const refused = await switchAway();
      expect(env.setActiveFamily).toHaveBeenCalledWith(OTHER_FAMILY.familyId);
      expect(env.assign).not.toHaveBeenCalled();
      expect(alerts(refused)).toEqual(['You are not a member of that family.']);
      expect(alerts(openMenu(refused))).toEqual(['You are not a member of that family.']);

      // A refusal that carries no reason still says something.
      await click(labelled(header(screen()), t('nav.accountMenu'), 'button'));
      env.setActiveFamily.mockResolvedValue({ ok: false });
      expect(alerts(await switchAway())).toEqual([t('globalError.somethingWentWrong')]);
      expect(env.assign).not.toHaveBeenCalled();

      // The call itself failing.
      await click(labelled(header(screen()), t('nav.accountMenu'), 'button'));
      env.setActiveFamily.mockRejectedValue(new Error('The switch did not go through.'));
      const thrown = await switchAway();
      expect(env.assign).not.toHaveBeenCalled();
      expect(alerts(openMenu(thrown))).toEqual(['The switch did not go through.']);

      // Trying again from the menu that is still open.
      env.setActiveFamily.mockResolvedValue({ ok: true });
      await click(withText(openMenu(thrown), 'button', OTHER_FAMILY.name));
      expect(env.assign).toHaveBeenCalledTimes(1);
      expect(env.assign).toHaveBeenCalledWith('/home');
      expect(alerts(screen())).toEqual([]);
    });

    it('CONTROL-8AAA60F73887 New family goes to the families section of settings and closes the menu', async () => {
      setApp({ families: [HOME_FAMILY, OTHER_FAMILY] });
      const link = byHref(openMenu(await withMenuOpen()), '/dashboard/settings#families');
      expect(text(link).trim()).toBe(t('shell.newFamily'));
      expect(existsSync('app/(app)/dashboard/settings/page.tsx')).toBe(true);
      expect(menu(await follow(link))).toBeNull();
    });

    it('CONTROL-5A49E56A2373 Site Admin is offered to a super administrator only, goes to /admin and closes the menu', async () => {
      const ordinary = openMenu(await withMenuOpen());
      expect(ofType(ordinary, 'a').filter((node) => node.props.href === '/admin')).toHaveLength(0);
      expect(text(ordinary)).not.toContain(t('shell.siteAdmin'));

      resetHookSlots(h.hooks);
      setApp({ isSuperAdmin: true });
      const link = byHref(openMenu(await withMenuOpen()), '/admin');
      expect(text(link).trim()).toBe('Site Admin');
      expect(existsSync('app/(app)/admin/page.tsx')).toBe(true);
      expect(menu(await follow(link))).toBeNull();
    });

    it('CONTROL-75A5CB9FDBC9 Profile goes to the profile page and closes the menu', async () => {
      const link = byHref(openMenu(await withMenuOpen()), '/dashboard/profile');
      expect(text(link).trim()).toBe(t('shell.profile'));
      expect(existsSync('app/(app)/dashboard/profile/page.tsx')).toBe(true);
      expect(menu(await follow(link))).toBeNull();
    });

    it('CONTROL-6FE1A0D4C00B Settings goes to the settings page and closes the menu', async () => {
      const link = byHref(openMenu(await withMenuOpen()), '/dashboard/settings');
      expect(text(link).trim()).toBe(t('shell.settings'));
      expect(menu(await follow(link))).toBeNull();
    });

    it('CONTROL-B4A3E966AA72 the theme switch in the menu applies and remembers Light, then Dark, and marks the one in force', async () => {
      const pressed = (tree: ReactNode, name: string) => withText(openMenu(tree), 'button', name).props['aria-pressed'];
      const tree = await withMenuOpen();
      expect(text(openMenu(tree))).toContain(t('shell.theme'));
      // Dark is the product default.
      expect(pressed(tree, t('themeSwitch.dark'))).toBe(true);
      expect(pressed(tree, t('themeSwitch.light'))).toBe(false);

      await click(withText(openMenu(tree), 'button', t('themeSwitch.light')));
      expect(env.local.values.get(THEME_KEY)).toBe('light');
      expect([...env.rootClasses]).toEqual(['light']);
      const light = screen();
      expect(pressed(light, 'Light')).toBe(true);
      expect(pressed(light, 'Dark')).toBe(false);

      await click(withText(openMenu(light), 'button', t('themeSwitch.dark')));
      expect(env.local.values.get(THEME_KEY)).toBe('dark');
      expect([...env.rootClasses]).toEqual(['dark']);
      expect(pressed(screen(), 'Dark')).toBe(true);
    });

    it('CONTROL-D2D636EBFDD7 Sign out asks first: the dialog can be dismissed or cancelled, and confirming signs this browser out and goes to the login page', async () => {
      const name = t('signOutButton.signOut');
      const ask = async () => {
        await click(withText(openMenu(screen()), 'button', t('shell.signOut')));
        return dialog(screen(), name);
      };
      const tree = await withMenuOpen();
      expect(dialogs(tree)).toHaveLength(0);
      const trigger = withText(openMenu(tree), 'button', 'Sign out');
      expect(trigger.props.type).toBe('button');

      // The Modal's own close.
      closeModal(await ask());
      expect(dialogs(screen())).toHaveLength(0);
      expect(env.signOut).not.toHaveBeenCalled();

      // Cancel.
      const cancel = withText(await ask(), 'button', t('signOutButton.cancel'));
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(env.signOut).not.toHaveBeenCalled();

      // Confirm: the dialog's Sign out is the form's submit.
      const confirmDialog = await ask();
      const form = one(ofType(confirmDialog, 'form'), 'sign-out form');
      const confirm = withText(form, 'button', name);
      expect(confirm.props.type).toBe('submit');
      expect(confirm.props.disabled).toBe(false);
      await (form.props.onSubmit as (e: unknown) => unknown)({ preventDefault() {} });
      await settle();
      expect(env.signOut).toHaveBeenCalledTimes(1);
      expect(env.signOut).toHaveBeenCalledWith({ kind: 'session', userId: 'user-1', sessionId: 'session-1' });
      expect(env.router.replace).toHaveBeenCalledWith('/login');
      expect(env.router.refresh).toHaveBeenCalledTimes(1);
      // While it leaves, the confirm button is busy and Cancel is off.
      const leaving = dialog(screen(), name);
      expect(withText(leaving, 'button', name).props.disabled).toBe(true);
      expect(withText(leaving, 'button', t('signOutButton.cancel')).props.disabled).toBe(true);
    });
  });

  describe('the mobile drawer', () => {
    const drawerName = () => t('nav.navigationMenu');
    async function withDrawerOpen(): Promise<Node> {
      await click(labelled(header(screen()), t('nav.openMenu'), 'button'));
      return dialog(screen(), drawerName());
    }

    it('CONTROL-E83531ED50E5 the menu button is named Open menu and opens the navigation drawer as a modal dialog', async () => {
      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(env.drawer.open).toBe(false);
      const button = labelled(header(closed), t('nav.openMenu'), 'button');
      expect(button.props['aria-label']).toBe('Open menu');
      expect(button.props.type).toBe('button');

      await click(button);
      const drawer = dialog(screen(), 'Navigation menu');
      expect(drawer.props['aria-modal']).toBe('true');
      expect(nodes(drawer).filter((node) => node.props['data-stub'] === 'sidebar-body')).toHaveLength(1);
      // The focus trap is told the drawer is open, and Escape closes it.
      expect(env.drawer.open).toBe(true);
      env.drawer.onClose!();
      expect(dialogs(screen())).toHaveLength(0);
      expect(env.drawer.open).toBe(false);
    });

    it('CONTROL-464B4BEE0022 the X in the drawer is named Close menu and closes it', async () => {
      const close = labelled(await withDrawerOpen(), t('nav.closeMenu'), 'button');
      expect(close.props['aria-label']).toBe('Close menu');
      expect(close.props.type).toBe('button');
      await click(close);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-FC7F7D5B05E9 a tap on the scrim beside the drawer closes it, and so does moving to another page', async () => {
      await withDrawerOpen();
      const scrim = one(nodes(screen()).filter((node) => cls(node).includes('overlay-scrim')), 'scrim');
      expect(scrim.props['aria-hidden']).toBe(true);
      await click(scrim);
      expect(dialogs(screen())).toHaveLength(0);

      await withDrawerOpen();
      env.nav.pathname = '/dashboard/todos';
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-327211C13F30 a locked entry in the drawer closes the drawer and opens the upgrade prompt for it; on the marketplace the drawer holds the marketplace rail', async () => {
      setApp({ featureTiers: { '/dashboard/budgets': 'plus', '/dashboard/todos': 'basic' } });
      await click(withText(await withDrawerOpen(), 'button', 'locked: Tasks'));
      expect(dialogNames(screen())).toEqual([upgradeTitle('Tasks')]);
      expect(promptPlan(dialog(screen(), 'Unlock Tasks'))).toBe(BASIC.name);

      closeModal(dialog(screen(), 'Unlock Tasks'));
      await click(withText(await withDrawerOpen(), 'button', 'locked: Budget Planner'));
      expect(dialogNames(screen())).toEqual(['Unlock Budget Planner']);
      expect(promptPlan(dialog(screen(), 'Unlock Budget Planner'))).toBe(PLUS.name);

      resetHookSlots(h.hooks);
      env.nav.pathname = '/marketplace';
      const market = await withDrawerOpen();
      expect(nodes(market).filter((node) => node.props['data-stub'] === 'marketplace-rail')).toHaveLength(1);
      expect(nodes(market).filter((node) => node.props['data-stub'] === 'sidebar-body')).toHaveLength(0);
    });
  });

  describe('the bottom tabs', () => {
    it('CONTROL-649E3A600AB6 the four plain tabs are links named for their pages, and the one for the page on screen is highlighted', () => {
      const tabs = ofType(tabBar(screen()), 'a').filter((node) => node.props['aria-label'] === undefined);
      expect(tabs.map((node) => [node.props.href, text(node)])).toEqual([
        ['/home', 'Home'],
        ['/dashboard/assistant', 'Assistant'],
        ['/dashboard/inbox', 'Inbox'],
        ['/services', 'Services'],
      ]);
      expect(existsSync('app/(app)/services/page.tsx')).toBe(true);
      expect(existsSync('app/(app)/dashboard/inbox/page.tsx')).toBe(true);
      expect(ofType(tabBar(screen()), 'button')).toHaveLength(0);
      const lit = (tree: ReactNode) => ofType(tabBar(tree), 'a').filter((node) => cls(node).includes('text-brand-text')).map((node) => node.props.href);
      expect(lit(screen())).toEqual(['/home']);
      env.nav.pathname = '/services/home';
      expect(lit(screen())).toEqual(['/services']);
    });

    it('CONTROL-EFFCB77BFAC4 the raised centre tab is a link named Capture that goes to the capture page', () => {
      const bar = tabBar(screen());
      const capture = labelled(bar, t('shell.capture'), 'a');
      expect(capture.props['aria-label']).toBe('Capture');
      expect(capture.props.href).toBe('/capture');
      expect(cls(capture)).toContain('rounded-full');
      expect(existsSync('app/(app)/capture/page.tsx')).toBe(true);
      // The middle of five.
      expect(ofType(bar, 'a').indexOf(capture)).toBe(2);
    });

    it('CONTROL-EFFCB77BFAC4 with the Assistant switched off the raised tab is still Capture, and Inbox stays an ordinary tab that is locked when the plan says so', async () => {
      setApp({ featureTiers: { '/dashboard/assistant': 'off', '/dashboard/inbox': 'basic' } });
      const bar = tabBar(screen());
      expect(ofType(bar, 'a').map((node) => node.props.href)).toEqual(['/home', '/capture', '/services']);
      const capture = labelled(bar, t('shell.capture'), 'a');
      expect(capture.props.href).toBe('/capture');
      expect(cls(capture)).toContain('rounded-full');
      // One Capture, and nothing else wears its shape or its name.
      expect(nodes(bar).filter((node) => node.props['aria-label'] === 'Capture')).toHaveLength(1);
      expect(nodes(bar).filter((node) => cls(node).includes('rounded-full'))).toEqual([capture]);

      const inbox = withText(bar, 'button', 'Inbox');
      await click(inbox);
      expect(dialogNames(screen())).toEqual(['Unlock Inbox']);
    });

    it('CONTROL-49129E564734 a tab above the family plan is a button that opens the upgrade prompt for that tab and its plan; a super administrator gets the link', async () => {
      setApp({ featureTiers: { '/dashboard/inbox': 'basic', '/services': 'plus' } });
      const tree = screen();
      const locked = ofType(tabBar(tree), 'button');
      expect(locked.map((node) => text(node))).toEqual(['Inbox', 'Services']);
      expect(locked.map((node) => node.props.type)).toEqual(['button', 'button']);
      expect(ofType(tabBar(tree), 'a').map((node) => node.props.href)).toEqual(['/home', '/dashboard/assistant', '/capture']);

      await click(locked[0]);
      expect(dialogNames(screen())).toEqual([upgradeTitle('Inbox')]);
      expect(promptPlan(dialog(screen(), 'Unlock Inbox'))).toBe(BASIC.name);
      closeModal(dialog(screen(), 'Unlock Inbox'));

      await click(withText(tabBar(screen()), 'button', 'Services'));
      expect(dialogNames(screen())).toEqual(['Unlock Services']);
      expect(promptPlan(dialog(screen(), 'Unlock Services'))).toBe(PLUS.name);

      resetHookSlots(h.hooks);
      setApp({ isSuperAdmin: true });
      expect(ofType(tabBar(screen()), 'button')).toHaveLength(0);
      expect(ofType(tabBar(screen()), 'a').map((node) => node.props.href)).toEqual(['/home', '/dashboard/assistant', '/capture', '/dashboard/inbox', '/services']);
    });
  });

  describe('the upgrade prompt', () => {
    it('CONTROL-02D3651E2C22 the upgrade prompt is closed until a locked destination is chosen, and its own close and Maybe later both dismiss it', async () => {
      setApp({ featureTiers: { '/services': 'plus' } });
      expect(dialogs(screen())).toHaveLength(0);

      await click(withText(tabBar(screen()), 'button', 'Services'));
      const prompt = dialog(screen(), 'Unlock Services');
      expect(typeof prompt.props.onClose).toBe('function');
      closeModal(prompt);
      expect(dialogs(screen())).toHaveLength(0);

      await click(withText(tabBar(screen()), 'button', 'Services'));
      await click(withText(dialog(screen(), 'Unlock Services'), 'button', t('upgradeModal.maybeLater')));
      expect(dialogs(screen())).toHaveLength(0);

      // "Compare all plans" leaves for the pricing page and closes the prompt.
      await click(withText(tabBar(screen()), 'button', 'Services'));
      const compare = byHref(dialog(screen(), 'Unlock Services'), '/pricing');
      await click(compare);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
