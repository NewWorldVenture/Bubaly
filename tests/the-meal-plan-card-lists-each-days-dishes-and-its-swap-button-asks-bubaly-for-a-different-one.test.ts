// components/ai/cards/meal-plan.tsx — the meal plan card. The assistant's
// result pane mounts it for every `meal_plan` card a turn produced
// (assistant-module → ResultPane → ResultCardView → MealPlanCardView): the week
// as days, each day's slots as dishes, a deep link to the Meals module, and a
// "Swap" follow-up on each day that sends a request back to Bubaly through
// `onAsk` (the module's `ask`, which posts it as the member's next message).
//
// The card writes nothing itself, so there is no role or plan to refuse here:
// what Bubaly may do with the request is decided by the tool it then calls.
//
// The real MealPlanCardView, rendered with tests/helpers/module-harness.tsx,
// over cards built by the real `cardFromToolResult` from the shapes the
// meals.getMealPlan and meals.planWeek tools answer with. The only boundaries
// mocked are React's hooks (the harness slots), the locale provider (the real
// en-US catalogue) and next/link (a plain anchor).
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { MealPlanCardView } = await import('@/components/ai/cards/meal-plan');
const { MealPlanCardSchema, cardFromToolResult } = await import('@/lib/ai/result-cards');

type Slot = { date: string; meal_type: string; name: string | null };

/** The card the result pane gets for a read of the week (meals.getMealPlan). */
function weekCard(summary: string, slots: Slot[]) {
  return MealPlanCardSchema.parse(cardFromToolResult(
    'meals.getMealPlan',
    { week_start: '2026-12-21' },
    { ok: true, summary, data: { week_start: '2026-12-21', dates: [], slots } },
  ));
}

/** The card for a week Bubaly just planned (meals.planWeek). */
function plannedCard(summary: string, planned: Slot[], counts: { replaced: number; created_meals: number }) {
  return MealPlanCardSchema.parse(cardFromToolResult('meals.planWeek', {}, { ok: true, summary, data: { planned, ...counts } }));
}

// Monday 21 to Friday 25 December 2026, handed over out of order as a database
// read may return them. Tuesday has three slots; Wednesday's dinner is unfilled.
const week = weekCard('6 meals planned for the week of Monday, December 21', [
  { date: '2026-12-25', meal_type: 'dinner', name: 'Roast chicken' },
  { date: '2026-12-22', meal_type: 'dinner', name: 'Fish tacos' },
  { date: '2026-12-21', meal_type: 'dinner', name: 'Lentil soup' },
  { date: '2026-12-22', meal_type: 'breakfast', name: 'Pancakes' },
  { date: '2026-12-24', meal_type: 'dinner', name: 'Risotto' },
  { date: '2026-12-23', meal_type: 'dinner', name: null },
  { date: '2026-12-22', meal_type: 'lunch', name: 'Minestrone' },
]);

const DAYS = ['Mon, Dec 21', 'Tue, Dec 22', 'Wed, Dec 23', 'Thu, Dec 24', 'Fri, Dec 25'];

type CardProps = Parameters<typeof MealPlanCardView>[0];
const view = (props: CardProps) => render(h.hooks, createElement(MealPlanCardView, props));

