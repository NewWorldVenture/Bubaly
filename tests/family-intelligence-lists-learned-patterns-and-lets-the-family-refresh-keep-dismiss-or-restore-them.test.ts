// components/modules/family-signals-module.tsx — the Family Intelligence page
// at /dashboard/family-signals. It lists the patterns Bubaly has learned about
// the family (the hard signals) with their evidence, and has five controls:
// Refresh (recompute), "Got it" (acknowledge) and "Not useful" (dismiss) on
// each active pattern, a toggle that shows the acknowledged / dismissed ones,
// and Restore on each of those.
//
// The REAL FamilySignalsModule, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, the router and
// the toast. The actions are backed by a small family_signals store, and
// `router.refresh()` re-renders the module from that store the way
// app/(app)/dashboard/family-signals/page.tsx partitions it (status 'active'
// → active, anything else → hidden), so every assertion about the screen is
// about what the family would see after the server answered.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
// useTransition with a real pending flag: true from `start` until the work it
// started settles, as React reports it.
const io = vi.hoisted(() => ({
  pending: false,
  refreshSignals: null as unknown as Mock<() => Promise<{ ok: true; data?: { signals: number } } | { ok: false; error: string }>>,
  setStatus: null as unknown as Mock<(id: string, status: string) => Promise<{ ok: true } | { ok: false; error: string }>>,
  routerRefresh: null as unknown as Mock<() => void>,
}));

vi.mock('react', async (original) => {
  const slots = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return {
    ...slots,
    useTransition: () => [io.pending, (run: () => unknown) => {
      io.pending = true;
      void Promise.resolve(run()).finally(() => { io.pending = false; });
    }],
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => io.routerRefresh() }) }));
vi.mock('@/app/(app)/dashboard/family-signals/actions', () => ({
  refreshSignalsAction: () => io.refreshSignals(),
  setSignalStatusAction: (id: string, status: string) => io.setStatus(id, status),
}));

const { FamilySignalsModule } = await import('@/components/modules/family-signals-module');
type SignalView = Parameters<typeof FamilySignalsModule>[0]['active'][number];

// The family's stored signals, as the page reads them (score descending).
let store: SignalView[] = [];
// The props the page last handed the module.
let props: { active: SignalView[]; hidden: SignalView[] } = { active: [], hidden: [] };

const signal = (id: string, kind: string, title: string, score: number, status: string, evidence: Record<string, unknown> = {}): SignalView => ({
  id, kind, title, detail: null, score, evidence, status, lastSeenAt: '2026-12-17T10:00:00.000Z',
});

function seed(rows: SignalView[]) {
  store = rows.map((r) => ({ ...r }));
  pageRead();
}

/** What the server page hands the module: active rows, and the rest. */
function pageRead() {
  const sorted = [...store].sort((a, b) => b.score - a.score);
  props = { active: sorted.filter((r) => r.status === 'active'), hidden: sorted.filter((r) => r.status !== 'active') };
}

function screen(): ReactNode {
  return render(h.hooks, createElement(FamilySignalsModule, props));
}

/** The card (bordered box) of an active pattern, found by its title. */
function card(tree: ReactNode, title: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className).includes('rounded-2xl border border-border bg-surface/40 p-4')
    && text(node).includes(title));
  expect(cards).toHaveLength(1);
  return cards[0];
}

/** The row of a handled (hidden) pattern, found by its title. */
function hiddenRow(tree: ReactNode, title: string): Node {
  const rows = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className).includes('rounded-xl border border-border/60')
    && text(node).includes(title));
  expect(rows).toHaveLength(1);
  return rows[0];
}

const toggleName = /^\d+ acknowledged \/ dismissed$/;

