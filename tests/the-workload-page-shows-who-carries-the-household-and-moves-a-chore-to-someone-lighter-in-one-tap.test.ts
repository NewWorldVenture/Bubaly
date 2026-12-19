// components/modules/workload-module.tsx — the Workload Balance page. It shows
// each member's share of the week's load and, when one person carries too much,
// up to three "Move it" rows that hand one of their open chores to someone
// lighter. The row's button is the page's only control.
//
// The REAL WorkloadModule and the REAL moveAssignmentAction it calls, against
// an in-memory database, rendered with tests/helpers/module-harness.tsx. The
// page (app/(app)/dashboard/workload/page.tsx) re-reads the rows on
// router.refresh(); `page()` below is that re-read.
import { createElement, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => ({
  ...(await import('./helpers/module-state')).createModuleState(),
  role: 'parent',
  /** While set, the server action waits here: the request is in flight. */
  gate: null as Promise<void> | null,
  /** The action's call never answers: the network dropped it. */
  offline: false,
  routerRefreshes: 0,
  /** Errors a transition let escape (React hands these to the error boundary). */
  escaped: [] as unknown[],
}));

// React's useTransition for an async action: pending from the call until the
// action settles, and an error it throws is not swallowed.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [pending, setPending] = react.useState(false);
      const start = (run: () => unknown) => {
        setPending(true);
        void Promise.resolve().then(run).then(
          () => { setPending(false); },
          (error: unknown) => { setPending(false); h.escaped.push(error); },
        );
      };
      return [pending, start];
    },
  };
});
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/app-context', () => ({ useApp: () => ({ ...h.app, role: h.role }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => { h.routerRefreshes += 1; }, push: () => {} }) }));
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => {
    if (h.gate) await h.gate;
    if (h.offline) throw new TypeError('fetch failed');
    return {
      user: { id: 'user-mum' },
      active: { familyId: 'family-1', role: h.role, member: { id: 'mum' }, family: { name: 'Fixture', timezone: 'UTC' } },
    };
  },
}));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => h.db }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES } = await import('@/lib/i18n/messages');
  const { translate } = await import('@/lib/i18n/translate');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params) };
});
vi.mock('@/lib/server/audit', () => ({ logAudit: async () => {} }));

const { WorkloadModule } = await import('@/components/modules/workload-module');

const FAMILY = 'family-1';
let db: InMemorySupabase;

const MEMBERS = [
  { id: 'mum', display_name: 'Mum', role: 'parent', color: null, user_id: 'user-mum' },
  { id: 'dad', display_name: 'Dad', role: 'parent', color: null, user_id: 'user-dad' },
  { id: 'gran', display_name: 'Gran', role: 'adult', color: null, user_id: 'user-gran' },
];
const CHORES = [
  { id: 'c-kitchen', title: 'Deep clean the kitchen', est_minutes: 90, points: 10 },
  { id: 'c-laundry', title: 'Fold the laundry', est_minutes: 30, points: 10 },
  { id: 'c-bins', title: 'Take out the bins', est_minutes: 10, points: 10 },
];
// Mum holds 120 of the week's 130 minutes; Dad 10; Gran nothing. The engine
// offers the biggest job to the lightest member (Gran) and the next to Dad.
const ASSIGNMENTS = [
  { id: 'a-kitchen', chore_id: 'c-kitchen', member_id: 'mum', status: 'todo', created_at: '2026-10-12T07:00:00.000Z' },
  { id: 'a-laundry', chore_id: 'c-laundry', member_id: 'mum', status: 'in_progress', created_at: '2026-10-12T07:05:00.000Z' },
  { id: 'a-bins', chore_id: 'c-bins', member_id: 'dad', status: 'todo', created_at: '2026-10-12T07:10:00.000Z' },
];
type Assignment = (typeof ASSIGNMENTS)[number];

/** The module with the props the page reads for it, from the database as it is now. */
function page(assignments?: Assignment[]): ReactNode {
  const rows = assignments ?? (db.table('chore_assignments') as unknown as Assignment[]).map((row) => ({
    id: row.id, chore_id: row.chore_id, member_id: row.member_id, status: row.status, created_at: row.created_at,
  }));
  return render(h.hooks, createElement(WorkloadModule, {
    familyId: FAMILY, members: MEMBERS, chores: CHORES, assignments: rows, todos: [], events: [], snapshots: [],
  }));
}

const holder = (assignmentId: string) => db.table('chore_assignments').find((row) => row.id === assignmentId)?.member_id;

