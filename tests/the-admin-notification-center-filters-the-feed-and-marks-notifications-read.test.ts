// components/admin/admin-notifications-list.tsx — the Super Admin Notification
// Center's full history (/admin/notifications). The super admin filters the
// feed by kind (the All chip and one chip per kind the feed holds) and by
// Unread only, marks every unread notification read, marks one row read, and
// follows a row's Open link into the console it is about. Every control is
// driven here the way a user would, and the outcome is read back from the
// server action's arguments, the router and the screen.
//
// The REAL AdminNotificationsList, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server action, the router, next/link
// and the locale provider.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { AdminNotificationRow } from '@/lib/admin/notifications';
import { allByName, byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ markAdminNotesReadAction: vi.fn() }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/admin/notifications-actions', () => action);

const { AdminNotificationsList } = await import('@/components/admin/admin-notifications-list');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const NOW = '2026-10-10T15:00:00Z';
const FEEDBACK: AdminNotificationRow = { id: 'n1', kind: 'feedback_new', title: 'New bug report', body: 'The calendar will not load', url: '/admin/feedback', is_read: false, created_at: '2026-10-10T13:00:00Z' };
const GH_ERROR: AdminNotificationRow = { id: 'n2', kind: 'github_error', title: 'GitHub relay failed', body: null, url: null, is_read: true, created_at: '2026-10-10T14:30:00Z' };
const TICKET: AdminNotificationRow = { id: 'n3', kind: 'support_ticket', title: 'Ticket from the Smiths', body: null, url: null, is_read: false, created_at: '2026-10-07T15:00:00Z' };
const UPDATE: AdminNotificationRow = { id: 'n4', kind: 'info', title: 'Weekly digest sent', body: null, url: '/admin', is_read: true, created_at: '2026-09-01T09:00:00Z' };
const LIST = [FEEDBACK, GH_ERROR, TICKET, UPDATE];
const TOTALS = { all: 1450, unread: 120, byKind: { feedback_new: 600, github_sync: 0, github_error: 50, support_ticket: 300, info: 500 } };

let props: { notifications: AdminNotificationRow[]; totals: typeof TOTALS };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  h.timeZone = 'UTC';
  props = { notifications: LIST, totals: TOTALS };
  action.markAdminNotesReadAction.mockReset().mockResolvedValue({ ok: true });
  router.refresh.mockReset();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(AdminNotificationsList, props));
/** The titles of the rows on screen, top to bottom. */
const titles = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li').map((li) => text(nodes(li).find((node) => node.type === 'p')));
const row = (tree: ReactNode, id: string): Node => {
  const li = nodes(tree).find((node) => node.type === 'li' && node.key === id);
  if (!li) throw new Error(`no row ${id}`);
  return li;
};
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert');
const selected = (chip: Node) => String(chip.props.className).includes('border-brand');

