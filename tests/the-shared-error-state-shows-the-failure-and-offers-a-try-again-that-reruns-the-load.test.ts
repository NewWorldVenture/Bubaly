// components/ui/states-client.tsx — the shared ErrorState every module shows
// when a read fails: the failure sentence, and, when the caller can re-run the
// read, a "Try again" button. It is re-exported from components/ui/states.tsx
// and mounted with a retry by the trip's "Report a disruption" form.
//
// The REAL ErrorState (and the real DisruptionForm that mounts it), rendered
// with tests/helpers/module-harness.tsx. Only module boundaries are replaced:
// the locale provider, the Button primitive and the trip's server actions.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, click, has, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { DisruptableBookings } from '@/app/(app)/dashboard/vacations/[id]/actions';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  listDisruptableBookingsAction: vi.fn<(vacationId: string) => Promise<unknown>>(),
  reportDisruptionAction: vi.fn<(input: unknown) => Promise<unknown>>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/vacations/[id]/actions', () => actions);

const { ErrorState } = await import('@/components/ui/states-client');
const reExported = await import('@/components/ui/states');
const { DisruptionForm } = await import('@/app/(app)/dashboard/vacations/[id]/travel/disruption-form');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const TRY_AGAIN = t('states.tryAgain');

beforeEach(() => {
  resetHookSlots(h.hooks);
  actions.listDisruptableBookingsAction.mockReset();
  actions.reportDisruptionAction.mockReset();
});

describe('the shared error state', () => {
  it('CONTROL-BC53B4862353 the Try again button is one named button that calls the retry once per click', async () => {
    expect(TRY_AGAIN).toBe('Try again');
    expect(reExported.ErrorState).toBe(ErrorState);

    const onRetry = vi.fn();
    const tree = render(h.hooks, createElement(ErrorState, { message: 'Could not load the bookings.', onRetry }));
    expect(text(tree)).toContain('Could not load the bookings.');

    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const retry = byName(tree, TRY_AGAIN, 'button');
    expect(retry).toBe(buttons[0]);

    expect(onRetry).not.toHaveBeenCalled();
    await click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    await click(retry);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('CONTROL-BC53B4862353 the Try again button is type=button, so inside a form it retries without submitting the form', async () => {
    const onRetry = vi.fn();
    const onSubmit = vi.fn();
    const tree = render(h.hooks, createElement('form', { onSubmit },
      createElement(ErrorState, { message: 'Could not load the list.', onRetry })));
    const retry = byName(tree, TRY_AGAIN, 'button');
    // A <button> with no type is type="submit" in the browser: inside a form,
    // "Try again" would submit that form as well as re-running the read.
    expect(retry.props.type).toBe('button');
    await click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('CONTROL-BC53B4862353 without a retry the error shows only its message and offers no Try again', () => {
    const tree = render(h.hooks, createElement(ErrorState, { message: 'Could not load audit logs.' }));
    expect(text(tree)).toBe('Could not load audit logs.');
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(allByName(tree, TRY_AGAIN)).toHaveLength(0);
  });

  it('CONTROL-BC53B4862353 on the disruption form, Try again re-runs the failed booking read and the screen then shows the bookings', async () => {
    const BOOKINGS: DisruptableBookings = {
      ok: true,
      flights: [{ id: 'fl-7', label: 'LH 400', detail: 'FRA → JFK' }],
      lodging: [],
    };
    actions.listDisruptableBookingsAction
      .mockResolvedValueOnce({ ok: false, error: 'The bookings could not be read.' })
      .mockResolvedValueOnce(BOOKINGS);

    const element = createElement(DisruptionForm, { vacationId: 'trip-9' });
    render(h.hooks, element);
    await settle();
    const failed = render(h.hooks, element);
    expect(has(failed, 'The bookings could not be read.')).toBe(true);
    expect(actions.listDisruptableBookingsAction).toHaveBeenCalledTimes(1);
    expect(actions.listDisruptableBookingsAction).toHaveBeenLastCalledWith('trip-9');

    await click(byName(failed, TRY_AGAIN, 'button'));
    const loaded = render(h.hooks, element);
    expect(actions.listDisruptableBookingsAction).toHaveBeenCalledTimes(2);
    expect(actions.listDisruptableBookingsAction).toHaveBeenLastCalledWith('trip-9');
    expect(has(loaded, 'The bookings could not be read.')).toBe(false);
    expect(allByName(loaded, TRY_AGAIN)).toHaveLength(0);
    expect(has(loaded, 'LH 400 · FRA → JFK')).toBe(true);
  });
});
