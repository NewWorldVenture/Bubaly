// components/admin/admin-notification-bell.tsx — the super-admin console's
// bell. It shows a badge of unread admin notifications plus a pending-invites
// item, opens a dropdown of the newest notifications with deep links, and
// offers Mark all read (markAdminNotesReadAction), which re-reads the layout
// through router.refresh().
//
// The real AdminNotificationBell, rendered with tests/helpers/module-harness.tsx.
// Mocked: React's hooks (slots), the server action, the router, next/link and
// the translation hooks (the REAL catalogues, switchable by locale). The
// harness has no DOM, so `document` is a stub that records the outside-click
// listener the dropdown installs.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { AdminNotificationRow } from '@/lib/admin/notifications';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const env = vi.hoisted(() => ({ locale: 'en-US', pending: false }));
const action = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));

vi.mock('react', async (original) => {
  const slotted = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks) as Record<string, unknown>;
  // The harness transition never pends; this one pends when a case says so.
  return { ...slotted, useTransition: () => [env.pending, (run: () => void) => run()] };
});
vi.mock('@/components/i18n/locale-provider', async () => {
  const { getMessages, translate, pluralize } = await import('@/lib/i18n/messages');
  type Code = Parameters<typeof getMessages>[0];
  return {
    useTranslations: () => (key: string, params?: Record<string, string | number>) => translate(getMessages(env.locale as Code), key, params),
    usePlural: () => (key: string, count: number, params?: Record<string, string | number>) => pluralize(getMessages(env.locale as Code), env.locale, key, count, params),
    useLocale: () => ({ code: env.locale, label: env.locale, dir: 'ltr' }),
    useLocaleSource: () => 'default',
    useFamilyTimeZone: () => h.timeZone,
  };
});
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/admin/notifications-actions', () => ({ markAdminNotesReadAction: action }));

// The dropdown's outside-click listener, as `document` would hold it.
const listeners = new Map<string, (event: { target: unknown }) => void>();
const realDocument = (globalThis as { document?: unknown }).document;
(globalThis as { document?: unknown }).document = {
  addEventListener: (type: string, fn: (event: { target: unknown }) => void) => { listeners.set(type, fn); },
  removeEventListener: (type: string, fn: unknown) => { if (listeners.get(type) === fn) listeners.delete(type); },
};
afterAll(() => { (globalThis as { document?: unknown }).document = realDocument; });

const { AdminNotificationBell } = await import('@/components/admin/admin-notification-bell');

type BellProps = { notifications: AdminNotificationRow[] | null; pendingInviteCount: number | null; unreadCount: number | null };

const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
const FEED: AdminNotificationRow[] = [
  { id: 'n-1', kind: 'support_ticket', title: 'Ticket from the Okafor family', body: 'Cannot add a second parent', url: '/admin/support/t-77', is_read: false, created_at: hoursAgo(2) },
  { id: 'n-2', kind: 'github_error', title: 'GitHub sync failed', body: null, url: null, is_read: true, created_at: hoursAgo(30) },
];
const PROPS: BellProps = { notifications: FEED, pendingInviteCount: 3, unreadCount: 5 };

const bell = (props: BellProps) => render(h.hooks, createElement(AdminNotificationBell, props));
const toggle = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'button' && node.props['aria-expanded'] !== undefined) as Node;
const isOpen = (tree: ReactNode) => toggle(tree).props['aria-expanded'] === true;
async function opened(props: BellProps) {
  await click(toggle(bell(props)));
  const tree = bell(props);
  expect(isOpen(tree)).toBe(true);
  return tree;
}
const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
const linkTo = (tree: ReactNode, href: string) => {
  const found = links(tree).filter((node) => node.props.href === href);
  expect(found).toHaveLength(1);
  return found[0];
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  listeners.clear();
  env.locale = 'en-US';
  env.pending = false;
  action.mockReset().mockResolvedValue({ ok: true });
  router.refresh.mockReset();
});

