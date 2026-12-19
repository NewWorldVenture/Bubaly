// components/twin/activity-projection.tsx — "if Emma joins travel soccer, what
// has to move?" A member fills in the activity (who, what, when, how long, how
// often, the drive, the cost), projects it, reads the ripple, and may keep the
// scenario; the saved ones are listed below with a delete on those the viewer
// may delete. Every control is driven here the way a user would: pick, type,
// click; and the outcome is read from the server action's arguments, the
// screen and the toasts.
//
// The REAL ActivityProjection, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the three server actions, the router,
// toast, confirm, the locale provider (the real en-US catalogue) and the Button
// primitive (a plain host button).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { ProjectionResult } from '@/lib/twin/simulate';
import type { SavedSim } from '@/components/twin/activity-projection';
import { allByName, byName, change, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Input = Record<string, unknown>;
type Projected = { ok: true; data: ProjectionResult } | { ok: false; error: string };
type Outcome = { ok: true } | { ok: false; error: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  /** What `useTransition` reports: a write is in flight. */
  pending: false,
  project: [] as Input[], save: [] as Input[], remove: [] as string[],
  projectAnswer: null as unknown, saveAnswer: null as unknown, removeAnswer: null as unknown,
  refreshes: 0,
  confirms: [] as { title?: string; body?: string }[],
}));

vi.mock('react', async (original) => {
  const slots = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return { ...slots, useTransition: () => [server.pending, (run: () => void) => run()] };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => { server.refreshes += 1; }, push: () => {} }) }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (options: { title?: string; body?: string }) => { server.confirms.push(options); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/family-digital-twin/actions', () => ({
  projectActivityAction: async (input: Input) => { server.project.push(input); return server.projectAnswer; },
  saveSimulationAction: async (input: Input) => { server.save.push(input); return server.saveAnswer; },
  deleteSimulationAction: async (id: string) => { server.remove.push(id); return server.removeAnswer; },
}));

const { ActivityProjection } = await import('@/components/twin/activity-projection');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const EMMA = { id: 'member-1', display_name: 'Emma' };
const BEN = { id: 'member-2', display_name: 'Ben' };
const RIPPLE: ProjectionResult = {
  verdict: 'tight', headline: 'Emma can do Travel soccer, with planning', weeklyHours: 4.3,
  dimensions: [
    { key: 'schedule', label: 'Schedule', severity: 'ok', headline: 'No clashes' },
    { key: 'meals', label: 'Meals', severity: 'caution', headline: 'Overlaps dinner', detail: 'twice a week' },
  ],
};
const SOCCER: SavedSim = { id: 'sim-1', activityName: 'Travel soccer', verdict: 'clear', weeklyHours: 4.3, createdAt: '2026-10-01T00:00:00Z', canDelete: true };
const SWIM: SavedSim = { id: 'sim-2', activityName: 'Swim team', verdict: 'tight', weeklyHours: 6, createdAt: '2026-10-02T00:00:00Z', canDelete: true };
const CHESS: SavedSim = { id: 'sim-3', activityName: 'Chess club', verdict: 'conflict', weeklyHours: 1.5, createdAt: '2026-10-03T00:00:00Z', canDelete: false };

