// app/(app)/dashboard/vacations/[id]/travel/disruption-form.tsx — "Report a
// disruption" on a trip's travel page. A manager picks one of the trip's
// flights or stays, says whether it was delayed (and by how many minutes) or
// cancelled, and submits; the server action re-flows the family's own
// itinerary and the receipt says what moved and what still needs a person.
// The booking list is loaded on mount, and a failed load offers a retry.
//
// The REAL DisruptionForm (and the real ErrorState / LoadingBlock), rendered
// with tests/helpers/module-harness.tsx. Only module boundaries are replaced:
// the two server actions, the locale provider and the Button primitive.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, form, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { DisruptableBookings, DisruptionActionInput, DisruptionActionResult } from '@/app/(app)/dashboard/vacations/[id]/actions';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  listDisruptableBookingsAction: vi.fn<(vacationId: string) => Promise<unknown>>(),
  reportDisruptionAction: vi.fn<(input: unknown) => Promise<unknown>>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/vacations/[id]/actions', () => actions);

const { DisruptionForm } = await import('@/app/(app)/dashboard/vacations/[id]/travel/disruption-form');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TRIP = 'trip-42';

const BOOKINGS: DisruptableBookings = {
  ok: true,
  flights: [
    { id: 'fl-1', label: 'KL 1234', detail: 'AMS → LIS' },
    { id: 'fl-2', label: 'TP 99', detail: '' },
  ],
  lodging: [{ id: 'lo-1', label: 'Casa Azul', detail: '2026-07-01 – 2026-07-05' }],
};

const MOVED: DisruptionActionResult = {
  ok: true,
  summary: 'KL 1234 delayed 90 minutes',
  noChange: false,
  shifted: [{ id: 'item-1', title: 'Airport transfer', fromStart: '14:00', toDay: '2026-07-01', toStart: '15:30', rolledOvernight: false }],
  toRebook: [{ kind: 'restaurant', id: 'r-1', title: 'Dinner at Ramiro', reason: 'missed_window', when: '2026-07-01 19:00' }],
  notified: true,
  recorded: true,
  alreadyApplied: false,
  previouslyNotified: false,
} as unknown as DisruptionActionResult;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const screen = () => render(h.hooks, createElement(DisruptionForm, { vacationId: TRIP }));

/** Mount, let the booking read answer, and render what it answered. */
async function mounted(): Promise<ReactNode> {
  screen();
  await settle();
  return screen();
}

/** The control inside the <label> whose caption span reads `caption`. */
function field(tree: ReactNode, caption: string, type: 'select' | 'input'): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'span' && text(child).trim() === caption));
  expect(labels).toHaveLength(1);
  const controls = nodes(labels[0].props.children as ReactNode).filter((node) => node.type === type);
  expect(controls).toHaveLength(1);
  return controls[0];
}

const submitButton = (tree: ReactNode) => {
  const inForm = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button');
  expect(inForm).toHaveLength(1);
  return inForm[0];
};

/**
 * What the browser's constraint validation says about a number input's value:
 * below `min`, or off the step grid that starts at `min` (HTML "step base"),
 * blocks the form's submit.
 */
function browserAccepts(input: Node, value: string): boolean {
  const n = Number(value);
  if (!Number.isFinite(n)) return false;
  const min = input.props.min === undefined ? undefined : Number(input.props.min);
  if (min !== undefined && n < min) return false;
  if (input.props.step === 'any') return true;
  const step = input.props.step === undefined ? 1 : Number(input.props.step);
  const base = min ?? 0;
  return Math.abs(((n - base) / step) - Math.round((n - base) / step)) < 1e-9;
}

const sent = () => actions.reportDisruptionAction.mock.calls.map(([input]) => input as DisruptionActionInput);

