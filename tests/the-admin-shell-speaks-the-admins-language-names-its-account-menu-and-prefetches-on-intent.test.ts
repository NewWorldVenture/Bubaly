// The admin console's frame (components/admin/admin-shell.tsx), rendered with a
// German catalogue:
//   - the sidebar and the phone tab bar print each destination from the
//     navLabel.* catalogue entries, not the English in ADMIN_NAV;
//   - the account-menu button has a name (below sm only initials show) and
//     says it opens a menu and whether it is open;
//   - the shell's links prefetch on intent, not all ~50 on every load
//     (PERF-001, as the family shell does).
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => {
  const { getMessages, translate } = await import('@/lib/i18n/messages');
  const messages = getMessages('de-DE');
  const t = (key: string, params?: Record<string, string | number>) => translate(messages, key, params);
  return { useTranslations: () => t, useLocale: () => ({ code: 'de-DE', label: 'Deutsch', dir: 'ltr' }) };
});
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ usePathname: () => '/admin/users' }));
vi.mock('@/lib/hooks/use-dismiss-on-escape', () => ({ useDismissOnEscape: () => {} }));
vi.mock('@/components/brand/logo', () => ({ Logo: () => null, LogoMark: () => null }));
vi.mock('@/components/theme/theme-toggle', () => ({ ThemeToggle: () => null }));
vi.mock('@/components/admin/admin-notification-bell', () => ({ AdminNotificationBell: () => null }));
vi.mock('@/components/ui/avatar', async () => ({ Avatar: (await import('./helpers/module-harness')).ui.Avatar }));
vi.mock('@/components/auth/sign-out-button', async () => {
  const { createElement: el } = await import('react');
  return { SignOutButton: ({ children }: { children: ReactNode }) => el('button', { type: 'button' }, children) };
});

const { AdminShell } = await import('@/components/admin/admin-shell');
const { ADMIN_NAV } = await import('@/lib/constants/navigation');

const props: Parameters<typeof AdminShell>[0] = {
  adminName: 'Ada Lovelace', adminEmail: 'ada@example.com', pendingInviteCount: 0, children: null,
};
const draw = (): ReactNode => render(h.hooks, createElement(AdminShell, props));
const navLinks = (tree: ReactNode, href: string): Node[] => nodes(tree).filter((n) => n.type === 'a' && n.props.href === href);

beforeEach(() => resetHookSlots(h.hooks));

describe('the admin shell', () => {
  it('names every destination in the sidebar and the phone tab bar in the admin\'s language', () => {
    const tree = draw();
    // Both copies (sidebar and tab bar) of "Users & Families", in German.
    expect(allByName(tree, 'Nutzer & Familien', 'a')).toHaveLength(2);
    expect(allByName(tree, 'Systemübersicht', 'a')).toHaveLength(2);
    expect(allByName(tree, 'Users & Families', 'a')).toEqual([]);
    expect(allByName(tree, 'System Overview', 'a')).toEqual([]);
  });

  it('names the account-menu button and reports it closed then open, without claiming an ARIA menu its panel of links is not', async () => {
    let tree = draw();
    const button = byName(tree, 'Kontomenü', 'button');
    // The panel is plain links, not role="menu" items, so the button must not
    // say aria-haspopup="menu" (tests/a-popup-is-what-it-says.test.ts).
    expect(button.props['aria-haspopup']).toBeUndefined();
    expect(button.props['aria-expanded']).toBe(false);
    await click(button);
    tree = draw();
    expect(byName(tree, 'Kontomenü', 'button').props['aria-expanded']).toBe(true);
  });

  it('prefetches none of its links until someone may follow one', () => {
    const tree = draw();
    const links = nodes(tree).filter((n) => n.type === 'a');
    for (const item of ADMIN_NAV) expect(navLinks(tree, item.href).length).toBeGreaterThan(0);
    expect(links.length).toBeGreaterThan(ADMIN_NAV.length * 2);
    expect(links.filter((n) => n.props.prefetch !== false).map((n) => n.props.href)).toEqual([]);
  });
});
