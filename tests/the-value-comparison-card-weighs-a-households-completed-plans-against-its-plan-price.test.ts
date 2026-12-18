// components/billing/family-value-comparison.tsx — the "Estimated value of
// completed plans" card on Home (seeded with the server snapshot) and on the
// billing page (loaded through loadFamilyValueComparisonAction). It turns the
// household's completed plans this week into modelled minutes, prices them at
// an hourly value the reader can change, and sets that against the 7-day share
// of the published plan price. Its controls: the hourly value field with its
// label, the "Try again" button when the read failed, and the method
// disclosure. Nothing here writes, so there is no role to refuse.
//
// The REAL FamilyValueComparison and ValueComparisonSummary, rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// server action, app context and the locale provider.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FamilyValueSnapshot } from '@/app/(app)/dashboard/billing/value-comparison-actions';
import { ESTIMATED_MINUTES_PER_COMPLETED_RUN } from '@/lib/metric/value';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => vi.fn());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/dashboard/billing/value-comparison-actions', () => ({ loadFamilyValueComparisonAction: action }));

const { FamilyValueComparison } = await import('@/components/billing/family-value-comparison');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const OURS = h.app.familyId;
// 5 plans × 12 modelled minutes = 60 minutes; 36,525¢ a year is 700¢ for 7 days.
const AVAILABLE = { state: 'available', completedRuns: 5, undatedCompletedRuns: 2, annualListCents: 36525 } as const;
const ours = (result: FamilyValueSnapshot['result']): FamilyValueSnapshot => ({ familyId: OURS, result });

// Its `= {}` default makes the props optional, which createElement's overloads
// cannot see; the same function, typed with its one prop.
const Card: (props: { initial?: FamilyValueSnapshot }) => ReactNode = FamilyValueComparison;
function card(initial?: FamilyValueSnapshot): ReactNode {
  return render(h.hooks, createElement(Card, { initial }));
}
const only = (tree: ReactNode, type: string): Node => {
  const found = nodes(tree).filter((node) => node.type === type);
  expect(found).toHaveLength(1);
  return found[0];
};
const figures = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'dd').map(text);

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.app.familyId = OURS;
  action.mockReset();
});

