// app/(app)/missions/new/plan-generator.tsx — the "AI chore plan builder" card
// on the new-mission page. A parent types what they want, Generate asks
// generatePlanAction for a draft, and each suggestion's Add button files it as
// a chore through createChoreAction. "Added ✓" must mean the chore exists.
//
// The real PlanGenerator, rendered with tests/helpers/module-harness.tsx. Only
// the server actions are mocked (the module boundary).
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, change, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { ChorePlanItem } from '@/lib/chores/ai';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  generatePlanAction: vi.fn(),
  createChoreAction: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/missions/actions', () => actions);

const { PlanGenerator } = await import('@/app/(app)/missions/new/plan-generator');

const MEMBERS = [{ id: 'kid-1', name: 'Mia' }, { id: 'kid-2', name: 'Leo' }];

const sweep: ChorePlanItem = {
  title: 'Sweep the porch', description: 'Brush leaves off the front steps', assignee_age: 9,
  difficulty: 'easy', est_minutes: 10, suggested_points: 15, suggested_cash_cents: 0,
  recurrence: 'weekly', proof_required: 'photo', safety_level: 'none', auto_approve_eligible: true,
};
const mow: ChorePlanItem = {
  title: 'Mow the lawn', description: 'Front and back, bag the clippings', assignee_age: 15,
  difficulty: 'hard', est_minutes: 45, suggested_points: 40, suggested_cash_cents: 750,
  recurrence: 'monthly', proof_required: 'before_after', safety_level: 'parent_required', auto_approve_eligible: false,
};

const page = () => render(h.hooks, createElement(PlanGenerator, { members: MEMBERS }));

function promptField(tree: ReturnType<typeof page>): Node {
  const inputs = nodes(tree).filter((node) => node.type === 'input');
  expect(inputs).toHaveLength(1);
  expect(inputs[0].props.placeholder).toBe('Create a weekly chore plan for my 15, 13, and 10 year old');
  return inputs[0];
}

/** The suggestion row holding `title`, and its one button. */
function rowButton(tree: ReturnType<typeof page>, title: string): Node {
  const row = nodes(tree).find((node) => node.type === 'div'
    && nodes(node).filter((n) => n.type === 'button').length === 1
    && nodes(node).some((n) => n.type === 'p' && text(n) === title));
  if (!row) throw new Error(`no suggestion row for ${title}`);
  return nodes(row).filter((n) => n.type === 'button')[0];
}

async function draftPlan(prompt: string) {
  change(promptField(page()), prompt);
  await click(byName(page(), 'Generate', 'button'));
}

const alerts = (tree: ReturnType<typeof page>) => nodes(tree).filter((node) => node.props.role === 'alert').map(text);

beforeEach(() => {
  resetHookSlots(h.hooks);
  actions.generatePlanAction.mockReset().mockResolvedValue({ items: [sweep, mow] });
  actions.createChoreAction.mockReset().mockResolvedValue({ ok: true });
});

