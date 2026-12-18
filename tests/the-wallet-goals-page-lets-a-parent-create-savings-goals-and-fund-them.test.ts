// components/wallet/goals-view.tsx — the Family Wallet's goals page. A parent
// creates savings goals (for the family, or for one child) and moves money
// into a child's goal from that child's Save bucket; everyone else reads the
// progress. Every control on the page and in its two dialogs is driven here
// the way a user would: click, type, pick, submit; and the outcome is read
// back from the server action's arguments, the screen and the toasts.
//
// The REAL GoalsView (and the real WalletSubnav under it), rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// two server actions, the router, toast, the locale provider and the UI
// primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { GoalView } from '@/components/wallet/goals-view';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  createGoal: null as unknown as (input: unknown) => Promise<{ ok: boolean; error?: string }>,
  fundGoal: null as unknown as (input: unknown) => Promise<{ ok: boolean; error?: string }>,
  refreshes: 0,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/app/(app)/wallet/actions', () => ({
  createGoalAction: (input: unknown) => server.createGoal(input),
  fundGoalAction: (input: unknown) => server.fundGoal(input),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => { server.refreshes += 1; } }),
  usePathname: () => '/wallet/goals',
}));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);

const { GoalsView } = await import('@/components/wallet/goals-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const CHILDREN = [{ id: 'wallet-ava', name: 'Ava' }, { id: 'wallet-ben', name: 'Ben' }];
// Ava's bike: $40 of $100, due in 15 days, three weeks away at her save rate.
const BIKE: GoalView = {
  id: 'goal-bike', title: 'Red bike', kind: 'bike', targetCents: 10000, savedCents: 4000,
  targetDate: '2026-10-25', childName: 'Ava', isChildGoal: true, status: 'active', weeklyRateCents: 2000, weeksToGoal: 3,
};
// Ben's phone: $12.50 of $20, so $7.50 to go; no date.
const PHONE: GoalView = {
  id: 'goal-phone', title: 'First phone', kind: 'phone', targetCents: 2000, savedCents: 1250,
  targetDate: null, childName: 'Ben', isChildGoal: true, status: 'active', weeklyRateCents: 0, weeksToGoal: null,
};
// A family goal, on no child's wallet: nothing to fund it from.
const TRIP: GoalView = {
  id: 'goal-trip', title: 'Lisbon trip', kind: 'vacation', targetCents: 300000, savedCents: 0,
  targetDate: '2027-06-01', childName: null, isChildGoal: false, status: 'active', weeklyRateCents: 0, weeksToGoal: null,
};
const SCOOTER: GoalView = {
  id: 'goal-scooter', title: 'Scooter', kind: 'sports', targetCents: 5000, savedCents: 5000,
  targetDate: '2026-09-01', childName: 'Ava', isChildGoal: true, status: 'reached', weeklyRateCents: 2000, weeksToGoal: 0,
};

let goals: GoalView[];
let canManage: boolean;
let created: unknown[];
let funded: unknown[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  goals = [BIKE, PHONE, TRIP, SCOOTER];
  canManage = true;
  created = []; funded = [];
  server.refreshes = 0;
  server.createGoal = async (input) => { created.push(input); return { ok: true }; };
  server.fundGoal = async (input) => { funded.push(input); return { ok: true }; };
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(GoalsView, { goals, childOptions: CHILDREN, canManage }));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const headings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node).trim());

