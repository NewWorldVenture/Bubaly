// components/concierge/autopilot-panel.tsx — the Autopilot panel on the
// Concierge page. A header button opens it; inside, the trust dial (Auto-pilot /
// Ask first / Off) sets how an accepted plan runs, and the queue of runs waiting
// for approval offers "Do it" and "Dismiss" per run. A failed read says so, with
// a "Try again" that re-reads. Writes go through the manager-gated server
// actions; a non-manager sees the dial disabled and no queue buttons.
//
// The REAL AutopilotPanel, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// Supabase client, app context, toast, the locale provider and the three
// concierge server actions.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const session = vi.hoisted(() => ({ role: 'parent' as string }));
const actions = vi.hoisted(() => ({
  setConciergeAutopilotAction: vi.fn(),
  executeQueuedRunAction: vi.fn(),
  dismissQueuedRunAction: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', () => ({ useApp: () => ({ ...h.app, role: session.role }) }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/dashboard/concierge/actions', () => actions);

const { AutopilotPanel } = await import('@/components/concierge/autopilot-panel');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const NOW = '2026-10-10T15:00:00Z';
const IN_WEEK = '2026-10-08T09:00:00Z';

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

const run = (id: string, status: string, summary: string | null, extra: Record<string, unknown> = {}) => ({
  id, family_id: h.app.familyId, status, trigger_type: 'plan_accepted', summary,
  state: status === 'executed' ? 'completed' : 'pending',
  created_at: IN_WEEK, completed_at: status === 'executed' ? IN_WEEK : null, metadata: {}, ...extra,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  session.role = 'parent';
  for (const fn of Object.values(actions)) fn.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db.seed('trust_policies', [{
    id: 'policy-1', family_id: h.app.familyId, name: 'Concierge autopilot', is_system: true, enabled: true, effect: 'require_approval',
  }]);
  db.seed('family_automation_runs', [
    run('run-a', 'pending', 'Waiting for approval: Book the dentist'),
    run('run-b', 'pending', 'Waiting for approval: Order the groceries'),
    run('run-c', 'executed', 'Put swim practice on the calendar'),
  ]);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const draw = () => render(h.hooks, createElement(AutopilotPanel, {}));

/** Mount, let the panel's own read land, and return the drawn tree. */
async function mounted(): Promise<ReactNode> {
  expect(draw()).toBeNull();
  await settle();
  await settle();
  const tree = draw();
  expect(tree).not.toBeNull();
  return tree;
}

const header = (tree: ReactNode): Node => nodes(tree).filter((n) => n.type === 'button')[0];

async function opened(): Promise<ReactNode> {
  const closed = await mounted();
  await click(header(closed));
  return draw();
}

const dial = (tree: ReactNode, label: string) => byName(tree, label, 'button');
const selected = (button: Node) => String(button.props.className).includes('border-violet-400/60');

describe('the Autopilot panel', () => {
  it('CONTROL-D5E0F900B702 the header button opens and closes the panel and shows the level, the waiting count and the weekly total', async () => {
    db.seed('family_automation_runs', [run('run-d', 'executed', null)]);
    const tree = await mounted();
    const toggle = header(tree);
    expect(toggle.props.type).toBe('button');
    const headerText = text(toggle);
    expect(headerText).toContain(t('autopilot.autopilot'));
    expect(headerText).toContain('Ask first');
    expect(headerText).toContain('2 waiting');
    expect(headerText).toContain('2 recorded plans completed in the last 7 days');
    // Closed: no dial, no queue.
    expect(allByName(tree, 'Auto-pilot', 'button')).toHaveLength(0);
    expect(has(tree, 'Book the dentist')).toBe(false);

    await click(toggle);
    const open = draw();
    expect(dial(open, 'Auto-pilot')).toBeTruthy();
    expect(has(open, 'Book the dentist')).toBe(true);
    expect(has(open, 'Waiting for approval:')).toBe(false);
    expect(has(open, 'Put swim practice on the calendar')).toBe(true);
    // A run with no summary falls back to the translated line.
    expect(has(open, 'Executed a plan')).toBe(true);

    await click(header(open));
    const shut = draw();
    expect(allByName(shut, 'Auto-pilot', 'button')).toHaveLength(0);
    expect(has(shut, 'Book the dentist')).toBe(false);
  });

  it('CONTROL-0AF0950A8E46 Try again re-reads a queue that failed to load and then shows it', async () => {
    faultOn = (table, calls) => (table === 'family_automation_runs' && calls.some((c) => c.method === 'limit') ? fail : null);
    const tree = await opened();
    expect(has(tree, t('autopilotPanel.couldNotReadTheAutopilotQueue'))).toBe(true);
    const alert = nodes(tree).find((n) => n.props.role === 'alert')!;
    expect(alert).toBeTruthy();
    // A failed read is not an empty queue: no "waiting" claim and no rows.
    expect(has(tree, 'waiting')).toBe(false);
    expect(has(tree, 'Book the dentist')).toBe(false);
    const retry = byName(alert, 'Try again', 'button');
    expect(retry.props.type).toBe('button');

    faultOn = null;
    await click(retry);
    await settle();
    const after = draw();
    expect(has(after, t('autopilotPanel.couldNotReadTheAutopilotQueue'))).toBe(false);
    expect(nodes(after).some((n) => n.props.role === 'alert')).toBe(false);
    expect(has(after, 'Book the dentist')).toBe(true);
    expect(text(header(after))).toContain('2 waiting');
  });

  it('CONTROL-2E5FD7016186 the dial buttons set the level through the action, show it, and roll back with the error on failure', async () => {
    actions.setConciergeAutopilotAction.mockResolvedValueOnce({ ok: true });
    const tree = await opened();
    expect(selected(dial(tree, 'Ask first'))).toBe(true);
    expect(dial(tree, 'Auto-pilot').props.title).toBe('Accepted plans execute on their own');
    expect(dial(tree, 'Off').props.title).toBe('Manual buttons only');
    expect(dial(tree, 'Auto-pilot').props.disabled).toBe(false);

    // Tapping the level already in force writes nothing.
    await click(dial(tree, 'Ask first'));
    expect(actions.setConciergeAutopilotAction).not.toHaveBeenCalled();

    await click(dial(tree, 'Auto-pilot'));
    expect(actions.setConciergeAutopilotAction).toHaveBeenCalledWith('auto');
    expect(h.toasts.success).toEqual(['Auto-pilot on — accepted plans execute themselves']);
    const auto = draw();
    expect(selected(dial(auto, 'Auto-pilot'))).toBe(true);
    expect(selected(dial(auto, 'Ask first'))).toBe(false);
    expect(text(header(auto))).toContain('Auto-pilot');

    actions.setConciergeAutopilotAction.mockResolvedValueOnce({ ok: false, error: 'Only parents and guardians can change this.' });
    await click(dial(auto, 'Off'));
    expect(actions.setConciergeAutopilotAction).toHaveBeenLastCalledWith('off');
    expect(h.toasts.error).toEqual(['Only parents and guardians can change this.']);
    const rolledBack = draw();
    expect(selected(dial(rolledBack, 'Auto-pilot'))).toBe(true);
    expect(selected(dial(rolledBack, 'Off'))).toBe(false);
  });

  it('CONTROL-2E5FD7016186 a member who is not a parent or guardian sees the dial disabled with the reason and no queue buttons', async () => {
    session.role = 'teen';
    const tree = await opened();
    for (const label of ['Auto-pilot', 'Ask first', 'Off']) expect(dial(tree, label).props.disabled).toBe(true);
    expect(has(tree, t('autopilotPanel.parentsGuardiansCanChangeThis'))).toBe(true);
    await click(dial(tree, 'Off'));
    expect(actions.setConciergeAutopilotAction).not.toHaveBeenCalled();
    expect(has(tree, 'Book the dentist')).toBe(true);
    expect(allByName(tree, 'Do it', 'button')).toHaveLength(0);
    expect(allByName(tree, 'Dismiss', 'button')).toHaveLength(0);
  });

  it('CONTROL-2E5FD7016186 a setting that could not be read is not shown as Ask first, and Ask first can still be chosen', async () => {
    // The live policy is Auto-pilot, but the read of it is refused.
    db.table('trust_policies')[0].effect = 'allow';
    faultOn = (table) => (table === 'trust_policies' ? fail : null);
    actions.setConciergeAutopilotAction.mockResolvedValueOnce({ ok: true });
    const tree = await opened();
    expect(has(tree, t('autopilotPanel.couldNotReadTheAutopilotSetting'))).toBe(true);
    for (const label of ['Auto-pilot', 'Ask first', 'Off']) expect(selected(dial(tree, label))).toBe(false);
    expect(text(header(tree))).not.toContain('Ask first');
    expect(text(header(tree))).not.toContain('Auto-pilot');
    // The queue itself read fine and still shows.
    expect(has(tree, 'Book the dentist')).toBe(true);

    faultOn = null;
    await click(dial(tree, 'Ask first'));
    expect(actions.setConciergeAutopilotAction).toHaveBeenCalledWith('ask');
    expect(h.toasts.success).toEqual(['Bubaly will ask before executing']);
    const after = draw();
    expect(selected(dial(after, 'Ask first'))).toBe(true);
    expect(text(header(after))).toContain('Ask first');
    expect(has(after, t('autopilotPanel.couldNotReadTheAutopilotSetting'))).toBe(false);
  });

  it('CONTROL-0AF0950A8E46 Try again re-reads a setting that failed to load and then shows the level in force', async () => {
    db.table('trust_policies')[0].effect = 'deny';
    faultOn = (table) => (table === 'trust_policies' ? fail : null);
    const tree = await opened();
    const alert = nodes(tree).find((n) => n.props.role === 'alert')!;
    expect(text(alert)).toContain(t('autopilotPanel.couldNotReadTheAutopilotSetting'));
    faultOn = null;
    await click(byName(alert, 'Try again', 'button'));
    await settle();
    const after = draw();
    expect(nodes(after).some((n) => n.props.role === 'alert')).toBe(false);
    expect(selected(dial(after, 'Off'))).toBe(true);
    expect(text(header(after))).toContain('Off');
  });

  it('CONTROL-C3B0FFF33BE3 Do it approves that queued run, toasts the outcome and re-reads the queue', async () => {
    const tree = await opened();
    const doIts = allByName(tree, 'Do it', 'button');
    expect(doIts).toHaveLength(2);
    expect(doIts[1].props.type).toBe('button');
    expect(doIts[1].props.disabled).toBe(false);
    actions.executeQueuedRunAction.mockImplementationOnce(async (id: string) => {
      // The server executes the run; the re-read must show it.
      const row = db.table('family_automation_runs').find((r) => r.id === id)!;
      Object.assign(row, { status: 'executed', state: 'completed', completed_at: IN_WEEK, summary: 'Ordered the groceries' });
      return { ok: true, mode: 'auto', applied: [], summary: 'Ordered the groceries' };
    });
    // The second row: its own id, not the first one's.
    await click(doIts[1]);
    await settle();
    expect(actions.executeQueuedRunAction).toHaveBeenCalledTimes(1);
    expect(actions.executeQueuedRunAction).toHaveBeenCalledWith('run-b');
    expect(h.toasts.success).toEqual(['Ordered the groceries']);
    const after = draw();
    expect(allByName(after, 'Do it', 'button')).toHaveLength(1);
    expect(has(after, 'Order the groceries')).toBe(false);
    expect(has(after, 'Ordered the groceries')).toBe(true);
    expect(text(header(after))).toContain('1 waiting');
  });

  it('CONTROL-C3B0FFF33BE3 Do it shows the server refusal and leaves the run queued', async () => {
    const tree = await opened();
    actions.executeQueuedRunAction.mockResolvedValueOnce({ ok: false, error: 'This run was already decided elsewhere.' });
    await click(allByName(tree, 'Do it', 'button')[0]);
    await settle();
    expect(actions.executeQueuedRunAction).toHaveBeenCalledWith('run-a');
    expect(h.toasts.error).toEqual(['This run was already decided elsewhere.']);
    expect(h.toasts.success).toEqual([]);
    const after = draw();
    expect(has(after, 'Book the dentist')).toBe(true);
    expect(allByName(after, 'Do it', 'button')).toHaveLength(2);
  });

  it('CONTROL-74DA02EE0705 Dismiss is named, declines that queued run and removes it from the screen', async () => {
    const tree = await opened();
    const dismissals = allByName(tree, 'Dismiss', 'button');
    expect(dismissals).toHaveLength(2);
    expect(dismissals[0].props['aria-label']).toBe('Dismiss');
    expect(dismissals[0].props.title).toBe('Dismiss');
    expect(dismissals[0].props.type).toBe('button');
    actions.dismissQueuedRunAction.mockImplementationOnce(async (id: string) => {
      const row = db.table('family_automation_runs').find((r) => r.id === id)!;
      Object.assign(row, { status: 'rejected' });
      return { ok: true };
    });
    await click(dismissals[0]);
    await settle();
    expect(actions.dismissQueuedRunAction).toHaveBeenCalledTimes(1);
    expect(actions.dismissQueuedRunAction).toHaveBeenCalledWith('run-a');
    expect(h.toasts.error).toEqual([]);
    const after = draw();
    expect(has(after, 'Book the dentist')).toBe(false);
    expect(has(after, 'Order the groceries')).toBe(true);
    expect(text(header(after))).toContain('1 waiting');
  });

  it('CONTROL-74DA02EE0705 Dismiss shows the server refusal and keeps the run', async () => {
    const tree = await opened();
    actions.dismissQueuedRunAction.mockResolvedValueOnce({ ok: false, error: 'Could not dismiss that run.' });
    await click(allByName(tree, 'Dismiss', 'button')[1]);
    await settle();
    expect(actions.dismissQueuedRunAction).toHaveBeenCalledWith('run-b');
    expect(h.toasts.error).toEqual(['Could not dismiss that run.']);
    expect(has(draw(), 'Order the groceries')).toBe(true);
  });
});
