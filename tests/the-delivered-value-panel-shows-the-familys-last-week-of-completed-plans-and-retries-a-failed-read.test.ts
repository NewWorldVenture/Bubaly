// components/billing/family-delivered-value.tsx — the "Your family, last 7
// days" panel on the billing page (components/modules/billing-module.tsx) and
// in the upgrade modal (components/app/upgrade-modal.tsx). FamilyDeliveredValue
// asks loadFamilyDeliveredValueAction for the session's family and hands the
// answer to DeliveredValueSummary, which shows the recorded completed plans and
// the modeled planning time, or "could not read" with a Try again button. A
// reply for another family (a household switch) is never shown.
//
// It writes nothing, so there is no role to refuse; the action itself picks
// the family from the session (tests/the-delivered-value-on-billing-is-the-
// sessions-own-family-for-every-role.test.ts).
//
// The real components, rendered with tests/helpers/module-harness.tsx.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/app/(app)/dashboard/billing/value-actions', () => ({
  loadFamilyDeliveredValueAction: () => action.load(),
}));

const { FamilyDeliveredValue, DeliveredValueSummary } = await import('@/components/billing/family-delivered-value');
const { MODELED_MINUTES_PER_COMPLETED_PLAN } = await import('@/lib/metric/completed-plans-model');

const OURS = '0f0f0f0f-0000-4000-8000-000000000001';
const OTHER = '0f0f0f0f-0000-4000-8000-000000000002';

const week = (actions: number, minutes: number, hours: number, undatedCompletedRuns = 0) => ({
  available: true as const,
  data: { actions, minutes, hours, undatedCompletedRuns, rows: [], headline: '', show: actions > 0 },
});

const panel = () => render(h.hooks, createElement(FamilyDeliveredValue));
const buttons = (tree: ReturnType<typeof panel>) => nodes(tree).filter((node) => node.type === 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.app.familyId = OURS;
  action.load.mockReset();
});

describe('the delivered value panel', () => {
  it('CONTROL-4869EA82901B the Try again button re-asks the server after a failed read and then shows the family\'s numbers', async () => {
    action.load.mockRejectedValueOnce(new Error('network down'));
    action.load.mockResolvedValueOnce({ familyId: OURS, result: week(4, 120, 2, 1) });

    const first = panel();
    expect(text(first)).toContain('Loading');
    await settle();
    const failed = panel();

    // The failure is said out loud, never shown as a zero.
    const alert = nodes(failed).find((node) => node.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(text(alert)).toContain('We could not read the recorded completed plans.');
    expect(text(failed)).not.toContain('Recorded completed plans');
    expect(text(failed)).not.toMatch(/\b0\b/);

    expect(buttons(failed)).toHaveLength(1);
    const retry = byName(failed, 'Try again', 'button');
    expect(retry).toBe(buttons(failed)[0]);
    expect(retry.props.type).toBe('button');
    expect(nodes(alert).includes(retry)).toBe(true);

    expect(action.load).toHaveBeenCalledTimes(1);
    await click(retry);
    const reloading = panel();
    expect(action.load).toHaveBeenCalledTimes(2);
    // The stale failure is cleared while the second read is in flight.
    expect(text(reloading)).toContain('Loading');
    expect(text(reloading)).not.toContain('could not read');

    await settle();
    const loaded = panel();
    expect(text(loaded)).toContain('Recorded completed plans4');
    expect(text(loaded)).toContain('Modeled planning time2 hours');
    expect(text(loaded)).not.toContain('could not read');
    expect(buttons(loaded)).toHaveLength(0);
  });

  it('CONTROL-4869EA82901B the Try again button also recovers from an unavailable answer the server returned', async () => {
    action.load.mockResolvedValueOnce({ familyId: OURS, result: { available: false } });
    action.load.mockResolvedValueOnce({ familyId: OURS, result: week(1, 45, 0.8) });

    panel();
    await settle();
    const failed = panel();
    expect(text(failed)).toContain('We could not read the recorded completed plans.');

    await click(byName(failed, 'Try again', 'button'));
    panel();
    await settle();
    const loaded = panel();
    expect(action.load).toHaveBeenCalledTimes(2);
    expect(text(loaded)).toContain('Recorded completed plans1');
    expect(text(loaded)).toContain('Modeled planning time45 min');
  });

  it('CONTROL-1803168BD003 FamilyDeliveredValue hands the summary only its own family\'s answer, and a retry callback that re-reads', async () => {
    // A reply stamped with another household is shown as unreadable, not as ours.
    action.load.mockResolvedValueOnce({ familyId: OTHER, result: week(9, 540, 9) });
    action.load.mockResolvedValueOnce({ familyId: OURS, result: week(0, 0, 0, 2) });

    panel();
    await settle();
    const foreign = panel();
    expect(text(foreign)).toContain('We could not read the recorded completed plans.');
    expect(text(foreign)).not.toContain('9');

    // The summary the wrapper renders is the real DeliveredValueSummary, wired
    // to a retry that starts a new read.
    await click(byName(foreign, 'Try again', 'button'));
    panel();
    await settle();
    const quiet = panel();
    expect(action.load).toHaveBeenCalledTimes(2);
    expect(text(quiet)).toContain('Recorded completed plans0');
    expect(text(quiet)).toContain('Modeled planning time0 min');
    expect(text(quiet)).toContain('No plans with a recorded completion date in the last 7 days.');
    expect(text(quiet)).toContain(`Assumes ${MODELED_MINUTES_PER_COMPLETED_PLAN} minutes per dated completed plan`);
    expect(text(quiet)).toContain('2 completed plans have no completion date and are excluded');
  });

  it('CONTROL-1803168BD003 switching households hides the previous family\'s numbers at once and shows the new family\'s answer', async () => {
    action.load.mockResolvedValueOnce({ familyId: OURS, result: week(3, 90, 1.5) });
    panel();
    await settle();
    expect(text(panel())).toContain('Recorded completed plans3');

    let answer: (value: unknown) => void = () => {};
    action.load.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    h.app.familyId = OTHER;
    const switching = panel();
    expect(action.load).toHaveBeenCalledTimes(2);
    expect(text(switching)).toContain('Loading');
    expect(text(switching)).not.toContain('Recorded completed plans3');

    answer({ familyId: OTHER, result: week(1, 60, 1) });
    await settle();
    const theirs = panel();
    expect(text(theirs)).toContain('Recorded completed plans1');
    expect(text(theirs)).toContain('Modeled planning time1 hour');
  });

  it('the summary is a polite live region with a heading, and says hours once an hour is passed', () => {
    const tree = render(h.hooks, createElement(DeliveredValueSummary, { result: week(7, 210, 3.5), onRetry: () => {} }));
    const section = nodes(tree).find((node) => node.type === 'section');
    expect(section?.props['aria-live']).toBe('polite');
    expect(text(nodes(tree).find((node) => node.type === 'h3'))).toBe('Your family, last 7 days');
    expect(text(tree)).toContain('Modeled planning time3.5 hours');
    expect(text(tree)).not.toContain('No plans with a recorded completion date');
  });
});
