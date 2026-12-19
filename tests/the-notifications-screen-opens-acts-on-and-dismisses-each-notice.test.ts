// The notifications screen, driven control by control through the REAL
// NotificationsModule (components/modules/notifications-module.tsx) on hook
// slots: scan, mark all read, the two sections, the row link, the inline chore
// and approval buttons, the bin, and the error state's retry.
//
// What is mocked is only what sits across a module boundary: the server
// actions (chores, approvals, dismissal), the generate route (`fetch`), the
// realtime hook (whose list is the SCREEN) and the browser Supabase client
// (an in-memory database that applies the filters each write names).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at } from './helpers/source-order';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { DISMISSED_SEND_AT } from '@/lib/notifications/dismissed';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const seams = vi.hoisted(() => ({ dismiss: vi.fn(), decide: vi.fn(), chore: vi.fn() }));
const Stub = () => null;

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/i18n/use-format', () => ({ useFormat: () => ({ fmtRelative: () => 'just now' }) }));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/badge', async () => (await import('./helpers/module-harness')).ui);
// The REAL ErrorState (its retry button and its translated label); the
// skeleton and empty state are the harness's plain stubs.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await vi.importActual<typeof import('@/components/ui/states-client')>('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/card', () => ({ Card: ({ children }: { children: ReactNode }) => createElement('section', null, children) }));
vi.mock('@/components/settings/notification-email-preference', () => ({ NotificationEmailPreference: Stub }));
vi.mock('@/app/(app)/dashboard/approvals-actions', () => ({ decideApproval: seams.decide }));
vi.mock('@/app/(app)/dashboard/chores/actions', () => ({ setChoreStatusAction: seams.chore }));
vi.mock('@/app/(app)/dashboard/notifications/actions', () => ({ dismissNotificationAction: seams.dismiss }));

const { NotificationsModule } = await import('@/components/modules/notifications-module');

const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
const ME = 'u-kid';
const CHORE = '11111111-1111-4111-8111-111111111111';
const APPROVAL = '22222222-2222-4222-8222-222222222222';
let db: ReturnType<typeof createInMemorySupabase>;

