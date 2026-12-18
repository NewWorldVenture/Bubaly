import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

// The chores board (components/modules/chores-module.tsx), every control on it
// driven the way a parent or a child drives it.
//
// What is real: ChoresModule and every component it defines, its own reads
// (the paged assignment + chore join, and the rewards list), the chores server
// actions behind its buttons — wrapped in spies so the arguments are visible —
// and the services under them, against an in-memory database.
//
// What is a boundary: the session, the router, the wallet and rewards actions
// (their own suites cover them), `window.confirm`, and the keydown target.

type Fetcher = (client: unknown) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const live = vi.hoisted(() => ({
  queries: new Map<string, { fetcher: Fetcher; data: unknown[]; error: string | null; loaded: boolean }>(),
}));
const session = vi.hoisted(() => ({ role: 'parent', memberId: 'member-1' }));
const nav = vi.hoisted(() => ({ pushed: [] as string[] }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => {
  const { clientFor } = await import('./helpers/module-harness');
  return {
    // The real hook's contract for this board: a list that changes only when
    // the board asks for a re-read, read with the board's OWN fetcher.
    useRealtimeQuery: ({ table, deps, fetcher }: { table: string; deps?: unknown[]; fetcher: Fetcher }) => {
      const key = `${table}|${JSON.stringify(deps ?? [])}`;
      let query = live.queries.get(key);
      if (!query) { query = { fetcher, data: [], error: null, loaded: false }; live.queries.set(key, query); }
      query.fetcher = fetcher;
      const entry = query;
      const reread = async () => {
        const { data, error } = await entry.fetcher(clientFor(h));
        entry.loaded = true;
        entry.error = error ? error.message : null;
        if (!error) entry.data = data ?? [];
        return !error;
      };
      return {
        data: entry.data, loading: !entry.loaded, error: entry.error, stale: false, updatedAt: 0,
        refresh: async () => { await reread(); },
        refreshAndConfirm: async () => ((await reread()) ? { ok: true as const } : { ok: false as const, reason: 'error' as const }),
        setData: (update: unknown[] | ((rows: unknown[]) => unknown[])) => {
          entry.data = typeof update === 'function' ? update(entry.data) : update;
        },
      };
    },
  };
});
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The REAL error state, so its "Try again" button is the one that is clicked.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await import('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: (href: string) => { nav.pushed.push(href); }, refresh: () => {} }) }));
vi.mock('@/app/(app)/wallet/actions', () => ({ payChoreRewardAction: vi.fn(async () => ({ ok: false, error: 'not here' })) }));
vi.mock('@/app/(app)/dashboard/rewards/actions', () => ({ requestRedemptionAction: vi.fn() }));
// The chores actions are REAL, behind spies; their session and database are these.
vi.mock('@/app/(app)/dashboard/chores/actions', async (original) => {
  const real = await original<typeof import('@/app/(app)/dashboard/chores/actions')>();
  return {
    ...real,
    createChoreAction: vi.fn(real.createChoreAction),
    deleteChoreAssignmentAction: vi.fn(real.deleteChoreAssignmentAction),
    rejectChoreAssignmentAction: vi.fn(real.rejectChoreAssignmentAction),
    respawnChoreAssignmentAction: vi.fn(real.respawnChoreAssignmentAction),
    setChoreStatusAction: vi.fn(real.setChoreStatusAction),
  };
});
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => h.db, createServiceClient: () => h.db }));
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({
    user: { id: 'user-1', email: null },
    memberships: [],
    active: {
      familyId: h.app.familyId, role: session.role,
      member: { id: session.memberId, family_id: h.app.familyId },
      family: { id: h.app.familyId, name: 'Fixture family', timezone: 'UTC' },
    },
  }),
}));
vi.mock('@/lib/i18n/server', async () => {
  const messages = await import('@/lib/i18n/messages');
  const tr = await import('@/lib/i18n/translate');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => tr.translate(messages.SOURCE_MESSAGES, key, params) };
});

const { ChoresModule } = await import('@/components/modules/chores-module');
const actions = await import('@/app/(app)/dashboard/chores/actions');
const { requestRedemptionAction } = await import('@/app/(app)/dashboard/rewards/actions');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const PARENT = 'member-1';
const BO = 'member-2';
const CY = 'member-3';
let db: ReturnType<typeof createInMemorySupabase>;
let keys: EventTarget;
let confirmAnswer: boolean;
let confirmed: string[];

const MEMBERS = [
  { id: PARENT, display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null },
  { id: BO, display_name: 'Bo', role: 'child', is_active: true, color: null, birthday: null },
  { id: CY, display_name: 'Cy', role: 'child', is_active: true, color: null, birthday: null },
];

