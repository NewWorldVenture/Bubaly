// components/ai/cards/meal-plan.tsx — the meal plan card. The assistant's
// result pane mounts it for every `meal_plan` card a turn produced
// (assistant-module → ResultPane → ResultCardView → MealPlanCardView): the week
// as days, each day's slots as dishes, a deep link to the Meals module, and a
// "Swap" follow-up on each day that sends a request back to Bubaly through
// `onAsk` (the module's `ask`, which posts it as the member's next message).
//
// Swap asks about a meal the row lists: the dinner when the day has one,
// otherwise the first meal shown. It used to ask for the dinner whatever the
// row held, so Swap beside a lone lunch had Bubaly replace a dinner nobody
// pointed at; and a lone lunch carried no slot name, so it read as the dinner.
//
// The card writes nothing itself, so there is no role or plan to refuse here:
// what Bubaly may do with the request is decided by the tool it then calls.
//
// The real MealPlanCardView, rendered with tests/helpers/module-harness.tsx,
// over cards built by the real `cardFromToolResult` from the shapes the
// meals.getMealPlan and meals.planWeek tools answer with. The only boundaries
// mocked are React's hooks (the harness slots), the locale provider (the real
// en-US catalogue) and next/link (a plain anchor).
import { readFileSync } from 'node:fs';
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

// A week that is not all dinners: a lone lunch, a lone breakfast, a lone snack,
// a day with breakfast and lunch but no dinner, and a day with lunch and dinner.
const mixed = weekCard('7 meals planned for the week of Monday, December 21', [
  { date: '2026-12-21', meal_type: 'lunch', name: 'Minestrone' },
  { date: '2026-12-22', meal_type: 'breakfast', name: 'Pancakes' },
  { date: '2026-12-23', meal_type: 'snack', name: 'Fruit salad' },
  { date: '2026-12-24', meal_type: 'lunch', name: 'Quiche' },
  { date: '2026-12-24', meal_type: 'breakfast', name: 'Porridge' },
  { date: '2026-12-25', meal_type: 'dinner', name: 'Roast chicken' },
  { date: '2026-12-25', meal_type: 'lunch', name: 'Ramen' },
]);

// What the result pane shows right after Bubaly plans one lunch (meals.setSlot).
const oneLunch = MealPlanCardSchema.parse(cardFromToolResult(
  'meals.setSlot',
  { date: '2026-12-22', meal_type: 'lunch', meal_name: 'Minestrone' },
  {
    ok: true,
    summary: 'Planned Minestrone for lunch on Tuesday, December 22',
    data: { id: '3f2c8a52-0d0b-4c52-9d5c-1c5a8f6f2b11', date: '2026-12-22', meal_type: 'lunch', name: 'Minestrone', replaced: false },
  },
));

// A card a tool hands over ready-made may name a slot the planner does not
// have, or a day with nothing on it.
const offPlan = MealPlanCardSchema.parse({
  kind: 'meal_plan',
  title: 'The weekend',
  days: [
    { date: '2026-12-26', label: 'Sat, Dec 26', meals: [{ meal_type: 'brunch', name: 'Shakshuka' }] },
    { date: '2026-12-27', label: 'Sun, Dec 27', meals: [] },
  ],
  href: '/dashboard/meals',
});