/** A rebalance row: the box that holds a sentence and its button. */
type Row = { label: string; reason: string; button: Node };
function rebalanceRows(tree: ReactNode): Row[] {
  return nodes(tree).flatMap((node) => {
    const children = node.props.children;
    if (node.type !== 'div' || !Array.isArray(children)) return [];
    const button = (children as ReactNode[]).find((child): child is Node => isValidElement(child) && child.type === 'button');
    if (!button) return [];
    const [label, reason] = nodes(node).filter((inner) => inner.type === 'p').map((p) => text(p));
    return [{ label, reason, button }];
  });
}
const row = (tree: ReactNode, chore: string): Row => {
  const found = rebalanceRows(tree).filter((r) => r.label.includes(`“${chore}”`));
  expect(found).toHaveLength(1);
  return found[0];
};
const spinning = (button: Node) => nodes(button).some((node) => String(node.props.className ?? '').includes('animate-spin'));
const settled = async () => { for (let i = 0; i < 5; i++) await settle(); };

beforeEach(async () => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.role = 'parent';
  h.gate = null;
  h.offline = false;
  h.routerRefreshes = 0;
  h.escaped = [];
  h.toasts = { success: [], error: [] };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db.seed('family_members', MEMBERS.map((m) => ({ ...m, family_id: FAMILY, is_active: true })));
  db.seed('chores', CHORES.map((c) => ({ ...c, family_id: FAMILY })));
  db.seed('chore_assignments', ASSIGNMENTS.map((a) => ({ ...a, family_id: FAMILY })));
});
afterEach(async () => {
  await settled();
  vi.restoreAllMocks();
});