/** The label a Field renders, with the control it wraps. */
function labelled(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  return wrapper;
}
/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const control = nodes(labelled(tree, label).props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
/** One goal's card: the bordered tile that carries its title. */
function card(tree: ReactNode, title: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).includes('rounded-2xl border p-4')
    && nodes(node).some((inner) => inner.type === 'p' && text(inner) === title));
  if (found.length !== 1) throw new Error(`expected one card titled ${title}, found ${found.length}`);
  return found[0];
}
const bar = (tree: ReactNode) => {
  const found = nodes(tree).filter((node) => node.props.role === 'progressbar');
  if (found.length !== 1) throw new Error(`expected one progress bar, found ${found.length}`);
  return found[0];
};
const submitButton = (tree: ReactNode) => {
  const found = nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  if (found.length !== 1) throw new Error(`expected one submit button, found ${found.length}`);
  return found[0];
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

async function openCreate(): Promise<ReactNode> {
  await click(byName(screen(), 'New goal', 'button'));
  return screen();
}
async function openFund(title: string): Promise<ReactNode> {
  await click(byName(card(screen(), title), 'Fund', 'button'));
  return screen();
}

describe('the wallet goals page', () => {
  it('shows the page header and the wallet sections with Goals as the current one', () => {
    const tree = screen();
    const header = nodes(tree).find((node) => node.type === 'header');
    expect(text(header)).toContain('Family Wallet');
    expect(text(header)).toContain(t('goalsView.saveTowardWhatMattersTogether'));
    const nav = nodes(tree).find((node) => node.type === 'nav');
    expect(nav?.props['aria-label']).toBe('Wallet sections');
    expect(byName(nav, 'Goals', 'a').props.href).toBe('/wallet/goals');
  });

  describe('the New goal buttons', () => {
    it('CONTROL-5A0FF0A91853 the header New goal button opens the New Savings Goal dialog, and only a manager is offered it', async () => {
      const tree = screen();
      const header = nodes(tree).find((node) => node.type === 'header');
      const buttons = allByName(tree, 'New goal', 'button');
      expect(buttons).toHaveLength(1);
      expect(nodes(header)).toContain(buttons[0]);
      expect(dialogTitles(tree)).toEqual([]);

      await click(buttons[0]);
      expect(dialogTitles(screen())).toEqual(['New Savings Goal']);

      // Someone who cannot manage the wallet reads the goals and is offered no way to add one.
      resetHookSlots(h.hooks);
      canManage = false;
      const readOnly = screen();
      expect(has(readOnly, 'Red bike')).toBe(true);
      expect(allByName(readOnly, 'New goal')).toHaveLength(0);
      expect(dialogTitles(readOnly)).toEqual([]);
    });

    it('CONTROL-4542E22B56A4 with no goals the empty state explains the page and its own New goal button opens the dialog', async () => {
      goals = [];
      const tree = screen();
      expect(has(tree, 'No goals yet')).toBe(true);
      expect(has(tree, t('goalsView.setASavingsGoalA'))).toBe(true);
      expect(headings(tree)).toEqual([]);
      const header = nodes(tree).find((node) => node.type === 'header');
      const buttons = allByName(tree, 'New goal', 'button');
      expect(buttons).toHaveLength(2);
      const inEmptyState = buttons.filter((button) => !nodes(header).includes(button));
      expect(inEmptyState).toHaveLength(1);

      await click(inEmptyState[0]);
      expect(dialogTitles(screen())).toEqual(['New Savings Goal']);

      // The empty state still explains itself to a reader who cannot add a goal.
      resetHookSlots(h.hooks);
      canManage = false;
      const readOnly = screen();
      expect(has(readOnly, 'No goals yet')).toBe(true);
      expect(allByName(readOnly, 'New goal')).toHaveLength(0);
    });
  });

  describe('a goal card', () => {
    it('CONTROL-324D6AE57AEB a goal in progress shows whose it is, what is saved, what is left, the deadline and the forecast', () => {
      const tree = screen();
      expect(headings(tree)).toEqual(['In progress (3)', 'Reached 🎉 (1)']);

      const bike = card(tree, 'Red bike');
      expect(has(bike, 'Ava · Bike')).toBe(true);
      expect(has(bike, '🚲')).toBe(true);
      expect(has(bike, '$40')).toBe(true);
      expect(has(bike, 'of $100')).toBe(true);
      expect(has(bike, '40% there')).toBe(true);
      expect(has(bike, '$60 to go')).toBe(true);
      expect(has(bike, '15d left')).toBe(true);
      expect(has(bike, '~3w away')).toBe(true);
      expect(bar(bike).props).toMatchObject({ 'aria-valuenow': 40, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': 'Red bike: 40% of goal' });

      // Cents are kept when the amount has them; no date and no save rate means no deadline or forecast line.
      const phone = card(tree, 'First phone');
      expect(has(phone, 'Ben · Phone')).toBe(true);
      expect(has(phone, '$12.50')).toBe(true);
      expect(has(phone, 'of $20')).toBe(true);
      expect(has(phone, '63% there')).toBe(true);
      expect(has(phone, '$7.50 to go')).toBe(true);
      expect(has(phone, 'left')).toBe(false);
      expect(has(phone, 'away')).toBe(false);
      expect(bar(phone).props['aria-valuenow']).toBe(63);

      const trip = card(tree, 'Lisbon trip');
      expect(has(trip, 'Family · Vacation')).toBe(true);
      expect(has(trip, '0% there')).toBe(true);
      expect(has(trip, '$3,000 to go')).toBe(true);
      expect(has(trip, '234d left')).toBe(true);
    });

    it('CONTROL-324D6AE57AEB the deadline counts the family\'s calendar days: due today on the day, past only after it', () => {
      const due = (now: string, zone: string) => {
        resetHookSlots(h.hooks);
        vi.setSystemTime(new Date(now));
        h.timeZone = zone;
        goals = [{ ...BIKE, targetDate: '2026-10-20' }];
        const line = nodes(card(screen(), 'Red bike')).filter((node) => node.type === 'p' && String(node.props.className).includes('text-[10px]')).map((node) => text(node));
        return line[0];
      };
      // The day before, late in the evening on the US west coast (already the 20th in UTC).
      expect(due('2026-10-20T06:00:00Z', 'America/Los_Angeles')).toBe('1d left');
      // On the day itself, from its first minute to its last.
      expect(due('2026-10-20T00:01:00Z', 'UTC')).toBe('Due today');
      expect(due('2026-10-20T23:59:00Z', 'UTC')).toBe('Due today');
      // Tokyo is already on the 20th while UTC is still on the 19th.
      expect(due('2026-10-19T16:00:00Z', 'Asia/Tokyo')).toBe('Due today');
      expect(due('2026-10-19T14:00:00Z', 'Asia/Tokyo')).toBe('1d left');
      // Only the day after is it past.
      expect(due('2026-10-21T00:01:00Z', 'UTC')).toBe('Past target');
      expect(due('2026-10-18T12:00:00Z', 'UTC')).toBe('2d left');
    });

    it('CONTROL-324D6AE57AEB a child\'s goal whose child is not known is not passed off as a family goal', async () => {
      goals = [{ ...BIKE, childName: null }, TRIP];
      const tree = screen();
      expect(has(card(tree, 'Red bike'), 'Child · Bike')).toBe(true);
      expect(has(card(tree, 'Red bike'), 'Family')).toBe(false);
      expect(has(card(tree, 'Lisbon trip'), 'Family · Vacation')).toBe(true);

      // CONTROL-7DE77F8DEF3D: and the fund dialog still says whose Save bucket pays.
      const dialog = dialogs(await openFund('Red bike'))[0];
      expect(has(dialog, "Moves money from Child's Save bucket into this goal.")).toBe(true);
    });

    it('CONTROL-4542E22B56A4 a list holding only cancelled goals shows the empty state, not a blank page', async () => {
      goals = [{ ...BIKE, status: 'cancelled' }];
      const tree = screen();
      expect(has(tree, 'Red bike')).toBe(false);
      expect(headings(tree)).toEqual([]);
      expect(has(tree, 'No goals yet')).toBe(true);
      expect(has(tree, t('goalsView.setASavingsGoalA'))).toBe(true);
      const buttons = allByName(tree, 'New goal', 'button');
      expect(buttons).toHaveLength(2);
      await click(buttons[1]);
      expect(dialogTitles(screen())).toEqual(['New Savings Goal']);
    });

    it('CONTROL-54A913272619 a reached goal is listed under Reached, celebrated, and offers no Fund button even to a manager', () => {
      const tree = screen();
      const scooter = card(tree, 'Scooter');
      expect(has(scooter, 'Ava · Sports')).toBe(true);
      expect(has(scooter, '🎉 Goal reached!')).toBe(true);
      expect(has(scooter, 'of $50')).toBe(true);
      expect(has(scooter, 'to go')).toBe(false);
      // A passed target date is not nagged about once the goal is reached.
      expect(has(scooter, 'Past target')).toBe(false);
      expect(bar(scooter).props['aria-valuenow']).toBe(100);
      expect(nodes(scooter).filter((node) => node.type === 'button')).toHaveLength(0);

      // With nothing in progress, only the Reached list is shown.
      resetHookSlots(h.hooks);
      goals = [SCOOTER];
      const onlyReached = screen();
      expect(headings(onlyReached)).toEqual(['Reached 🎉 (1)']);
      expect(allByName(onlyReached, 'Fund')).toHaveLength(0);
    });

    it('CONTROL-E1610043F7C3 the Fund button on a child goal opens the fund dialog for that goal, and is offered only to a manager on a child goal', async () => {
      const tree = screen();
      // The two children's goals carry one; the family goal and the reached goal do not.
      expect(allByName(tree, 'Fund', 'button')).toHaveLength(2);
      expect(nodes(card(tree, 'Lisbon trip')).filter((node) => node.type === 'button')).toHaveLength(0);

      await click(byName(card(tree, 'First phone'), 'Fund', 'button'));
      const forPhone = screen();
      expect(dialogTitles(forPhone)).toEqual(['Fund — First phone']);
      expect(has(dialogs(forPhone)[0], "Moves money from Ben's Save bucket into this goal.")).toBe(true);

      resetHookSlots(h.hooks);
      await click(byName(card(screen(), 'Red bike'), 'Fund', 'button'));
      expect(dialogTitles(screen())).toEqual(['Fund — Red bike']);

      resetHookSlots(h.hooks);
      canManage = false;
      expect(allByName(screen(), 'Fund')).toHaveLength(0);
    });
  });

  describe('the New Savings Goal dialog', () => {
    it('CONTROL-21D5F5429D37 the page mounts the dialog only while a goal is being created, with the family and each child to choose from', async () => {
      expect(dialogs(screen())).toHaveLength(0);
      const tree = await openCreate();
      expect(dialogTitles(tree)).toEqual(['New Savings Goal']);
      const whose = field(tree, 'Whose goal?');
      expect(nodes(whose).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]))
        .toEqual([['', 'Family goal'], ['wallet-ava', 'Ava'], ['wallet-ben', 'Ben']]);

      // Closing it from the page's own handler unmounts it and writes nothing.
      (dialogs(tree)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(created).toEqual([]);
    });

    it('CONTROL-23343BC72F0E the dialog is titled New Savings Goal and its own close dismisses it without saving', async () => {
      const tree = await openCreate();
      const [dialog] = dialogs(tree);
      expect(dialog.props['aria-label']).toBe('New Savings Goal');
      expect(nodes(dialog)).toContain(form(tree));

      (dialog.props.onClose as () => void)();

      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(created).toEqual([]);
      expect(server.refreshes).toBe(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
      // The page under it is untouched.
      expect(has(closed, 'Red bike')).toBe(true);
    });

    it('CONTROL-EDEAA2AF5D84 submitting the form creates the goal once, says so, closes the dialog and re-reads the page', async () => {
      const tree = await openCreate();
      expect(field(tree, 'What are you saving for?').props.name).toBe('title');
      expect(field(tree, 'Target amount (USD)').props.name).toBe('target');

      await submit(form(tree), { title: 'Telescope', target: '249.99' });

      expect(created).toEqual([{ title: 'Telescope', kind: 'custom', targetCents: 24999, childWalletId: null, targetDate: null }]);
      expect(h.toasts).toEqual({ success: ['Goal created'], error: [] });
      expect(server.refreshes).toBe(1);
      expect(dialogs(screen())).toHaveLength(0);

      // The refreshed page hands the new goal back, and the screen lists it.
      goals = [{ id: 'goal-telescope', title: 'Telescope', kind: 'custom', targetCents: 24999, savedCents: 0, targetDate: null, childName: null, isChildGoal: false, status: 'active', weeksToGoal: null }, ...goals];
      const after = screen();
      expect(headings(after)).toEqual(['In progress (4)', 'Reached 🎉 (1)']);
      expect(has(card(after, 'Telescope'), 'Family · Custom')).toBe(true);
      expect(has(card(after, 'Telescope'), 'of $249.99')).toBe(true);
    });

    it('CONTROL-EDEAA2AF5D84 a refused or failed create shows the server reason, keeps the dialog open and does not claim success', async () => {
      server.createGoal = async (input) => { created.push(input); return { ok: false, error: 'Only a parent or guardian can create goals.' }; };
      const tree = await openCreate();
      await submit(form(tree), { title: 'Telescope', target: '250' });

      expect(created).toHaveLength(1);
      expect(h.toasts).toEqual({ success: [], error: ['Only a parent or guardian can create goals.'] });
      expect(server.refreshes).toBe(0);
      const still = screen();
      expect(dialogTitles(still)).toEqual(['New Savings Goal']);
      // Not left spinning: the form can be sent again.
      expect(submitButton(still).props.disabled).toBe(false);

      // A failure that carries no reason still says something.
      server.createGoal = async () => ({ ok: false });
      await submit(form(still), { title: 'Telescope', target: '250' });
      expect(h.toasts.error).toEqual(['Only a parent or guardian can create goals.', 'Could not create goal']);
      expect(h.toasts.success).toEqual([]);
      expect(dialogTitles(screen())).toEqual(['New Savings Goal']);
    });

    it('a create that never reaches the server says something went wrong, keeps the dialog and gives the Create Goal button back', async () => {
      // The action REJECTS (offline, a dropped connection) instead of answering { ok: false }.
      server.createGoal = async (input) => { created.push(input); throw new Error('Failed to fetch'); };
      const tree = await openCreate();
      await submit(form(tree), { title: 'Telescope', target: '250' });

      expect(created).toHaveLength(1);
      expect(h.toasts).toEqual({ success: [], error: [t('globalError.somethingWentWrong')] });
      expect(server.refreshes).toBe(0);
      const still = screen();
      expect(dialogTitles(still)).toEqual(['New Savings Goal']);
      // Not left spinning for good: the same form goes through once the connection is back.
      expect(submitButton(still).props.disabled).toBe(false);
      expect(submitButton(still).props['data-loading']).toBe(false);

      server.createGoal = async (input) => { created.push(input); return { ok: true }; };
      await submit(form(still), { title: 'Telescope', target: '250' });
      expect(created).toHaveLength(2);
      expect(h.toasts).toEqual({ success: ['Goal created'], error: [t('globalError.somethingWentWrong')] });
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-B82491D3164D the name field is labelled, required in effect, and its trimmed text becomes the goal title', async () => {
      const tree = await openCreate();
      const title = field(tree, 'What are you saving for?');
      expect(title.props).toMatchObject({ name: 'title', placeholder: 'New bike, vacation fund…', autoFocus: true });

      // Left blank (or only spaces) nothing is sent and the reason is shown.
      await submit(form(tree), { target: '80' });
      await submit(form(tree), { title: '   ', target: '80' });
      expect(created).toEqual([]);
      expect(h.toasts.error).toEqual(['Give the goal a name.', 'Give the goal a name.']);
      expect(dialogTitles(screen())).toEqual(['New Savings Goal']);

      await submit(form(screen()), { title: '  Guitar lessons  ', target: '80' });
      expect(created).toEqual([expect.objectContaining({ title: 'Guitar lessons', targetCents: 8000 })]);
    });

    it('CONTROL-236CBF4C2508 the target amount field takes dollars and cents, and refuses a missing, zero or negative target', async () => {
      const tree = await openCreate();
      const target = field(tree, 'Target amount (USD)');
      expect(target.props).toMatchObject({ name: 'target', type: 'number', min: '0', step: '0.01', inputMode: 'decimal' });

      await submit(form(tree), { title: 'Drum kit' });
      await submit(form(tree), { title: 'Drum kit', target: '0' });
      await submit(form(tree), { title: 'Drum kit', target: '-5' });
      await submit(form(tree), { title: 'Drum kit', target: 'lots' });
      expect(created).toEqual([]);
      expect(h.toasts.error).toEqual(Array.from({ length: 4 }, () => 'Set a target greater than $0.'));
      expect(dialogTitles(screen())).toEqual(['New Savings Goal']);

      // 19.99 dollars is 1999 cents exactly, not 1998 from a float product.
      await submit(form(screen()), { title: 'Drum kit', target: '19.99' });
      expect(created).toEqual([expect.objectContaining({ title: 'Drum kit', targetCents: 1999 })]);
    });

    it('CONTROL-34AAEE98923E each category button picks that category for the goal, starting from Custom', async () => {
      const tree = await openCreate();
      const group = labelled(tree, 'Category');
      const choices = nodes(group).filter((node) => node.type === 'button');
      expect(choices.map((node) => text(node))).toEqual(['🚲Bike', '✈️Vacation', '🎓College', '🚗Car', '❤️Giving', '🛡️Emergency', '🎮Gaming', '📱Phone', '⚽Sports', '🎯Custom']);
      // None of them submits the form.
      expect(choices.map((node) => node.props.type)).toEqual(Array.from({ length: 10 }, () => 'button'));
      const picked = (from: ReactNode) => nodes(labelled(from, 'Category')).filter((node) => node.type === 'button' && String(node.props.className).includes('border-brand bg-brand/10')).map((node) => text(node));
      expect(picked(tree)).toEqual(['🎯Custom']);

      await click(byName(group, /College$/, 'button'));
      const college = screen();
      expect(picked(college)).toEqual(['🎓College']);
      await submit(form(college), { title: 'Tuition', target: '5000' });
      expect(created).toEqual([expect.objectContaining({ title: 'Tuition', kind: 'college' })]);

      // A different button sends a different category.
      const again = await openCreate();
      await click(byName(labelled(again, 'Category'), /Giving$/, 'button'));
      expect(picked(screen())).toEqual(['❤️Giving']);
      await submit(form(screen()), { title: 'Food bank', target: '50' });
      expect(created[1]).toMatchObject({ title: 'Food bank', kind: 'giving' });
    });

    it('CONTROL-C9F18BB4DE68 the optional target date field sends the chosen day, and nothing when left empty', async () => {
      const tree = await openCreate();
      const date = field(tree, 'Target date (optional)');
      expect(date.props).toMatchObject({ name: 'targetDate', type: 'date' });

      await submit(form(tree), { title: 'Summer camp', target: '400', targetDate: '2027-06-15' });
      expect(created).toEqual([expect.objectContaining({ title: 'Summer camp', targetDate: '2027-06-15' })]);

      const again = await openCreate();
      await submit(form(again), { title: 'Rainy day', target: '400' });
      expect(created[1]).toMatchObject({ title: 'Rainy day', targetDate: null });
    });

    it('CONTROL-9CC696FF5BDB the Whose goal select makes it one child\'s goal, or the family\'s when left alone', async () => {
      const tree = await openCreate();
      const whose = field(tree, 'Whose goal?');
      expect(whose.type).toBe('select');
      expect(whose.props.value).toBe('');

      change(whose, 'wallet-ben');
      const picked = screen();
      expect(field(picked, 'Whose goal?').props.value).toBe('wallet-ben');
      await submit(form(picked), { title: 'Skateboard', target: '90' });
      expect(created).toEqual([expect.objectContaining({ title: 'Skateboard', childWalletId: 'wallet-ben' })]);

      // Picking a child and then the family again sends no wallet.
      const again = await openCreate();
      change(field(again, 'Whose goal?'), 'wallet-ava');
      expect(field(screen(), 'Whose goal?').props.value).toBe('wallet-ava');
      change(field(screen(), 'Whose goal?'), '');
      await submit(form(screen()), { title: 'Board games', target: '60' });
      expect(created[1]).toMatchObject({ title: 'Board games', childWalletId: null });
    });

    it('CONTROL-85B26ACF023E the Cancel button closes the dialog without creating anything', async () => {
      const tree = await openCreate();
      const cancel = byName(form(tree), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(created).toEqual([]);
      expect(server.refreshes).toBe(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-1EFE718B2832 the Create Goal button is the form\'s submit and is disabled while the goal is being saved', async () => {
      const gate = deferred<{ ok: boolean }>();
      server.createGoal = (input) => { created.push(input); return gate.promise; };
      const tree = await openCreate();
      const create = byName(form(tree), 'Create Goal', 'button');
      expect(create).toBe(submitButton(tree));
      expect(create.props.type).toBe('submit');
      expect(create.props.disabled).toBe(false);

      const sending = submit(form(tree), { title: 'Kayak', target: '320' });
      await settle();
      const busy = byName(form(screen()), 'Create Goal', 'button');
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);
      expect(created).toHaveLength(1);
      expect(h.toasts.success).toEqual([]);

      gate.resolve({ ok: true });
      await sending;
      expect(h.toasts.success).toEqual(['Goal created']);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });

  describe('the Fund dialog', () => {
    it('CONTROL-94D7CFB15930 the page mounts the fund dialog for the goal whose Fund was pressed, and unmounts it on close', async () => {
      expect(dialogs(screen())).toHaveLength(0);
      const tree = await openFund('First phone');
      const [dialog] = dialogs(tree);
      expect(dialogTitles(tree)).toEqual(['Fund — First phone']);
      expect(has(dialog, '63% · $7.50 to go')).toBe(true);
      expect(has(dialog, '📱')).toBe(true);

      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(funded).toEqual([]);

      // The other goal's button opens the other goal.
      const other = await openFund('Red bike');
      expect(dialogTitles(other)).toEqual(['Fund — Red bike']);
      expect(has(dialogs(other)[0], '40% · $60 to go')).toBe(true);
    });

    it('CONTROL-7DE77F8DEF3D the dialog is named for the goal, shows its progress and where the money comes from, and its own close moves nothing', async () => {
      const tree = await openFund('Red bike');
      const [dialog] = dialogs(tree);
      expect(dialog.props['aria-label']).toBe('Fund — Red bike');
      expect(bar(dialog).props).toMatchObject({ 'aria-valuenow': 40, 'aria-label': 'Red bike: 40% of goal' });
      expect(has(dialog, "Moves money from Ava's Save bucket into this goal.")).toBe(true);

      change(field(tree, 'Amount (USD)'), '15');
      (dialogs(screen())[0].props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(funded).toEqual([]);
      expect(server.refreshes).toBe(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-46A3E6AFFA62 submitting the form moves the amount into that goal once, says how much went where, closes and re-reads the page', async () => {
      const tree = await openFund('Red bike');
      change(field(tree, 'Amount (USD)'), '12.34');
      await submit(form(screen()));

      expect(funded).toEqual([{ goalId: 'goal-bike', amountCents: 1234 }]);
      expect(h.toasts).toEqual({ success: ['Moved $12.34 into Red bike'], error: [] });
      expect(server.refreshes).toBe(1);
      expect(dialogs(screen())).toHaveLength(0);

      // The refreshed page hands the new total back, and the card shows it.
      goals = [{ ...BIKE, savedCents: 5234 }, PHONE, TRIP, SCOOTER];
      const after = card(screen(), 'Red bike');
      expect(has(after, '$52.34')).toBe(true);
      expect(has(after, '52% there')).toBe(true);
      expect(has(after, '$47.66 to go')).toBe(true);
    });

    it('CONTROL-46A3E6AFFA62 a refused or failed transfer shows the server reason, keeps the dialog and the amount, and does not claim the money moved', async () => {
      server.fundGoal = async (input) => { funded.push(input); return { ok: false, error: "Not enough in Ava's Save bucket." }; };
      const tree = await openFund('Red bike');
      change(field(tree, 'Amount (USD)'), '75');
      await submit(form(screen()));

      expect(funded).toEqual([{ goalId: 'goal-bike', amountCents: 7500 }]);
      expect(h.toasts).toEqual({ success: [], error: ["Not enough in Ava's Save bucket."] });
      expect(server.refreshes).toBe(0);
      const still = screen();
      expect(dialogTitles(still)).toEqual(['Fund — Red bike']);
      expect(field(still, 'Amount (USD)').props.value).toBe('75');
      expect(submitButton(still).props.disabled).toBe(false);

      server.fundGoal = async () => ({ ok: false });
      await submit(form(still));
      expect(h.toasts.error).toEqual(["Not enough in Ava's Save bucket.", 'Could not fund goal']);
      expect(h.toasts.success).toEqual([]);
    });

    it('a transfer that never reaches the server says something went wrong, keeps the dialog and the amount, and gives the Move to goal button back', async () => {
      server.fundGoal = async (input) => { funded.push(input); throw new Error('Failed to fetch'); };
      const tree = await openFund('Red bike');
      change(field(tree, 'Amount (USD)'), '75');
      await submit(form(screen()));

      expect(funded).toEqual([{ goalId: 'goal-bike', amountCents: 7500 }]);
      expect(h.toasts).toEqual({ success: [], error: [t('globalError.somethingWentWrong')] });
      expect(server.refreshes).toBe(0);
      const still = screen();
      expect(dialogTitles(still)).toEqual(['Fund — Red bike']);
      expect(field(still, 'Amount (USD)').props.value).toBe('75');
      expect(submitButton(still).props.disabled).toBe(false);
      expect(submitButton(still).props['data-loading']).toBe(false);

      server.fundGoal = async (input) => { funded.push(input); return { ok: true }; };
      await submit(form(still));
      expect(funded).toHaveLength(2);
      expect(h.toasts).toEqual({ success: ['Moved $75 into Red bike'], error: [t('globalError.somethingWentWrong')] });
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-F9AB61E80B94 the amount field is labelled, takes what is typed, and an empty, zero or negative amount is refused before the server is asked', async () => {
      const tree = await openFund('First phone');
      const amount = field(tree, 'Amount (USD)');
      expect(amount.props).toMatchObject({ type: 'number', min: '0', step: '0.01', inputMode: 'decimal', value: '', autoFocus: true });

      await submit(form(tree));
      change(field(screen(), 'Amount (USD)'), '0');
      await submit(form(screen()));
      change(field(screen(), 'Amount (USD)'), '-3');
      await submit(form(screen()));
      expect(funded).toEqual([]);
      expect(h.toasts.error).toEqual(Array.from({ length: 3 }, () => 'Enter an amount greater than $0.'));
      expect(dialogTitles(screen())).toEqual(['Fund — First phone']);

      change(field(screen(), 'Amount (USD)'), '4.56');
      expect(field(screen(), 'Amount (USD)').props.value).toBe('4.56');
      await submit(form(screen()));
      expect(funded).toEqual([{ goalId: 'goal-phone', amountCents: 456 }]);
      expect(h.toasts.success).toEqual(['Moved $4.56 into First phone']);
    });

    it('CONTROL-AD0870D088BB each quick amount button fills the amount field with that many dollars', async () => {
      const tree = await openFund('Red bike');
      const quick = (from: ReactNode) => nodes(form(from)).filter((node) => node.type === 'button' && /^\$\d+$/.test(text(node)));
      // $5, $10, $25 and the whole dollars still to go ($60).
      expect(quick(tree).map((node) => text(node))).toEqual(['$5', '$10', '$25', '$60']);
      expect(quick(tree).map((node) => node.props.type)).toEqual(['button', 'button', 'button', 'button']);

      await click(byName(form(tree), '$25', 'button'));
      expect(field(screen(), 'Amount (USD)').props.value).toBe('25');
      await click(byName(form(screen()), '$10', 'button'));
      expect(field(screen(), 'Amount (USD)').props.value).toBe('10');
      expect(funded).toEqual([]);

      await submit(form(screen()));
      expect(funded).toEqual([{ goalId: 'goal-bike', amountCents: 1000 }]);

      // $7.50 to go rounds up to an $8 button; a remaining equal to a preset is not offered twice.
      expect(quick(await openFund('First phone')).map((node) => text(node))).toEqual(['$5', '$10', '$25', '$8']);
      resetHookSlots(h.hooks);
      goals = [{ ...BIKE, savedCents: 9000 }];
      expect(quick(await openFund('Red bike')).map((node) => text(node))).toEqual(['$5', '$10', '$25']);
    });

    it('CONTROL-9A1A6334B25D the Full remaining button fills in exactly what the goal still needs, to the cent', async () => {
      const tree = await openFund('First phone');
      const full = byName(form(tree), 'Full remaining', 'button');
      expect(full.props.type).toBe('button');

      await click(full);
      expect(field(screen(), 'Amount (USD)').props.value).toBe('7.50');
      expect(funded).toEqual([]);

      await submit(form(screen()));
      expect(funded).toEqual([{ goalId: 'goal-phone', amountCents: 750 }]);
      expect(h.toasts.success).toEqual(['Moved $7.50 into First phone']);
    });

    it('CONTROL-FEFA5CBC296F the Cancel button closes the dialog without moving any money', async () => {
      const tree = await openFund('Red bike');
      change(field(tree, 'Amount (USD)'), '20');
      const cancel = byName(form(screen()), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(funded).toEqual([]);
      expect(server.refreshes).toBe(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-377E7F10E4DB the Move to goal button is the form\'s submit and is disabled while the money is moving', async () => {
      const gate = deferred<{ ok: boolean }>();
      server.fundGoal = (input) => { funded.push(input); return gate.promise; };
      const tree = await openFund('Red bike');
      const move = byName(form(tree), 'Move to goal', 'button');
      expect(move).toBe(submitButton(tree));
      expect(move.props.type).toBe('submit');
      expect(move.props.disabled).toBe(false);

      change(field(tree, 'Amount (USD)'), '30');
      const sending = submit(form(screen()));
      await settle();
      const busy = byName(form(screen()), 'Move to goal', 'button');
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);
      expect(funded).toEqual([{ goalId: 'goal-bike', amountCents: 3000 }]);
      expect(h.toasts.success).toEqual([]);

      gate.resolve({ ok: true });
      await sending;
      expect(h.toasts.success).toEqual(['Moved $30 into Red bike']);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
