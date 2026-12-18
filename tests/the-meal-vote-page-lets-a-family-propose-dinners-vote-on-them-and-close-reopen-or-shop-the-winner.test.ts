// app/(app)/dashboard/recipes/vote/vote-client.tsx — Meal Voting. A family
// proposes dinners (from the recipe vault or as free text), each member votes
// yes / maybe / no on every option, and a vote is closed (stamping the winner),
// reopened, or its winning recipe sent to the grocery list.
//
// The REAL MealVoteClient and its CreateVoteModal, rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// page's server actions (./actions), app context, toast, the locale provider
// and the UI primitives (plain host elements). The tally (lib/recipes/voting)
// and the grocery summary (lib/groceries/add-summary) are real.
//
// The votes arrive as props from the server page; every action revalidates
// /dashboard/recipes/vote, which is how Next re-renders the page with the new
// rows. A test re-renders with the rows the server would now read where it
// asserts the screen after a write.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeGroceryAdd } from '@/lib/groceries/add-summary';
import { byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  createMealVote: vi.fn(),
  castBallot: vi.fn(),
  closeMealVote: vi.fn(),
  reopenMealVote: vi.fn(),
  addWinnerToGrocery: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/recipes/vote/actions', () => actions);

const { MealVoteClient } = await import('@/app/(app)/dashboard/recipes/vote/vote-client');
type VoteView = Parameters<typeof MealVoteClient>[0]['votes'][number];
type Recipe = Parameters<typeof MealVoteClient>[0]['recipes'][number];

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'parent', is_active: true, color: null, birthday: null };

const RECIPES: Recipe[] = [
  { id: 'recipe-tacos', name: 'Taco night', photoUrl: null },
  { id: 'recipe-lasagne', name: 'Lasagne', photoUrl: 'https://img.invalid/lasagne.jpg' },
  { id: 'recipe-curry', name: 'Green curry', photoUrl: null },
];

function openVote(): VoteView {
  return {
    id: 'vote-friday', title: 'Friday dinner', status: 'open', mealDate: '2026-12-19', mealType: 'dinner', winnerOptionId: null,
    options: [
      { id: 'opt-tacos', recipeId: 'recipe-tacos', label: 'Taco night', photoUrl: null },
      { id: 'opt-pizza', recipeId: null, label: 'Pizza', photoUrl: null },
    ],
    // Tacos: Ada yes, Ben no (score 0.5). Pizza: Ben yes (score 1) — Pizza leads.
    ballots: [
      { optionId: 'opt-tacos', memberId: 'member-1', choice: 'yes' },
      { optionId: 'opt-tacos', memberId: 'member-2', choice: 'no' },
      { optionId: 'opt-pizza', memberId: 'member-2', choice: 'yes' },
    ],
  };
}

function closedVote(): VoteView {
  return {
    id: 'vote-sunday', title: 'Sunday lunch', status: 'closed', mealDate: null, mealType: null, winnerOptionId: 'opt-lasagne',
    options: [
      { id: 'opt-lasagne', recipeId: 'recipe-lasagne', label: 'Lasagne', photoUrl: null },
      { id: 'opt-soup', recipeId: null, label: 'Soup', photoUrl: null },
    ],
    ballots: [{ optionId: 'opt-lasagne', memberId: 'member-1', choice: 'yes' }],
  };
}

let votes: VoteView[];

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  votes = [openVote(), closedVote()];
  for (const fn of Object.values(actions)) fn.mockReset();
  actions.createMealVote.mockResolvedValue({ ok: true, id: 'vote-new' });
  actions.castBallot.mockResolvedValue({ ok: true });
  actions.closeMealVote.mockResolvedValue({ ok: true });
  actions.reopenMealVote.mockResolvedValue({ ok: true });
  actions.addWinnerToGrocery.mockResolvedValue({ ok: true, added: 3, skipped: [] });
});
afterEach(() => { vi.restoreAllMocks(); });