function signInAs(member: (typeof MEMBERS)[number]) {
  h.app.selfMember = member;
  (h.app as Record<string, unknown>).role = member.role;
  session.role = member.role;
  session.memberId = member.id;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // A Tuesday, at noon in the family's zone (UTC).
  vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
  resetHookSlots(h.hooks);
  live.queries.clear();
  nav.pushed = [];
  db = createInMemorySupabase({
    defaults: {
      chores: { description: null, points: 10, priority: 'medium', recurrence: 'none', due_at: null, requires_approval: true, icon: null, is_active: true, cash_cents: null, category: null },
      chore_assignments: { status: 'todo', due_at: null, submitted_at: null, approved_at: null, approved_by: null, points_awarded: null, ai_score: null, cash_awarded_cents: null, idempotency_key: null, disputed: false },
      rewards: { description: null, redeemed_at: null },
    },
  });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = MEMBERS.map((m) => ({ ...m }));
  signInAs(MEMBERS[0]);
  db.seed('family_members', MEMBERS.map((m) => ({ id: m.id, family_id: FAMILY, display_name: m.display_name, role: m.role, is_active: true })));
  db.seed('chores', [
    { id: 'chore-bed', family_id: FAMILY, title: 'Make the bed', description: 'Pillows too', points: 10, recurrence: 'daily' },
    { id: 'chore-vac', family_id: FAMILY, title: 'Vacuum the hall', points: 25, recurrence: 'weekly' },
    { id: 'chore-dish', family_id: FAMILY, title: 'Unload the dishwasher', points: 15 },
    { id: 'chore-car', family_id: FAMILY, title: 'Wash the car', points: 40 },
    { id: 'chore-bins', family_id: FAMILY, title: 'Sort the recycling', points: 20 },
    { id: 'chore-leaves', family_id: FAMILY, title: 'Rake the leaves', points: 30 },
  ]);
  db.seed('chore_assignments', [
    { id: 'asg-bed', family_id: FAMILY, chore_id: 'chore-bed', member_id: BO, status: 'todo', created_at: '2026-10-13T06:00:00Z' },
    { id: 'asg-vac', family_id: FAMILY, chore_id: 'chore-vac', member_id: CY, status: 'in_progress', created_at: '2026-10-13T05:00:00Z' },
    { id: 'asg-dish', family_id: FAMILY, chore_id: 'chore-dish', member_id: BO, status: 'submitted', submitted_at: '2026-10-13T09:00:00Z', created_at: '2026-10-13T04:00:00Z' },
    // Finished work: this week (Bo, 40), this month (Cy, 20), and before that (Cy, 30).
    { id: 'asg-car', family_id: FAMILY, chore_id: 'chore-car', member_id: BO, status: 'approved', points_awarded: 40, approved_at: '2026-10-13T08:00:00Z', created_at: '2026-10-12T04:00:00Z' },
    { id: 'asg-bins', family_id: FAMILY, chore_id: 'chore-bins', member_id: CY, status: 'approved', points_awarded: 20, approved_at: '2026-09-25T08:00:00Z', created_at: '2026-09-24T04:00:00Z' },
    { id: 'asg-leaves', family_id: FAMILY, chore_id: 'chore-leaves', member_id: CY, status: 'approved', points_awarded: 30, approved_at: '2026-08-01T08:00:00Z', created_at: '2026-07-31T04:00:00Z' },
  ]);
  for (const spy of Object.values(actions)) vi.mocked(spy).mockClear();
  vi.mocked(requestRedemptionAction).mockReset();
  vi.mocked(requestRedemptionAction).mockResolvedValue({ ok: true, id: 'redemption-1' } as Awaited<ReturnType<typeof requestRedemptionAction>>);
  // The browser pieces the board reaches for: the keydown targets and confirm().
  keys = new EventTarget();
  confirmAnswer = true;
  confirmed = [];
  vi.stubGlobal('document', keys);
  vi.stubGlobal('window', {
    addEventListener: keys.addEventListener.bind(keys),
    removeEventListener: keys.removeEventListener.bind(keys),
    confirm: (message: string) => { confirmed.push(message); return confirmAnswer; },
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

/** Render, run every read the board registered, and render what came back. */
async function show(): Promise<ReactNode> {
  const { clientFor } = await import('./helpers/module-harness');
  for (let pass = 0; pass < 6; pass++) {
    render(h.hooks, createElement(ChoresModule));
    const pending = [...live.queries.values()].filter((q) => !q.loaded);
    if (!pending.length) break;
    for (const query of pending) {
      const { data, error } = await query.fetcher(clientFor(h));
      query.loaded = true;
      query.error = error ? error.message : null;
      query.data = error ? [] : data ?? [];
    }
  }
  return render(h.hooks, createElement(ChoresModule));
}

/** Click, then show the screen as it is afterwards. */
async function press(node: Node): Promise<ReactNode> {
  await click(node);
  return show();
}

/**
 * A closed dialog is unmounted, and the next one opened is a new component with
 * new state. The harness keys hook state by position and keeps it, so a test
 * that opens the Add Chore form a second time starts the page afresh first —
 * what the browser does for the form on its own.
 */
const remount = () => resetHookSlots(h.hooks);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const tabLabel = { mine: 'choresModule.tab.mine', all: 'choresModule.tab.all', completed: 'choresModule.tab.completed', approvals: 'choresModule.tab.approvals', store: 'choresModule.tab.store' } as const;
const tab = (tree: ReactNode, key: keyof typeof tabLabel) => byName(tree, new RegExp(`^${t(tabLabel[key])}\\d*$`), 'button');
const assignment = (id: string) => db.table('chore_assignments').find((row) => row.id === id)!;
const dialog = (tree: ReactNode, title: string) => nodes(tree).find((n) => n.props.role === 'dialog' && n.props['aria-label'] === title);
const className = (node: Node) => String(node.props.className ?? '');

/** The board row of one chore: its title, assignee, due date, reward, status button and menu. */
function row(tree: ReactNode, title: string): Node {
  const found = nodes(tree).find((n) => n.type === 'div' && className(n).startsWith('grid grid-cols-1 items-center') && has(n, title));
  if (!found) throw new Error(`no board row for ${title}`);
  return found;
}
const rowTitles = (tree: ReactNode) => nodes(tree)
  .filter((n) => n.type === 'div' && className(n).startsWith('grid grid-cols-1 items-center'))
  .map((n) => text(nodes(n).find((c) => className(c).startsWith('truncate text-sm font-medium'))));
const statusButton = (tree: ReactNode, title: string) => nodes(row(tree, title)).find((n) => n.type === 'button' && !n.props['aria-label'])!;
const kebab = (tree: ReactNode, title: string) => byName(row(tree, title), t('chores.choreActions'), 'button');
/** The entries of the one open row menu, in order. */
const menuEntries = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'button' && className(n).startsWith('flex w-full items-center gap-2 px-3 py-2 text-left'));
const menuNames = (tree: ReactNode) => menuEntries(tree).map((n) => text(n).trim());
async function openMenu(title: string): Promise<ReactNode> {
  return press(kebab(await show(), title));
}

/** The member filter chips, by member name: "All" is the first, the members follow. */
const memberChip = (tree: ReactNode, name: string) => byName(tree, new RegExp(`^${name}${name}\\d+ pts$`), 'button');
const allChip = (tree: ReactNode) => byName(tree, 'All', 'button');
const chipIsSelected = (node: Node) => className(node).includes('border-brand bg-brand/10');

/** A form control found the way a person finds it: by the label it sits under. */
function field(scope: ReactNode, label: string): Node {
  const wrap = nodes(scope).find((n) => n.type === 'label' && (n.props.children as ReactNode[])[0] === label);
  if (!wrap) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrap).find((n) => n.type === 'input' || n.type === 'select' || n.type === 'textarea');
  if (!control) throw new Error(`the ${label} field has no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select).filter((n) => n.type === 'option').map((n) => n.props.value);

const addChoreHeaderButton = (tree: ReactNode) => byName(nodes(tree).find((n) => n.type === 'header')!, t('chores.addChore'), 'button');
async function openAddChore(): Promise<ReactNode> {
  return press(addChoreHeaderButton(await show()));
}
const sidebar = (tree: ReactNode) => nodes(tree).find((n) => className(n).startsWith('module-sidebar'))!;
const familyPoints = (tree: ReactNode) => text(nodes(sidebar(tree)).find((n) => className(n).startsWith('text-4xl')));

describe('loading the board', () => {
  it('a failed read shows the error with a Try again button that re-reads both lists and brings the board back', async () => {
    h.fault = (table, calls) => (table === 'chore_assignments' && calls.includes('select') ? { message: 'upstream timeout' } : null);
    const failed = await show();

    const alert = nodes(failed).find((n) => className(n).includes('border-danger/30'))!;
    expect(text(alert)).toContain('upstream timeout');
    expect(has(failed, 'Make the bed')).toBe(false);
    const retry = byName(failed, t('states.tryAgain'), 'button');

    h.fault = null;
    db.seed('rewards', [{ id: 'reward-new', family_id: FAMILY, title: 'Movie night', cost_points: 60 }]);
    const back = await press(retry);

    expect(allByName(back, t('states.tryAgain'))).toHaveLength(0);
    expect(rowTitles(back)).toEqual(['Make the bed', 'Vacuum the hall', 'Unload the dishwasher']);
    // The rewards list was re-read by the same button: the reward added meanwhile is priced in the rail.
    expect(has(sidebar(back), 'Movie night')).toBe(true);
  });
});

describe('the header', () => {
  it('Add Chore opens an empty Add Chore form for a parent, and a child is offered no such button', async () => {
    const tree = await show();
    expect(dialog(tree, t('chores.addChore'))).toBeUndefined();

    const open = await press(addChoreHeaderButton(tree));

    const add = dialog(open, t('chores.addChore'))!;
    expect(field(add, t('chores.title')).props.defaultValue).toBe('');
    expect(field(add, t('chores.rewardPoints')).props.defaultValue).toBe('10');

    remount();
    signInAs(MEMBERS[1]);
    const asChild = await show();
    expect(allByName(asChild, t('chores.addChore'))).toHaveLength(0);
    expect(allByName(asChild, t('chores.choreTemplates'))).toHaveLength(0);
  });

  it('Chore Templates opens the templates dialog with its ten starting points', async () => {
    const tree = await show();
    expect(dialog(tree, t('chores.choreTemplates'))).toBeUndefined();

    const open = await press(byName(tree, t('chores.choreTemplates'), 'button'));

    const templates = dialog(open, t('chores.choreTemplates'))!;
    expect(has(templates, t('chores.pickAStartingPointYouCan'))).toBe(true);
    expect(nodes(templates).filter((n) => n.type === 'button')).toHaveLength(10);
  });

  it('Workload Balance is a link to the workload page', async () => {
    const link = byName(await show(), t('chores.workloadBalance'), 'a');
    expect(link.props.href).toBe('/dashboard/workload');
  });
});

describe('the tabs', () => {
  it('each tab shows its own body: mine, all, completed, approvals and the store', async () => {
    db.seed('chore_assignments', [{ id: 'asg-mine', family_id: FAMILY, chore_id: 'chore-leaves', member_id: PARENT, status: 'todo', created_at: '2026-10-13T07:00:00Z' }]);
    const all = await show();
    expect(rowTitles(all)).toEqual(['Make the bed', 'Vacuum the hall', 'Rake the leaves', 'Unload the dishwasher']);
    expect(text(tab(all, 'completed'))).toBe(`${t('choresModule.tab.completed')}3`);
    expect(text(tab(all, 'approvals'))).toBe(`${t('choresModule.tab.approvals')}1`);

    const mine = await press(tab(all, 'mine'));
    expect(rowTitles(mine)).toEqual(['Rake the leaves']);
    expect(className(tab(mine, 'mine'))).toContain('text-fg');
    expect(className(tab(mine, 'all'))).toContain('text-muted');

    const completed = await press(tab(mine, 'completed'));
    expect(rowTitles(completed)).toEqual([]);
    expect(has(completed, 'Wash the car')).toBe(true);
    expect(has(completed, 'Sort the recycling')).toBe(true);
    expect(has(completed, 'Bo · Oct 13')).toBe(true);

    const approvals = await press(tab(completed, 'approvals'));
    expect(allByName(approvals, t('chores.approve'), 'button')).toHaveLength(1);
    expect(has(approvals, `Bo ${t('chores.submitted')}`)).toBe(true);
    // The member filter belongs to the three chore lists only.
    expect(allByName(approvals, 'All', 'button')).toHaveLength(0);

    const store = await press(tab(approvals, 'store'));
    expect(has(store, t('chores.noRewardsYet'))).toBe(true);

    const back = await press(tab(store, 'all'));
    expect(rowTitles(back)).toHaveLength(4);
  });
});

describe('the member filter', () => {
  it('a member chip narrows the board and the completed strip to that member and shows their points', async () => {
    const tree = await show();
    const cy = memberChip(tree, 'Cy');
    expect(text(memberChip(tree, 'Bo'))).toBe('BoBo40 pts');
    expect(chipIsSelected(cy)).toBe(false);

    const filtered = await press(cy);

    expect(rowTitles(filtered)).toEqual(['Vacuum the hall']);
    expect(chipIsSelected(memberChip(filtered, 'Cy'))).toBe(true);
    expect(chipIsSelected(allChip(filtered))).toBe(false);
    expect(has(filtered, 'Wash the car')).toBe(false);
    expect(has(filtered, 'Sort the recycling')).toBe(true);
  });

  it('All clears the member filter and every chore is back', async () => {
    const filtered = await press(memberChip(await show(), 'Cy'));
    expect(rowTitles(filtered)).toEqual(['Vacuum the hall']);

    const cleared = await press(allChip(filtered));

    expect(rowTitles(cleared)).toEqual(['Make the bed', 'Vacuum the hall', 'Unload the dishwasher']);
    expect(chipIsSelected(allChip(cleared))).toBe(true);
    expect(chipIsSelected(memberChip(cleared, 'Cy'))).toBe(false);
  });

  it('a family of ten shows eight chips, "+2 more" shows the rest and "Show less" folds them again', async () => {
    const extra = ['Di', 'Ed', 'Flo', 'Gus', 'Hal', 'Ivy', 'Jo'].map((name, index) => ({ id: `member-${index + 4}`, display_name: name, role: 'child', is_active: true, color: null, birthday: null }));
    h.app.members = [...MEMBERS, ...extra];
    const chips = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'button' && /^(\w+)\1\d+ pts$/.test(text(n)));
    const tree = await show();
    expect(chips(tree)).toHaveLength(8);
    expect(allByName(tree, /^JoJo/, 'button')).toHaveLength(0);

    const expanded = await press(byName(tree, '+2 more', 'button'));
    expect(chips(expanded)).toHaveLength(10);
    expect(allByName(expanded, /^JoJo/, 'button')).toHaveLength(1);

    const folded = await press(byName(expanded, 'Show less', 'button'));
    expect(chips(folded)).toHaveLength(8);
    expect(allByName(folded, '+2 more', 'button')).toHaveLength(1);
  });

  it('Add Child takes a parent to the members settings, and a child has no such chip', async () => {
    await click(byName(await show(), t('chores.addChild'), 'button'));
    expect(nav.pushed).toEqual(['/dashboard/settings#members']);

    remount();
    signInAs(MEMBERS[1]);
    expect(allByName(await show(), t('chores.addChild'))).toHaveLength(0);
  });
});

describe('an empty board', () => {
  beforeEach(() => {
    db.table('chore_assignments').splice(0, 3);
  });

  it('offers Add Chore in the empty state, which opens a blank form even after a template was picked and cancelled', async () => {
    const empty = await show();
    expect(has(empty, t('chores.allCaughtUp'))).toBe(true);
    expect(rowTitles(empty)).toEqual([]);
    // A template was picked, then the form was cancelled.
    const templates = await press(byName(empty, t('chores.choreTemplates'), 'button'));
    const prefilled = await press(byName(templates, /^🧺Laundry/, 'button'));
    expect(field(prefilled, t('chores.title')).props.defaultValue).toBe('Laundry');
    const cancelled = await press(byName(prefilled, t('chores.cancel'), 'button'));
    const emptyStateButton = allByName(cancelled, t('chores.addChore'), 'button')[1];

    const open = await press(emptyStateButton);

    const add = dialog(open, t('chores.addChore'))!;
    expect(field(add, t('chores.title')).props.defaultValue).toBe('');
    expect(field(add, t('chores.repeat')).props.defaultValue).toBe('none');
  });
});

describe('finished chores', () => {
  it('the completed strip lists what is finished, follows the member filter, and its View all opens the Completed tab', async () => {
    const tree = await show();
    const strip = nodes(tree).find((n) => n.type === 'section' && has(n, t('chores.completedChores')))!;
    expect(text(strip)).toContain(`${t('chores.completedChores')}3`);
    expect(has(strip, 'Wash the car')).toBe(true);

    const filtered = await press(memberChip(tree, 'Bo'));
    const boStrip = nodes(filtered).find((n) => n.type === 'section' && has(n, t('chores.completedChores')))!;
    expect(text(boStrip)).toContain(`${t('chores.completedChores')}1`);
    expect(has(boStrip, 'Sort the recycling')).toBe(false);

    const completed = await press(byName(boStrip, t('chores.viewAll'), 'button'));
    expect(className(tab(completed, 'completed'))).toContain('text-fg');
    expect(rowTitles(completed)).toEqual([]);
    expect(has(completed, 'Wash the car')).toBe(true);
  });

  it('View all shows every finished chore where the strip stops at six', async () => {
    db.seed('chore_assignments', Array.from({ length: 5 }, (_, index) => ({
      id: `asg-extra-${index}`, family_id: FAMILY, chore_id: 'chore-bins', member_id: CY, status: 'approved', points_awarded: 20,
      approved_at: `2026-10-0${index + 1}T08:00:00Z`, created_at: `2026-10-0${index + 1}T04:00:00Z`,
    })));
    const card = (n: Node) => className(n).startsWith('flex items-center gap-3 rounded-xl border border-border bg-surface/40 px-3 py-2.5');
    const tree = await show();
    expect(nodes(tree).filter(card)).toHaveLength(6);
    expect(has(tree, 'Rake the leaves')).toBe(false);

    const completed = await press(byName(tree, t('chores.viewAll'), 'button'));

    expect(nodes(completed).filter(card)).toHaveLength(8);
    expect(has(completed, 'Rake the leaves')).toBe(true);
    expect(allByName(completed, t('chores.viewAll'), 'button')).toHaveLength(0);
  });
});

describe('the approvals tab', () => {
  const openApprovals = async () => press(tab(await show(), 'approvals'));

  it('Redo sends the chore back, says so, and takes it out of the queue', async () => {
    const approvals = await openApprovals();

    const after = await press(byName(approvals, t('chores.redo'), 'button'));

    expect(actions.rejectChoreAssignmentAction).toHaveBeenCalledWith('asg-dish');
    expect(assignment('asg-dish').status).toBe('rejected');
    expect(h.toasts.success).toEqual([t('choresModule.sentBackForRedo')]);
    expect(allByName(after, t('chores.redo'), 'button')).toHaveLength(0);
    expect(has(after, t('chores.nothingToReview'))).toBe(true);
    const board = await press(tab(after, 'all'));
    expect(text(statusButton(board, 'Unload the dishwasher')).trim()).toBe(t('choresModule.status.needsRedo'));
  });

  it('Redo is disabled, and Approve shows it is busy, while the decision is on its way; a refusal is shown and nothing moves', async () => {
    const gate = deferred<Awaited<ReturnType<typeof actions.rejectChoreAssignmentAction>>>();
    vi.mocked(actions.rejectChoreAssignmentAction).mockImplementationOnce(() => gate.promise);
    const approvals = await openApprovals();
    const redo = byName(approvals, t('chores.redo'), 'button');
    expect(redo.props.disabled).toBe(false);

    const running = (redo.props.onClick as () => Promise<void>)();
    const during = await show();
    expect(byName(during, t('chores.redo'), 'button').props.disabled).toBe(true);
    expect(byName(during, t('chores.approve'), 'button').props['data-loading']).toBe(true);
    gate.resolve({ ok: false, error: 'The chore was already decided.' });
    await running;
    await settle();

    const after = await show();
    expect(h.toasts.error).toEqual(['The chore was already decided.']);
    expect(h.toasts.success).toEqual([]);
    expect(byName(after, t('chores.redo'), 'button').props.disabled).toBe(false);
    expect(assignment('asg-dish').status).toBe('submitted');
  });

  it('Approve awards the chore its points in the member\'s name, says so, and moves it to Completed', async () => {
    const approvals = await openApprovals();

    const after = await press(byName(approvals, t('chores.approve'), 'button'));

    expect(assignment('asg-dish')).toMatchObject({ status: 'approved', points_awarded: 15, approved_by: PARENT, approved_at: '2026-10-13T12:00:00.000Z' });
    expect(h.toasts.success).toEqual([t('choresModule.approvedPlusPoints', { points: 15 })]);
    // Not a repeating chore: nothing is created to follow it.
    expect(actions.respawnChoreAssignmentAction).not.toHaveBeenCalled();
    expect(has(after, t('chores.nothingToReview'))).toBe(true);
    expect(text(tab(after, 'completed'))).toBe(`${t('choresModule.tab.completed')}4`);
    expect(familyPoints(after)).toBe('55');
  });

  it('Approve on a repeating chore also asks for the next one', async () => {
    assignment('asg-bed').status = 'submitted';
    assignment('asg-bed').submitted_at = '2026-10-13T11:00:00Z';
    const approvals = await openApprovals();
    const bed = nodes(approvals).find((n) => className(n).startsWith('flex items-center gap-3 rounded-xl border border-border bg-surface/40 px-4 py-3') && has(n, 'Make the bed'))!;

    await press(byName(bed, t('chores.approve'), 'button'));

    expect(assignment('asg-bed')).toMatchObject({ status: 'approved', points_awarded: 10 });
    expect(actions.respawnChoreAssignmentAction).toHaveBeenCalledWith('asg-bed');
    expect(h.toasts.success).toEqual([t('choresModule.approvedPlusPoints', { points: 10 })]);
  });

  it('Approve that the database refuses shows the error and leaves the chore waiting', async () => {
    const approvals = await openApprovals();
    h.fault = (table, calls) => (table === 'chore_assignments' && calls.includes('update') ? { message: 'only a parent can approve', code: '42501' } : null);

    const after = await press(byName(approvals, t('chores.approve'), 'button'));

    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);
    expect(assignment('asg-dish')).toMatchObject({ status: 'submitted', points_awarded: null });
    expect(allByName(after, t('chores.approve'), 'button')).toHaveLength(1);
  });

  it('a child sees the queue without Redo or Approve', async () => {
    signInAs(MEMBERS[1]);
    const approvals = await openApprovals();
    expect(has(approvals, 'Unload the dishwasher')).toBe(true);
    expect(allByName(approvals, t('chores.redo'), 'button')).toHaveLength(0);
    expect(allByName(approvals, t('chores.approve'), 'button')).toHaveLength(0);
  });
});

describe('the chore store', () => {
  const openStore = async () => press(tab(await show(), 'store'));
  const rewardCard = (tree: ReactNode, title: string) => nodes(tree).find((n) => className(n).startsWith('flex flex-col rounded-xl border') && has(n, title))!;
  const redeemButton = (tree: ReactNode, title: string) => nodes(rewardCard(tree, title)).find((n) => n.type === 'button')!;

  it('with no rewards, Manage Rewards goes to the rewards page', async () => {
    const store = await openStore();
    const empty = nodes(store).find((n) => className(n) === 'col-span-full')!;

    await click(byName(empty, t('chores.manageRewards'), 'button'));

    expect(nav.pushed).toEqual(['/dashboard/rewards']);
  });

  it('Redeem asks for the reward in the member\'s own name and says what happened; a taken reward cannot be redeemed', async () => {
    db.seed('rewards', [
      { id: 'reward-film', family_id: FAMILY, title: 'Movie night', description: 'Your pick', cost_points: 30 },
      { id: 'reward-taken', family_id: FAMILY, title: 'Ice cream trip', cost_points: 20, redeemed_at: '2026-10-01T00:00:00Z' },
    ]);
    // Bo earned 40 points this week, which is also everything Bo ever earned.
    signInAs(MEMBERS[1]);
    const store = await openStore();
    const redeem = redeemButton(store, 'Movie night');
    expect(text(redeem)).toBe('Redeem');
    expect(redeem.props.disabled).toBe(false);
    expect(has(rewardCard(store, 'Movie night'), 'Your pick')).toBe(true);
    const taken = redeemButton(store, 'Ice cream trip');
    expect(text(taken)).toBe('Redeemed');
    expect(taken.props.disabled).toBe(true);

    await click(redeem);

    expect(requestRedemptionAction).toHaveBeenCalledTimes(1);
    expect(requestRedemptionAction).toHaveBeenCalledWith({ rewardId: 'reward-film', forMemberId: BO });
    expect(h.toasts.success).toEqual(['Redemption requested']);
  });

  it('Redeem is offered from the points the child can spend, whatever period the side rail is showing', async () => {
    db.seed('rewards', [{ id: 'reward-film', family_id: FAMILY, title: 'Movie night', cost_points: 30 }]);
    // Cy earned nothing this week, 20 this month and 50 in all, and has spent none of it.
    signInAs(MEMBERS[2]);
    const store = await openStore();
    expect(byName(store, t('chores.pointsPeriod'), 'select').props.value).toBe('week');
    expect(text(redeemButton(store, 'Movie night'))).toBe('Redeem');
    expect(redeemButton(store, 'Movie night').props.disabled).toBe(false);

    change(byName(store, t('chores.pointsPeriod'), 'select'), 'all');
    const allTime = await show();
    expect(text(redeemButton(allTime, 'Movie night'))).toBe('Redeem');
    expect(redeemButton(allTime, 'Movie night').props.disabled).toBe(false);
  });

  it('points already spent on rewards are not offered again, and a request not yet approved has spent nothing', async () => {
    db.seed('rewards', [{ id: 'reward-film', family_id: FAMILY, title: 'Movie night', cost_points: 30 }]);
    db.seed('reward_redemptions', [
      { id: 'red-1', family_id: FAMILY, member_id: CY, reward_id: 'reward-old', reward_title: 'Sweets', cost_points: 15, status: 'approved' },
      { id: 'red-2', family_id: FAMILY, member_id: CY, reward_id: 'reward-old', reward_title: 'Sweets', cost_points: 10, status: 'fulfilled' },
      { id: 'red-3', family_id: FAMILY, member_id: CY, reward_id: 'reward-old', reward_title: 'Sweets', cost_points: 40, status: 'requested' },
      { id: 'red-4', family_id: FAMILY, member_id: CY, reward_id: 'reward-old', reward_title: 'Sweets', cost_points: 40, status: 'rejected' },
      // Somebody else's spending is theirs.
      { id: 'red-5', family_id: FAMILY, member_id: BO, reward_id: 'reward-old', reward_title: 'Sweets', cost_points: 40, status: 'approved' },
    ]);
    // Cy: 50 earned in all, 25 spent, 25 left — 5 short of the 30-point reward.
    signInAs(MEMBERS[2]);
    const store = await openStore();
    expect(text(redeemButton(store, 'Movie night'))).toBe('Need 5 more');
    expect(redeemButton(store, 'Movie night').props.disabled).toBe(true);

    // The all-time earned total alone (50) would have offered it.
    change(byName(store, t('chores.pointsPeriod'), 'select'), 'all');
    const allTime = await show();
    expect(text(redeemButton(allTime, 'Movie night'))).toBe('Need 5 more');
    expect(redeemButton(allTime, 'Movie night').props.disabled).toBe(true);
  });

  it('Redeem by a parent is taken at once, shows it is busy meanwhile, and a refusal is shown as the error', async () => {
    db.seed('rewards', [{ id: 'reward-film', family_id: FAMILY, title: 'Movie night', cost_points: 30 }]);
    const gate = deferred<Awaited<ReturnType<typeof requestRedemptionAction>>>();
    vi.mocked(requestRedemptionAction).mockImplementationOnce(() => gate.promise);
    const store = await openStore();

    const running = (redeemButton(store, 'Movie night').props.onClick as () => Promise<void>)();
    const during = await show();
    expect(redeemButton(during, 'Movie night').props.disabled).toBe(true);
    expect(redeemButton(during, 'Movie night').props['data-loading']).toBe(true);
    gate.resolve({ ok: true, id: 'redemption-9' } as Awaited<ReturnType<typeof requestRedemptionAction>>);
    await running;
    expect(requestRedemptionAction).toHaveBeenCalledWith({ rewardId: 'reward-film', forMemberId: PARENT });
    expect(h.toasts.success).toEqual(['Reward redeemed!']);

    vi.mocked(requestRedemptionAction).mockResolvedValueOnce({ ok: false, error: 'Not enough points for this reward.' });
    const again = await show();
    expect(redeemButton(again, 'Movie night').props.disabled).toBe(false);
    await click(redeemButton(again, 'Movie night'));
    expect(h.toasts.error).toEqual(['Not enough points for this reward.']);
    expect(h.toasts.success).toHaveLength(1);
  });
});

describe('the side rail', () => {
  it('the points period select is named, starts on this week, and re-totals the family and each member for the month and for all time', async () => {
    const tree = await show();
    const period = byName(tree, t('chores.pointsPeriod'), 'select');
    expect(period.props.value).toBe('week');
    expect(optionValues(period)).toEqual(['week', 'month', 'all']);
    expect(familyPoints(tree)).toBe('40');
    expect(text(memberChip(tree, 'Cy'))).toBe('CyCy0 pts');

    change(period, 'month');
    const month = await show();
    expect(byName(month, t('chores.pointsPeriod'), 'select').props.value).toBe('month');
    expect(familyPoints(month)).toBe('60');
    expect(text(memberChip(month, 'Cy'))).toBe('CyCy20 pts');

    change(byName(month, t('chores.pointsPeriod'), 'select'), 'all');
    const allTime = await show();
    expect(familyPoints(allTime)).toBe('90');
    expect(text(memberChip(allTime, 'Cy'))).toBe('CyCy50 pts');
  });

  it('Manage Rewards in the rewards progress card goes to the rewards page', async () => {
    db.seed('rewards', [{ id: 'reward-film', family_id: FAMILY, title: 'Movie night', cost_points: 100 }]);
    const rail = sidebar(await show());
    expect(has(rail, `${t('chores.nextReward')}Movie night`)).toBe(true);

    await click(byName(rail, t('chores.manageRewards'), 'button'));

    expect(nav.pushed).toEqual(['/dashboard/rewards']);
  });

  it('with no reward to aim for, the "add a reward" prompt goes to the rewards page', async () => {
    const rail = sidebar(await show());

    await click(byName(rail, t('chores.addARewardToGiveChores'), 'button'));

    expect(nav.pushed).toEqual(['/dashboard/rewards']);
  });

  it('View All Approvals opens the Approvals tab', async () => {
    const tree = await show();
    expect(allByName(tree, t('chores.redo'), 'button')).toHaveLength(0);

    const approvals = await press(byName(sidebar(tree), t('chores.viewAllApprovals'), 'button'));

    expect(className(tab(approvals, 'approvals'))).toContain('text-fg');
    expect(allByName(approvals, t('chores.redo'), 'button')).toHaveLength(1);
    expect(rowTitles(approvals)).toEqual([]);
  });
});

describe('a chore row', () => {
  it('the status button starts a to-do chore, then submits it, and stops being a button once it waits for a parent', async () => {
    const tree = await show();
    const todo = statusButton(tree, 'Make the bed');
    expect(text(todo).trim()).toBe(t('choresModule.status.todo'));
    expect(todo.props.disabled).toBe(false);

    const started = await press(todo);
    expect(actions.setChoreStatusAction).toHaveBeenLastCalledWith('asg-bed', 'in_progress');
    expect(h.toasts.success).toEqual(['Marked in progress']);
    expect(text(statusButton(started, 'Make the bed')).trim()).toBe(t('choresModule.status.inProgress'));

    const submitted = await press(statusButton(started, 'Make the bed'));
    expect(actions.setChoreStatusAction).toHaveBeenLastCalledWith('asg-bed', 'submitted');
    expect(h.toasts.success).toEqual(['Marked in progress', 'Submitted for approval!']);
    const waiting = statusButton(submitted, 'Make the bed');
    expect(text(waiting).trim()).toBe(t('choresModule.status.submitted'));
    expect(waiting.props.disabled).toBe(true);
    expect(text(tab(submitted, 'approvals'))).toBe(`${t('choresModule.tab.approvals')}2`);

    await click(waiting);
    expect(actions.setChoreStatusAction).toHaveBeenCalledTimes(2);
  });

  it('the status button locks every row while one change is on its way, and shows a refusal without moving the chore', async () => {
    const gate = deferred<Awaited<ReturnType<typeof actions.setChoreStatusAction>>>();
    vi.mocked(actions.setChoreStatusAction).mockImplementationOnce(() => gate.promise);
    const tree = await show();

    const running = (statusButton(tree, 'Make the bed').props.onClick as () => Promise<void>)();
    const during = await show();
    expect(statusButton(during, 'Make the bed').props.disabled).toBe(true);
    expect(className(statusButton(during, 'Make the bed'))).toContain('animate-pulse');
    expect(statusButton(during, 'Vacuum the hall').props.disabled).toBe(true);
    gate.resolve({ ok: false, error: 'Could not update that chore.' });
    await running;
    await settle();

    const after = await show();
    expect(h.toasts.error).toEqual(['Could not update that chore.']);
    expect(h.toasts.success).toEqual([]);
    expect(text(statusButton(after, 'Make the bed')).trim()).toBe(t('choresModule.status.todo'));
    expect(statusButton(after, 'Make the bed').props.disabled).toBe(false);
    expect(assignment('asg-bed').status).toBe('todo');
  });

  it('the Chore actions button opens that row\'s menu and closes it again', async () => {
    const tree = await show();
    expect(menuEntries(tree)).toHaveLength(0);
    expect(kebab(tree, 'Make the bed').props['aria-label']).toBe(t('chores.choreActions'));

    const open = await press(kebab(tree, 'Make the bed'));
    expect(menuNames(open)).toEqual([t('chores.startInProgress'), t('chores.submitForApproval'), t('chores.delete')]);
    // The menu belongs to the row it was opened from.
    expect(menuEntries(row(open, 'Vacuum the hall'))).toHaveLength(0);

    const other = await press(kebab(open, 'Vacuum the hall'));
    expect(menuNames(other)).toEqual([t('chores.submitForApproval'), t('chores.delete')]);
    expect(menuEntries(row(other, 'Make the bed'))).toHaveLength(0);

    const closed = await press(kebab(other, 'Vacuum the hall'));
    expect(menuEntries(closed)).toHaveLength(0);
  });

  it('an open menu is dismissed by a click outside it and by Escape', async () => {
    const open = await openMenu('Make the bed');
    const scrim = nodes(open).find((n) => n.props['aria-hidden'] === 'true' && className(n).startsWith('fixed inset-0'))!;

    const dismissed = await press(scrim);
    expect(menuEntries(dismissed)).toHaveLength(0);

    const reopened = await openMenu('Make the bed');
    expect(menuEntries(reopened)).toHaveLength(3);
    keys.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    expect(menuEntries(await show())).toHaveLength(0);
  });

  it('a menu entry is a button named by its words; a child gets the two a member may use and no Delete', async () => {
    const parentMenu = await openMenu('Make the bed');
    expect(menuEntries(parentMenu).map((n) => n.type)).toEqual(['button', 'button', 'button']);
    expect(className(byName(parentMenu, t('chores.delete'), 'button'))).toContain('text-rose-400');
    expect(className(byName(parentMenu, t('chores.submitForApproval'), 'button'))).toContain('text-fg');

    remount();
    signInAs(MEMBERS[1]);
    const childMenu = await openMenu('Make the bed');
    expect(menuNames(childMenu)).toEqual([t('chores.startInProgress'), t('chores.submitForApproval')]);

    const after = await press(byName(childMenu, t('chores.startInProgress'), 'button'));
    expect(menuEntries(after)).toHaveLength(0);
    expect(actions.setChoreStatusAction).toHaveBeenCalledWith('asg-bed', 'in_progress');
  });

  it('Start (In Progress) in the menu starts the chore and closes the menu', async () => {
    const menu = await openMenu('Make the bed');

    const after = await press(byName(menu, t('chores.startInProgress'), 'button'));

    expect(actions.setChoreStatusAction).toHaveBeenCalledWith('asg-bed', 'in_progress');
    expect(assignment('asg-bed').status).toBe('in_progress');
    expect(h.toasts.success).toEqual(['Marked in progress']);
    expect(text(statusButton(after, 'Make the bed')).trim()).toBe(t('choresModule.status.inProgress'));
    expect(menuEntries(after)).toHaveLength(0);
    // A started chore is no longer offered a start.
    expect(menuNames(await openMenu('Make the bed'))).toEqual([t('chores.submitForApproval'), t('chores.delete')]);
  });

  it('Submit for approval in the menu puts the chore in the approvals queue, or finishes it when no approval is needed', async () => {
    const menu = await openMenu('Vacuum the hall');

    const after = await press(byName(menu, t('chores.submitForApproval'), 'button'));

    expect(actions.setChoreStatusAction).toHaveBeenLastCalledWith('asg-vac', 'submitted');
    expect(h.toasts.success).toEqual(['Submitted for approval!']);
    expect(text(statusButton(after, 'Vacuum the hall')).trim()).toBe(t('choresModule.status.submitted'));
    expect(text(tab(after, 'approvals'))).toBe(`${t('choresModule.tab.approvals')}2`);
    // A submitted chore offers a parent its decision instead.
    expect(menuNames(await openMenu('Vacuum the hall'))).toEqual([t('chores.approve'), t('chores.delete')]);

    db.table('chores').find((c) => c.id === 'chore-bed')!.requires_approval = false;
    const second = await press(kebab(await show(), 'Vacuum the hall'));
    const bedMenu = await press(kebab(second, 'Make the bed'));
    const finished = await press(byName(bedMenu, t('chores.submitForApproval'), 'button'));
    expect(actions.setChoreStatusAction).toHaveBeenLastCalledWith('asg-bed', 'submitted');
    expect(h.toasts.success).toEqual(['Submitted for approval!', 'Done — no approval needed!']);
    expect(assignment('asg-bed').status).toBe('done');
    expect(text(tab(finished, 'approvals'))).toBe(`${t('choresModule.tab.approvals')}2`);
    expect(text(tab(finished, 'completed'))).toBe(`${t('choresModule.tab.completed')}4`);
  });

  it('Approve in the menu of a submitted chore awards its points and takes the row off the board', async () => {
    const menu = await openMenu('Unload the dishwasher');
    expect(menuNames(menu)).toEqual([t('chores.approve'), t('chores.delete')]);

    const after = await press(byName(menu, t('chores.approve'), 'button'));

    expect(assignment('asg-dish')).toMatchObject({ status: 'approved', points_awarded: 15, approved_by: PARENT });
    expect(h.toasts.success).toEqual([t('choresModule.approvedPlusPoints', { points: 15 })]);
    expect(rowTitles(after)).toEqual(['Make the bed', 'Vacuum the hall']);
    expect(menuEntries(after)).toHaveLength(0);
    expect(familyPoints(after)).toBe('55');
  });

  it('Delete in the menu asks by the chore\'s name, removes the chore and says so; declining removes nothing', async () => {
    confirmAnswer = false;
    const declined = await press(byName(await openMenu('Vacuum the hall'), t('chores.delete'), 'button'));
    expect(confirmed).toEqual([t('confirmPrompt.deleteNamed', { name: 'Vacuum the hall' })]);
    expect(actions.deleteChoreAssignmentAction).not.toHaveBeenCalled();
    expect(rowTitles(declined)).toContain('Vacuum the hall');
    expect(menuEntries(declined)).toHaveLength(0);

    confirmAnswer = true;
    const removed = await press(byName(await openMenu('Vacuum the hall'), t('chores.delete'), 'button'));
    expect(actions.deleteChoreAssignmentAction).toHaveBeenCalledWith('asg-vac');
    expect(db.table('chore_assignments').some((a) => a.id === 'asg-vac')).toBe(false);
    expect(h.toasts.success).toEqual([t('choresModule.choreRemoved')]);
    expect(rowTitles(removed)).toEqual(['Make the bed', 'Unload the dishwasher']);
  });

  it('Delete that the server refuses shows the error and keeps the chore on the board', async () => {
    vi.mocked(actions.deleteChoreAssignmentAction).mockResolvedValueOnce({ ok: false, error: 'Could not remove that chore.' });

    const after = await press(byName(await openMenu('Make the bed'), t('chores.delete'), 'button'));

    expect(h.toasts.error).toEqual(['Could not remove that chore.']);
    expect(h.toasts.success).toEqual([]);
    expect(rowTitles(after)).toContain('Make the bed');
  });
});

describe('the templates dialog', () => {
  const openTemplates = async () => press(byName(await show(), t('chores.choreTemplates'), 'button'));

  it('closes through its own close, and nothing else opens', async () => {
    const open = await openTemplates();
    const templates = dialog(open, t('chores.choreTemplates'))!;

    (templates.props.onClose as () => void)();
    const closed = await show();

    expect(dialog(closed, t('chores.choreTemplates'))).toBeUndefined();
    expect(dialog(closed, t('chores.addChore'))).toBeUndefined();
  });

  it('a picked template replaces the templates dialog with an Add Chore form that carries it', async () => {
    const open = await openTemplates();

    const picked = await press(byName(open, /^🧹Vacuum Living Room/, 'button'));

    expect(dialog(picked, t('chores.choreTemplates'))).toBeUndefined();
    const add = dialog(picked, t('chores.addChore'))!;
    expect(field(add, t('chores.title')).props.defaultValue).toBe('Vacuum Living Room');
    expect(field(add, t('chores.description')).props.defaultValue).toBe('Vacuum floors and rug');
    expect(field(add, t('chores.rewardPoints')).props.defaultValue).toBe('25');
    expect(field(add, t('chores.repeat')).props.defaultValue).toBe('weekly');
  });

  it('each template button shows its title, description and points, and the one picked is the chore that gets saved', async () => {
    const open = await openTemplates();
    const templates = dialog(open, t('chores.choreTemplates'))!;
    expect(nodes(templates).filter((n) => n.type === 'button').map((n) => text(n))).toEqual([
      '🛏️Make BedMake your bed and tidy up10 pts', '🍽️Clean DishesLoad or unload the dishwasher15 pts',
      '🗑️Take Out TrashTake the trash to the curb10 pts', '📖Homework TimeComplete 30 min of homework20 pts',
      '🐾Feed the PetGive food and fresh water10 pts', '🧹Vacuum Living RoomVacuum floors and rug25 pts',
      '🍴Set the TableSet the table for dinner15 pts', '🧺LaundryWash, dry, and fold clothes30 pts',
      '🪴Water PlantsWater all indoor plants10 pts', '🚿Clean BathroomWipe surfaces and mirror20 pts',
    ]);

    const picked = await press(byName(templates, /^🧺Laundry/, 'button'));
    await submit(form(picked), { member_id: CY });
    const after = await show();

    expect(actions.createChoreAction).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Laundry', description: 'Wash, dry, and fold clothes', points: 30, recurrence: 'weekly', icon: '🧺', assigneeId: CY,
    }));
    const saved = row(after, 'Laundry');
    expect(text(saved)).toContain('🧺');
    expect(text(saved)).toContain('30 pts');
    const weekly = nodes(after).find((n) => n.type === 'section' && has(n, t('chores.weeklyChores')))!;
    expect(has(weekly, 'Laundry')).toBe(true);
  });
});

describe('the Add Chore form', () => {
  const created = () => vi.mocked(actions.createChoreAction).mock.calls.map(([input]) => input);
  const savedChore = (title: string) => db.table('chores').find((c) => c.title === title)!;

  it('the dialog closes through its own close, and a saved chore is read back onto the board', async () => {
    const open = await openAddChore();
    const add = dialog(open, t('chores.addChore'))!;
    (add.props.onClose as () => void)();
    const closed = await show();
    expect(dialog(closed, t('chores.addChore'))).toBeUndefined();
    expect(actions.createChoreAction).not.toHaveBeenCalled();

    remount();
    const reopened = await openAddChore();
    await submit(form(reopened), { title: 'Walk the dog', member_id: BO });
    const after = await show();

    expect(dialog(after, t('chores.addChore'))).toBeUndefined();
    expect(h.toasts.error).toEqual([]);
    expect(rowTitles(after)).toContain('Walk the dog');
    const other = nodes(after).find((n) => n.type === 'section' && has(n, t('chores.otherChores')))!;
    expect(text(other)).toContain(`${t('chores.otherChores')}2`);
  });

  it('the form refuses a missing title, a missing member and a reward out of range, each with its reason, and saves nothing', async () => {
    const open = await openAddChore();
    const add = form(open);

    await submit(add, { title: '   ', member_id: BO });
    await submit(add, { title: 'x'.repeat(161), member_id: BO });
    await submit(add, { title: 'Walk the dog' });
    await submit(add, { title: 'Walk the dog', member_id: BO, points: '1001' });
    await submit(add, { title: 'Walk the dog', member_id: BO, points: '-1' });

    expect(h.toasts.error).toEqual([
      t('choresModule.addAChoreTitle'), t('validation.titleTooLong', { max: 160 }), t('choresModule.pickWhoThisChoreIs'),
      t('choresModule.rewardMustBeBetween0'), t('choresModule.rewardMustBeBetween0'),
    ]);
    expect(actions.createChoreAction).not.toHaveBeenCalled();
    expect(db.table('chores')).toHaveLength(6);
    expect(dialog(await show(), t('chores.addChore'))).toBeDefined();
  });

  it('a save the server refuses shows its error and keeps the form open for another try', async () => {
    vi.mocked(actions.createChoreAction).mockResolvedValueOnce({ ok: false, error: 'Could not add that chore.' });
    const open = await openAddChore();

    await submit(form(open), { title: 'Walk the dog', member_id: BO });
    const after = await show();

    expect(h.toasts.error).toEqual(['Could not add that chore.']);
    expect(dialog(after, t('chores.addChore'))).toBeDefined();
    expect(rowTitles(after)).not.toContain('Walk the dog');
    expect(nodes(form(after)).find((n) => n.props.type === 'submit')!.props.disabled).toBe(false);
  });

  it('the hidden icon field is empty for a chore typed from scratch and carries a template\'s emoji into the saved chore', async () => {
    const scratch = await openAddChore();
    const icon = nodes(form(scratch)).find((n) => n.type === 'input' && n.props.type === 'hidden')!;
    expect(icon.props.name).toBe('icon');
    expect(icon.props.defaultValue).toBe('');
    await submit(form(scratch), { title: 'Polish the silver', member_id: BO });
    expect(created()[0].icon).toBeNull();

    remount();
    const templates = await press(byName(await show(), t('chores.choreTemplates'), 'button'));
    const picked = await press(byName(templates, /^🪴Water Plants/, 'button'));
    const carried = nodes(form(picked)).find((n) => n.type === 'input' && n.props.type === 'hidden')!;
    expect(carried.props.name).toBe('icon');
    expect(carried.props.defaultValue).toBe('🪴');
    await submit(form(picked), { member_id: BO });
    const after = await show();

    expect(created()[1].icon).toBe('🪴');
    expect(savedChore('Water Plants').icon).toBe('🪴');
    expect(text(row(after, 'Water Plants'))).toContain('🪴');
  });

  it('the Title field names the chore on the board', async () => {
    const open = await openAddChore();
    const title = field(form(open), t('chores.title'));
    expect(title.type).toBe('input');
    expect(title.props.name).toBe('title');
    expect(title.props.placeholder).toBe(t('chores.makeTheBed'));

    await submit(form(open), { title: '  Feed the hamster  ', member_id: BO });
    const after = await show();

    expect(created()[0].title).toBe('Feed the hamster');
    expect(rowTitles(after)).toContain('Feed the hamster');
  });

  it('the Description field is shown under the chore\'s title', async () => {
    const open = await openAddChore();
    const description = field(form(open), t('chores.description'));
    expect(description.type).toBe('textarea');
    expect(description.props.name).toBe('description');
    expect(description.props.defaultValue).toBe('');

    await submit(form(open), { title: 'Feed the hamster', member_id: BO, description: 'Two scoops, fresh water' });
    const after = await show();

    expect(created()[0].description).toBe('Two scoops, fresh water');
    expect(has(row(after, 'Feed the hamster'), 'Two scoops, fresh water')).toBe(true);
  });

  it('the Assign to select offers every member and puts the chore on the one picked', async () => {
    const open = await openAddChore();
    const member = field(form(open), t('chores.assignTo'));
    expect(member.type).toBe('select');
    expect(member.props.name).toBe('member_id');
    expect(optionValues(member)).toEqual(['', PARENT, BO, CY]);
    expect(text(member)).toBe(`${t('chores.pickMember')}AdaBoCy`);

    await submit(form(open), { title: 'Feed the hamster', member_id: CY });
    const after = await show();

    expect(created()[0].assigneeId).toBe(CY);
    expect(db.table('chore_assignments').find((a) => a.chore_id === savedChore('Feed the hamster').id)!.member_id).toBe(CY);
    expect(text(row(after, 'Feed the hamster'))).toContain('CyCy');
    expect(rowTitles(await press(memberChip(after, 'Bo')))).not.toContain('Feed the hamster');
  });

  it('the Priority select starts on medium and saves the priority picked', async () => {
    const open = await openAddChore();
    const priority = field(form(open), t('chores.priority'));
    expect(priority.type).toBe('select');
    expect(priority.props.name).toBe('priority');
    expect(priority.props.defaultValue).toBe('medium');
    expect(optionValues(priority)).toEqual(['low', 'medium', 'high']);

    await submit(form(open), { title: 'Feed the hamster', member_id: BO, priority: 'high' });

    expect(created()[0].priority).toBe('high');
    expect(savedChore('Feed the hamster').priority).toBe('high');
  });

  it('the Reward (points) field starts at 10, allows 0 to 1000, and is the reward the row shows', async () => {
    const open = await openAddChore();
    const points = field(form(open), t('chores.rewardPoints'));
    expect(points.props).toMatchObject({ name: 'points', type: 'number', defaultValue: '10', min: '0', max: '1000' });

    await submit(form(open), { title: 'Feed the hamster', member_id: BO, points: '35' });
    const after = await show();

    expect(created()[0].points).toBe(35);
    expect(text(row(after, 'Feed the hamster'))).toContain('35 pts');
  });

  it('the Due date field is a date, and the day picked is the day the row shows', async () => {
    const open = await openAddChore();
    const due = field(form(open), t('chores.dueDate'));
    expect(due.props).toMatchObject({ name: 'due_at', type: 'date' });

    await submit(form(open), { title: 'Feed the hamster', member_id: BO, due_at: '2026-10-20' });
    const after = await show();

    expect(created()[0].dueAt).toBe('2026-10-20');
    expect(text(row(after, 'Feed the hamster'))).toContain('Tue, Oct 20');
    expect(text(row(after, 'Make the bed'))).toContain(t('todos.noDueDate'));
  });

  it('the Repeat select starts on no repeat and files the chore under the cadence picked', async () => {
    const open = await openAddChore();
    const repeat = field(form(open), t('chores.repeat'));
    expect(repeat.type).toBe('select');
    expect(repeat.props.name).toBe('recurrence');
    expect(repeat.props.defaultValue).toBe('none');
    expect(optionValues(repeat)).toEqual(['none', 'daily', 'weekly', 'monthly', 'yearly']);

    await submit(form(open), { title: 'Feed the hamster', member_id: BO, recurrence: 'daily' });
    const after = await show();

    expect(created()[0].recurrence).toBe('daily');
    const daily = nodes(after).find((n) => n.type === 'section' && has(n, t('chores.dailyChores')))!;
    expect(text(daily)).toContain(`${t('chores.dailyChores')}2`);
    expect(has(daily, 'Feed the hamster')).toBe(true);
  });

  it('Cancel closes the form without saving anything', async () => {
    const open = await openAddChore();
    const cancel = byName(form(open), t('chores.cancel'), 'button');
    expect(cancel.props.type).toBe('button');

    const after = await press(cancel);

    expect(dialog(after, t('chores.addChore'))).toBeUndefined();
    expect(actions.createChoreAction).not.toHaveBeenCalled();
    expect(db.table('chores')).toHaveLength(6);
  });

  it('the Add Chore button is the form\'s submit, reads "Saving…" and is busy while the save runs, and a second press adds nothing', async () => {
    const gate = deferred<void>();
    const real = vi.mocked(actions.createChoreAction).getMockImplementation()!;
    vi.mocked(actions.createChoreAction).mockImplementationOnce(async (input) => { await gate.promise; return real(input); });
    const open = await openAddChore();
    const add = form(open);
    const save = nodes(add).filter((n) => n.type === 'button').find((n) => n.props.type === 'submit')!;
    expect(text(save)).toBe('Add Chore');
    expect(save.props.disabled).toBe(false);
    expect(nodes(add).filter((n) => n.props.type === 'submit')).toHaveLength(1);

    const running = submit(add, { title: 'Feed the hamster', member_id: BO });
    await settle();
    const during = await show();
    const saving = nodes(form(during)).find((n) => n.props.type === 'submit')!;
    expect(text(saving)).toBe('Saving…');
    expect(saving.props['data-loading']).toBe(true);
    expect(saving.props.disabled).toBe(true);
    await submit(form(during), { title: 'Feed the hamster', member_id: BO });
    expect(actions.createChoreAction).toHaveBeenCalledTimes(1);
    gate.resolve();
    await running;
    await settle();

    const after = await show();
    expect(dialog(after, t('chores.addChore'))).toBeUndefined();
    expect(rowTitles(after).filter((title) => title === 'Feed the hamster')).toHaveLength(1);
  });
});