describe('the admin notification center', () => {
  it('lists the newest notifications with their age and says the list holds only part of the feed', () => {
    const tree = screen();
    expect(titles(tree)).toEqual(['New bug report', 'GitHub relay failed', 'Ticket from the Smiths', 'Weekly digest sent']);
    expect(has(row(tree, 'n1'), '2h ago')).toBe(true);
    expect(has(row(tree, 'n2'), '30m ago')).toBe(true);
    expect(has(row(tree, 'n3'), '3d ago')).toBe(true);
    expect(has(row(tree, 'n1'), 'The calendar will not load')).toBe(true);
    expect(has(tree, t('adminCeiling.listAndFiltersShowTheNewest', { shown: '4', total: '1,450' }))).toBe(true);
  });

  it('CONTROL-37D8ADE4D373 the All chip shows the whole feed count and clears a kind filter', async () => {
    const tree = screen();
    const all = byName(tree, /^All\b/, 'button');
    expect(all.props.type).toBe('button');
    expect(text(all)).toBe('All 1,450');
    expect(selected(all)).toBe(true);

    await click(byName(tree, /^Support ticket\b/, 'button'));
    const filtered = screen();
    expect(titles(filtered)).toEqual(['Ticket from the Smiths']);
    expect(selected(byName(filtered, /^All\b/, 'button'))).toBe(false);

    await click(byName(filtered, /^All\b/, 'button'));
    const back = screen();
    expect(titles(back)).toEqual(['New bug report', 'GitHub relay failed', 'Ticket from the Smiths', 'Weekly digest sent']);
    expect(selected(byName(back, /^All\b/, 'button'))).toBe(true);
  });

  it('CONTROL-1F15E742A46F a kind chip, one per kind the feed holds, narrows the list to that kind', async () => {
    const tree = screen();
    const chips = nodes(tree).filter((node) => node.type === 'button' && node.props.className && String(node.props.className).includes('rounded-full')).map((chip) => text(chip));
    // GitHub sync has no notifications, so it gets no chip; the rest show the feed's count.
    expect(chips).toEqual(['All 1,450', 'Feedback 600', 'GitHub error 50', 'Support ticket 300', 'Update 500']);
    expect(allByName(tree, /^GitHub sync\b/)).toHaveLength(0);

    const ticket = byName(tree, /^Support ticket\b/, 'button');
    expect(ticket.props.type).toBe('button');
    await click(ticket);
    let next = screen();
    expect(titles(next)).toEqual(['Ticket from the Smiths']);
    expect(selected(byName(next, /^Support ticket\b/, 'button'))).toBe(true);

    await click(byName(next, /^GitHub error\b/, 'button'));
    next = screen();
    expect(titles(next)).toEqual(['GitHub relay failed']);
    expect(selected(byName(next, /^GitHub error\b/, 'button'))).toBe(true);
    expect(selected(byName(next, /^Support ticket\b/, 'button'))).toBe(false);
  });

  it('CONTROL-028059C08E80 Unread only hides read notifications, combines with the kind filter, and toggles back off', async () => {
    const tree = screen();
    const toggle = byName(tree, t('adminNotificationsList.unreadOnly'), 'button');
    expect(toggle.props.type).toBe('button');
    expect(selected(toggle)).toBe(false);

    await click(toggle);
    let next = screen();
    expect(titles(next)).toEqual(['New bug report', 'Ticket from the Smiths']);
    expect(selected(byName(next, t('adminNotificationsList.unreadOnly'), 'button'))).toBe(true);

    // With a kind whose listed rows are all read, nothing matches.
    await click(byName(next, /^GitHub error\b/, 'button'));
    next = screen();
    expect(titles(next)).toEqual([]);
    expect(has(next, 'Nothing matches these filters.')).toBe(true);

    await click(byName(next, t('adminNotificationsList.unreadOnly'), 'button'));
    next = screen();
    expect(titles(next)).toEqual(['GitHub relay failed']);
    expect(selected(byName(next, t('adminNotificationsList.unreadOnly'), 'button'))).toBe(false);
  });

  it('CONTROL-A3109C5D3CCE Mark all read marks the whole feed read, refreshes, and shows a refusal', async () => {
    const tree = screen();
    const markAll = byName(tree, t('adminNotificationsList.markAllRead'), 'button');
    expect(markAll.props.type).toBe('button');
    expect(markAll.props.disabled).toBe(false);

    // A refusal is shown and the page is not refreshed.
    action.markAdminNotesReadAction.mockResolvedValueOnce({ ok: false, error: 'Not authorized.' });
    await click(markAll);
    expect(action.markAdminNotesReadAction).toHaveBeenCalledTimes(1);
    expect(action.markAdminNotesReadAction.mock.calls[0][0]).toBeUndefined();
    expect(router.refresh).not.toHaveBeenCalled();
    let next = screen();
    expect(alerts(next).map((node) => text(node))).toEqual(['Not authorized.']);

    // A success clears the error and refreshes the server page.
    await click(byName(next, t('adminNotificationsList.markAllRead'), 'button'));
    expect(action.markAdminNotesReadAction).toHaveBeenCalledTimes(2);
    expect(action.markAdminNotesReadAction.mock.calls[1][0]).toBeUndefined();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    next = screen();
    expect(alerts(next)).toHaveLength(0);

    // The refreshed page hands down the feed with nothing unread: the button
    // and every row's Mark read go.
    props = { notifications: LIST.map((n) => ({ ...n, is_read: true })), totals: { ...TOTALS, unread: 0 } };
    next = screen();
    expect(allByName(next, t('adminNotificationsList.markAllRead'))).toHaveLength(0);
    expect(allByName(next, t('adminNotificationsList.markRead'))).toHaveLength(0);
  });

  it('CONTROL-C9D6736FC6AC a row\u2019s Open link goes to the console its notification is about, and a row with no link has none', () => {
    const tree = screen();
    const feedback = byName(row(tree, 'n1'), t('adminNotificationsList.open'), 'a');
    expect(feedback.props.href).toBe('/admin/feedback');
    expect(byName(row(tree, 'n4'), t('adminNotificationsList.open'), 'a').props.href).toBe('/admin');
    expect(allByName(row(tree, 'n2'), t('adminNotificationsList.open'))).toHaveLength(0);
    expect(allByName(row(tree, 'n3'), t('adminNotificationsList.open'))).toHaveLength(0);
    expect(allByName(tree, t('adminNotificationsList.open'), 'a')).toHaveLength(2);
  });

  it('CONTROL-AF1CD7464757 a row\u2019s Mark read marks only that notification read, refreshes, and shows a refusal', async () => {
    const tree = screen();
    // Only the unread rows carry it.
    expect(allByName(tree, t('adminNotificationsList.markRead'), 'button')).toHaveLength(2);
    expect(allByName(row(tree, 'n2'), t('adminNotificationsList.markRead'))).toHaveLength(0);
    const ticket = byName(row(tree, 'n3'), t('adminNotificationsList.markRead'), 'button');
    expect(ticket.props.type).toBe('button');
    expect(ticket.props.disabled).toBe(false);

    await click(ticket);
    expect(action.markAdminNotesReadAction).toHaveBeenCalledWith(['n3']);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // The refreshed page shows that row read: its Mark read is gone, the other stays.
    props = { notifications: LIST.map((n) => (n.id === 'n3' ? { ...n, is_read: true } : n)), totals: { ...TOTALS, unread: 119 } };
    let next = screen();
    expect(allByName(row(next, 'n3'), t('adminNotificationsList.markRead'))).toHaveLength(0);
    expect(allByName(row(next, 'n1'), t('adminNotificationsList.markRead'), 'button')).toHaveLength(1);

    action.markAdminNotesReadAction.mockResolvedValueOnce({ ok: false, error: 'Could not update notifications.' });
    await click(byName(row(next, 'n1'), t('adminNotificationsList.markRead'), 'button'));
    expect(action.markAdminNotesReadAction).toHaveBeenLastCalledWith(['n1']);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    next = screen();
    expect(alerts(next).map((node) => text(node))).toEqual(['Could not update notifications.']);
  });

  it('a mark-read that throws is reported in the list, and the next one that succeeds clears it', async () => {
    action.markAdminNotesReadAction.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(byName(row(screen(), 'n1'), t('adminNotificationsList.markRead'), 'button'));
    expect(router.refresh).not.toHaveBeenCalled();
    let next = screen();
    expect(alerts(next).map((node) => text(node))).toEqual([t('notificationsActions.couldNotUpdateNotifications')]);
    // The list is still there, and the button is usable again.
    expect(titles(next)).toHaveLength(4);
    expect(byName(next, t('adminNotificationsList.markAllRead'), 'button').props.disabled).toBe(false);

    action.markAdminNotesReadAction.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(byName(next, t('adminNotificationsList.markAllRead'), 'button'));
    next = screen();
    expect(alerts(next).map((node) => text(node))).toEqual([t('notificationsActions.couldNotUpdateNotifications')]);

    await click(byName(next, t('adminNotificationsList.markAllRead'), 'button'));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(alerts(screen())).toHaveLength(0);
  });
});