describe('the value comparison card', () => {
  it('CONTROL-0B81430841FC shows the server snapshot for this household without a second read, and reloads one for another household', async () => {
    expect(ESTIMATED_MINUTES_PER_COMPLETED_RUN).toBe(12);
    const home = card(ours(AVAILABLE));
    expect(text(home)).toContain(t('valueComparison.heading'));
    expect(text(home)).toContain(t('valueComparison.recorded', { count: 5, minutes: 60 }));
    expect(text(home)).toContain(t('valueComparison.undated', { count: 2 }));
    expect(figures(home)).toEqual(['$25.00', '$7.00', '3.6×']);
    await settle();
    expect(action).not.toHaveBeenCalled();

    // A snapshot rendered for a different household is never shown: the card
    // loads its own, and the action's answer for this household is what shows.
    resetHookSlots(h.hooks);
    action.mockResolvedValue(ours({ ...AVAILABLE, completedRuns: 10, undatedCompletedRuns: 0 }));
    // One props object, as the RSC payload hands the same one to every client render.
    const foreign = { familyId: 'another-family', result: AVAILABLE };
    const stale = card(foreign);
    expect(has(stale, '$25.00')).toBe(false);
    expect(only(stale, 'p').props.role).toBe('status');
    expect(text(stale)).toContain(t('states.loading'));
    await settle();
    expect(action).toHaveBeenCalledTimes(1);
    const loaded = card(foreign);
    expect(figures(loaded)).toEqual(['$50.00', '$7.00', '7.1×']);
    expect(text(loaded)).toContain(t('valueComparison.recorded', { count: 10, minutes: 120 }));

    // An action answer for some other household reads as unavailable, not as ours.
    resetHookSlots(h.hooks);
    action.mockReset().mockResolvedValue({ familyId: 'another-family', result: AVAILABLE });
    card();
    await settle();
    const refused = card();
    expect(has(refused, '$25.00')).toBe(false);
    expect(text(refused)).toContain(t('valueComparison.unavailable'));

    // An ineligible household sees no card at all.
    resetHookSlots(h.hooks);
    expect(nodes(card(ours({ state: 'ineligible' })))).toHaveLength(0);
  });

  it('CONTROL-7C27A52E0D8E the Try again button re-reads the comparison after a failed load and shows the figures', async () => {
    action.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ours(AVAILABLE));
    card();
    await settle();
    const failed = card();
    const alert = nodes(failed).find((node) => node.props.role === 'alert')!;
    expect(text(alert)).toContain(t('valueComparison.unavailable'));
    expect(figures(failed)).toEqual([]);
    const retry = byName(failed, 'Try again', 'button');
    expect(retry).toBe(only(failed, 'button'));
    expect(retry.props.type).toBe('button');
    expect(nodes(alert)).toContain(retry);
    expect(action).toHaveBeenCalledTimes(1);

    await click(retry);
    const reloading = card();
    expect(has(reloading, t('valueComparison.unavailable'))).toBe(false);
    expect(text(reloading)).toContain(t('states.loading'));
    expect(action).toHaveBeenCalledTimes(2);
    expect(action.mock.calls[1]).toEqual([]);
    await settle();
    const after = card();
    expect(has(after, t('valueComparison.unavailable'))).toBe(false);
    expect(nodes(after).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(figures(after)).toEqual(['$25.00', '$7.00', '3.6×']);
  });

  it('CONTROL-7E676694EBBE CONTROL-46D4D7840ADF the hourly value field is labelled and re-prices the estimate as the reader types, flagging an out-of-range value', () => {
    const before = card(ours(AVAILABLE));
    const label = only(before, 'label');
    expect(text(label)).toBe(t('valueComparison.hourlyLabel'));
    const field = only(before, 'input');
    expect(label.props.htmlFor).toBe(field.props.id);
    expect(typeof field.props.id).toBe('string');
    expect(field.props).toMatchObject({ type: 'number', inputMode: 'decimal', min: '0', max: '1000', step: '0.01', value: '25', 'aria-invalid': false });

    change(field, '42.5');
    const repriced = card(ours(AVAILABLE));
    expect(only(repriced, 'input').props.value).toBe('42.5');
    expect(figures(repriced)).toEqual(['$42.50', '$7.00', '6.1×']);
    expect(action).not.toHaveBeenCalled();

    change(only(repriced, 'input'), '1000.5');
    const over = card(ours(AVAILABLE));
    expect(only(over, 'input').props['aria-invalid']).toBe(true);
    expect(figures(over)).toEqual([]);
    const warning = nodes(over).find((node) => node.props.role === 'alert')!;
    expect(text(warning)).toBe(t('valueComparison.invalidHourly'));

    change(only(over, 'input'), '   ');
    expect(figures(card(ours(AVAILABLE)))).toEqual([]);
    expect(has(card(ours(AVAILABLE)), '$0.00')).toBe(false);

    change(only(card(ours(AVAILABLE)), 'input'), '0');
    const zero = card(ours(AVAILABLE));
    expect(only(zero, 'input').props['aria-invalid']).toBe(false);
    expect(figures(zero)).toEqual(['$0.00', '$7.00', '0×']);
  });

  it('CONTROL-C444524F5FFA the "How this estimate works" disclosure titles the method notes it reveals', () => {
    const tree = card(ours({ ...AVAILABLE, undatedCompletedRuns: 0 }));
    const details = only(tree, 'details');
    const summary = only(tree, 'summary');
    const children = nodes(details).filter((node) => node !== details);
    expect(children[0]).toBe(summary);
    expect(text(summary)).toBe(t('valueComparison.methodHeading'));
    expect(String(summary.props.className)).toContain('focus-ring');
    expect(text(details)).toContain(t('valueComparison.method'));
    expect(text(details)).toContain(t('valueComparison.priceMethod'));
    expect(text(details)).toContain(t('valueComparison.undated', { count: 0 }));
    expect(text(tree)).toContain(t('valueComparison.assumptions', { minutes: 12 }));
  });
});