const screen = (list: VoteView[] = votes, recipes: Recipe[] = RECIPES) =>
  render(h.hooks, createElement(MealVoteClient, { votes: list, recipes }));

/** One vote's card, by its title. */
function card(tree: ReactNode, title: string): Node {
  const found = nodes(tree).filter((n) => n.type === 'div' && String(n.props.className).includes('rounded-2xl border border-border bg-surface')
    && nodes(n).some((p) => p.type === 'p' && text(p) === title));
  expect(found).toHaveLength(1);
  return found[0];
}

/** One option's row inside a card, by its label. */
function optionRow(scope: ReactNode, label: string): Node {
  const found = nodes(scope).filter((n) => n.type === 'div' && String(n.props.className).includes('rounded-xl border p-3')
    && nodes(n).some((s) => s.type === 'span' && String(s.props.className).includes('flex-1') && text(s) === label));
  expect(found).toHaveLength(1);
  return found[0];
}

const dialogs = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'dialog');
const byPlaceholder = (tree: ReactNode, placeholder: string, type = 'input') => {
  const found = nodes(tree).filter((n) => n.type === type && n.props.placeholder === placeholder);
  expect(found).toHaveLength(1);
  return found[0];
};
const type = (field: Node, value: string) => (field.props.onChange as (e: unknown) => void)({ target: { value } });
const tick = (box: Node, checked: boolean) => (box.props.onChange as (e: unknown) => void)({ target: { checked } });

/** Open the New meal vote dialog from the header button. */
async function openCreate() {
  await click(byName(screen(), 'New vote', 'button'));
  const tree = screen();
  expect(dialogs(tree)).toHaveLength(1);
  return tree;
}

/** A recipe's checkbox in the dialog, by the name its label shows. */
function recipeBox(tree: ReactNode, name: string): { label: Node; box: Node } {
  const labels = nodes(dialogs(tree)[0]).filter((n) => n.type === 'label' && nodes(n).some((s) => s.type === 'span' && text(s) === name));
  expect(labels).toHaveLength(1);
  const boxes = nodes(labels[0]).filter((n) => n.type === 'input' && n.props.type === 'checkbox');
  expect(boxes).toHaveLength(1);
  return { label: labels[0], box: boxes[0] };
}

