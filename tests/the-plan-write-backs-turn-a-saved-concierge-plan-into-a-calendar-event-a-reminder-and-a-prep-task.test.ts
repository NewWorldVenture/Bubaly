// components/concierge/plan-write-backs.tsx — the "Make it happen" row on a
// saved concierge plan's detail card. Three one-tap buttons turn the plan into
// real records: a calendar event (needs a date), a reminder and a prep task.
// Each tap goes through applyConciergePlanAction(planId, [kind]); what the plan
// has already added is read from concierge_plan_actions and shown as done.
//
// The REAL PlanWriteBacks, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: React's
// hooks (slots), the Supabase client, toast, the locale provider and the
// concierge server action.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { PlanForApply } from '@/lib/concierge/apply';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ applyConciergePlanAction: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/dashboard/concierge/actions', () => actions);

const { PlanWriteBacks } = await import('@/components/concierge/plan-write-backs');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const PLAN_ID = 'plan-lisbon';
const DATED: PlanForApply = { title: 'Lisbon weekend', planned_for: '2026-12-24', budget_cents: 123400, location: 'Alfama' };
const UNDATED: PlanForApply = { title: 'Anniversary dinner', planned_for: null, budget_cents: null, location: null };

let db: ReturnType<typeof createInMemorySupabase>;
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  actions.applyConciergePlanAction.mockReset();
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

const draw = (plan: PlanForApply = DATED) => render(h.hooks, createElement(PlanWriteBacks, { planId: PLAN_ID, plan }));
/** Mount and wait for the read of what the plan has already added. */
async function mount(plan: PlanForApply = DATED): Promise<ReactNode> {
  draw(plan);
  await settle();
  return draw(plan);
}
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const labels = (tree: ReactNode) => buttons(tree).map((node) => text(node));
const spinning = (node: Node) => nodes(node).some((child) => String(child.props.className ?? '').includes('animate-spin'));

