// components/ai/cards/index.tsx — the result-card renderer the assistant's
// result pane (components/assistant/result-pane.tsx) mounts for every card a
// turn produced. It owns the shared CardFrame (whose deep link names the
// module that owns the data), the ResultCardView dispatcher (meal plan and
// calendar conflict cards carry one-tap follow-ups through `onAsk`), and a
// CardError with a retry button.
//
// The real components, rendered with tests/helpers/module-harness.tsx. The
// only boundaries mocked are React's hooks (the harness slots), the locale
// provider (the real en-US catalogue) and next/link (a plain anchor).
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { CardError, ResultCardView } = await import('@/components/ai/cards');
const { CalendarConflictCardSchema, MealPlanCardSchema } = await import('@/lib/ai/result-cards');

const EVENT_DENTIST = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
const EVENT_SOCCER = '6fa459ea-ee8a-4ca4-894e-db77e160355e';

const mealPlan = MealPlanCardSchema.parse({
  kind: 'meal_plan',
  title: 'Dinners this week',
  subtitle: null,
  days: [
    { date: '2026-12-21', label: 'Monday', meals: [{ meal_type: 'dinner', name: 'Lentil soup' }] },
    { date: '2026-12-22', label: 'Tuesday', meals: [{ meal_type: 'dinner', name: 'Fish tacos' }] },
    { date: '2026-12-23', label: 'Wednesday', meals: [{ meal_type: 'dinner', name: 'Risotto' }] },
    { date: '2026-12-24', label: 'Thursday', meals: [{ meal_type: 'dinner', name: 'Pad thai' }] },
    { date: '2026-12-25', label: 'Friday', meals: [{ meal_type: 'dinner', name: 'Roast chicken' }] },
  ],
  href: '/dashboard/meals',
});

function subject(eventId: string, title: string, occurrenceKey: string, mutable: boolean) {
  return {
    kind: 'native' as const, occurrenceKey, title,
    actualStartsAt: '2026-12-19T10:00:00+00:00', actualEndsAt: '2026-12-19T11:00:00+00:00',
    reference: { kind: 'native' as const, eventId }, eventId, readOnly: !mutable, mutable,
  };
}

const conflict = CalendarConflictCardSchema.parse({
  kind: 'calendar_conflict',
  title: 'Saturday is double-booked',
  subtitle: null,
  conflicts: [{
    kind: 'personal',
    when: 'Saturday at 10:00',
    titles: ['Dentist', 'Soccer'],
    member: 'Mia',
    event_ids: [EVENT_DENTIST, EVENT_SOCCER],
    occurrenceKeys: ['dentist-occ', 'soccer-occ'],
    references: [{ kind: 'native', eventId: EVENT_DENTIST }, { kind: 'native', eventId: EVENT_SOCCER }],
    subjects: [subject(EVENT_DENTIST, 'Dentist', 'dentist-occ', false), subject(EVENT_SOCCER, 'Soccer', 'soccer-occ', true)],
  }],
  href: '/dashboard/calendar',
});

type ViewProps = Parameters<typeof ResultCardView>[0];
const view = (props: ViewProps) => render(h.hooks, createElement(ResultCardView, props));

beforeEach(() => { resetHookSlots(h.hooks); });

describe('a result card', () => {
  it('CONTROL-85899B2C44E4 the deep link in the card header opens the module that owns the data and is named for the card it belongs to', () => {
    const meals = view({ card: mealPlan });
    const mealLinks = nodes(meals).filter((node) => node.type === 'a');
    expect(mealLinks).toHaveLength(1);
    const openMeals = byName(meals, 'Meals: Dinners this week', 'a');
    expect(openMeals).toBe(mealLinks[0]);
    expect(openMeals.props.href).toBe('/dashboard/meals');
    // The visible word starts the accessible name (label in name).
    expect(text(openMeals).trim()).toBe('Meals');

    // A second card kind gets its own label and its own route.
    const calendar = view({ card: conflict });
    const openCalendar = byName(calendar, 'Calendar: Saturday is double-booked', 'a');
    expect(openCalendar.props.href).toBe('/dashboard/calendar');
    expect(text(openCalendar).trim()).toBe('Calendar');

    // A card with no owning route shows no link at all.
    const unlinked = view({ card: { ...mealPlan, href: null } });
    expect(nodes(unlinked).filter((node) => node.type === 'a')).toHaveLength(0);
  });

  it('CONTROL-2185ABEBB5A9 a meal plan card lists the week and its Swap button asks Bubaly to swap that day\'s dinner', async () => {
    const onAsk = vi.fn();
    const tree = view({ card: mealPlan, onAsk });
    expect(text(tree)).toContain('Dinners this week');
    expect(text(tree)).toContain('5 meals planned');
    expect(text(tree)).toContain('Fish tacos');
    expect(text(tree)).toContain('Roast chicken');

    const swaps = allByName(tree, 'Swap', 'button');
    expect(swaps).toHaveLength(5);
    expect(swaps.every((node) => node.props.type === 'button')).toBe(true);

    await click(swaps[1]);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenLastCalledWith("Swap Tuesday's dinner for something else");
    await click(swaps[4]);
    expect(onAsk).toHaveBeenLastCalledWith("Swap Friday's dinner for something else");

    // The compact (chat thread) layout caps the week, says how many are hidden,
    // and drops the follow-up buttons.
    resetHookSlots(h.hooks);
    const compact = view({ card: mealPlan, onAsk, compact: true });
    expect(text(compact)).toContain('Pad thai');
    expect(text(compact)).not.toContain('Roast chicken');
    expect(text(compact)).toContain('+1 more');
    expect(allByName(compact, 'Swap', 'button')).toHaveLength(0);
  });

  it('CONTROL-1C6F307E480A a calendar conflict card names the overlap and its Move button asks Bubaly to move the one event it may change', async () => {
    const onAsk = vi.fn();
    const tree = view({ card: conflict, onAsk });
    expect(text(tree)).toContain('Dentist and Soccer');
    expect(text(tree)).toContain('overlap Saturday at 10:00');
    expect(text(tree)).toContain('Mia');

    // Only the mutable event (Soccer) is offered; the read-only Dentist is not.
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const move = byName(tree, 'Move Soccer', 'button');
    expect(move).toBe(buttons[0]);
    expect(move.props.type).toBe('button');
    expect(allByName(tree, 'Move Dentist')).toHaveLength(0);

    await click(move);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenCalledWith(
      `Move native calendar event ${EVENT_SOCCER} (Soccer; occurrence soccer-occ) so it no longer overlaps Saturday at 10:00.`,
    );

    // Without a way to ask, the card is read-only.
    resetHookSlots(h.hooks);
    const readOnly = view({ card: conflict });
    expect(nodes(readOnly).filter((node) => node.type === 'button')).toHaveLength(0);
  });

  it('CONTROL-6BF202331D42 the card error shows its message and its Try again button calls the retry once', async () => {
    const onRetry = vi.fn();
    const tree = render(h.hooks, createElement(CardError, { message: 'That card could not be shown.', onRetry }));
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(text(alert)).toContain('That card could not be shown.');

    const retry = byName(tree, 'Try again', 'button');
    expect(retry.props.type).toBe('button');
    expect(onRetry).not.toHaveBeenCalled();
    await click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);

    resetHookSlots(h.hooks);
    const noRetry = render(h.hooks, createElement(CardError, { message: 'That card could not be shown.' }));
    expect(nodes(noRetry).filter((node) => node.type === 'button')).toHaveLength(0);
  });
});