describe('the meal vote page', () => {
  it('shows each vote with its date, its state, its tallies and the leading option', () => {
    const tree = screen();
    const friday = card(tree, 'Friday dinner');
    expect(text(friday)).toContain('2026-12-19 · dinner · Open');
    expect(text(optionRow(friday, 'Taco night'))).toContain('👍 1 · 🤷 0 · 👎 1');
    expect(text(optionRow(friday, 'Pizza'))).toContain('👍 1 · 🤷 0 · 👎 0');
    // The live leader is the one framed as the winner.
    expect(String(optionRow(friday, 'Pizza').props.className)).toContain('border-brand/50');
    expect(String(optionRow(friday, 'Taco night').props.className)).not.toContain('border-brand/50');
    const sunday = card(tree, 'Sunday lunch');
    expect(text(sunday)).toContain('No date set · Closed');
    expect(String(optionRow(sunday, 'Lasagne').props.className)).toContain('border-brand/50');
  });

  it('shows the empty state when the family has no votes yet', () => {
    const tree = screen([]);
    expect(has(tree, 'No votes yet — start one to settle dinner.')).toBe(true);
  });

  it('CONTROL-50BAF0FD2DD4 the New vote button opens the New meal vote dialog', async () => {
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    const button = byName(tree, 'New vote', 'button');
    expect(button.props.disabled).toBe(false);
    await click(button);
    const opened = screen();
    expect(dialogs(opened)).toHaveLength(1);
    expect(dialogs(opened)[0].props['aria-label']).toBe('New meal vote');
  });

  it('CONTROL-F62472407C5F the Grocery button on a closed vote sends the winner to the grocery list and says what it added', async () => {
    const sunday = card(screen(), 'Sunday lunch');
    const grocery = byName(sunday, 'Grocery', 'button');
    expect(grocery.props.disabled).toBe(false);
    // Only a closed vote offers it.
    expect(() => byName(card(screen(), 'Friday dinner'), 'Grocery', 'button')).toThrow();

    await click(grocery);
    expect(actions.addWinnerToGrocery).toHaveBeenCalledTimes(1);
    expect(actions.addWinnerToGrocery).toHaveBeenCalledWith('vote-sunday');
    expect(h.toasts.success).toEqual(['Added 3 items to your grocery list']);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-F62472407C5F the Grocery button says so when everything was already on the list', async () => {
    actions.addWinnerToGrocery.mockResolvedValueOnce({ ok: true, added: 0, skipped: ['pasta', 'tomatoes'] });
    await click(byName(card(screen(), 'Sunday lunch'), 'Grocery', 'button'));
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toEqual([describeGroceryAdd({ added: 0, skipped: ['pasta', 'tomatoes'] })]);
    expect(h.toasts.error).toEqual(['All 2 items were already on your list']);
  });

  it('CONTROL-F62472407C5F the Grocery button shows the refusal the action gives', async () => {
    actions.addWinnerToGrocery.mockResolvedValueOnce({ ok: false, error: 'The winning option is not a saved recipe.' });
    await click(byName(card(screen(), 'Sunday lunch'), 'Grocery', 'button'));
    expect(h.toasts.error).toEqual(['The winning option is not a saved recipe.']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-EFEED10FD68C the Reopen button reopens that closed vote and the page then offers ballots on it again', async () => {
    const reopen = byName(card(screen(), 'Sunday lunch'), 'Reopen', 'button');
    expect(reopen.props.disabled).toBe(false);
    expect(nodes(card(screen(), 'Sunday lunch')).filter((n) => n.type === 'button' && text(n).trim() === 'yes')).toHaveLength(0);

    await click(reopen);
    expect(actions.reopenMealVote).toHaveBeenCalledTimes(1);
    expect(actions.reopenMealVote).toHaveBeenCalledWith('vote-sunday');
    expect(actions.closeMealVote).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([]);

    // What the revalidated page reads now: open, winner cleared.
    const after = screen([openVote(), { ...closedVote(), status: 'open', winnerOptionId: null }]);
    const sunday = card(after, 'Sunday lunch');
    expect(text(sunday)).toContain('Open');
    expect(() => byName(sunday, 'Reopen', 'button')).toThrow();
    expect(byName(sunday, 'Close & pick winner', 'button')).toBeTruthy();
    expect(nodes(sunday).filter((n) => n.type === 'button' && text(n).trim() === 'yes')).toHaveLength(2);
  });

  it('CONTROL-EFEED10FD68C the Reopen button shows the refusal when the vote could not be reopened', async () => {
    actions.reopenMealVote.mockResolvedValueOnce({ ok: false, error: 'Could not reopen that vote.' });
    await click(byName(card(screen(), 'Sunday lunch'), 'Reopen', 'button'));
    expect(h.toasts.error).toEqual(['Could not reopen that vote.']);
  });

  it('CONTROL-B8A6255E1F97 the Close & pick winner button closes that open vote and confirms it', async () => {
    const close = byName(card(screen(), 'Friday dinner'), 'Close & pick winner', 'button');
    expect(close.props.disabled).toBe(false);
    expect(() => byName(card(screen(), 'Sunday lunch'), 'Close & pick winner', 'button')).toThrow();

    await click(close);
    expect(actions.closeMealVote).toHaveBeenCalledTimes(1);
    expect(actions.closeMealVote).toHaveBeenCalledWith('vote-friday');
    expect(h.toasts.success).toEqual(['Vote closed']);

    // The revalidated page: closed, Pizza stamped the winner, no more ballots.
    const after = screen([{ ...openVote(), status: 'closed', winnerOptionId: 'opt-pizza' }, closedVote()]);
    const friday = card(after, 'Friday dinner');
    expect(text(friday)).toContain('Closed');
    expect(byName(friday, 'Grocery', 'button')).toBeTruthy();
    expect(nodes(friday).filter((n) => n.type === 'button' && ['yes', 'maybe', 'no'].includes(text(n).trim()))).toHaveLength(0);
    expect(String(optionRow(friday, 'Pizza').props.className)).toContain('border-brand/50');
  });

  it('CONTROL-B8A6255E1F97 the Close & pick winner button shows the refusal and no "closed" toast on failure', async () => {
    actions.closeMealVote.mockResolvedValueOnce({ ok: false, error: 'Could not close that vote.' });
    await click(byName(card(screen(), 'Friday dinner'), 'Close & pick winner', 'button'));
    expect(h.toasts.error).toEqual(['Could not close that vote.']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-E2D8EE88E3BF the yes / maybe / no buttons cast this member\'s ballot on that option and mark the choice they hold', async () => {
    const friday = card(screen(), 'Friday dinner');
    const tacos = optionRow(friday, 'Taco night');
    const pizza = optionRow(friday, 'Pizza');
    const choices = (row: Node) => nodes(row).filter((n) => n.type === 'button').map((n) => text(n).trim());
    expect(choices(tacos)).toEqual(['yes', 'maybe', 'no']);
    expect(choices(pizza)).toEqual(['yes', 'maybe', 'no']);
    // Ada voted yes on tacos: that one is marked, nothing on pizza is.
    expect(String(byName(tacos, 'yes', 'button').props.className)).toContain('bg-emerald-500/15');
    expect(String(byName(pizza, 'yes', 'button').props.className)).not.toContain('bg-emerald-500/15');

    await click(byName(pizza, 'maybe', 'button'));
    expect(actions.castBallot).toHaveBeenCalledTimes(1);
    expect(actions.castBallot).toHaveBeenCalledWith({ voteId: 'vote-friday', optionId: 'opt-pizza', choice: 'maybe' });

    await click(byName(optionRow(card(screen(), 'Friday dinner'), 'Taco night'), 'no', 'button'));
    expect(actions.castBallot).toHaveBeenLastCalledWith({ voteId: 'vote-friday', optionId: 'opt-tacos', choice: 'no' });
    expect(h.toasts.error).toEqual([]);

    // The revalidated page shows Ada's maybe on pizza, marked and counted.
    const next = openVote();
    next.ballots.push({ optionId: 'opt-pizza', memberId: 'member-1', choice: 'maybe' });
    const after = optionRow(card(screen([next]), 'Friday dinner'), 'Pizza');
    expect(String(byName(after, 'maybe', 'button').props.className)).toContain('bg-amber-500/15');
    expect(text(after)).toContain('👍 1 · 🤷 1 · 👎 0');
  });

  it('CONTROL-E2D8EE88E3BF a refused ballot is shown to the voter', async () => {
    actions.castBallot.mockResolvedValueOnce({ ok: false, error: 'That vote is closed.' });
    await click(byName(optionRow(card(screen(), 'Friday dinner'), 'Pizza'), 'yes', 'button'));
    expect(h.toasts.error).toEqual(['That vote is closed.']);
  });

  it('CONTROL-F3F254284163 the create dialog is mounted only once asked for, and a created vote closes it', async () => {
    expect(dialogs(screen())).toHaveLength(0);
    let tree: ReactNode = await openCreate();
    type(byPlaceholder(tree, 'e.g. Friday dinner'), 'Movie night');
    tree = screen();
    type(byPlaceholder(tree, 'Pizza night\nTacos', 'textarea'), 'Burgers\nRamen');
    await click(byName(screen(), 'Create vote', 'button'));
    expect(actions.createMealVote).toHaveBeenCalledTimes(1);
    expect(h.toasts.success).toEqual(['Vote created']);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-61E25010AF8C the dialog\'s own close dismisses it without creating anything', async () => {
    const tree = await openCreate();
    const dialog = dialogs(tree)[0];
    expect(dialog.props['aria-label']).toBe('New meal vote');
    (dialog.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(actions.createMealVote).not.toHaveBeenCalled();
  });

  it('CONTROL-6BF344902109 the title field\'s text is the new vote\'s title, and a blank title is refused', async () => {
    let tree: ReactNode = await openCreate();
    type(byPlaceholder(tree, 'Pizza night\nTacos', 'textarea'), 'Burgers\nRamen');
    // Blank first: refused out loud, nothing sent.
    await click(byName(screen(), 'Create vote', 'button'));
    expect(actions.createMealVote).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual(['Add a title.']);

    tree = screen();
    const title = byPlaceholder(tree, 'e.g. Friday dinner');
    expect(title.props.value).toBe('');
    type(title, 'Saturday pizza party');
    expect(byPlaceholder(screen(), 'e.g. Friday dinner').props.value).toBe('Saturday pizza party');
    await click(byName(screen(), 'Create vote', 'button'));
    expect(actions.createMealVote).toHaveBeenCalledTimes(1);
    expect(actions.createMealVote.mock.calls[0][0].title).toBe('Saturday pizza party');
  });

  it('CONTROL-B06BBA8E4FDD the Date field sets the meal date the vote is created with', async () => {
    let tree: ReactNode = await openCreate();
    const date = nodes(dialogs(tree)[0]).filter((n) => n.type === 'input' && n.props['aria-label'] === 'Date');
    expect(date).toHaveLength(1);
    expect(date[0].props.type).toBe('date');
    expect(date[0].props.value).toBe('');
    type(date[0], '2027-01-15');
    tree = screen();
    type(byPlaceholder(tree, 'e.g. Friday dinner'), 'Birthday dinner');
    type(byPlaceholder(screen(), 'Pizza night\nTacos', 'textarea'), 'Burgers\nRamen');
    await click(byName(screen(), 'Create vote', 'button'));
    expect(actions.createMealVote).toHaveBeenCalledWith({
      title: 'Birthday dinner', mealDate: '2027-01-15',
      options: [{ recipeId: null, label: 'Burgers', photoUrl: null }, { recipeId: null, label: 'Ramen', photoUrl: null }],
    });
  });

  it('CONTROL-57288B1D832E the recipe search narrows the recipe list, and says so when nothing matches', async () => {
    let tree: ReactNode = await openCreate();
    const names = (t: ReactNode) => nodes(dialogs(t)[0]).filter((n) => n.type === 'label').map((n) => text(n).trim());
    expect(names(tree)).toEqual(['Taco night', 'Lasagne', 'Green curry']);
    const search = byPlaceholder(tree, 'Search your recipes…');
    type(search, 'LAS');
    tree = screen();
    expect(byPlaceholder(tree, 'Search your recipes…').props.value).toBe('LAS');
    expect(names(tree)).toEqual(['Lasagne']);
    type(byPlaceholder(tree, 'Search your recipes…'), 'sushi');
    tree = screen();
    expect(names(tree)).toEqual([]);
    expect(has(dialogs(tree)[0], 'No recipes — add free-text options below.')).toBe(true);
  });

  it('CONTROL-6DD4690A40E8 each recipe row is a label naming the recipe around its checkbox', async () => {
    const tree = await openCreate();
    const { label, box } = recipeBox(tree, 'Green curry');
    expect(text(label).trim()).toBe('Green curry');
    expect(box.props.checked).toBe(false);
    // The label is what makes the row clickable: its checkbox is inside it, so
    // a tap anywhere on the row toggles it and the recipe name is its name.
    expect(nodes(label)).toContain(box);
    expect(String(label.props.className)).toContain('cursor-pointer');
  });

  it('CONTROL-3BCA86A96787 ticking recipes makes them options of the vote, with their recipe and photo', async () => {
    let tree: ReactNode = await openCreate();
    tick(recipeBox(tree, 'Lasagne').box, true);
    tree = screen();
    tick(recipeBox(tree, 'Taco night').box, true);
    tree = screen();
    expect(recipeBox(tree, 'Lasagne').box.props.checked).toBe(true);
    expect(recipeBox(tree, 'Taco night').box.props.checked).toBe(true);
    expect(recipeBox(tree, 'Green curry').box.props.checked).toBe(false);
    // Untick one again: it is no longer an option.
    tick(recipeBox(tree, 'Taco night').box, false);
    tick(recipeBox(screen(), 'Green curry').box, true);
    type(byPlaceholder(screen(), 'e.g. Friday dinner'), 'Weeknight');
    await click(byName(screen(), 'Create vote', 'button'));
    expect(actions.createMealVote).toHaveBeenCalledWith({
      title: 'Weeknight', mealDate: null,
      options: [
        { recipeId: 'recipe-lasagne', label: 'Lasagne', photoUrl: 'https://img.invalid/lasagne.jpg' },
        { recipeId: 'recipe-curry', label: 'Green curry', photoUrl: null },
      ],
    });
  });

  it('CONTROL-085301B2D7BF each non-blank line of the free-text box is one more option, and fewer than two options is refused', async () => {
    let tree: ReactNode = await openCreate();
    type(byPlaceholder(tree, 'e.g. Friday dinner'), 'Leftovers?');
    const box = byPlaceholder(screen(), 'Pizza night\nTacos', 'textarea');
    expect(box.props.value).toBe('');
    type(box, '  Fish & chips  \n');
    await click(byName(screen(), 'Create vote', 'button'));
    expect(actions.createMealVote).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual(['Pick at least two options.']);

    tree = screen();
    type(byPlaceholder(tree, 'Pizza night\nTacos', 'textarea'), '  Fish & chips  \n\n  Dumplings\n');
    tick(recipeBox(screen(), 'Taco night').box, true);
    await click(byName(screen(), 'Create vote', 'button'));
    expect(actions.createMealVote).toHaveBeenCalledWith({
      title: 'Leftovers?', mealDate: null,
      options: [
        { recipeId: 'recipe-tacos', label: 'Taco night', photoUrl: null },
        { recipeId: null, label: 'Fish & chips', photoUrl: null },
        { recipeId: null, label: 'Dumplings', photoUrl: null },
      ],
    });
  });

  it('CONTROL-EE9CB7928C6F the Cancel button closes the dialog and creates nothing', async () => {
    const tree = await openCreate();
    type(byPlaceholder(tree, 'e.g. Friday dinner'), 'Abandoned');
    const cancel = byName(dialogs(screen())[0], 'Cancel', 'button');
    expect(cancel.props.disabled).toBe(false);
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(actions.createMealVote).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-22EF72DD8334 the Create vote button sends the vote, shows it is working, and keeps the dialog open with the refusal on failure', async () => {
    let tree: ReactNode = await openCreate();
    type(byPlaceholder(tree, 'e.g. Friday dinner'), 'Picnic');
    type(byPlaceholder(screen(), 'Pizza night\nTacos', 'textarea'), 'Sandwiches\nSalad');
    let answer!: (value: unknown) => void;
    actions.createMealVote.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));

    const create = byName(screen(), 'Create vote', 'button');
    expect(create.props.disabled).toBe(false);
    const running = (create.props.onClick as () => Promise<unknown>)();
    tree = screen();
    const busy = byName(tree, 'Create vote', 'button');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);
    expect(actions.createMealVote).toHaveBeenCalledWith({
      title: 'Picnic', mealDate: null,
      options: [{ recipeId: null, label: 'Sandwiches', photoUrl: null }, { recipeId: null, label: 'Salad', photoUrl: null }],
    });

    answer({ ok: false, error: 'Could not create the vote.' });
    await running;
    await settle();
    tree = screen();
    expect(h.toasts.error).toEqual(['Could not create the vote.']);
    expect(h.toasts.success).toEqual([]);
    expect(dialogs(tree)).toHaveLength(1);
    expect(byName(tree, 'Create vote', 'button').props.disabled).toBe(false);
    // What was typed is still there for the retry.
    expect(byPlaceholder(tree, 'e.g. Friday dinner').props.value).toBe('Picnic');
  });
});

describe('what the meal vote page offers and refuses', () => {
  it('CONTROL-50BAF0FD2DD4 CONTROL-F62472407C5F CONTROL-EFEED10FD68C CONTROL-B8A6255E1F97 CONTROL-E2D8EE88E3BF a guest sees the votes and their tallies but is offered none of the writes the database refuses them', () => {
    Object.assign(h.app, { role: 'guest' });
    h.app.selfMember = { ...ADA, id: 'member-guest', role: 'guest' };
    const tree = screen();
    const friday = card(tree, 'Friday dinner');
    expect(text(optionRow(friday, 'Taco night'))).toContain('👍 1 · 🤷 0 · 👎 1');
    expect(text(card(tree, 'Sunday lunch'))).toContain('Closed');
    expect(nodes(tree).filter((n) => n.type === 'button')).toHaveLength(0);
    for (const name of ['New vote', 'Close & pick winner', 'Reopen', 'Grocery', 'yes', 'maybe', 'no']) {
      expect(() => byName(tree, name, 'button')).toThrow();
    }
  });

  it('CONTROL-22EF72DD8334 more options than a vote can hold are refused out loud, not cut off after "Vote created"', async () => {
    const tree: ReactNode = await openCreate();
    type(byPlaceholder(tree, 'e.g. Friday dinner'), 'Big family dinner');
    tick(recipeBox(screen(), 'Taco night').box, true);
    tick(recipeBox(screen(), 'Lasagne').box, true);
    tick(recipeBox(screen(), 'Green curry').box, true);
    // 3 recipes + 10 lines = 13 options; the action keeps only the first 12.
    type(byPlaceholder(screen(), 'Pizza night\nTacos', 'textarea'),
      ['Pizza', 'Ramen', 'Burgers', 'Sushi', 'Paella', 'Chili', 'Risotto', 'Pho', 'Falafel', 'Gumbo'].join('\n'));
    await click(byName(screen(), 'Create vote', 'button'));
    expect(actions.createMealVote).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual(['Pick at most 12 options.']);
    expect(h.toasts.success).toEqual([]);
    expect(dialogs(screen())).toHaveLength(1);

    // Twelve exactly is a vote.
    type(byPlaceholder(screen(), 'Pizza night\nTacos', 'textarea'),
      ['Pizza', 'Ramen', 'Burgers', 'Sushi', 'Paella', 'Chili', 'Risotto', 'Pho', 'Falafel'].join('\n'));
    await click(byName(screen(), 'Create vote', 'button'));
    expect(actions.createMealVote).toHaveBeenCalledTimes(1);
    expect(actions.createMealVote.mock.calls[0][0].options).toHaveLength(12);
    expect(h.toasts.success).toEqual(['Vote created']);
  });

  it('CONTROL-22EF72DD8334 a create that never answers frees the button and says what is known', async () => {
    const tree: ReactNode = await openCreate();
    type(byPlaceholder(tree, 'e.g. Friday dinner'), 'Picnic');
    type(byPlaceholder(screen(), 'Pizza night\nTacos', 'textarea'), 'Sandwiches\nSalad');
    actions.createMealVote.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(screen(), 'Create vote', 'button'));
    const after = screen();
    expect(byName(after, 'Create vote', 'button').props.disabled).toBe(false);
    expect(byName(after, 'Create vote', 'button').props['data-loading']).toBe(false);
    expect(h.toasts.error).toEqual(['Could not confirm the vote was created. Refresh the page before trying again.']);
    expect(dialogs(after)).toHaveLength(1);
  });
});