const IGNORED = signal('sig-ignored', 'ignored_reminder', 'Bin night reminder keeps getting ignored', 82, 'active', { count: 4 });
const STRESS = signal('sig-stress', 'stress_window', 'Thursday evenings are packed', 64, 'active', { events: 6, conflicts: 2, overdue: 0 });
const BUDGET = signal('sig-budget', 'budget_drift', 'Groceries went over budget', 71, 'active', { spent: 512.5, limit: 400, recurring: true });
const OLD_ACK = signal('sig-old-ack', 'chore_conflict', 'Dishes keep getting disputed', 55, 'acknowledged', { rejected: 2, members: 3 });
const OLD_DISMISSED = signal('sig-old-dis', 'routine_adherence', 'Morning stretch routine slipping', 40, 'dismissed', { adherencePct: 30, actual: 3, expected: 10 });

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  io.pending = false;
  seed([IGNORED, STRESS, BUDGET, OLD_ACK, OLD_DISMISSED]);
  io.routerRefresh = vi.fn(() => { pageRead(); });
  io.refreshSignals = vi.fn(async () => ({ ok: true as const, data: { signals: 3 } }));
  io.setStatus = vi.fn(async (id: string, status: string) => {
    const row = store.find((r) => r.id === id);
    if (!row) return { ok: false as const, error: 'Could not update that signal.' };
    row.status = status;
    return { ok: true as const };
  });
});