describe('the admin notification bell', () => {
  it('CONTROL-52B8D7509A98 the bell button is named with the unread count, badges unread plus invites, and opens and closes the dropdown', async () => {
    let tree = bell(PROPS);
    const button = toggle(tree);
    expect(button.type).toBe('button');
    expect(button.props.type).toBe('button');
    expect(byName(tree, 'Notifications (5 unread)', 'button')).toBe(button);
    expect(button.props['aria-expanded']).toBe(false);
    // 5 unread notifications plus the pending-invites item.
    expect(text(button)).toBe('6');
    expect(text(tree)).not.toContain('Mark all read');
    expect(listeners.has('mousedown')).toBe(false);

    await click(button);
    tree = bell(PROPS);
    expect(isOpen(tree)).toBe(true);
    expect(text(tree)).toContain('Notifications');
    expect(text(tree)).toContain('Ticket from the Okafor family');
    expect(listeners.has('mousedown')).toBe(true);

    // A press inside the bell leaves it open; a press outside closes it.
    const root = nodes(tree).find((node) => node.type === 'div' && node.props.ref) as Node;
    const inside = { id: 'inside' };
    (root.props.ref as { current: unknown }).current = { contains: (target: unknown) => target === inside };
    listeners.get('mousedown')!({ target: inside });
    expect(isOpen(bell(PROPS))).toBe(true);
    listeners.get('mousedown')!({ target: { id: 'elsewhere' } });
    tree = bell(PROPS);
    expect(isOpen(tree)).toBe(false);
    expect(text(tree)).not.toContain('Ticket from the Okafor family');

    // And the button itself toggles it shut again.
    await click(toggle(tree));
    expect(isOpen(bell(PROPS))).toBe(true);
    await click(toggle(bell(PROPS)));
    expect(isOpen(bell(PROPS))).toBe(false);
  });

  it('CONTROL-52B8D7509A98 the bell badges "!" rather than 0 when the unread count could not be read, and says why when opened', async () => {
    const props: BellProps = { notifications: FEED, pendingInviteCount: 0, unreadCount: null };
    const tree = await opened(props);
    expect(text(toggle(tree))).toBe('!');
    expect(text(tree)).toContain('The unread notification count is unavailable.');
    // Mark all read acts on the unread count, so it is not offered without one.
    expect(text(tree)).not.toContain('Mark all read');
  });

  it('CONTROL-F1407F69A784 Mark all read marks every unread notification through the action, then refreshes the bell to an empty badge', async () => {
    let tree: ReactNode = await opened(PROPS);
    const mark = byName(tree, 'Mark all read', 'button');
    expect(mark.props.type).toBe('button');
    expect(mark.props.disabled).toBe(false);

    await click(mark);
    expect(action).toHaveBeenCalledTimes(1);
    // No ids: every unread row, not only the listed few.
    expect(action.mock.calls[0]).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // The refreshed layout hands the bell the counts the action left.
    const refreshed: BellProps = { notifications: FEED.map((n) => ({ ...n, is_read: true })), pendingInviteCount: 0, unreadCount: 0 };
    tree = bell(refreshed);
    expect(isOpen(tree)).toBe(true);
    expect(text(toggle(tree))).toBe('');
    expect(byName(tree, 'Notifications', 'button')).toBe(toggle(tree));
    expect(text(tree)).not.toContain('Mark all read');
    expect(nodes(tree).some((node) => node.props.role === 'alert')).toBe(false);
  });

  it('CONTROL-F1407F69A784 Mark all read shows the action\'s error and does not refresh when the write is refused', async () => {
    action.mockResolvedValue({ ok: false, error: 'You are not authorized to do that.' });
    let tree: ReactNode = await opened(PROPS);
    await click(byName(tree, 'Mark all read', 'button'));
    expect(action).toHaveBeenCalledTimes(1);
    expect(router.refresh).not.toHaveBeenCalled();
    tree = bell(PROPS);
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(alert && text(alert)).toBe('You are not authorized to do that.');
    expect(text(toggle(tree))).toBe('6');

    // A retry that lands clears the error.
    action.mockResolvedValue({ ok: true });
    await click(byName(tree, 'Mark all read', 'button'));
    tree = bell(PROPS);
    expect(nodes(tree).some((node) => node.props.role === 'alert')).toBe(false);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-F1407F69A784 Mark all read is disabled while its write is pending', async () => {
    await opened(PROPS);
    env.pending = true;
    const tree = bell(PROPS);
    expect(byName(tree, 'Mark all read', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-6EA4BB6E9550 the pending invites item counts the invites and links to the invitations tab, closing the dropdown', async () => {
    let tree: ReactNode = await opened(PROPS);
    const invites = linkTo(tree, '/admin/users?tab=invitations');
    expect(text(invites)).toContain('3 pending invites');
    expect(text(invites)).toContain('Waiting for families to accept');
    expect(existsSync('app/(app)/admin/users/page.tsx')).toBe(true);
    await click(invites);
    tree = bell(PROPS);
    expect(isOpen(tree)).toBe(false);
    expect(links(tree)).toHaveLength(0);

    resetHookSlots(h.hooks);
    tree = await opened({ ...PROPS, pendingInviteCount: 1 });
    expect(text(linkTo(tree, '/admin/users?tab=invitations'))).toContain('1 pending invite');
    expect(text(linkTo(tree, '/admin/users?tab=invitations'))).not.toContain('1 pending invites');

    resetHookSlots(h.hooks);
    tree = await opened({ ...PROPS, pendingInviteCount: 0 });
    expect(links(tree).some((node) => node.props.href === '/admin/users?tab=invitations')).toBe(false);
  });

  it('CONTROL-6EA4BB6E9550 the pending invites item says its count in the reader\'s own language, singular and plural', async () => {
    const label = async (locale: string, count: number) => {
      env.locale = locale;
      resetHookSlots(h.hooks);
      return text(linkTo(await opened({ ...PROPS, pendingInviteCount: count }), '/admin/users?tab=invitations'));
    };
    expect(await label('de-DE', 3)).toContain('3 ausstehende Einladungen');
    expect(await label('de-DE', 1)).toContain('1 ausstehende Einladung');
    expect(await label('fr-FR', 3)).toContain('3 invitations en attente');
    expect(await label('es-ES', 2)).toContain('2 invitaciones pendientes');
    expect(await label('en-US', 2)).toContain('2 pending invites');
    expect(await label('en-US', 1)).not.toContain('1 pending invites');
  });

  it('CONTROL-2F617A096424 a notification with a url is a link to it that closes the dropdown; one without is not a link', async () => {
    let tree: ReactNode = await opened(PROPS);
    const ticket = linkTo(tree, '/admin/support/t-77');
    expect(text(ticket)).toContain('Support ticket');
    expect(text(ticket)).toContain('Ticket from the Okafor family');
    expect(text(ticket)).toContain('Cannot add a second parent');
    expect(text(ticket)).toContain('2h ago');
    // The url-less row is shown, but as plain text.
    expect(text(tree)).toContain('GitHub sync failed');
    expect(links(tree).some((node) => text(node).includes('GitHub sync failed'))).toBe(false);
    expect(links(tree).map((node) => node.props.href)).toEqual(['/admin/users?tab=invitations', '/admin/support/t-77', '/admin/notifications']);

    await click(ticket);
    tree = bell(PROPS);
    expect(isOpen(tree)).toBe(false);
  });

  it('CONTROL-14C766909E10 See all notifications links to the notification history and closes the dropdown', async () => {
    let tree: ReactNode = await opened(PROPS);
    const all = byName(tree, 'See all notifications', 'a');
    expect(all).toBe(linkTo(tree, '/admin/notifications'));
    expect(existsSync('app/(app)/admin/notifications/page.tsx')).toBe(true);
    await click(all);
    tree = bell(PROPS);
    expect(isOpen(tree)).toBe(false);
  });

  it('the dropdown says the feed is unavailable rather than all caught up when the feed read failed', async () => {
    const tree = await opened({ notifications: null, pendingInviteCount: 0, unreadCount: 0 });
    expect(text(tree)).toContain('The admin notification feed is unavailable.');
    expect(text(tree)).not.toContain('all caught up');
    const empty = await (async () => { resetHookSlots(h.hooks); return opened({ notifications: [], pendingInviteCount: 0, unreadCount: 0 }); })();
    expect(text(empty)).toContain('all caught up');
  });
});
