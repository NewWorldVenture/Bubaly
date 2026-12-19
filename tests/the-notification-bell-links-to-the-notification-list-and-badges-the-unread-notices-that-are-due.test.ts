// components/app/notification-bell.tsx — the bell in the top bar of every
// signed-in page (components/app/app-shell.tsx). It is ONE control: a link to
// the notification list, whose accessible name and red badge carry the number
// of unread notices that are due, addressed to this member, and loud enough to
// interrupt (lib/notifications/priority.ts). It writes nothing.
//
// The real NotificationBell and the real IntentLink, rendered with
// tests/helpers/module-harness.tsx against an in-memory database. The browser
// client is the harness client plus a recorded realtime channel, so a test can
// deliver the change event the real channel would.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIGEST_NOTIFICATION_TYPES } from '@/lib/notifications/priority';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { byName, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Subscription = { topic: string; event: string; filter: Record<string, unknown>; fire: () => void; subscribed: boolean; removed: boolean };

const h = await vi.hoisted(async () => {
  const state = (await import('./helpers/module-state')).createModuleState();
  return Object.assign(state, {
    /** What each effect returned: its cleanup, run by `unmount()`. */
    cleanups: [] as (() => void)[],
    channels: [] as Subscription[],
  });
});

vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  // The harness runs effects and drops what they return. Keep it, so a test
  // can unmount the bell the way React would.
  const useEffect = (run: () => unknown, deps?: readonly unknown[]) => react.useEffect(() => {
    const cleanup = run();
    if (typeof cleanup === 'function') h.cleanups.push(cleanup as () => void);
  }, deps);
  return { ...react, useEffect };
});
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/supabase/client', async () => {
  const { clientFor } = await import('./helpers/module-harness');
  return {
    createClient: () => ({
      ...clientFor(h),
      channel: (topic: string) => {
        const subscription: Subscription = { topic, event: '', filter: {}, fire: () => {}, subscribed: false, removed: false };
        const channel = {
          subscription,
          on: (event: string, filter: Record<string, unknown>, fire: () => void) => { Object.assign(subscription, { event, filter, fire }); return channel; },
          subscribe: () => { subscription.subscribed = true; h.channels.push(subscription); return channel; },
        };
        return channel;
      },
      removeChannel: async (channel: { subscription: Subscription }) => { channel.subscription.removed = true; return 'ok'; },
    }),
  };
});

const { NotificationBell } = await import('@/components/app/notification-bell');

const FAMILY = h.app.familyId;
const OTHER_FAMILY = '0f0f0f0f-0000-4000-8000-000000000002';
const NOW = '2026-10-10T15:00:00.000Z';
const EARLIER = '2026-10-10T14:00:00.000Z';
const LATER = '2026-10-10T15:00:01.000Z';

let db: InMemorySupabase;
let sequence = 0;

/** An unread, due, interrupting notice for this member unless told otherwise. */
function notice(overrides: Record<string, unknown> = {}) {
  sequence += 1;
  return { id: `n-${sequence}`, family_id: FAMILY, user_id: 'user-1', type: 'system', title: `Notice ${sequence}`, is_read: false, send_at: EARLIER, ...overrides };
}

/** Render, let the count read answer, and render what the screen then shows. */
async function shown(): Promise<ReactNode> {
  render(h.hooks, createElement(NotificationBell));
  await settle();
  return render(h.hooks, createElement(NotificationBell));
}

function unmount() {
  for (const cleanup of h.cleanups.splice(0)) cleanup();
}

function bell(tree: ReactNode): Node {
  const links = nodes(tree).filter((node) => node.type === 'a');
  expect(links).toHaveLength(1);
  return links[0];
}

/** The red badge: the only text inside the link (the icon has none). */
const badge = (tree: ReactNode) => text(bell(tree));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  db.seed('notifications', []);
  h.db = db;
  h.fault = null; h.calls = []; h.cleanups = []; h.channels = [];
  h.app.userId = 'user-1';
  Object.assign(h.app, { role: 'parent' });
});
afterEach(() => { vi.useRealTimers(); });