let props: { members: typeof EMMA[]; budgetCategories: string[]; saved: SavedSim[]; canSave: boolean };

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  server.pending = false;
  server.project = []; server.save = []; server.remove = []; server.confirms = []; server.refreshes = 0;
  server.projectAnswer = { ok: true, data: RIPPLE } satisfies Projected;
  server.saveAnswer = { ok: true } satisfies Outcome;
  server.removeAnswer = { ok: true } satisfies Outcome;
  props = { members: [EMMA, BEN], budgetCategories: ['Sports', 'Music'], saved: [], canSave: true };
});
afterEach(() => { vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(ActivityProjection, props));

/** The input a `<label>` wraps, found by the words the user reads. */
function labelled(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no label reads ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input');
  if (!control) throw new Error(`the label ${label} holds no input`);
  return control;
}
const optionsOf = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option')
  .map((node) => [node.props.value, text(node)]);
const projectButton = (tree: ReactNode) => byName(tree, t('activityProjection.projectTheRipple'), 'button');
const saveButtons = (tree: ReactNode) => allByName(tree, t('activityProjection.saveThisScenario'), 'button');
const deleteButtons = (tree: ReactNode) => allByName(tree, t('activityProjection.deleteScenario'), 'button');

/** Name the activity and its first session: the least the Project button asks for. */
function fillRequired(): ReactNode {
  const tree = screen();
  change(byName(tree, t('activityProjection.activity'), 'input'), 'Travel soccer');
  change(labelled(tree, t('activityProjection.firstSession')), '2026-07-08T18:00');
  return screen();
}
/** Project what the form holds, and return the input the server was sent. */
async function projected(): Promise<Input> {
  await click(projectButton(screen()));
  expect(server.project).toHaveLength(1);
  return server.project[0];
}

describe('the activity projection form', () => {
  it('the member select is named Member, lists the household, and sends the member picked with their name', async () => {
    const first = fillRequired();
    const select = byName(first, t('activityProjection.member'), 'select');
    expect(select.props['aria-label']).toBe('Member');
    expect(optionsOf(select)).toEqual([['member-1', 'Emma'], ['member-2', 'Ben']]);
    expect(select.props.value).toBe('member-1');

    change(select, 'member-2');

    expect(byName(screen(), 'Member', 'select').props.value).toBe('member-2');
    expect(await projected()).toMatchObject({ memberId: 'member-2', memberName: 'Ben' });
  });

  it('the activity input is named Activity, holds what is typed, and is required before a projection', async () => {
    const empty = screen();
    change(labelled(empty, t('activityProjection.firstSession')), '2026-07-08T18:00');
    const input = byName(screen(), t('activityProjection.activity'), 'input');
    expect(input.props['aria-label']).toBe('Activity');
    expect(input.props.placeholder).toBe('Travel soccer');
    expect(input.props.value).toBe('');
    expect(projectButton(screen()).props.disabled).toBe(true);

    change(input, '   ');
    expect(projectButton(screen()).props.disabled).toBe(true);

    change(input, 'Robotics league');
    const typed = screen();
    expect(byName(typed, 'Activity', 'input').props.value).toBe('Robotics league');
    expect(projectButton(typed).props.disabled).toBe(false);
    expect(await projected()).toMatchObject({ activityName: 'Robotics league' });
  });

  it('the First session label names a date-and-time input that is required and is sent as an instant', async () => {
    const empty = screen();
    change(byName(empty, t('activityProjection.activity'), 'input'), 'Travel soccer');
    const input = labelled(screen(), 'First session');
    expect(input.props.type).toBe('datetime-local');
    expect(input.props['aria-label']).toBe('First session');
    expect(input.props.value).toBe('');
    expect(projectButton(screen()).props.disabled).toBe(true);

    change(input, '2026-07-08T18:00');

    const typed = screen();
    expect(labelled(typed, 'First session').props.value).toBe('2026-07-08T18:00');
    expect(projectButton(typed).props.disabled).toBe(false);
    const sent = await projected();
    expect(typeof sent.startsAt).toBe('string');
    expect(new Date(sent.startsAt as string).toISOString()).toBe(sent.startsAt);
    // The family's clock here is UTC, whatever zone this process runs in.
    expect(sent.startsAt).toBe('2026-07-08T18:00:00.000Z');
  });

  it("the first session is 6pm on the family's clock, not the device's: New York's 18:00 is 22:00 UTC", async () => {
    h.timeZone = 'America/New_York';
    const tree = fillRequired();
    expect(labelled(tree, 'First session').props.value).toBe('2026-07-08T18:00');
    expect((await projected()).startsAt).toBe('2026-07-08T22:00:00.000Z');

    await click(saveButtons(screen())[0]);
    expect(server.save).toHaveLength(1);
    expect(server.save[0].startsAt).toBe('2026-07-08T22:00:00.000Z');
  });

  it('a first session on a date that does not exist is sent blank, for the server to refuse', async () => {
    const tree = fillRequired();
    change(labelled(tree, 'First session'), '2026-02-30T18:00');
    expect((await projected()).startsAt).toBe('');
  });

  it('the Minutes / session label names a number input that starts at 90 and sends the minutes typed', async () => {
    const input = labelled(fillRequired(), 'Minutes / session');
    expect(t('activityProjection.minutesSession')).toBe('Minutes / session');
    expect(input.props).toMatchObject({ type: 'number', min: 15, step: 15, value: 90 });

    change(input, '45');

    expect(labelled(screen(), 'Minutes / session').props.value).toBe(45);
    expect(await projected()).toMatchObject({ durationMin: 45, sessionsPerWeek: 2, weeks: 12 });
  });

  it('the Sessions / week label names a number input that starts at 2 and sends the count typed', async () => {
    const input = labelled(fillRequired(), 'Sessions / week');
    expect(t('activityProjection.sessionsWeek')).toBe('Sessions / week');
    expect(input.props).toMatchObject({ type: 'number', min: 1, max: 7, value: 2 });

    change(input, '5');

    expect(labelled(screen(), 'Sessions / week').props.value).toBe(5);
    expect(await projected()).toMatchObject({ sessionsPerWeek: 5, durationMin: 90, weeks: 12 });
  });

  it('the Weeks label names a number input that starts at 12 and sends the weeks typed', async () => {
    const input = labelled(fillRequired(), 'Weeks');
    expect(t('activityProjection.weeks')).toBe('Weeks');
    expect(input.props).toMatchObject({ type: 'number', min: 1, max: 52, value: 12 });

    change(input, '30');

    expect(labelled(screen(), 'Weeks').props.value).toBe(30);
    expect(await projected()).toMatchObject({ weeks: 30, durationMin: 90, sessionsPerWeek: 2 });
  });

  it('the Travel each way label names a number input that starts at 20 and sends the minutes typed, or none for zero', async () => {
    const input = labelled(fillRequired(), 'Travel each way (min)');
    expect(t('activityProjection.travelEachWayMin')).toBe('Travel each way (min)');
    expect(input.props).toMatchObject({ type: 'number', min: 0, step: 5, value: 20 });

    change(input, '35');

    expect(labelled(screen(), 'Travel each way (min)').props.value).toBe(35);
    expect(await projected()).toMatchObject({ travelMinEach: 35 });

    change(labelled(screen(), 'Travel each way (min)'), '0');
    await click(projectButton(screen()));
    expect(server.project).toHaveLength(2);
    expect(server.project[1].travelMinEach).toBeUndefined();
  });

  it('the Cost label names a number input that starts at 0, sends no cost until one is typed, then the dollars typed', async () => {
    const input = labelled(fillRequired(), 'Cost ($)');
    expect(t('activityProjection.cost')).toBe('Cost ($)');
    expect(input.props).toMatchObject({ type: 'number', min: 0, value: 0 });
    expect((await projected()).costDollars).toBeUndefined();

    change(input, '480');

    expect(labelled(screen(), 'Cost ($)').props.value).toBe(480);
    await click(projectButton(screen()));
    expect(server.project).toHaveLength(2);
    expect(server.project[1]).toMatchObject({ costDollars: 480 });
  });

  it('the budget category select is named, offers no check plus each category, and sends the one picked', async () => {
    const select = byName(fillRequired(), t('activityProjection.budgetCategory'), 'select');
    expect(select.props['aria-label']).toBe('Budget category');
    expect(optionsOf(select)).toEqual([['', 'No budget check'], ['Sports', 'Sports'], ['Music', 'Music']]);
    expect(select.props.value).toBe('');
    expect((await projected()).costCategory).toBeUndefined();

    change(select, 'Music');

    expect(byName(screen(), 'Budget category', 'select').props.value).toBe('Music');
    await click(projectButton(screen()));
    expect(server.project).toHaveLength(2);
    expect(server.project[1]).toMatchObject({ costCategory: 'Music' });
  });

  it('a household with no budget categories is offered no budget category select', () => {
    props = { ...props, budgetCategories: [] };
    expect(allByName(screen(), t('activityProjection.budgetCategory'), 'select')).toHaveLength(0);
  });
});

describe('Project the ripple', () => {
  it('sends the whole form to the server and shows the verdict, the weekly hours and each dimension', async () => {
    const before = fillRequired();
    expect(has(before, RIPPLE.headline)).toBe(false);
    const button = projectButton(before);
    expect(text(button).trim()).toBe('Project the ripple');
    expect(button.props.disabled).toBe(false);

    await click(button);

    expect(server.project).toHaveLength(1);
    expect(server.project[0]).toMatchObject({
      memberId: 'member-1', memberName: 'Emma', activityName: 'Travel soccer',
      durationMin: 90, sessionsPerWeek: 2, weeks: 12, travelMinEach: 20,
    });
    const after = screen();
    expect(has(after, 'Emma can do Travel soccer, with planning')).toBe(true);
    expect(has(after, '≈ 4.3h/wk')).toBe(true);
    expect(has(after, 'Schedule')).toBe(true);
    expect(has(after, 'No clashes')).toBe(true);
    expect(has(after, 'Overlaps dinner · twice a week')).toBe(true);
    expect(h.toasts.error).toEqual([]);
  });

  it('shows the server\'s reason and no result when the projection is refused', async () => {
    server.projectAnswer = { ok: false, error: 'We could not read the schedule.' } satisfies Projected;

    await click(projectButton(fillRequired()));

    expect(server.project).toHaveLength(1);
    expect(h.toasts.error).toEqual(['We could not read the schedule.']);
    const after = screen();
    expect(has(after, RIPPLE.headline)).toBe(false);
    expect(saveButtons(after)).toHaveLength(0);
  });

  it('is disabled while a projection is running', () => {
    fillRequired();
    expect(projectButton(screen()).props.disabled).toBe(false);
    server.pending = true;
    expect(projectButton(screen()).props.disabled).toBe(true);
  });
});

describe('Save this scenario', () => {
  it('is offered only once there is a result, keeps the projected input, says so and refreshes the list', async () => {
    expect(saveButtons(fillRequired())).toHaveLength(0);
    const sent = await projected();
    const [button] = saveButtons(screen());
    expect(text(button).trim()).toBe('Save this scenario');
    expect(button.props.disabled).toBe(false);

    await click(button);

    expect(server.save).toEqual([sent]);
    expect(server.save[0]).toMatchObject({ memberId: 'member-1', activityName: 'Travel soccer', durationMin: 90 });
    expect(h.toasts.success).toEqual([t('activityProjection.scenarioSaved')]);
    expect(h.toasts.success).toEqual(['Scenario saved.']);
    expect(h.toasts.error).toEqual([]);
    expect(server.refreshes).toBe(1);
  });

  it('is withdrawn, with the result, as soon as any field is edited: what is saved is what was projected on screen', async () => {
    const edits: [string, (tree: ReactNode) => Node, string][] = [
      ['member', (tree) => byName(tree, 'Member', 'select'), 'member-2'],
      ['activity', (tree) => byName(tree, 'Activity', 'input'), 'Swim team'],
      ['first session', (tree) => labelled(tree, 'First session'), '2026-07-09T17:00'],
      ['minutes', (tree) => labelled(tree, 'Minutes / session'), '45'],
      ['sessions', (tree) => labelled(tree, 'Sessions / week'), '5'],
      ['weeks', (tree) => labelled(tree, 'Weeks'), '30'],
      ['travel', (tree) => labelled(tree, 'Travel each way (min)'), '35'],
      ['cost', (tree) => labelled(tree, 'Cost ($)'), '480'],
      ['budget category', (tree) => byName(tree, 'Budget category', 'select'), 'Music'],
    ];
    expect(edits).toHaveLength(9);
    fillRequired();
    for (const [name, find, value] of edits) {
      await click(projectButton(screen()));
      const shown = screen();
      expect(has(shown, RIPPLE.headline), `${name}: the result is shown`).toBe(true);
      expect(saveButtons(shown), `${name}: Save is offered`).toHaveLength(1);

      change(find(shown), value);

      const edited = screen();
      expect(has(edited, RIPPLE.headline), `${name}: the stale result is withdrawn`).toBe(false);
      expect(saveButtons(edited), `${name}: Save is withdrawn`).toHaveLength(0);
    }
    expect(server.project).toHaveLength(9);
    expect(server.save).toEqual([]);

    // Projected again, Save keeps exactly what that projection was sent.
    await click(projectButton(screen()));
    await click(saveButtons(screen())[0]);
    expect(server.project).toHaveLength(10);
    expect(server.save).toEqual([server.project[9]]);
    expect(server.save[0]).toMatchObject({ memberId: 'member-2', activityName: 'Swim team', weeks: 30, costCategory: 'Music' });
  });

  it('shows the server\'s reason, and neither a success nor a refresh, when the save is refused', async () => {
    server.saveAnswer = { ok: false, error: 'Guests view only.' } satisfies Outcome;
    fillRequired();
    await projected();

    await click(saveButtons(screen())[0]);

    expect(server.save).toHaveLength(1);
    expect(h.toasts.error).toEqual(['Guests view only.']);
    expect(h.toasts.success).toEqual([]);
    expect(server.refreshes).toBe(0);
  });

  it('is not offered to a viewer who may not save, though they see the result', async () => {
    props = { ...props, canSave: false };
    fillRequired();
    await projected();
    const after = screen();
    expect(has(after, RIPPLE.headline)).toBe(true);
    expect(saveButtons(after)).toHaveLength(0);
  });

  it('is disabled while a write is running', async () => {
    fillRequired();
    await projected();
    expect(saveButtons(screen())[0].props.disabled).toBe(false);
    server.pending = true;
    expect(saveButtons(screen())[0].props.disabled).toBe(true);
  });
});

describe('the saved scenarios', () => {
  it('are listed with their hours, and absent when there are none', () => {
    expect(has(screen(), t('activityProjection.savedScenarios'))).toBe(false);
    props = { ...props, saved: [SOCCER, SWIM, CHESS] };
    const tree = screen();
    expect(has(tree, 'Saved scenarios')).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'li').map((node) => text(node))).toEqual([
      'Travel soccer4.3h/wk', 'Swim team6h/wk', 'Chess club1.5h/wk',
    ]);
  });

  it('the delete button asks first by the scenario\'s name, deletes that scenario and refreshes the list', async () => {
    props = { ...props, saved: [SOCCER, SWIM, CHESS] };
    const buttons = deleteButtons(screen());
    // Chess club is not the viewer's to delete: two buttons for three rows.
    expect(buttons).toHaveLength(2);
    expect(buttons[1].props).toMatchObject({ type: 'button', 'aria-label': 'Delete scenario', disabled: false });

    await click(buttons[1]);

    expect(server.confirms).toEqual([{ title: t('confirm.deleteNamed', { name: 'Swim team' }), body: t('confirm.cannotBeUndone') }]);
    expect(server.confirms[0].title).toContain('Swim team');
    expect(server.remove).toEqual(['sim-2']);
    expect(server.refreshes).toBe(1);
    expect(h.toasts.error).toEqual([]);

    await click(deleteButtons(screen())[0]);
    expect(server.remove).toEqual(['sim-2', 'sim-1']);
  });

  it('the delete button deletes nothing when the question is declined', async () => {
    props = { ...props, saved: [SOCCER] };
    h.confirmAnswer = false;

    await click(deleteButtons(screen())[0]);

    expect(server.confirms).toHaveLength(1);
    expect(server.remove).toEqual([]);
    expect(server.refreshes).toBe(0);
  });

  it('the delete button shows the server\'s reason and does not refresh when the delete is refused', async () => {
    props = { ...props, saved: [SOCCER] };
    server.removeAnswer = { ok: false, error: 'Could not delete that simulation.' } satisfies Outcome;

    await click(deleteButtons(screen())[0]);

    expect(server.remove).toEqual(['sim-1']);
    expect(h.toasts.error).toEqual(['Could not delete that simulation.']);
    expect(server.refreshes).toBe(0);
  });

  it('the delete button is disabled while a write is running', () => {
    props = { ...props, saved: [SOCCER] };
    expect(deleteButtons(screen())[0].props.disabled).toBe(false);
    server.pending = true;
    expect(deleteButtons(screen())[0].props.disabled).toBe(true);
  });
});