const TRANSLATED = ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'] as const;
const catalogue = (locale: string) => JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;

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

  it('CONTROL-0E9261E5C421 the Swap button on a day with no dinner asks about the meal its row lists, never a dinner the row does not show', async () => {
    // The plainest case: Bubaly has just planned one lunch, and the card for it
    // has one row and one Swap.
    const onAsk = vi.fn();
    const single = view({ card: oneLunch, onAsk });
    expect(dayLabels(single)).toEqual(['Tue, Dec 22']);
    expect(text(rowFor(single, 'Tue, Dec 22'))).toContain('Minestrone');
    await click(swapIn(rowFor(single, 'Tue, Dec 22')));
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenLastCalledWith("Swap Tue, Dec 22's lunch for something else");

    // A week with other slots in it: each row asks about a meal it shows.
    resetHookSlots(h.hooks);
    const asked = vi.fn();
    const tree = view({ card: mixed, onAsk: asked });
    expect(dayLabels(tree)).toEqual(DAYS);
    expect(buttons(tree)).toHaveLength(5);

    await click(swapIn(rowFor(tree, 'Mon, Dec 21')));
    expect(asked).toHaveBeenLastCalledWith("Swap Mon, Dec 21's lunch for something else");
    await click(swapIn(rowFor(tree, 'Tue, Dec 22')));
    expect(asked).toHaveBeenLastCalledWith("Swap Tue, Dec 22's breakfast for something else");
    await click(swapIn(rowFor(tree, 'Wed, Dec 23')));
    expect(asked).toHaveBeenLastCalledWith("Swap Wed, Dec 23's snack for something else");
    // Breakfast and lunch but no dinner: the first meal the row lists.
    expect(text(rowFor(tree, 'Thu, Dec 24'))).toContain('Porridge');
    await click(swapIn(rowFor(tree, 'Thu, Dec 24')));
    expect(asked).toHaveBeenLastCalledWith("Swap Thu, Dec 24's breakfast for something else");
    // Lunch and dinner: the dinner, as before.
    await click(swapIn(rowFor(tree, 'Fri, Dec 25')));
    expect(asked).toHaveBeenLastCalledWith("Swap Fri, Dec 25's dinner for something else");
    expect(asked).toHaveBeenCalledTimes(5);
    // Four of the five rows hold no dinner, and none of them asked for one.
    expect(asked.mock.calls.map((call) => String(call[0])).filter((request) => request.includes('dinner'))).toEqual([
      "Swap Fri, Dec 25's dinner for something else",
    ]);

    // A slot the planner has no name for is asked about as that day's meal; a
    // day with nothing on it is asked about as its dinner, the slot a plan fills.
    resetHookSlots(h.hooks);
    const other = vi.fn();
    const weekend = view({ card: offPlan, onAsk: other });
    await click(swapIn(rowFor(weekend, 'Sat, Dec 26')));
    expect(other).toHaveBeenLastCalledWith("Swap Sat, Dec 26's meal for something else");
    await click(swapIn(rowFor(weekend, 'Sun, Dec 27')));
    expect(other).toHaveBeenLastCalledWith("Swap Sun, Dec 27's dinner for something else");
    expect(other).toHaveBeenCalledTimes(2);
  });

  it('names the slot of a breakfast, lunch or snack even when it is the only meal of its day, so it is not read as the dinner', () => {
    const tree = view({ card: mixed });
    expect(lines(rowFor(tree, 'Mon, Dec 21'))).toEqual(['Lunch: Minestrone']);
    expect(lines(rowFor(tree, 'Tue, Dec 22'))).toEqual(['Breakfast: Pancakes']);
    expect(lines(rowFor(tree, 'Wed, Dec 23'))).toEqual(['Snack: Fruit salad']);
    expect(lines(rowFor(tree, 'Thu, Dec 24'))).toEqual(['Breakfast: Porridge', 'Lunch: Quiche']);
    expect(lines(rowFor(tree, 'Fri, Dec 25'))).toEqual(['Lunch: Ramen', 'Dinner: Roast chicken']);

    // The card for one planned lunch says it is a lunch.
    resetHookSlots(h.hooks);
    expect(lines(rowFor(view({ card: oneLunch }), 'Tue, Dec 22'))).toEqual(['Lunch: Minestrone']);

    // The compact layout is dinners-first, so there the slot name matters most:
    // a day with no dinner shows what it has, named.
    resetHookSlots(h.hooks);
    const compact = view({ card: mixed, compact: true });
    expect(lines(rowFor(compact, 'Mon, Dec 21'))).toEqual(['Lunch: Minestrone']);
    expect(lines(rowFor(compact, 'Tue, Dec 22'))).toEqual(['Breakfast: Pancakes']);
    expect(lines(rowFor(compact, 'Wed, Dec 23'))).toEqual(['Snack: Fruit salad']);
    expect(lines(rowFor(compact, 'Thu, Dec 24'))).toEqual(['Breakfast: Porridge', 'Lunch: Quiche']);
    // A day that does have a dinner still shows only that, with no slot name.
    resetHookSlots(h.hooks);
    const friday = view({ card: { ...mixed, days: mixed.days.slice(4) }, compact: true });
    expect(lines(rowFor(friday, 'Fri, Dec 25'))).toEqual(['Roast chicken']);

    // A slot the planner has no name for is shown as the card wrote it.
    resetHookSlots(h.hooks);
    const weekend = view({ card: offPlan });
    expect(lines(rowFor(weekend, 'Sat, Dec 26'))).toEqual(['Brunch: Shakshuka']);
    expect(lines(rowFor(weekend, 'Sun, Dec 27'))).toEqual([]);
  });

  it.each(TRANSLATED)('%s asks for a breakfast, a lunch, a dinner, a snack and an unnamed meal in five different sentences, and names the four slots apart', (locale) => {
    const messages = catalogue(locale);
    const requests = ['aiCards.swapBreakfast', 'aiCards.swapLunch', 'aiCards.swapDinner', 'aiCards.swapSnack', 'aiCards.swapMeal'].map((key) => messages[key]);
    expect(requests.map((request) => typeof request)).toEqual(['string', 'string', 'string', 'string', 'string']);
    expect(requests.map((request) => request.includes('{day}'))).toEqual([true, true, true, true, true]);
    expect(new Set(requests).size).toBe(5);

    const slots = ['mealPlan.breakfast', 'mealPlan.lunch', 'mealPlan.dinner', 'mealPlan.snack'].map((key) => messages[key]);
    expect(slots.map((slot) => typeof slot === 'string' && slot.trim().length > 0)).toEqual([true, true, true, true]);
    expect(new Set(slots).size).toBe(4);
    // Each request names its own slot, in that language's word for it.
    expect(requests.slice(0, 4).map((request, index) => request.toLowerCase().includes(slots[index].toLowerCase())))
      .toEqual([true, true, true, true]);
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