describe('the plan write-backs row', () => {
  it('CONTROL-F2405784000F offers three named buttons under its heading for a dated plan nothing has been added from', async () => {
    const tree = await mount();
    expect(text(tree)).toContain(t('planWriteBacks.makeItHappen'));
    expect(labels(tree)).toEqual(['Add to calendar', 'Remind me', 'Add a prep task']);
    for (const button of buttons(tree)) {
      expect(button.props.type).toBe('button');
      expect(button.props.disabled).toBe(false);
      expect(button.props.title).toBeUndefined();
    }
    // The read asked for THIS plan's ledger rows.
    expect(h.calls).toEqual([{ table: 'concierge_plan_actions', calls: ['select', 'eq'] }]);
    expect(nodes(tree).filter((node) => node.props.role === 'alert')).toHaveLength(0);
    expect(actions.applyConciergePlanAction).not.toHaveBeenCalled();
  });

  it('CONTROL-F2405784000F Add to calendar sends the plan and the calendar kind, says so, and then reads "On calendar" and cannot be tapped again', async () => {
    actions.applyConciergePlanAction.mockResolvedValue({ ok: true, applied: ['calendar'] });
    await click(byName(await mount(), 'Add to calendar', 'button'));
    expect(actions.applyConciergePlanAction).toHaveBeenCalledTimes(1);
    expect(actions.applyConciergePlanAction).toHaveBeenCalledWith(PLAN_ID, ['calendar']);
    expect(h.toasts).toEqual({ success: ['Added to your calendar'], error: [] });

    const after = draw();
    expect(labels(after)).toEqual(['On calendar', 'Remind me', 'Add a prep task']);
    const done = byName(after, 'On calendar', 'button');
    expect(done.props.disabled).toBe(true);
    expect(spinning(done)).toBe(false);
    // The other two are still on offer.
    expect(byName(after, 'Remind me', 'button').props.disabled).toBe(false);
    expect(byName(after, 'Add a prep task', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-F2405784000F Remind me sends the reminder kind and then reads "Reminder set"', async () => {
    actions.applyConciergePlanAction.mockResolvedValue({ ok: true, applied: ['reminder'] });
    await click(byName(await mount(), 'Remind me', 'button'));
    expect(actions.applyConciergePlanAction.mock.calls).toEqual([[PLAN_ID, ['reminder']]]);
    expect(h.toasts).toEqual({ success: ['Reminder set'], error: [] });
    const after = draw();
    expect(labels(after)).toEqual(['Add to calendar', 'Reminder set', 'Add a prep task']);
    expect(byName(after, 'Reminder set', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-F2405784000F Add a prep task sends the task kind and then reads "Task added"', async () => {
    actions.applyConciergePlanAction.mockResolvedValue({ ok: true, applied: ['task'] });
    await click(byName(await mount(), 'Add a prep task', 'button'));
    expect(actions.applyConciergePlanAction.mock.calls).toEqual([[PLAN_ID, ['task']]]);
    expect(h.toasts).toEqual({ success: ['Prep task added'], error: [] });
    const after = draw();
    expect(labels(after)).toEqual(['Add to calendar', 'Remind me', 'Task added']);
    expect(byName(after, 'Task added', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-F2405784000F a tapped button is disabled and spins while the action runs, and the others stay available', async () => {
    let finish: (value: unknown) => void = () => {};
    actions.applyConciergePlanAction.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await click(byName(await mount(), 'Remind me', 'button'));

    const during = draw();
    const pending = byName(during, 'Remind me', 'button');
    expect(pending.props.disabled).toBe(true);
    expect(spinning(pending)).toBe(true);
    expect(byName(during, 'Add to calendar', 'button').props.disabled).toBe(false);
    expect(spinning(byName(during, 'Add to calendar', 'button'))).toBe(false);
    expect(h.toasts).toEqual({ success: [], error: [] });

    finish({ ok: true, applied: ['reminder'] });
    await settle();
    const after = draw();
    expect(byName(after, 'Reminder set', 'button').props.disabled).toBe(true);
    expect(spinning(byName(after, 'Reminder set', 'button'))).toBe(false);
  });

  it('CONTROL-F2405784000F a refused apply shows the server\'s reason and leaves the button to try again', async () => {
    actions.applyConciergePlanAction.mockResolvedValue({ ok: false, error: 'Could not finish applying that plan. Try again.' });
    await click(byName(await mount(), 'Add a prep task', 'button'));
    expect(h.toasts).toEqual({ success: [], error: ['Could not finish applying that plan. Try again.'] });

    const after = draw();
    expect(labels(after)).toEqual(['Add to calendar', 'Remind me', 'Add a prep task']);
    const retry = byName(after, 'Add a prep task', 'button');
    expect(retry.props.disabled).toBe(false);
    expect(spinning(retry)).toBe(false);

    actions.applyConciergePlanAction.mockResolvedValue({ ok: true, applied: ['task'] });
    await click(retry);
    expect(actions.applyConciergePlanAction).toHaveBeenCalledTimes(2);
    expect(labels(draw())).toEqual(['Add to calendar', 'Remind me', 'Task added']);
  });

  it('CONTROL-F2405784000F an apply that never reaches the server says so and gives the button back instead of spinning for good', async () => {
    const dropped = new Error('Failed to fetch');
    actions.applyConciergePlanAction.mockRejectedValue(dropped);
    await click(byName(await mount(), 'Remind me', 'button'));
    expect(actions.applyConciergePlanAction.mock.calls).toEqual([[PLAN_ID, ['reminder']]]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not finish applying that plan. Try again.'] });
    expect(logged).toHaveBeenCalledWith('[concierge] plan write-back failed', dropped);

    const after = draw();
    // Nothing is claimed as added, and the same button can be tapped again.
    expect(labels(after)).toEqual(['Add to calendar', 'Remind me', 'Add a prep task']);
    const retry = byName(after, 'Remind me', 'button');
    expect(retry.props.disabled).toBe(false);
    expect(spinning(retry)).toBe(false);

    actions.applyConciergePlanAction.mockResolvedValue({ ok: true, applied: ['reminder'] });
    await click(retry);
    expect(h.toasts.success).toEqual(['Reminder set']);
    expect(labels(draw())).toEqual(['Add to calendar', 'Reminder set', 'Add a prep task']);
  });

  it('CONTROL-F2405784000F an apply the server says was already in place marks the button done without announcing a new record', async () => {
    actions.applyConciergePlanAction.mockResolvedValue({ ok: true, applied: [] });
    await click(byName(await mount(), 'Add to calendar', 'button'));
    expect(h.toasts).toEqual({ success: [], error: [] });
    const after = draw();
    expect(labels(after)).toEqual(['On calendar', 'Remind me', 'Add a prep task']);
    expect(byName(after, 'On calendar', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-F2405784000F a plan with no date cannot be put on the calendar and the button says why', async () => {
    const tree = await mount(UNDATED);
    const calendar = byName(tree, 'Add to calendar', 'button');
    expect(calendar.props.disabled).toBe(true);
    expect(calendar.props.title).toBe('No date yet');
    expect(String(calendar.props.className)).toContain('cursor-not-allowed');
    // Reminder and prep task need no date.
    expect(byName(tree, 'Remind me', 'button').props.disabled).toBe(false);
    expect(byName(tree, 'Add a prep task', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-F2405784000F shows what this plan has already added as done, and ignores another plan\'s ledger', async () => {
    db.seed('concierge_plan_actions', [
      { plan_id: PLAN_ID, action_kind: 'reminder' },
      { plan_id: PLAN_ID, action_kind: 'task' },
      { plan_id: 'plan-other', action_kind: 'calendar' },
    ]);
    const tree = await mount();
    expect(labels(tree)).toEqual(['Add to calendar', 'Reminder set', 'Task added']);
    expect(byName(tree, 'Add to calendar', 'button').props.disabled).toBe(false);
    expect(byName(tree, 'Reminder set', 'button').props.disabled).toBe(true);
    expect(byName(tree, 'Task added', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-F2405784000F a failed read of what was already added disables every button and says to reload', async () => {
    h.fault = (table) => (table === 'concierge_plan_actions' ? { message: 'database unavailable' } : null);
    const tree = await mount();
    expect(buttons(tree)).toHaveLength(3);
    for (const button of buttons(tree)) expect(button.props.disabled).toBe(true);
    const alerts = nodes(tree).filter((node) => node.props.role === 'alert');
    expect(alerts.map((node) => text(node))).toEqual(["Couldn't check what this plan has already added. Reload before adding anything."]);
    expect(logged).toHaveBeenCalledWith('[concierge] applied write-backs read failed', expect.objectContaining({ message: 'database unavailable' }));
  });
});