describe('Family Intelligence', () => {
  it('shows each active pattern with its kind, score and evidence, and the at-a-glance stats', () => {
    const tree = screen();
    expect(text(tree)).toContain('Family Intelligence');
    expect(text(card(tree, IGNORED.title))).toContain('Ignored reminder');
    expect(text(card(tree, IGNORED.title))).toContain('82');
    expect(text(card(tree, STRESS.title))).toContain('Stress window');
    const budget = text(card(tree, BUDGET.title));
    expect(budget).toContain('Over budget');
    expect(budget).toContain('$512.50 spent');
    expect(budget).toContain('$400 cap');
    expect(budget).toContain('2 periods');
    // Stats: 3 active, avg (82+64+71)/3 = 72, 2 handled.
    const stats = nodes(tree).filter((node) => node.props.className === 'stat-card').map(text);
    expect(stats).toEqual(['🧠3Active patterns', '🎯72Avg confidence', expect.stringMatching(/^🔁.+Most common$/), '✅2Handled']);
    // Hidden ones stay folded away until asked for.
    expect(text(tree)).not.toContain(OLD_ACK.title);
  });

  it('CONTROL-87BD889BA707 Refresh recomputes the signals, says so, disables while it runs, and re-reads the page', async () => {
    let finish!: (value: { ok: true; data: { signals: number } }) => void;
    io.refreshSignals.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    let tree = screen();
    const refresh = byName(tree, 'Refresh', 'button');
    expect(refresh.props.type).toBe('button');
    expect(refresh.props.disabled).toBe(false);
    // A new pattern lands in the store while the scan runs.
    store.push(signal('sig-new', 'routine_adherence', 'Homework routine is slipping', 90, 'active', { adherencePct: 40, actual: 2, expected: 5 }));

    const clicked = click(refresh);
    tree = screen();
    expect(io.refreshSignals).toHaveBeenCalledTimes(1);
    expect(io.refreshSignals).toHaveBeenCalledWith();
    // While the scan runs, every control that writes is disabled.
    expect(byName(tree, 'Refresh', 'button').props.disabled).toBe(true);
    for (const b of [...allByName(tree, 'Got it', 'button'), ...allByName(tree, 'Not useful', 'button')]) expect(b.props.disabled).toBe(true);
    expect(allByName(tree, 'Got it', 'button')).toHaveLength(3);
    expect(io.routerRefresh).not.toHaveBeenCalled();

    finish({ ok: true, data: { signals: 4 } });
    await clicked;
    await settle();
    expect(h.toasts.error).toEqual([]);
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.success[0]).toContain('4');
    expect(io.routerRefresh).toHaveBeenCalledTimes(1);

    tree = screen();
    expect(byName(tree, 'Refresh', 'button').props.disabled).toBe(false);
    expect(text(card(tree, 'Homework routine is slipping'))).toContain('40% adherence');
    expect(allByName(tree, 'Got it', 'button')).toHaveLength(4);
  });

  it('CONTROL-87BD889BA707 Refresh shows the server error and leaves the page as it was when the scan fails', async () => {
    io.refreshSignals.mockResolvedValueOnce({ ok: false, error: 'Could not refresh signals' });
    const tree = screen();
    await click(byName(tree, 'Refresh', 'button'));
    expect(h.toasts.error).toEqual(['Could not refresh signals']);
    expect(h.toasts.success).toEqual([]);
    expect(io.routerRefresh).not.toHaveBeenCalled();
    expect(byName(screen(), 'Refresh', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-ACC9705A9AAD Got it acknowledges that one pattern, and it moves from the active list to the handled list', async () => {
    let tree = screen();
    const gotIt = byName(card(tree, STRESS.title), 'Got it', 'button');
    expect(gotIt.props.type).toBe('button');
    expect(gotIt.props.disabled).toBe(false);
    await click(gotIt);

    expect(io.setStatus).toHaveBeenCalledTimes(1);
    expect(io.setStatus).toHaveBeenCalledWith('sig-stress', 'acknowledged');
    expect(h.toasts.error).toEqual([]);
    expect(io.routerRefresh).toHaveBeenCalledTimes(1);

    tree = screen();
    expect(allByName(tree, 'Got it', 'button')).toHaveLength(2);
    expect(nodes(tree).filter((n) => n.type === 'div' && String(n.props.className).includes('p-4') && text(n).includes(STRESS.title))).toHaveLength(0);
    const toggle = byName(tree, toggleName, 'button');
    expect(text(toggle)).toBe('3 acknowledged / dismissed');
    await click(toggle);
    tree = screen();
    expect(text(hiddenRow(tree, STRESS.title))).toContain('acknowledged');
  });

  it('CONTROL-ACC9705A9AAD Got it shows the error and keeps the pattern active when the write is refused', async () => {
    io.setStatus.mockResolvedValueOnce({ ok: false, error: 'Could not update that signal.' });
    let tree = screen();
    await click(byName(card(tree, BUDGET.title), 'Got it', 'button'));
    expect(io.setStatus).toHaveBeenCalledWith('sig-budget', 'acknowledged');
    expect(h.toasts.error).toEqual(['Could not update that signal.']);
    expect(io.routerRefresh).not.toHaveBeenCalled();
    tree = screen();
    expect(text(card(tree, BUDGET.title))).toContain('Over budget');
  });

  it('CONTROL-256A2E71EDDA Not useful dismisses that one pattern, and it moves to the handled list marked dismissed', async () => {
    let tree = screen();
    const notUseful = byName(card(tree, IGNORED.title), 'Not useful', 'button');
    expect(notUseful.props.type).toBe('button');
    expect(notUseful.props.disabled).toBe(false);
    await click(notUseful);

    expect(io.setStatus).toHaveBeenCalledTimes(1);
    expect(io.setStatus).toHaveBeenCalledWith('sig-ignored', 'dismissed');
    expect(io.routerRefresh).toHaveBeenCalledTimes(1);

    tree = screen();
    expect(allByName(tree, 'Not useful', 'button')).toHaveLength(2);
    expect(text(tree)).not.toContain('Ignored reminder');
    await click(byName(tree, toggleName, 'button'));
    tree = screen();
    expect(text(hiddenRow(tree, IGNORED.title))).toContain('dismissed');
  });

  it('CONTROL-256A2E71EDDA Not useful shows the error and keeps the pattern when the write fails', async () => {
    io.setStatus.mockResolvedValueOnce({ ok: false, error: 'Network down' });
    const tree = screen();
    await click(byName(card(tree, IGNORED.title), 'Not useful', 'button'));
    expect(h.toasts.error).toEqual(['Network down']);
    expect(io.routerRefresh).not.toHaveBeenCalled();
    expect(text(card(screen(), IGNORED.title))).toContain('Ignored reminder');
  });

  it('CONTROL-3C45171AE018 the handled toggle counts the acknowledged and dismissed patterns and shows, then hides, them', async () => {
    let tree = screen();
    const toggle = byName(tree, toggleName, 'button');
    expect(toggle.props.type).toBe('button');
    expect(text(toggle)).toBe('2 acknowledged / dismissed');
    expect(text(tree)).not.toContain(OLD_ACK.title);
    expect(allByName(tree, 'Restore', 'button')).toHaveLength(0);

    await click(toggle);
    tree = screen();
    expect(text(hiddenRow(tree, OLD_ACK.title))).toContain('acknowledged');
    expect(text(hiddenRow(tree, OLD_DISMISSED.title))).toContain('dismissed');
    expect(allByName(tree, 'Restore', 'button')).toHaveLength(2);

    await click(byName(tree, toggleName, 'button'));
    tree = screen();
    expect(text(tree)).not.toContain(OLD_ACK.title);
    expect(allByName(tree, 'Restore', 'button')).toHaveLength(0);
  });

  it('CONTROL-3C45171AE018 the handled toggle is not shown when nothing has been handled', () => {
    seed([IGNORED]);
    const tree = screen();
    expect(allByName(tree, toggleName, 'button')).toHaveLength(0);
  });

  it('CONTROL-13BBE1B97A2C Restore puts that one handled pattern back among the active ones', async () => {
    let tree = screen();
    await click(byName(tree, toggleName, 'button'));
    tree = screen();
    const restore = byName(hiddenRow(tree, OLD_DISMISSED.title), 'Restore', 'button');
    expect(restore.props.type).toBe('button');
    expect(restore.props.disabled).toBe(false);
    await click(restore);

    expect(io.setStatus).toHaveBeenCalledTimes(1);
    expect(io.setStatus).toHaveBeenCalledWith('sig-old-dis', 'active');
    expect(io.routerRefresh).toHaveBeenCalledTimes(1);

    tree = screen();
    expect(text(card(tree, OLD_DISMISSED.title))).toContain('30% adherence');
    expect(text(card(tree, OLD_DISMISSED.title))).toContain('3/10 done');
    expect(allByName(tree, 'Got it', 'button')).toHaveLength(4);
    expect(text(byName(tree, toggleName, 'button'))).toBe('1 acknowledged / dismissed');
    expect(allByName(tree, 'Restore', 'button')).toHaveLength(1);
    expect(text(hiddenRow(tree, OLD_ACK.title))).toContain('acknowledged');
  });

  it('CONTROL-13BBE1B97A2C Restore shows the error and leaves the pattern handled when the write fails', async () => {
    io.setStatus.mockResolvedValueOnce({ ok: false, error: 'Could not update that signal.' });
    let tree = screen();
    await click(byName(tree, toggleName, 'button'));
    tree = screen();
    await click(byName(hiddenRow(tree, OLD_ACK.title), 'Restore', 'button'));
    expect(io.setStatus).toHaveBeenCalledWith('sig-old-ack', 'active');
    expect(h.toasts.error).toEqual(['Could not update that signal.']);
    expect(io.routerRefresh).not.toHaveBeenCalled();
    tree = screen();
    expect(allByName(tree, 'Restore', 'button')).toHaveLength(2);
  });

  it('shows the empty state when there is no active pattern', () => {
    seed([OLD_ACK]);
    const tree = screen();
    expect(text(tree)).toContain('No patterns to flag yet');
    expect(nodes(tree).filter((node) => node.props.className === 'stat-card')).toHaveLength(0);
    expect(allByName(tree, 'Got it', 'button')).toHaveLength(0);
  });
});