beforeEach(() => {
  resetHookSlots(h.hooks);
  actions.listDisruptableBookingsAction.mockReset().mockResolvedValue(BOOKINGS);
  actions.reportDisruptionAction.mockReset().mockResolvedValue(MOVED);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the travel disruption form', () => {
  it('CONTROL-66360399F6E8 a failed booking read shows the error with a Try again that re-reads and then shows the form', async () => {
    actions.listDisruptableBookingsAction.mockReset()
      .mockResolvedValueOnce({ ok: false, error: 'The bookings could not be read.' })
      .mockResolvedValueOnce(BOOKINGS);

    const first = screen();
    expect(has(first, t('states.loadingEllipsis'))).toBe(true);
    expect(actions.listDisruptableBookingsAction).toHaveBeenCalledWith(TRIP);
    await settle();

    const failed = screen();
    expect(has(failed, 'The bookings could not be read.')).toBe(true);
    expect(nodes(failed).some((node) => node.type === 'form')).toBe(false);
    const retry = byName(failed, t('states.tryAgain'), 'button');

    await click(retry);
    expect(actions.listDisruptableBookingsAction).toHaveBeenCalledTimes(2);
    expect(actions.listDisruptableBookingsAction).toHaveBeenLastCalledWith(TRIP);
    const loaded = screen();
    expect(has(loaded, 'The bookings could not be read.')).toBe(false);
    expect(has(loaded, t('vacationDisruption.title'))).toBe(true);
    expect(nodes(loaded).some((node) => node.type === 'form')).toBe(true);
  });

  it('CONTROL-66360399F6E8 a booking read that throws shows the translated load error instead of the form', async () => {
    actions.listDisruptableBookingsAction.mockReset().mockRejectedValue(new Error('network down'));
    const tree = await mounted();
    expect(has(tree, t('vacationDisruption.couldNotLoadBookings'))).toBe(true);
    expect(has(tree, 'network down')).toBe(false);
    expect(byName(tree, t('states.tryAgain'), 'button').props.onClick).toBeTypeOf('function');
  });

  it('a trip with no flights or stays says so and offers no form', async () => {
    actions.listDisruptableBookingsAction.mockReset().mockResolvedValue({ ok: true, flights: [], lodging: [] });
    const tree = await mounted();
    expect(has(tree, t('vacationDisruption.noBookings'))).toBe(true);
    expect(nodes(tree).some((node) => node.type === 'form')).toBe(false);
  });

  it('CONTROL-5D7BF8479EC0 CONTROL-F12CFC5984DC submitting the form with the Re-flow button reports the picked flight delay and shows the receipt', async () => {
    const tree = await mounted();
    const button = submitButton(tree);
    expect(button.props.type).toBe('submit');
    expect(text(button).trim()).toBe(t('vacationDisruption.submit'));
    // Nothing picked yet: the button is disabled.
    expect(button.props.disabled).toBe(true);

    change(field(tree, t('vacationDisruption.whichBooking'), 'select'), 'flight:fl-1');
    change(field(screen(), t('vacationDisruption.delayMinutes'), 'input'), '90');
    const ready = screen();
    expect(submitButton(ready).props.disabled).toBe(false);

    await (form(ready).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    await settle();

    expect(sent()).toEqual([{ vacationId: TRIP, kind: 'flight', bookingId: 'fl-1', outcome: 'delayed', delayMinutes: 90 }]);
    const after = screen();
    expect(has(after, t('vacationDisruption.movedHeading'))).toBe(true);
    expect(has(after, 'Airport transfer')).toBe(true);
    expect(has(after, '2026-07-01 15:30')).toBe(true);
    expect(has(after, 'Dinner at Ramiro')).toBe(true);
    expect(has(after, t('vacationDisruption.reasonMissedWindow'))).toBe(true);
    expect(has(after, t('vacationDisruption.notRebookedNotice'))).toBe(true);
    expect(has(after, t('vacationDisruption.recorded'))).toBe(true);
    expect(has(after, t('vacationDisruption.familyNotified'))).toBe(true);
  });

  it('CONTROL-F12CFC5984DC while the report is in flight the button says Working, is disabled, and a second submit sends nothing', async () => {
    const pending = deferred<DisruptionActionResult>();
    actions.reportDisruptionAction.mockReset().mockReturnValue(pending.promise);
    const tree = await mounted();
    change(field(tree, t('vacationDisruption.whichBooking'), 'select'), 'lodging:lo-1');

    const running = (form(screen()).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    const busy = screen();
    const button = submitButton(busy);
    expect(text(button).trim()).toBe(t('vacationDisruption.working'));
    expect(button.props.disabled).toBe(true);
    await (form(busy).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    expect(actions.reportDisruptionAction).toHaveBeenCalledTimes(1);

    pending.resolve(MOVED);
    await running;
    const done = screen();
    expect(text(submitButton(done)).trim()).toBe(t('vacationDisruption.submit'));
    expect(submitButton(done).props.disabled).toBe(false);
  });

  it('CONTROL-F12CFC5984DC a refused report shows the server error, and a thrown one shows the translated fallback', async () => {
    actions.reportDisruptionAction.mockReset()
      .mockResolvedValueOnce({ ok: false, error: t('vacationDisruption.parentsOnly') })
      .mockRejectedValueOnce(new Error('socket hang up'));
    const tree = await mounted();
    change(field(tree, t('vacationDisruption.whichBooking'), 'select'), 'flight:fl-2');

    await (form(screen()).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    const refused = screen();
    expect(has(refused, t('vacationDisruption.parentsOnly'))).toBe(true);
    expect(has(refused, t('vacationDisruption.movedHeading'))).toBe(false);

    await (form(refused).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    const thrown = screen();
    expect(has(thrown, t('vacationDisruption.couldNotReport'))).toBe(true);
    expect(has(thrown, t('vacationDisruption.parentsOnly'))).toBe(false);
    expect(has(thrown, 'socket hang up')).toBe(false);
  });

  it('CONTROL-06BEEAD23739 CONTROL-7ABDA0C5B0A3 the Which booking select lists flights and stays in their groups and picking a stay reports that stay', async () => {
    const tree = await mounted();
    const select = field(tree, t('vacationDisruption.whichBooking'), 'select');
    expect(select.props.required).toBe(true);
    expect(select.props.value).toBe('');

    const groups = nodes(select).filter((node) => node.type === 'optgroup').map((node) => node.props.label);
    expect(groups).toEqual([t('vacationDisruption.flightsGroup'), t('vacationDisruption.lodgingGroup')]);
    const options = nodes(select).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
    expect(options).toEqual([
      ['', t('vacationDisruption.selectABooking')],
      ['flight:fl-1', 'KL 1234 · AMS → LIS'],
      ['flight:fl-2', 'TP 99'],
      ['lodging:lo-1', 'Casa Azul · 2026-07-01 – 2026-07-05'],
    ]);

    change(select, 'lodging:lo-1');
    const picked = screen();
    expect(field(picked, t('vacationDisruption.whichBooking'), 'select').props.value).toBe('lodging:lo-1');
    await (form(picked).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    expect(sent()).toEqual([{ vacationId: TRIP, kind: 'lodging', bookingId: 'lo-1', outcome: 'delayed', delayMinutes: 60 }]);
  });

  it('CONTROL-938EB28644F9 CONTROL-3030774A223C the What happened select switches to Cancelled, hides the minutes and reports a cancellation', async () => {
    const tree = await mounted();
    const outcome = field(tree, t('vacationDisruption.whatHappened'), 'select');
    expect(outcome.props.value).toBe('delayed');
    expect(nodes(outcome).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)])).toEqual([
      ['delayed', t('vacationDisruption.delayed')],
      ['cancelled', t('vacationDisruption.cancelled')],
    ]);
    expect(has(tree, t('vacationDisruption.delayMinutes'))).toBe(true);

    change(field(tree, t('vacationDisruption.whichBooking'), 'select'), 'flight:fl-2');
    change(outcome, 'cancelled');
    const cancelled = screen();
    expect(field(cancelled, t('vacationDisruption.whatHappened'), 'select').props.value).toBe('cancelled');
    expect(has(cancelled, t('vacationDisruption.delayMinutes'))).toBe(false);

    await (form(cancelled).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    expect(sent()).toEqual([{ vacationId: TRIP, kind: 'flight', bookingId: 'fl-2', outcome: 'cancelled', delayMinutes: 0 }]);

    // And back: Delayed brings the minutes field back with what was typed.
    change(field(screen(), t('vacationDisruption.whatHappened'), 'select'), 'delayed');
    expect(field(screen(), t('vacationDisruption.delayMinutes'), 'input').props.value).toBe('60');
  });

  it('CONTROL-F88179FAB1A0 CONTROL-8C4A25D415D1 the How late in minutes field is a number field whose typed value is what gets reported', async () => {
    const tree = await mounted();
    const minutes = field(tree, t('vacationDisruption.delayMinutes'), 'input');
    expect(minutes.props.type).toBe('number');
    expect(minutes.props.value).toBe('60');

    change(field(tree, t('vacationDisruption.whichBooking'), 'select'), 'flight:fl-1');
    change(minutes, '135');
    const typed = screen();
    expect(field(typed, t('vacationDisruption.delayMinutes'), 'input').props.value).toBe('135');
    await (form(typed).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    expect(sent()).toEqual([{ vacationId: TRIP, kind: 'flight', bookingId: 'fl-1', outcome: 'delayed', delayMinutes: 135 }]);
  });
  it('CONTROL-8C4A25D415D1 the How late in minutes field lets the browser submit its default and round delays', async () => {
    const tree = await mounted();
    const minutes = field(tree, t('vacationDisruption.delayMinutes'), 'input');
    expect(minutes.props.value).toBe('60');
    // A browser blocks the submit on a step mismatch, so the default and the
    // round delays a family actually types must sit on the field's step grid.
    for (const value of [String(minutes.props.value), '15', '30', '90', '135']) {
      expect(browserAccepts(minutes, value), `${value} minutes`).toBe(true);
    }
    expect(browserAccepts(minutes, '0')).toBe(false);
  });
});