describe('the AI chore plan builder', () => {
  it('CONTROL-3FE56D83165C CONTROL-9C02DE13EDE5 the request field takes what the parent types and that exact text is what Generate sends', async () => {
    const tree = page();
    expect(text(tree)).toContain('AI chore plan builder');
    expect(text(tree)).toContain('Kids: Mia, Leo.');
    const field = promptField(tree);
    expect(field.props.value).toBe('');

    change(field, 'Plan for Mia (9) and Leo (12), no cooking');
    expect(promptField(page()).props.value).toBe('Plan for Mia (9) and Leo (12), no cooking');

    await click(byName(page(), 'Generate', 'button'));
    expect(actions.generatePlanAction).toHaveBeenCalledTimes(1);
    expect(actions.generatePlanAction).toHaveBeenCalledWith('Plan for Mia (9) and Leo (12), no cooking', []);
    // The field keeps the request after a draft.
    expect(promptField(page()).props.value).toBe('Plan for Mia (9) and Leo (12), no cooking');
  });

  it('CONTROL-1B642D20AB76 Generate is named, stays off until there is a request, and shows the drafted plan or the refusal', async () => {
    const tree = page();
    const generate = byName(tree, 'Generate', 'button');
    expect(generate.props.disabled).toBe(true);
    change(promptField(tree), '   ');
    expect(byName(page(), 'Generate', 'button').props.disabled).toBe(true);
    change(promptField(page()), 'Weekly plan for two kids');
    const ready = byName(page(), 'Generate', 'button');
    expect(ready.props.disabled).toBe(false);
    expect(typeof ready.props.onClick).toBe('function');

    await click(ready);
    expect(actions.generatePlanAction).toHaveBeenCalledWith('Weekly plan for two kids', []);
    const drafted = page();
    expect(text(drafted)).toContain('Sweep the porch');
    expect(text(drafted)).toContain('Brush leaves off the front steps');
    expect(text(drafted)).toContain('15 pts');
    expect(text(drafted)).toContain('Mow the lawn');
    expect(text(drafted)).toContain('7.50');
    expect(text(drafted)).toContain('weekly · 10 min · proof: photo · age ~9');
    expect(alerts(drafted)).toEqual([]);

    // A refusal is said, and the old draft goes with it.
    actions.generatePlanAction.mockResolvedValueOnce({ items: [], error: 'AI is temporarily unavailable.' });
    await click(byName(page(), 'Generate', 'button'));
    const refused = page();
    expect(alerts(refused)).toEqual(['AI is temporarily unavailable.']);
    expect(text(refused)).not.toContain('Sweep the porch');
    expect(text(refused)).not.toContain('Mow the lawn');
  });

  it('CONTROL-B1E04ADBCE6C Add files that suggestion as a chore and marks only that row Added, and only once it exists', async () => {
    await draftPlan('Weekly plan for two kids');
    const addMow = rowButton(page(), 'Mow the lawn');
    expect(text(addMow).trim()).toBe('Add');
    expect(addMow.props.disabled).toBe(false);

    // A refusal (a non-parent pricing a chore) is shown and the row stays addable.
    actions.createChoreAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent can set a chore reward.' });
    await click(addMow);
    let tree = page();
    expect(alerts(tree)).toEqual(['Only a parent can set a chore reward.']);
    expect(text(rowButton(tree, 'Mow the lawn')).trim()).toBe('Add');
    expect(rowButton(tree, 'Mow the lawn').props.disabled).toBe(false);

    await click(rowButton(tree, 'Mow the lawn'));
    expect(actions.createChoreAction).toHaveBeenCalledTimes(2);
    const fd = actions.createChoreAction.mock.calls[1][0] as FormData;
    expect(Object.fromEntries(fd.entries())).toEqual({
      title: 'Mow the lawn', instructions: 'Front and back, bag the clippings', difficulty: 'hard',
      est_minutes: '45', points: '40', reward_mode: 'fixed_cash', cash_cents: '750',
      proof_required: 'before_after', safety_level: 'parent_required', recurrence: 'monthly',
    });
    tree = page();
    expect(alerts(tree)).toEqual([]);
    expect(text(rowButton(tree, 'Mow the lawn')).trim()).toBe('Added ✓');
    expect(rowButton(tree, 'Mow the lawn').props.disabled).toBe(true);
    // The other suggestion is untouched.
    expect(text(rowButton(tree, 'Sweep the porch')).trim()).toBe('Add');
    expect(rowButton(tree, 'Sweep the porch').props.disabled).toBe(false);

    // A points chore with auto-approve carries its score and no cash.
    await click(rowButton(tree, 'Sweep the porch'));
    const sweepFd = actions.createChoreAction.mock.calls[2][0] as FormData;
    expect(Object.fromEntries(sweepFd.entries())).toEqual({
      title: 'Sweep the porch', instructions: 'Brush leaves off the front steps', difficulty: 'easy',
      est_minutes: '10', points: '15', reward_mode: 'fixed_points',
      proof_required: 'photo', safety_level: 'none', recurrence: 'weekly', auto_approve_score: '85',
    });
    expect(text(rowButton(page(), 'Sweep the porch')).trim()).toBe('Added ✓');

    // A fresh draft starts with nothing marked added.
    await click(byName(page(), 'Generate', 'button'));
    expect(text(rowButton(page(), 'Mow the lawn')).trim()).toBe('Add');
    expect(text(rowButton(page(), 'Sweep the porch')).trim()).toBe('Add');
  });
});