describe('the Workload Balance page', () => {
  it('names who is carrying the household and lists each member\'s share', async () => {
    const tree = page();
    await settled();
    const screen = text(tree);
    expect(screen).toContain('Workload Balance');
    expect(screen).toContain('Mum is carrying 92.3% of the household load — time to rebalance.');
    expect(screen).toContain('carrying too much');
    expect(screen).toContain('92.3% · 2h chores ·');
    expect(screen).toContain('7.7% · 0.2h chores ·');
    expect(screen).toContain('One-tap rebalance');
    expect(h.toasts.error).toEqual([]);
  });

  it('offers no rebalance row, and so no Move it button, when nobody is overloaded', async () => {
    const even = [
      { ...ASSIGNMENTS[0], chore_id: 'c-laundry' },
      { ...ASSIGNMENTS[1], member_id: 'dad' },
      { ...ASSIGNMENTS[2], chore_id: 'c-laundry', member_id: 'gran' },
    ];
    const tree = page(even);
    await settled();
    expect(text(tree)).toContain('Nicely balanced — everyone is pulling a fair share this week.');
    expect(text(tree)).not.toContain('One-tap rebalance');
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
  });

  it('CONTROL-185E422C3D07 the Move it button on a rebalance row hands that row\'s chore to the member the row names, says so, and the refreshed page shows the new split', async () => {
    let tree = page();
    await settled();

    // Two rows, each with its own chore and its own recipient.
    const offered = rebalanceRows(tree);
    expect(offered.map((r) => r.label)).toEqual([
      'Move “Deep clean the kitchen” → Gran',
      'Move “Fold the laundry” → Dad',
    ]);
    expect(nodes(tree).filter((node) => node.type === 'button')).toEqual(offered.map((r) => r.button));
    expect(offered[0].reason).toBe('Mum holds 92.3% of the load; Gran is at 0% — moving “Deep clean the kitchen” (~90 min) evens it out.');
    const kitchen = row(tree, 'Deep clean the kitchen');
    expect(text(kitchen.button).trim()).toBe('Move it');
    expect(kitchen.button.props.disabled).toBe(false);

    await click(kitchen.button);
    await settled();

    // Saved: the kitchen job is Gran's, and nothing else moved.
    expect(holder('a-kitchen')).toBe('gran');
    expect(holder('a-laundry')).toBe('mum');
    expect(holder('a-bins')).toBe('dad');
    expect(h.toasts).toEqual({ success: ['“Deep clean the kitchen” moved to Gran.'], error: [] });
    expect(h.routerRefreshes).toBe(1);
    expect(h.escaped).toEqual([]);

    // Until the refresh lands the row reads Moved and cannot be tapped twice;
    // the other row is still on offer.
    tree = page(ASSIGNMENTS);
    const moved = row(tree, 'Deep clean the kitchen');
    expect(text(moved.button).trim()).toBe('Moved');
    expect(moved.button.props.disabled).toBe(true);
    const laundry = row(tree, 'Fold the laundry');
    expect(text(laundry.button).trim()).toBe('Move it');
    expect(laundry.button.props.disabled).toBe(false);

    // The refreshed page: Gran now holds the 90 minutes and the headline says so.
    tree = page();
    expect(text(tree)).toContain('Gran is carrying 69.2% of the household load — time to rebalance.');
    expect(text(tree)).toContain('69.2% · 1.5h chores ·');
    expect(text(tree)).not.toContain('Move “Deep clean the kitchen” → Gran');
  });

  it('CONTROL-185E422C3D07 the second row\'s Move it button moves the other chore to the other person', async () => {
    const tree = page();
    await settled();
    await click(row(tree, 'Fold the laundry').button);
    await settled();
    expect(holder('a-laundry')).toBe('dad');
    expect(holder('a-kitchen')).toBe('mum');
    expect(h.toasts).toEqual({ success: ['“Fold the laundry” moved to Dad.'], error: [] });
    expect(h.routerRefreshes).toBe(1);
  });

  it('CONTROL-185E422C3D07 while a move is in flight the tapped button shows a spinner and every Move it button is disabled', async () => {
    let tree = page();
    await settled();
    let release = () => {};
    h.gate = new Promise<void>((resolve) => { release = resolve; });

    await click(row(tree, 'Deep clean the kitchen').button);
    tree = page(ASSIGNMENTS);
    const tapped = row(tree, 'Deep clean the kitchen');
    expect(spinning(tapped.button)).toBe(true);
    expect(tapped.button.props.disabled).toBe(true);
    // A spinner alone is a button with no name: it keeps the one it had.
    expect(tapped.button.props['aria-label']).toBe('Move it');
    expect(tapped.button.props['aria-busy']).toBe(true);
    const other = row(tree, 'Fold the laundry');
    expect(spinning(other.button)).toBe(false);
    expect(other.button.props.disabled).toBe(true);
    expect(holder('a-kitchen')).toBe('mum');
    expect(h.toasts).toEqual({ success: [], error: [] });

    release();
    h.gate = null;
    await settled();
    tree = page(ASSIGNMENTS);
    expect(holder('a-kitchen')).toBe('gran');
    expect(spinning(row(tree, 'Deep clean the kitchen').button)).toBe(false);
    expect(text(row(tree, 'Deep clean the kitchen').button).trim()).toBe('Moved');
    expect(row(tree, 'Fold the laundry').button.props.disabled).toBe(false);
  });

  it('CONTROL-185E422C3D07 a move the server refuses shows its reason, moves nothing and leaves the button ready to try again', async () => {
    let tree = page();
    await settled();
    // Someone finished the job after this page was read: it is no longer open.
    db.table('chore_assignments').find((r) => r.id === 'a-kitchen')!.status = 'done';

    await click(row(tree, 'Deep clean the kitchen').button);
    await settled();

    expect(holder('a-kitchen')).toBe('mum');
    expect(h.toasts).toEqual({ success: [], error: ['That chore is no longer open — refresh and try again.'] });
    expect(h.routerRefreshes).toBe(0);
    tree = page(ASSIGNMENTS);
    const again = row(tree, 'Deep clean the kitchen');
    expect(text(again.button).trim()).toBe('Move it');
    expect(spinning(again.button)).toBe(false);
    expect(again.button.props.disabled).toBe(false);
  });

  it('CONTROL-185E422C3D07 a move whose call never answers says so, stops the spinner and leaves the button ready to try again', async () => {
    let tree = page();
    await settled();
    h.offline = true;

    await click(row(tree, 'Deep clean the kitchen').button);
    await settled();

    expect(h.toasts).toEqual({ success: [], error: ['Could not move that chore. Check your connection and try again.'] });
    // Not thrown past the handler: in React that replaces the page with the route error screen.
    expect(h.escaped).toEqual([]);
    expect(holder('a-kitchen')).toBe('mum');
    expect(h.routerRefreshes).toBe(0);
    tree = page(ASSIGNMENTS);
    const again = row(tree, 'Deep clean the kitchen');
    expect(spinning(again.button)).toBe(false);
    expect(text(again.button).trim()).toBe('Move it');
    expect(again.button.props.disabled).toBe(false);

    // And trying again once the connection is back works.
    h.offline = false;
    await click(again.button);
    await settled();
    expect(holder('a-kitchen')).toBe('gran');
    expect(h.toasts.success).toEqual(['“Deep clean the kitchen” moved to Gran.']);
  });

  it('CONTROL-185E422C3D07 after the refresh a new suggestion for a chore that was already moved once is a fresh Move it button, not a stale Moved badge', async () => {
    let tree = page();
    await settled();
    await click(row(tree, 'Deep clean the kitchen').button);
    await settled();
    expect(holder('a-kitchen')).toBe('gran');

    // Gran is now the heaviest, and the engine offers the same job to Dad.
    tree = page();
    const next = row(tree, 'Deep clean the kitchen');
    expect(next.label).toBe('Move “Deep clean the kitchen” → Dad');
    expect(text(next.button).trim()).toBe('Move it');
    expect(next.button.props.disabled).toBe(false);

    await click(next.button);
    await settled();
    expect(holder('a-kitchen')).toBe('dad');
    expect(h.toasts.success).toEqual(['“Deep clean the kitchen” moved to Gran.', '“Deep clean the kitchen” moved to Dad.']);
  });

  it.each(['child', 'teen', 'guest'])('CONTROL-185E422C3D07 a %s, whom the server would refuse, sees the suggested moves without a Move it button', async (role) => {
    h.role = role;
    const tree = page();
    await settled();
    expect(text(tree)).toContain('Move “Deep clean the kitchen” → Gran');
    expect(text(tree)).toContain('Move “Fold the laundry” → Dad');
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });
});
