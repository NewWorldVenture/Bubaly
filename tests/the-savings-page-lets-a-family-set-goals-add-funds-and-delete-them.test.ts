// components/finance/savings-view.tsx — the Savings Goals page. A family sets a
// goal (a name, an icon, a target, what is already saved and an optional date),
// adds funds to it, and deletes it. Every write goes through a money server
// action (app/(app)/dashboard/billing/actions.ts); the list itself is read in
// the browser from `savings_goals`.
//
// The REAL SavingsView, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the three server
// actions (which here write the in-memory database, as the real ones write the
// real one), the realtime hook, the Supabase client, app context, toast, the
// locale provider, the UI primitives (plain host elements), and the browser's
// own `confirm` and `window.location`.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { stepUpPath } from '@/lib/auth/mfa';
import { describeActionError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: true; id: string } | { ok: false; error: string; stepUp?: string };
type GoalInput = { name: string; targetAmount: number; currentAmount: number; targetDate: string | null; emoji: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ create: vi.fn(), contribute: vi.fn(), remove: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
vi.mock('@/app/(app)/dashboard/billing/actions', () => ({
  createSavingsGoalAction: actions.create,
  contributeToGoalAction: actions.contribute,
  deleteSavingsGoalAction: actions.remove,
}));

const { SavingsView } = await import('@/components/finance/savings-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

let db: ReturnType<typeof createInMemorySupabase>;
let confirmAnswer: boolean;
let asked: string[];

const BEACH = { id: 'goal-a', family_id: FAMILY, name: 'Beach trip', emoji: '🏖️', target_amount: 2000, current_amount: 500, target_date: '2027-07-04', created_at: '2026-11-01T00:00:00Z' };
const CAR = { id: 'goal-b', family_id: FAMILY, name: 'New car', emoji: null, target_amount: 10000, current_amount: 0, target_date: null, created_at: '2026-10-01T00:00:00Z' };

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  confirmAnswer = true;
  asked = [];
  vi.stubGlobal('confirm', (question: string) => { asked.push(question); return confirmAnswer; });
  // What the real actions do to the table, so a re-read shows their effect.
  actions.create.mockReset().mockImplementation(async (input: GoalInput): Promise<Result> => {
    await db.from('savings_goals').insert({ id: 'goal-new', family_id: FAMILY, name: input.name, emoji: input.emoji, target_amount: input.targetAmount, current_amount: input.currentAmount, target_date: input.targetDate, created_at: '2026-12-01T00:00:00Z' });
    return { ok: true, id: 'goal-new' };
  });
  actions.contribute.mockReset().mockImplementation(async (id: string, delta: number): Promise<Result> => {
    const row = db.table('savings_goals').find((goal) => goal.id === id)!;
    row.current_amount = Number(row.current_amount) + delta;
    return { ok: true, id };
  });
  actions.remove.mockReset().mockImplementation(async (id: string): Promise<Result> => {
    db.replace('savings_goals', db.table('savings_goals').filter((goal) => goal.id !== id));
    return { ok: true, id };
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(SavingsView));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const card = (tree: ReactNode, id: string): Node => {
  const found = nodes(tree).find((node) => node.key === id);
  if (!found) throw new Error(`no card for ${id}`);
  return found;
};
const cardNames = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && node.props.className === 'font-semibold').map(text);
const submitButton = (tree: ReactNode): Node => {
  const found = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
};
const pressSubmit = (tree: ReactNode) => (form(tree).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input');
  if (!control) throw new Error(`field ${label} holds no input`);
  return control;
}
/** Type into the field the user reads as `label`, and return the redrawn screen. */
function type(label: string, value: string): ReactNode {
  change(field(screen(), label), value);
  return screen();
}
const dateField = (tree: ReactNode): Node => {
  const found = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'input' && node.props.type === 'date');
  expect(found).toHaveLength(1);
  return found[0];
};

function seedGoals() { db.seed('savings_goals', [BEACH, CAR]); }

/** Open the new-goal dialog from the page header. */
async function openGoalDialog(): Promise<ReactNode> {
  await click(allByName(screen(), t('savings.addGoal'), 'button')[0]);
  const tree = screen();
  expect(dialogTitles(tree)).toEqual([t('savings.addSavingsGoal')]);
  return tree;
}
/** Open the add-funds dialog from one goal's card. */
async function openFunds(id: string): Promise<ReactNode> {
  await click(byName(card(screen(), id), t('savingsView.addFunds'), 'button'));
  return screen();
}

describe('the savings goals page', () => {
  it('shows each goal with its icon, what is saved, the target, the percentage and the date', () => {
    seedGoals();
    const tree = screen();
    expect(cardNames(tree)).toEqual(['Beach trip', 'New car']);
    const beach = text(card(tree, 'goal-a'));
    expect(beach).toContain('🏖️');
    expect(beach).toContain('$500.00');
    expect(beach).toContain('$2,000.00');
    expect(beach).toContain('25%');
    expect(beach).toContain('Jul 4, 2027');
    const car = text(card(tree, 'goal-b'));
    // A goal saved without an icon falls back to the target.
    expect(car).toContain('🎯');
    expect(car).toContain('$0.00');
    expect(car).toContain('0%');
    expect(car).not.toContain('2027');
  });

  it('a failed read shows the error with a retry that re-reads the goals', async () => {
    seedGoals();
    h.readErrors = { savings_goals: 'network down' };
    const broken = screen();
    expect(has(broken, t('savingsView.couldNotLoadSavingsGoals'))).toBe(true);
    expect(cardNames(broken)).toEqual([]);
    await click(byName(broken, 'Try again', 'button'));
    expect(h.refreshes).toEqual(['savings_goals']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(cardNames(healed)).toEqual(['Beach trip', 'New car']);
  });

  describe('opening the new-goal dialog', () => {
    it('CONTROL-2433998DFA57 the header "Add goal" button opens the new-goal dialog', async () => {
      seedGoals();
      const tree = screen();
      expect(dialogs(tree)).toHaveLength(0);
      const buttons = allByName(tree, t('savings.addGoal'), 'button');
      // With goals on the page the header button is the only one.
      expect(buttons).toHaveLength(1);
      await click(buttons[0]);
      expect(dialogTitles(screen())).toEqual(['Add Savings Goal']);
    });

    it('CONTROL-2CF408C50938 the empty page offers its own "Add goal" button, which opens the new-goal dialog', async () => {
      const tree = screen();
      expect(has(tree, t('savings.noSavingsGoals'))).toBe(true);
      expect(has(tree, t('savingsView.createAGoalToStart'))).toBe(true);
      const buttons = allByName(tree, t('savings.addGoal'), 'button');
      expect(buttons).toHaveLength(2);
      expect(dialogs(tree)).toHaveLength(0);
      await click(buttons[1]);
      expect(dialogTitles(screen())).toEqual(['Add Savings Goal']);
    });

    it('CONTROL-443B9FBBEB17 the new-goal dialog opens blank, with the target icon picked and nothing to create yet', async () => {
      seedGoals();
      const tree = await openGoalDialog();
      expect(field(tree, t('savings.goalName')).props.value).toBe('');
      expect(field(tree, t('savings.target')).props.value).toBe('');
      expect(field(tree, t('savings.saved')).props.value).toBe('');
      expect(dateField(tree).props.value).toBe('');
      expect(String(byName(tree, '🎯', 'button').props.className)).toContain('ring-2');
      expect(submitButton(tree).props.disabled).toBe(true);
      expect(actions.create).not.toHaveBeenCalled();
    });

    it('CONTROL-831E1154BFA8 dismissing the new-goal dialog closes it without saving anything', async () => {
      seedGoals();
      const tree = await openGoalDialog();
      (dialogs(tree)[0].props.onClose as () => void)();
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(cardNames(after)).toEqual(['Beach trip', 'New car']);
      expect(actions.create).not.toHaveBeenCalled();
    });
  });

  describe('the new-goal form', () => {
    it('CONTROL-F3BF684BE088 the goal name is required, and is saved trimmed', async () => {
      await openGoalDialog();
      const name = field(screen(), 'Goal name');
      expect(name.props.required).toBe(true);
      expect(name.props.placeholder).toBe(t('savingsView.familyVacation'));
      type(t('savings.target'), '900');
      // A target alone, or a name of only spaces, is not a goal yet.
      expect(submitButton(screen()).props.disabled).toBe(true);
      expect(submitButton(type('Goal name', '   ')).props.disabled).toBe(true);
      const ready = type('Goal name', '  Summer camp ');
      expect(field(ready, 'Goal name').props.value).toBe('  Summer camp ');
      expect(submitButton(ready).props.disabled).toBe(false);
      await submit(form(ready));
      expect(actions.create).toHaveBeenCalledTimes(1);
      expect((actions.create.mock.calls[0][0] as GoalInput).name).toBe('Summer camp');
    });

    it('CONTROL-B99D7DB8D901 an icon button picks that icon for the goal, and the picked one is marked', async () => {
      const tree = await openGoalDialog();
      const icons = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'button' && node.props.onClick && !/[a-z]/i.test(text(node)));
      expect(icons.map(text)).toEqual(['🎯', '🏖️', '🚗', '🏠', '🎓', '🎁', '💍', '🎄', '💻', '⚽']);
      await click(byName(tree, '🚗', 'button'));
      const picked = screen();
      expect(String(byName(picked, '🚗', 'button').props.className)).toContain('ring-2');
      expect(String(byName(picked, '🎯', 'button').props.className)).not.toContain('ring-2');
      type('Goal name', 'Road trip');
      await submit(form(type(t('savings.target'), '400')));
      expect((actions.create.mock.calls[0][0] as GoalInput).emoji).toBe('🚗');
    });

    it('CONTROL-A43A58280DC1 the target amount is a required number, saved as typed', async () => {
      await openGoalDialog();
      const target = field(screen(), 'Target ($)');
      expect(target.props).toMatchObject({ type: 'number', required: true, step: '0.01' });
      type('Goal name', 'Laptop');
      // A name without a target is not a goal yet.
      expect(submitButton(screen()).props.disabled).toBe(true);
      const ready = type('Target ($)', '1234.56');
      expect(field(ready, 'Target ($)').props.value).toBe('1234.56');
      expect(submitButton(ready).props.disabled).toBe(false);
      await submit(form(ready));
      expect((actions.create.mock.calls[0][0] as GoalInput).targetAmount).toBe(1234.56);
    });

    it('CONTROL-DDDDBE531F8F the amount already saved is optional, and is saved as typed', async () => {
      await openGoalDialog();
      const saved = field(screen(), 'Saved ($)');
      expect(saved.props.type).toBe('number');
      expect(saved.props.required).toBeUndefined();
      type('Goal name', 'Laptop');
      type('Target ($)', '1500');
      const ready = type('Saved ($)', '250.25');
      expect(field(ready, 'Saved ($)').props.value).toBe('250.25');
      await submit(form(ready));
      expect((actions.create.mock.calls[0][0] as GoalInput).currentAmount).toBe(250.25);
    });

    it('CONTROL-7DE416E39E5B the target date is optional, and is saved as the day picked', async () => {
      await openGoalDialog();
      type('Goal name', 'Laptop');
      const tree = type('Target ($)', '1500');
      expect(dateField(tree).props.required).toBeUndefined();
      change(dateField(tree), '2027-03-15');
      const ready = screen();
      expect(dateField(ready).props.value).toBe('2027-03-15');
      await submit(form(ready));
      expect((actions.create.mock.calls[0][0] as GoalInput).targetDate).toBe('2027-03-15');
    });

    it('CONTROL-83AEF90AD38A "Cancel" closes the new-goal dialog and creates nothing', async () => {
      seedGoals();
      await openGoalDialog();
      const tree = type('Goal name', 'Abandoned');
      const cancel = byName(form(tree), t('savings.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.create).not.toHaveBeenCalled();
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-76384C3B52F6 "Create" is the form’s submit: off until there is a name and a target, busy while saving, and done with a toast', async () => {
      const blank = await openGoalDialog();
      const create = submitButton(blank);
      expect(text(create)).toBe('Create');
      expect(create.props.disabled).toBe(true);
      type('Goal name', 'Bikes');
      const ready = type('Target ($)', '600');
      expect(submitButton(ready).props.disabled).toBe(false);

      let answer!: (result: Result) => void;
      actions.create.mockImplementationOnce(() => new Promise<Result>((resolve) => { answer = resolve; }));
      const saving = pressSubmit(ready);
      await settle();
      const busy = submitButton(screen());
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);
      expect(dialogs(screen())).toHaveLength(1);

      answer({ ok: true, id: 'goal-new' });
      await saving;
      expect(h.toasts).toEqual({ success: [t('savingsView.goalCreated')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-D2D64510BEC9 submitting the form creates the goal with everything typed, once', async () => {
      await openGoalDialog();
      type('Goal name', 'Treehouse');
      await click(byName(screen(), '🏠', 'button'));
      type('Target ($)', '3200.5');
      type('Saved ($)', '120');
      change(dateField(screen()), '2027-09-01');
      await submit(form(screen()));
      expect(actions.create.mock.calls).toEqual([[{ name: 'Treehouse', targetAmount: 3200.5, currentAmount: 120, targetDate: '2027-09-01', emoji: '🏠' }]]);
      expect(db.table('savings_goals').map((goal) => goal.name)).toEqual(['Treehouse']);
      expect(h.toasts.success).toEqual(['Goal created']);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      // `savings_goals` is not in the realtime publication: the page has to re-read to show it.
      expect(cardNames(after)).toEqual(['Treehouse']);
      const made = text(card(after, 'goal-new'));
      expect(made).toContain('🏠');
      expect(made).toContain('$120.00');
      expect(made).toContain('$3,200.50');
      expect(made).toContain('Sep 1, 2027');
      expect(has(after, t('savings.noSavingsGoals'))).toBe(false);
    });

    it('a create request that never answers is reported, frees the button, keeps what was typed and re-reads the list', async () => {
      await openGoalDialog();
      type('Goal name', 'Bikes');
      const ready = type('Target ($)', '600');
      const lost = new Error('Failed to fetch');
      // It may have landed on the server all the same.
      actions.create.mockImplementationOnce(async () => {
        await db.from('savings_goals').insert({ id: 'goal-new', family_id: FAMILY, name: 'Bikes', emoji: '🎯', target_amount: 600, current_amount: 0, target_date: null, created_at: '2026-12-01T00:00:00Z' });
        throw lost;
      });
      await submit(form(ready));
      expect(h.toasts).toEqual({ success: [], error: [describeActionError(lost, t('actions.couldNotCreateThatSavings'))] });
      const after = screen();
      expect(dialogTitles(after)).toEqual(['Add Savings Goal']);
      expect(field(after, 'Goal name').props.value).toBe('Bikes');
      expect(submitButton(after).props.disabled).toBe(false);
      expect(submitButton(after).props['data-loading']).toBe(false);
      expect(h.refreshes).toEqual(['savings_goals']);
      expect(cardNames(after)).toEqual(['Bikes']);
    });

    it('a goal with no saved amount and no date is created at zero with no date', async () => {
      await openGoalDialog();
      type('Goal name', 'Rainy day');
      await submit(form(type('Target ($)', '50')));
      expect(actions.create.mock.calls).toEqual([[{ name: 'Rainy day', targetAmount: 50, currentAmount: 0, targetDate: null, emoji: '🎯' }]]);
    });

    it('a form submitted without a name or a target is refused with a message, and nothing is sent', async () => {
      const blank = await openGoalDialog();
      // Enter in a field submits the form even though the button is disabled.
      await submit(form(blank));
      await submit(form(type('Goal name', 'No target')));
      expect(actions.create).not.toHaveBeenCalled();
      expect(h.toasts).toEqual({ success: [], error: ['Add a name and target', 'Add a name and target'] });
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('a refused goal says why, keeps the dialog and what was typed, and frees the button', async () => {
      await openGoalDialog();
      type('Goal name', 'Bikes');
      const ready = type('Target ($)', '600');
      actions.create.mockResolvedValueOnce({ ok: false, error: 'You already have a goal with that name.' });
      await submit(form(ready));
      expect(h.toasts).toEqual({ success: [], error: ['You already have a goal with that name.'] });
      const after = screen();
      expect(dialogTitles(after)).toEqual(['Add Savings Goal']);
      expect(field(after, 'Goal name').props.value).toBe('Bikes');
      expect(field(after, 'Target ($)').props.value).toBe('600');
      expect(submitButton(after).props.disabled).toBe(false);
      expect(submitButton(after).props['data-loading']).toBe(false);
    });

    it('a goal refused for want of a second factor sends the parent to enter their code and back to this page', async () => {
      const assign = vi.fn();
      vi.stubGlobal('window', { location: { assign, pathname: '/dashboard/savings', search: '' } });
      await openGoalDialog();
      type('Goal name', 'Bikes');
      actions.create.mockResolvedValueOnce({ ok: false, error: 'Enter your code first.', stepUp: '/dashboard/billing' });
      await submit(form(type('Target ($)', '600')));
      expect(h.toasts.error).toEqual(['Enter your code first.']);
      expect(assign.mock.calls).toEqual([[stepUpPath('/dashboard/savings')]]);
    });
  });

  describe('a goal card', () => {
    it('CONTROL-FF26AB3FF1B4 the bin asks first, then deletes that goal and says so; declined, refused or lost, it says what happened', async () => {
      seedGoals();
      const bin = byName(card(screen(), 'goal-b'), t('savingsView.delete'), 'button');
      expect(bin.props['aria-label']).toBe('Delete');

      // Declined: nothing is sent.
      confirmAnswer = false;
      await click(bin);
      expect(asked).toEqual(['Delete this goal?']);
      expect(actions.remove).not.toHaveBeenCalled();
      expect(h.toasts).toEqual({ success: [], error: [] });

      // Refused by the server: the reason is shown, and the goal is still there.
      confirmAnswer = true;
      actions.remove.mockResolvedValueOnce({ ok: false, error: 'Only a parent can delete a goal.' });
      await click(bin);
      expect(actions.remove.mock.calls).toEqual([['goal-b']]);
      expect(h.toasts).toEqual({ success: [], error: ['Only a parent can delete a goal.'] });
      expect(cardNames(screen())).toEqual(['Beach trip', 'New car']);

      // No answer at all: said so, and the list is re-read because the delete may have landed.
      const lost = new Error('Failed to fetch');
      actions.remove.mockRejectedValueOnce(lost);
      await click(bin);
      expect(h.toasts.error[1]).toBe(describeActionError(lost, t('actions.couldNotRemoveThatSavings')));
      expect(h.toasts.success).toEqual([]);
      expect(h.refreshes).toEqual(['savings_goals']);

      // Accepted: that goal, and only that goal, is deleted.
      await click(bin);
      expect(actions.remove.mock.calls).toEqual([['goal-b'], ['goal-b'], ['goal-b']]);
      expect(asked).toHaveLength(4);
      expect(h.toasts.success).toEqual(['Deleted']);
      expect(db.table('savings_goals').map((goal) => goal.id)).toEqual(['goal-a']);
      // …and it leaves the page, without a reload.
      expect(cardNames(screen())).toEqual(['Beach trip']);
    });

    it('CONTROL-6A998D870847 "Add funds" on a card opens the add-funds dialog for that goal', async () => {
      seedGoals();
      expect(dialogs(screen())).toHaveLength(0);
      const forCar = await openFunds('goal-b');
      expect(dialogTitles(forCar)).toEqual(['Add to New car']);
      (dialogs(forCar)[0].props.onClose as () => void)();
      expect(dialogTitles(await openFunds('goal-a'))).toEqual(['Add to Beach trip']);
    });
  });

  describe('the add-funds dialog', () => {
    it('CONTROL-BF40E93AE3A3 the add-funds dialog sends the amount to the goal it was opened from, not to another', async () => {
      seedGoals();
      await openFunds('goal-b');
      await submit(form(type(t('savings.amount'), '75.5')));
      expect(actions.contribute.mock.calls).toEqual([['goal-b', 75.5]]);
      expect(db.table('savings_goals').map((goal) => [goal.id, goal.current_amount])).toEqual([['goal-a', 500], ['goal-b', 75.5]]);
    });

    it('CONTROL-A0874146FF8A dismissing the add-funds dialog closes it without adding anything', async () => {
      seedGoals();
      const tree = await openFunds('goal-a');
      expect(dialogTitles(tree)).toEqual([t('itemAction.addTo', { name: 'Beach trip' })]);
      (dialogs(tree)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.contribute).not.toHaveBeenCalled();
    });

    it('CONTROL-3077C27FCAB9 submitting the add-funds form adds the amount once, says "Updated" and closes the dialog', async () => {
      seedGoals();
      await openFunds('goal-a');
      const ready = type('Amount ($)', '40');
      let answer!: (result: Result) => void;
      // The server applies the delta, and answers only when the test lets it.
      actions.contribute.mockImplementationOnce((id: string, delta: number) => new Promise<Result>((resolve) => {
        answer = (result) => {
          const row = db.table('savings_goals').find((goal) => goal.id === id)!;
          row.current_amount = Number(row.current_amount) + delta;
          resolve(result);
        };
      }));
      // Enter pressed twice before the first answer: a contribution is a delta, so it must go once.
      const first = pressSubmit(ready);
      const second = pressSubmit(ready);
      await settle();
      expect(actions.contribute.mock.calls).toEqual([['goal-a', 40]]);
      answer({ ok: true, id: 'goal-a' });
      await Promise.all([first, second]);
      expect(actions.contribute).toHaveBeenCalledTimes(1);
      expect(h.toasts).toEqual({ success: ['Updated'], error: [] });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      // The card shows the new total and percentage, without a reload.
      const beach = text(card(after, 'goal-a'));
      expect(beach).toContain('$540.00');
      expect(beach).toContain('27%');
      expect(beach).not.toContain('$500.00');
    });

    it('CONTROL-2057AEC8AE27 the amount is a required number, added as typed', async () => {
      seedGoals();
      const tree = await openFunds('goal-a');
      const amount = field(tree, 'Amount ($)');
      expect(amount.props).toMatchObject({ type: 'number', required: true, step: '0.01', value: '' });
      const ready = type('Amount ($)', '62.5');
      expect(field(ready, 'Amount ($)').props.value).toBe('62.5');
      await submit(form(ready));
      expect(actions.contribute.mock.calls).toEqual([['goal-a', 62.5]]);
    });

    it('CONTROL-883BBE004297 "Cancel" closes the add-funds dialog and adds nothing', async () => {
      seedGoals();
      await openFunds('goal-a');
      const tree = type('Amount ($)', '15');
      const cancel = byName(form(tree), t('savings.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.contribute).not.toHaveBeenCalled();
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-434682849514 "Add funds" is the form’s submit: off until an amount is typed, busy while it is sent, and a lost request is reported with the dialog left open', async () => {
      seedGoals();
      const blank = await openFunds('goal-a');
      const add = submitButton(blank);
      expect(text(add)).toBe('Add funds');
      expect(add.props.disabled).toBe(true);
      const ready = type('Amount ($)', '30');
      expect(submitButton(ready).props.disabled).toBe(false);

      let fail!: (cause: Error) => void;
      actions.contribute.mockImplementationOnce(() => new Promise<Result>((_resolve, reject) => { fail = reject; }));
      const sending = pressSubmit(ready);
      await settle();
      const busy = submitButton(screen());
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);

      fail(new Error('Failed to fetch'));
      await sending;
      expect(actions.contribute.mock.calls).toEqual([['goal-a', 30]]);
      expect(h.toasts).toEqual({ success: [], error: ['Could not update that savings goal.'] });
      const after = screen();
      // It may have landed, so the dialog and the amount stay for the parent to decide.
      expect(dialogTitles(after)).toEqual(['Add to Beach trip']);
      expect(field(after, 'Amount ($)').props.value).toBe('30');
      expect(submitButton(after).props.disabled).toBe(false);
      expect(submitButton(after).props['data-loading']).toBe(false);
      // …and the list is re-read, so the card shows what the server holds.
      expect(h.refreshes).toEqual(['savings_goals']);
    });

    it('a refused contribution says why, is not reported as added, and keeps the dialog and the amount', async () => {
      seedGoals();
      await openFunds('goal-a');
      actions.contribute.mockResolvedValueOnce({ ok: false, error: 'That savings goal could not be found.' });
      await submit(form(type('Amount ($)', '30')));
      expect(h.toasts).toEqual({ success: [], error: ['That savings goal could not be found.'] });
      const after = screen();
      expect(dialogTitles(after)).toEqual(['Add to Beach trip']);
      expect(field(after, 'Amount ($)').props.value).toBe('30');
      expect(submitButton(after).props.disabled).toBe(false);
    });
  });
});