const screen = () => render(h.hooks, createElement(NotificationsModule));
const row = (id: string) => db.table('notifications').find((n) => n.id === id)!;
const note = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, user_id: ME, type: 'system', title, body: null, related_type: null, related_id: null,
  is_read: false, send_at: '2026-09-30T06:00:00.000Z', created_at: '2026-09-30T06:00:00.000Z', ...extra,
});
/** The section (Card) whose heading is `heading`. */
const section = (tree: ReactNode, heading: string): Node => {
  const found = nodes(tree).filter((n) => n.type === 'section'
    && nodes(n.props.children as ReactNode).some((c) => c.type === 'h2' && text(c) === heading));
  expect(found).toHaveLength(1);
  return found[0];
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};
const answer = (body: unknown, status = 200) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = [];
  h.toasts = { success: [], error: [] }; h.calls = []; h.fault = null;
  Object.assign(h.app, { familyId: FAMILY, userId: ME, role: 'child' });
  db.seed('notifications', [
    note('plain', 'Server maintenance tonight'),
    note('chore', 'Chore due: bins', { type: 'chore_due', related_type: 'chore_assignments', related_id: CHORE, created_at: '2026-09-30T07:00:00.000Z' }),
    note('approval', 'Approve: new game', { related_type: 'approval_requests', related_id: `${APPROVAL}:m-1`, created_at: '2026-09-30T08:00:00.000Z' }),
    note('school', 'Field trip on Friday', { type: 'school_event', related_type: 'school_events', created_at: '2026-09-30T05:00:00.000Z' }),
    note('opened', 'Spelling test results', { type: 'school_event', is_read: true, related_type: 'school_events', created_at: '2026-09-30T04:00:00.000Z' }),
  ]);
  seams.dismiss.mockReset();
  seams.decide.mockReset().mockResolvedValue({ ok: true, data: {} });
  seams.chore.mockReset().mockResolvedValue({ ok: true, status: 'submitted' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the header actions', () => {
  it('"Scan for updates" posts to the generator, shows its pending state, reports what it added and re-reads the list', async () => {
    const reply = deferred<Response>();
    const fetchMock = vi.fn().mockReturnValue(reply.promise);
    vi.stubGlobal('fetch', fetchMock);
    const button = byName(screen(), 'Scan for updates');
    expect(button.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    const running = click(button);
    expect(byName(screen(), 'Scan for updates').props.disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('/api/notifications/generate', { method: 'POST' });

    // The generator wrote a new row while the scan ran; the screen shows it after.
    db.seed('notifications', [note('fresh', 'Library book overdue')]);
    reply.resolve(new Response(JSON.stringify({ created: 2, incomplete: false }), { status: 200 }));
    await running;
    await settle();

    const after = screen();
    expect(h.toasts.success).toEqual(['Added 2 new notifications.']);
    expect(byName(after, 'Scan for updates').props.disabled).toBe(false);
    expect(has(after, 'Library book overdue')).toBe(true);
  });

  it('"Scan for updates" shows the route\'s error when the scan is refused, and a network error when it cannot reach it', async () => {
    answer({ error: 'Scanning is paused for this family.' }, 503);
    await click(byName(screen(), 'Scan for updates'));
    expect(h.toasts.error).toEqual(['Scanning is paused for this family.']);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await click(byName(screen(), 'Scan for updates'));
    expect(h.toasts.error).toEqual(['Scanning is paused for this family.', 'Network error. Please try again.']);
    expect(byName(screen(), 'Scan for updates').props.disabled).toBe(false);
  });

  it('"Mark all read" marks every one of the reader\'s unread notices read and the screen stops offering it', async () => {
    const before = screen();
    expect(has(before, "You're in good shape — 4 quick things to glance at.")).toBe(true);
    const button = byName(before, 'Mark all read');
    expect(button.type).toBe('button');

    await click(button);

    for (const id of ['plain', 'chore', 'approval', 'school']) expect(row(id).is_read).toBe(true);
    const after = screen();
    expect(allByName(after, 'Mark all read')).toEqual([]);
    expect(has(after, "You're all caught up.")).toBe(true);
    expect(byName(after, 'Scan for updates').props.disabled).toBe(false);
  });
});

describe('the two sections', () => {
  it('"Needs you now" lists the notices that interrupt, above the quiet ones', () => {
    const tree = screen();
    const urgent = section(tree, 'Needs you now');
    for (const title of ['Server maintenance tonight', 'Chore due: bins', 'Approve: new game']) expect(has(urgent, title)).toBe(true);
    expect(has(urgent, 'Field trip on Friday')).toBe(false);
    const order = nodes(tree).filter((n) => n.type === 'h2').map(text);
    expect(at(order, 'Needs you now')).toBeLessThan(at(order, 'Also today'));
  });

  it('"Also today" lists the digest notices under the hint that they are in the brief, not the bell', () => {
    const digest = section(screen(), 'Also today');
    expect(has(digest, 'These do not ring the bell — they are summarised in your Daily Brief.')).toBe(true);
    expect(has(digest, 'Field trip on Friday')).toBe(true);
    expect(has(digest, 'Spelling test results')).toBe(true);
    expect(has(digest, 'Server maintenance tonight')).toBe(false);
  });
});

describe('a row', () => {
  it('the row link goes to the place the notice is about and marks an unread notice read', async () => {
    const link = byName(screen(), 'Open: Chore due: bins', 'a');
    expect(link.props.href).toBe('/dashboard/chores');
    expect(text(link)).toContain('Chore due: bins');

    await click(link);
    await settle();

    expect(row('chore').is_read).toBe(true);
    expect(row('plain').is_read).toBe(false);
    // The screen re-read: one fewer unread.
    expect(has(screen(), "You're in good shape — 3 quick things to glance at.")).toBe(true);
  });

  it('the row link of an already-read notice opens it without writing, and a notice with nowhere to go is not a link', async () => {
    const opened = byName(screen(), 'Open: Spelling test results', 'a');
    expect(opened.props.href).toBe('/dashboard/school');
    await click(opened);
    expect(h.calls.filter((c) => c.calls.includes('update'))).toEqual([]);

    expect(allByName(screen(), 'Open: Server maintenance tonight')).toEqual([]);
  });

  it('"Mark done" signs the chore off through the chores board\'s action, says it was submitted, and marks the notice read', async () => {
    const button = byName(screen(), 'Mark done: Chore due: bins');
    expect(button.type).toBe('button');
    expect(button.props.type).toBe('button');

    await click(button);

    expect(seams.chore).toHaveBeenCalledWith(CHORE, 'submitted');
    expect(h.toasts.success).toEqual(['Submitted for approval.']);
    expect(row('chore').is_read).toBe(true);
    expect(has(screen(), "You're in good shape — 3 quick things to glance at.")).toBe(true);
  });

  it('"Mark done" says "marked done" only when the chore settled as done, is disabled while it runs, and leaves the notice unread on failure', async () => {
    const pending = deferred<{ ok: true; status: string }>();
    seams.chore.mockReturnValueOnce(pending.promise);
    const running = click(byName(screen(), 'Mark done: Chore due: bins'));
    expect(byName(screen(), 'Mark done: Chore due: bins').props.disabled).toBe(true);
    pending.resolve({ ok: true, status: 'done' });
    await running;
    await settle();
    expect(h.toasts.success).toEqual(['Chore marked done.']);
    expect(byName(screen(), 'Mark done: Chore due: bins').props.disabled).toBe(false);

    db.table('notifications').find((n) => n.id === 'chore')!.is_read = false;
    seams.chore.mockResolvedValueOnce({ ok: false, error: 'Only the assignee can do that.' });
    await click(byName(screen(), 'Mark done: Chore due: bins'));
    expect(h.toasts.error).toEqual(['Only the assignee can do that.']);
    expect(row('chore').is_read).toBe(false);
  });

  it('"Approve" records an approval on the request the notice names and marks the notice read', async () => {
    const button = byName(screen(), 'Approve: Approve: new game');
    expect(button.props.type).toBe('button');

    await click(button);

    expect(seams.decide).toHaveBeenCalledWith({ id: APPROVAL, decision: 'approved' });
    expect(h.toasts.success).toEqual(['Decision saved.']);
    expect(row('approval').is_read).toBe(true);
    expect(has(screen(), "You're in good shape — 3 quick things to glance at.")).toBe(true);
  });

  it('"Decline" records a rejection, and a refused decision is said and leaves the notice unread', async () => {
    seams.decide.mockResolvedValueOnce({ ok: false, error: 'You already responded to this request.' });
    const button = byName(screen(), 'Decline: Approve: new game');
    expect(button.props.type).toBe('button');

    await click(button);

    expect(seams.decide).toHaveBeenCalledWith({ id: APPROVAL, decision: 'rejected' });
    expect(h.toasts.error).toEqual(['You already responded to this request.']);
    expect(row('approval').is_read).toBe(false);

    seams.decide.mockRejectedValueOnce(new Error('network'));
    await click(byName(screen(), 'Decline: Approve: new game'));
    expect(h.toasts.error.at(-1)).toBe('Could not complete that action. Please try again.');
  });

  it('the bin dismisses the notice through the server action and the notice leaves the screen', async () => {
    seams.dismiss.mockImplementation(async ({ id }: { id: string }) => {
      // What the server action writes (app/(app)/dashboard/notifications/actions.ts).
      Object.assign(db.table('notifications').find((n) => n.id === id)!, { is_read: true, send_at: DISMISSED_SEND_AT });
      return { ok: true };
    });
    const bin = byName(screen(), 'Delete: Field trip on Friday');
    expect(bin.props.type).toBe('button');

    await click(bin);

    expect(seams.dismiss).toHaveBeenCalledWith({ id: 'school' });
    const after = screen();
    expect(has(after, 'Field trip on Friday')).toBe(false);
    expect(has(after, 'Spelling test results')).toBe(true);
    expect(h.toasts.error).toEqual([]);
  });

  it('the bin says so when the dismissal is refused or cannot reach the server, and the notice stays', async () => {
    seams.dismiss.mockResolvedValueOnce({ ok: false, error: 'Only a parent can dismiss a family-wide notice.' });
    await click(byName(screen(), 'Delete: Server maintenance tonight'));
    expect(h.toasts.error).toEqual(['Only a parent can dismiss a family-wide notice.']);

    seams.dismiss.mockRejectedValueOnce(new Error('offline'));
    await click(byName(screen(), 'Delete: Server maintenance tonight'));
    expect(h.toasts.error.at(-1)).toBe("That change wasn't saved — you may not have permission. Refresh and try again.");
    expect(has(screen(), 'Server maintenance tonight')).toBe(true);
  });
});

describe('a list that could not be read', () => {
  it('the error state shows the failure and its "Try again" re-reads the list onto the screen', async () => {
    h.readErrors.notifications = 'Could not load notifications.';
    const tree = screen();
    expect(has(tree, 'Could not load notifications.')).toBe(true);
    expect(has(tree, 'Server maintenance tonight')).toBe(false);

    const retry = byName(tree, 'Try again');
    await click(retry);

    expect(h.refreshes).toContain('notifications');
    const after = screen();
    expect(allByName(after, 'Try again')).toEqual([]);
    expect(has(after, 'Server maintenance tonight')).toBe(true);
  });
});