const rows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li');
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
/** The day label each row opens with, top to bottom. */
const dayLabels = (tree: ReactNode) => rows(tree).map((row) => text(nodes(row)[1]));
/** The one row for a day, found by the label it opens with. */
function rowFor(tree: ReactNode, day: string): Node {
  const found = rows(tree).filter((row) => text(nodes(row)[1]) === day);
  expect(found, `rows labelled ${day}`).toHaveLength(1);
  return found[0];
}
/** The dishes a row lists, one line each, as they read. */
const lines = (row: Node) => nodes(row).filter((node) => node.type === 'p').map((node) => text(node));
/** The row's own Swap button. */
function swapIn(row: Node): Node {
  const found = buttons(row);
  expect(found, 'buttons in the row').toHaveLength(1);
  return found[0];
}

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the meal plan card', () => {
  it('CONTROL-0E9261E5C421 the Swap button on a day\'s row asks Bubaly to swap that day\'s dinner for something else', async () => {
    const onAsk = vi.fn();
    const tree = view({ card: week, onAsk });

    // One Swap per day and nothing else to press: each is a plain button named
    // "Swap", sitting in the row of the day it acts on.
    expect(dayLabels(tree)).toEqual(DAYS);
    const all = buttons(tree);
    expect(all).toHaveLength(5);
    expect(allByName(tree, 'Swap', 'button')).toEqual(all);
    expect(all.map((button) => button.props.type)).toEqual(['button', 'button', 'button', 'button', 'button']);
    expect(all.map((button) => button.props.disabled)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(DAYS.map((day) => swapIn(rowFor(tree, day)))).toEqual(all);

    // Showing the card asks for nothing.
    expect(onAsk).not.toHaveBeenCalled();

    // Tuesday lists breakfast first and dinner last; the request is for the dinner.
    const tuesday = swapIn(rowFor(tree, 'Tue, Dec 22'));
    expect(lines(rowFor(tree, 'Tue, Dec 22'))[0]).toBe('Breakfast: Pancakes');
    await click(tuesday);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenLastCalledWith("Swap Tue, Dec 22's dinner for something else");

    // A different row asks about a different day.
    const friday = swapIn(rowFor(tree, 'Fri, Dec 25'));
    expect(friday).not.toBe(tuesday);
    await click(friday);
    expect(onAsk).toHaveBeenCalledTimes(2);
    expect(onAsk).toHaveBeenLastCalledWith("Swap Fri, Dec 25's dinner for something else");

    // A dinner slot nobody has filled can be asked about too.
    await click(swapIn(rowFor(tree, 'Wed, Dec 23')));
    expect(onAsk).toHaveBeenCalledTimes(3);
    expect(onAsk).toHaveBeenLastCalledWith("Swap Wed, Dec 23's dinner for something else");

    // Each press sends exactly one request, as text and nothing else.
    expect(onAsk.mock.calls.map((call) => call.length)).toEqual([1, 1, 1]);
  });

  it('offers no Swap button when the card has nowhere to send the request, or in the compact chat layout', () => {
    const readOnly = view({ card: week });
    expect(dayLabels(readOnly)).toEqual(DAYS);
    expect(buttons(readOnly)).toHaveLength(0);

    resetHookSlots(h.hooks);
    const onAsk = vi.fn();
    const compact = view({ card: week, onAsk, compact: true });
    expect(text(compact)).toContain('Lentil soup');
    expect(buttons(compact)).toHaveLength(0);
    expect(onAsk).not.toHaveBeenCalled();

    // The same card, full size and with a way to ask, does offer them.
    resetHookSlots(h.hooks);
    expect(buttons(view({ card: week, onAsk }))).toHaveLength(5);
  });

  it('lists the days in date order with every planned dish, names the slots of a day that has several, and marks an unfilled slot open', () => {
    const tree = view({ card: week });
    expect(dayLabels(tree)).toEqual(DAYS);
    expect(lines(rowFor(tree, 'Mon, Dec 21'))).toEqual(['Lentil soup']);
    expect(lines(rowFor(tree, 'Tue, Dec 22'))).toEqual(['Breakfast: Pancakes', 'Lunch: Minestrone', 'Dinner: Fish tacos']);
    expect(lines(rowFor(tree, 'Wed, Dec 23'))).toEqual(['open']);
    expect(lines(rowFor(tree, 'Thu, Dec 24'))).toEqual(['Risotto']);
    expect(lines(rowFor(tree, 'Fri, Dec 25'))).toEqual(['Roast chicken']);
    // The full layout hides nothing.
    expect(text(tree)).not.toContain('more');
  });

  it('heads the card with its title, a count of the planned meals and a link to the Meals module', () => {
    const tree = view({ card: week });
    const heading = nodes(tree).filter((node) => node.type === 'h3');
    expect(heading).toHaveLength(1);
    expect(text(heading[0])).toBe('6 meals planned for the week of Monday, December 21');
    // Six dishes are named; the open Wednesday dinner is not counted.
    expect(nodes(tree).filter((node) => node.type === 'p').map((node) => text(node))).toContain('6 meals planned');

    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const open = byName(tree, 'Meals: 6 meals planned for the week of Monday, December 21', 'a');
    expect(open).toBe(links[0]);
    expect(open.props.href).toBe('/dashboard/meals');
    // The visible word starts the accessible name.
    expect(text(open).trim()).toBe('Meals');

    // One planned meal is counted in the singular.
    resetHookSlots(h.hooks);
    const single = view({ card: weekCard('1 meal planned', [{ date: '2026-12-21', meal_type: 'dinner', name: 'Lentil soup' }]) });
    expect(nodes(single).filter((node) => node.type === 'p').map((node) => text(node))).toContain('1 meal planned');

    // A subtitle the card carries is shown instead of the count.
    resetHookSlots(h.hooks);
    const titled = view({ card: { ...week, subtitle: 'Vegetarian week' } });
    const titledLines = nodes(titled).filter((node) => node.type === 'p').map((node) => text(node));
    expect(titledLines).toContain('Vegetarian week');
    expect(titledLines).not.toContain('6 meals planned');

    // A card with no owning route shows no link.
    resetHookSlots(h.hooks);
    expect(nodes(view({ card: { ...week, href: null } })).filter((node) => node.type === 'a')).toHaveLength(0);
  });

  it('says under a freshly planned week how many meals it replaced and how many new dishes it created', () => {
    const dinners: Slot[] = [
      { date: '2026-12-21', meal_type: 'dinner', name: 'Lentil soup' },
      { date: '2026-12-22', meal_type: 'dinner', name: 'Fish tacos' },
    ];
    const footer = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div' && /^\d+ (replaced|new)/.test(text(node))).map((node) => text(node));

    const both = view({ card: plannedCard('Planned 2 dinners', dinners, { replaced: 2, created_meals: 1 }) });
    expect(footer(both)).toEqual(['2 replaced · 1 new dish']);

    resetHookSlots(h.hooks);
    const created = view({ card: plannedCard('Planned 2 dinners', dinners, { replaced: 0, created_meals: 3 }) });
    expect(footer(created)).toEqual(['3 new dishes']);

    // Nothing replaced and nothing new: no footer line at all.
    resetHookSlots(h.hooks);
    const neither = view({ card: plannedCard('Planned 2 dinners', dinners, { replaced: 0, created_meals: 0 }) });
    expect(footer(neither)).toEqual([]);
    expect(text(neither)).not.toContain('replaced');
    expect(text(neither)).not.toContain('new dish');
    expect(lines(rowFor(neither, 'Tue, Dec 22'))).toEqual(['Fish tacos']);
  });

  it('in the compact chat layout shows the first four days with their dinners only and counts the days it left out', () => {
    const tree = view({ card: week, compact: true });
    // Four day rows and the "+1 more" row.
    expect(dayLabels(tree).slice(0, 4)).toEqual(DAYS.slice(0, 4));
    expect(rows(tree)).toHaveLength(5);
    expect(text(rows(tree)[4])).toBe('+1 more');
    expect(text(tree)).not.toContain('Roast chicken');

    // Tuesday's breakfast and lunch are dropped, and a lone dinner needs no slot name.
    expect(lines(rowFor(tree, 'Tue, Dec 22'))).toEqual(['Fish tacos']);
    expect(lines(rowFor(tree, 'Mon, Dec 21'))).toEqual(['Lentil soup']);
    expect(lines(rowFor(tree, 'Wed, Dec 23'))).toEqual(['open']);
    // The count in the header still covers the whole week.
    expect(text(tree)).toContain('6 meals planned');

    // Four days or fewer: nothing is left out, so nothing is counted.
    resetHookSlots(h.hooks);
    const short = view({ card: { ...week, days: week.days.slice(0, 4) }, compact: true });
    expect(dayLabels(short)).toEqual(DAYS.slice(0, 4));
    expect(text(short)).not.toContain('more');
  });

  it('says nothing is planned yet when the card has no days, and offers nothing to swap', () => {
    const onAsk = vi.fn();
    const empty = MealPlanCardSchema.parse({ kind: 'meal_plan', title: 'This week', days: [], href: '/dashboard/meals' });
    const tree = view({ card: empty, onAsk });
    expect(text(tree)).toContain('Nothing is planned yet.');
    expect(text(tree)).toContain('0 meals planned');
    expect(rows(tree)).toHaveLength(0);
    expect(buttons(tree)).toHaveLength(0);
    expect(byName(tree, 'Meals: This week', 'a').props.href).toBe('/dashboard/meals');
  });
});