describe('the notification bell', () => {
  it('CONTROL-1123DB6C29D2 the bell is one link to the notification list, named all caught up with no badge when nothing is unread, and prefetches only once pointed at', async () => {
    db.seed('notifications', [notice({ is_read: true })]);
    const tree = await shown();
    const link = bell(tree);
    expect(link.props.href).toBe('/dashboard/notifications');
    expect(existsSync('app/(app)/dashboard/notifications/page.tsx')).toBe(true);
    expect(byName(tree, 'Notifications — all caught up', 'a')).toBe(link);
    expect(link.props.title).toBe('Notifications — all caught up');
    expect(badge(tree)).toBe('');
    // A link, not a button inside one: a single tab stop.
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);

    // The shell is on every page, so the link does not prefetch on sight…
    expect(link.props.prefetch).toBe(false);
    // …only when someone points at it (hover here; focus and touch are the same setter).
    (link.props.onMouseEnter as (event: unknown) => void)({});
    expect(bell(render(h.hooks, createElement(NotificationBell))).props.prefetch).toBeNull();
  });

  it('CONTROL-1123DB6C29D2 the link is named with, and badges, the unread notices that are due, loud and addressed to this member', async () => {
    db.seed('notifications', [
      notice(),
      notice({ user_id: null, type: 'medication' }), // family-wide, and this member manages the family
      notice({ send_at: NOW }), // due this instant
      // None of these may count:
      notice({ is_read: true }),
      notice({ family_id: OTHER_FAMILY }),
      notice({ user_id: 'user-2' }),
      notice({ send_at: LATER }),
      ...DIGEST_NOTIFICATION_TYPES.map((type) => notice({ type })),
    ]);
    expect(DIGEST_NOTIFICATION_TYPES.length).toBeGreaterThan(0);
    const tree = await shown();
    expect(byName(tree, 'Notifications — 3 updates waiting', 'a')).toBe(bell(tree));
    expect(bell(tree).props.title).toBe('Notifications — 3 updates waiting');
    expect(bell(tree).props.href).toBe('/dashboard/notifications');
    expect(badge(tree)).toBe('3');
    // Counted on the server: no rows were fetched to filter afterwards.
    expect(h.calls).toEqual([{ table: 'notifications', calls: ['select', 'eq', 'eq', 'lte', 'not', 'or'] }]);
  });

  it('CONTROL-1123DB6C29D2 one unread notice is singular, and more than nine show 9+ on the badge while the name keeps the real number', async () => {
    db.seed('notifications', [notice()]);
    const one = await shown();
    expect(bell(one).props['aria-label']).toBe('Notifications — 1 update waiting');
    expect(badge(one)).toBe('1');

    db.seed('notifications', Array.from({ length: 11 }, () => notice()));
    h.channels[0].fire();
    await settle();
    const many = render(h.hooks, createElement(NotificationBell));
    expect(bell(many).props['aria-label']).toBe('Notifications — 12 updates waiting');
    expect(badge(many)).toBe('9+');
  });

  it('CONTROL-1123DB6C29D2 the badge follows the family\'s notifications live: a new notice raises it and reading everything clears it', async () => {
    const tree = await shown();
    expect(badge(tree)).toBe('');
    expect(h.channels).toHaveLength(1);
    const [channel] = h.channels;
    expect(channel.subscribed).toBe(true);
    expect(channel.topic).toContain(`notif-bell:${FAMILY}`);
    expect(channel.event).toBe('postgres_changes');
    expect(channel.filter).toEqual({ event: '*', schema: 'public', table: 'notifications', filter: `family_id=eq.${FAMILY}` });

    db.seed('notifications', [notice(), notice()]);
    // Nothing re-reads until the change arrives.
    expect(badge(render(h.hooks, createElement(NotificationBell)))).toBe('');
    channel.fire();
    await settle();
    const raised = render(h.hooks, createElement(NotificationBell));
    expect(badge(raised)).toBe('2');
    expect(bell(raised).props['aria-label']).toBe('Notifications — 2 updates waiting');

    for (const row of db.table('notifications')) row.is_read = true;
    channel.fire();
    await settle();
    const cleared = render(h.hooks, createElement(NotificationBell));
    expect(badge(cleared)).toBe('');
    expect(bell(cleared).props['aria-label']).toBe('Notifications — all caught up');
    // One subscription throughout: a re-render does not open another.
    expect(h.channels).toHaveLength(1);
  });

  it('CONTROL-1123DB6C29D2 a count read that fails keeps the badge it had rather than claiming all caught up', async () => {
    db.seed('notifications', [notice(), notice()]);
    expect(badge(await shown())).toBe('2');

    for (const row of db.table('notifications')) row.is_read = true;
    h.fault = (table) => (table === 'notifications' ? { message: 'connection reset' } : null);
    h.channels[0].fire();
    await settle();
    const kept = render(h.hooks, createElement(NotificationBell));
    expect(badge(kept)).toBe('2');
    expect(bell(kept).props['aria-label']).toBe('Notifications — 2 updates waiting');

    // The next change retries, and the answer lands.
    h.fault = null;
    h.channels[0].fire();
    await settle();
    expect(badge(render(h.hooks, createElement(NotificationBell)))).toBe('');
  });

  it('CONTROL-1123DB6C29D2 leaving the page closes the live subscription, and a count still in flight does not land afterwards', async () => {
    expect(badge(await shown())).toBe('');
    const [channel] = h.channels;
    expect(channel.removed).toBe(false);
    expect(h.cleanups).toHaveLength(1);

    db.seed('notifications', [notice()]);
    channel.fire(); // a read starts…
    unmount(); // …and the bell goes away before it answers
    expect(channel.removed).toBe(true);
    await settle();
    expect(h.calls).toHaveLength(2);
    expect(badge(render(h.hooks, createElement(NotificationBell)))).toBe('');
  });

  it.each(['teen', 'child', 'caregiver', 'guest'])('CONTROL-1123DB6C29D2 a %s is not badged for a shared family notice only a manager can mark read', async (role) => {
    // Mark-read and Mark all read touch a family-wide row (user_id NULL) only
    // for a manager (notifications-module.tsx `readableRows`). Counting it for
    // anyone else is a badge they can never clear.
    Object.assign(h.app, { role });
    db.seed('notifications', [notice({ user_id: null }), notice({ user_id: null, type: 'medication' })]);
    const shared = await shown();
    expect(badge(shared)).toBe('');
    expect(bell(shared).props['aria-label']).toBe('Notifications — all caught up');

    // Their own notices still count.
    db.seed('notifications', [notice()]);
    h.channels[0].fire();
    await settle();
    const own = render(h.hooks, createElement(NotificationBell));
    expect(badge(own)).toBe('1');
    expect(bell(own).props['aria-label']).toBe('Notifications — 1 update waiting');
  });

  it.each(['parent', 'adult'])('CONTROL-1123DB6C29D2 a manager (%s) is still badged for a shared family notice, which is theirs to clear', async (role) => {
    Object.assign(h.app, { role });
    db.seed('notifications', [notice({ user_id: null }), notice()]);
    const tree = await shown();
    expect(badge(tree)).toBe('2');
    expect(bell(tree).props['aria-label']).toBe('Notifications — 2 updates waiting');
  });
});
