// components/billing/selected-plan-review.tsx — the card the billing screen
// shows an admin who arrived with a plan picked (from the pricing page or a
// readback after Stripe changed the plan). The URL choice is only a hint: the
// admin can switch tier and billing interval here, and only the explicit
// Confirm button hands a plan to the billing module. While a request is in
// flight or local sync is behind, the selectors and Confirm are locked and a
// "Check subscription status" button appears. A link dismisses the review.
//
// The real SelectedPlanReview, rendered with tests/helpers/module-harness.tsx.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { PLAN_META, annualSavingsPct } from '@/lib/billing/plans';
import type { ReviewPlan } from '@/lib/billing/review-selection';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { SelectedPlanReview } = await import('@/components/billing/selected-plan-review');

const usd = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

type Props = Parameters<typeof SelectedPlanReview>[0];
function setup(overrides: Partial<Props> = {}, component: typeof SelectedPlanReview = SelectedPlanReview) {
  const onConfirm = vi.fn();
  const onRefresh = vi.fn();
  const props: Props = {
    initialPlan: 'basic_monthly', familyName: 'River & Hill family', currentSlug: null,
    hasLiveSubscription: false, canceling: false, pending: false, syncPending: false,
    onRefresh, onConfirm, ...overrides,
  };
  const draw = () => render(h.hooks, createElement(component, props));
  return { draw, onConfirm, onRefresh };
}

const section = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'section')!;
const reviewed = (tree: ReactNode) => section(tree).props['data-review-plan'];
const fieldsetOf = (tree: ReactNode, legend: string): Node => {
  const found = nodes(tree).filter((node) => node.type === 'fieldset' && nodes(node.props.children as ReactNode)
    .some((child) => child.type === 'legend' && text(child) === legend));
  expect(found).toHaveLength(1);
  return found[0];
};
const inside = (container: Node, target: Node) => nodes(container.props.children as ReactNode).includes(target);
const confirmButton = (tree: ReactNode) => {
  const named = [...allByName(tree, 'Confirm selected plan', 'button'), ...allByName(tree, 'Current plan', 'button')];
  expect(named).toHaveLength(1);
  return named[0];
};

beforeEach(() => { resetHookSlots(h.hooks); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('the selected plan review', () => {
  it('CONTROL-C2199F7AD72D the tier buttons switch between Family Basic and Family+ and keep the interval', async () => {
    const { draw, onConfirm } = setup({ initialPlan: 'basic_annual' });
    let tree = draw();
    const tiers = fieldsetOf(tree, 'Selected plan');
    const basic = byName(tree, 'Family Basic', 'button');
    const plus = byName(tree, 'Family+', 'button');
    expect(inside(tiers, basic) && inside(tiers, plus)).toBe(true);
    expect(basic.props.type).toBe('button');
    expect(basic.props['aria-pressed']).toBe(true);
    expect(plus.props['aria-pressed']).toBe(false);
    expect(reviewed(tree)).toBe('basic_annual');
    expect(text(tree)).toContain(`${usd(PLAN_META.basic_annual.totalCents)} billed every year`);

    await click(plus);
    tree = draw();
    expect(reviewed(tree)).toBe('plus_annual');
    expect(byName(tree, 'Family+', 'button').props['aria-pressed']).toBe(true);
    expect(byName(tree, 'Family Basic', 'button').props['aria-pressed']).toBe(false);
    expect(text(tree)).toContain('Family+ · Yearly');
    expect(text(tree)).toContain(`${usd(PLAN_META.plus_annual.totalCents)} billed every year`);
    expect(text(tree)).toContain(`save ${annualSavingsPct(2)}% with annual billing`);

    await click(confirmButton(tree));
    expect(onConfirm).toHaveBeenLastCalledWith('plus_annual');

    await click(byName(draw(), 'Family Basic', 'button'));
    tree = draw();
    expect(reviewed(tree)).toBe('basic_annual');
    expect(text(tree)).toContain('Family Basic · Yearly');
    await click(confirmButton(tree));
    expect(onConfirm).toHaveBeenLastCalledWith('basic_annual');
  });

  it('CONTROL-A98DB8BC25B0 the interval buttons switch between monthly and yearly billing and keep the tier', async () => {
    const { draw, onConfirm } = setup({ initialPlan: 'plus_monthly' });
    let tree = draw();
    const intervals = fieldsetOf(tree, 'Billing interval');
    const monthly = byName(tree, 'Monthly', 'button');
    const yearly = byName(tree, 'Yearly', 'button');
    expect(inside(intervals, monthly) && inside(intervals, yearly)).toBe(true);
    expect(yearly.props.type).toBe('button');
    expect(monthly.props['aria-pressed']).toBe(true);
    expect(text(tree)).toContain(`${usd(PLAN_META.plus_monthly.totalCents)} billed every month`);
    expect(text(tree)).not.toContain('with annual billing');

    await click(yearly);
    tree = draw();
    expect(reviewed(tree)).toBe('plus_annual');
    expect(byName(tree, 'Yearly', 'button').props['aria-pressed']).toBe(true);
    expect(byName(tree, 'Monthly', 'button').props['aria-pressed']).toBe(false);
    expect(text(tree)).toContain(`${usd(PLAN_META.plus_annual.totalCents)} billed every year`);
    expect(text(tree)).toContain(`Equivalent to ${usd(PLAN_META.plus_annual.monthlyCents)}/month`);

    await click(byName(tree, 'Monthly', 'button'));
    tree = draw();
    expect(reviewed(tree)).toBe('plus_monthly');
    expect(text(tree)).toContain('Family+ · Monthly');
    await click(confirmButton(tree));
    expect(onConfirm).toHaveBeenCalledWith('plus_monthly');
  });

  it('CONTROL-C2199F7AD72D CONTROL-A98DB8BC25B0 both selector groups are locked while a request is pending or sync is behind', () => {
    for (const state of [{ pending: true }, { syncPending: true }]) {
      resetHookSlots(h.hooks);
      const tree = setup({ initialPlan: 'basic_monthly', ...state }).draw();
      expect(fieldsetOf(tree, 'Selected plan').props.disabled).toBe(true);
      expect(fieldsetOf(tree, 'Billing interval').props.disabled).toBe(true);
    }
    resetHookSlots(h.hooks);
    const idle = setup().draw();
    expect(fieldsetOf(idle, 'Selected plan').props.disabled).toBe(false);
    expect(fieldsetOf(idle, 'Billing interval').props.disabled).toBe(false);
  });

  it('CONTROL-90C54CE5E065 Confirm hands the reviewed plan to the billing module once, and only on an explicit tap', async () => {
    const { draw, onConfirm } = setup({ initialPlan: 'plus_annual', currentSlug: 'basic', hasLiveSubscription: true });
    const tree = draw();
    expect(onConfirm).not.toHaveBeenCalled();
    const confirm = confirmButton(tree);
    expect(text(confirm)).toBe('Confirm selected plan');
    expect(confirm.props.disabled).toBe(false);
    expect(text(tree)).toContain('Current plan: Family Basic · Monthly');
    expect(text(tree)).toContain('Switching between monthly and yearly billing can charge the new billing period immediately');
    expect(text(tree)).toContain('Selecting a plan here does not start checkout');

    await click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('plus_annual');
  });

  it('CONTROL-90C54CE5E065 Confirm turns into a disabled Current plan no-op on the plan the family already has, and offers resume when canceling', async () => {
    const same = setup({ initialPlan: 'plus_annual', currentSlug: 'plus_annual', hasLiveSubscription: true });
    let tree = same.draw();
    let confirm = confirmButton(tree);
    expect(text(confirm)).toBe('Current plan');
    expect(confirm.props.disabled).toBe(true);
    expect(text(tree)).toContain('Your family is already on this plan and billing interval');
    await click(confirm);
    expect(same.onConfirm).not.toHaveBeenCalled();

    // Picking another tier on the same interval makes Confirm live again.
    await click(byName(tree, 'Family Basic', 'button'));
    tree = same.draw();
    confirm = confirmButton(tree);
    expect(text(confirm)).toBe('Confirm selected plan');
    expect(confirm.props.disabled).toBe(false);
    expect(text(tree)).toContain('Changes to an existing paid subscription are prorated');
    await click(confirm);
    expect(same.onConfirm).toHaveBeenCalledWith('basic_annual');

    resetHookSlots(h.hooks);
    const resume = setup({ initialPlan: 'plus_annual', currentSlug: 'plus_annual', hasLiveSubscription: true, canceling: true });
    tree = resume.draw();
    confirm = confirmButton(tree);
    expect(text(confirm)).toBe('Confirm selected plan');
    expect(text(tree)).toContain('removes the scheduled cancellation');
    await click(confirm);
    expect(resume.onConfirm).toHaveBeenCalledWith('plus_annual');
  });

  it('CONTROL-90C54CE5E065 Confirm is disabled and shows loading while pending, and disabled while sync is behind', async () => {
    const busy = setup({ initialPlan: 'basic_monthly', pending: true });
    let confirm = confirmButton(busy.draw());
    expect(confirm.props.disabled).toBe(true);
    expect(confirm.props['data-loading']).toBe(true);
    await click(confirm);
    expect(busy.onConfirm).not.toHaveBeenCalled();

    resetHookSlots(h.hooks);
    const behind = setup({ initialPlan: 'basic_monthly', syncPending: true });
    const tree = behind.draw();
    confirm = confirmButton(tree);
    expect(confirm.props.disabled).toBe(true);
    expect(confirm.props['data-loading']).toBe(false);
    const status = nodes(tree).filter((node) => node.props.role === 'status');
    expect(status).toHaveLength(1);
    expect(text(status[0])).toContain('local billing sync is pending');
    await click(confirm);
    expect(behind.onConfirm).not.toHaveBeenCalled();
  });

  it('CONTROL-4C282E98A276 Check subscription status appears only while sync is behind and asks the billing module to re-read', async () => {
    expect(allByName(setup().draw(), 'Check subscription status')).toHaveLength(0);

    resetHookSlots(h.hooks);
    const behind = setup({ initialPlan: 'plus_monthly', syncPending: true });
    const refresh = byName(behind.draw(), 'Check subscription status', 'button');
    expect(refresh.props.disabled).toBe(false);
    await click(refresh);
    expect(behind.onRefresh).toHaveBeenCalledTimes(1);
    expect(behind.onConfirm).not.toHaveBeenCalled();

    resetHookSlots(h.hooks);
    const loading = byName(setup({ syncPending: true, pending: true }).draw(), 'Check subscription status', 'button');
    expect(loading.props.disabled).toBe(true);
    expect(loading.props['data-loading']).toBe(true);
  });

  it('CONTROL-FB1F3141A969 Dismiss plan review is a named link back to the plain billing manage view', () => {
    const { draw, onConfirm } = setup({ initialPlan: 'plus_annual' });
    const tree = draw();
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const dismiss = byName(tree, 'Dismiss plan review', 'a');
    expect(dismiss).toBe(links[0]);
    expect(dismiss.props.href).toBe('/dashboard/billing?view=manage');
    expect(String(dismiss.props.href)).not.toContain('reviewPlan');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('the card names the family it would bill and the current plan', () => {
    const tree = setup({ currentSlug: 'plus', hasLiveSubscription: true, initialPlan: 'plus_annual' }).draw();
    expect(text(tree)).toContain('Review your selected plan');
    expect(text(tree)).toContain('River & Hill family');
    expect(text(tree)).toContain('Current plan: Family+ · Monthly');
  });
});

describe('the selected plan review in one-plan mode', () => {
  // One-plan mode is read when the modules load, so the component is loaded
  // fresh with the switch on. The amounts are test values only.
  async function loadSinglePlan() {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_BUBALY_SINGLE_PLAN', 'on');
    vi.stubEnv('NEXT_PUBLIC_BUBALY_PLAN_MONTHLY_CENTS', '1000');
    vi.stubEnv('NEXT_PUBLIC_BUBALY_PLAN_ANNUAL_CENTS', '9000');
    const single = await import('@/lib/constants/single-plan');
    expect(single.isSinglePlanMode()).toBe(true);
    return (await import('@/components/billing/selected-plan-review')).SelectedPlanReview;
  }

  it('CONTROL-C2199F7AD72D offers no Family Basic tier that is not sold, names the one plan, and never confirms Basic', async () => {
    const Review = await loadSinglePlan();
    const { draw, onConfirm } = setup({ initialPlan: 'basic_monthly' }, Review);
    let tree = draw();
    // Family Basic is not sold in one-plan mode: no tier button offers it.
    expect(allByName(tree, 'Family Basic')).toHaveLength(0);
    expect(nodes(tree).filter((node) => node.type === 'legend' && text(node) === 'Selected plan')).toHaveLength(0);
    expect(reviewed(tree)).toBe('plus_monthly');
    expect(text(tree)).toContain('Bubaly · Monthly');
    expect(text(tree)).not.toContain('Family+');
    expect(text(tree)).toContain(`${usd(1000)} billed every month`);

    await click(byName(tree, 'Yearly', 'button'));
    tree = draw();
    expect(reviewed(tree)).toBe('plus_annual');
    expect(text(tree)).toContain('Bubaly · Yearly');
    expect(text(tree)).toContain(`${usd(9000)} billed every year`);
    await click(confirmButton(tree));
    expect(onConfirm).toHaveBeenCalledWith('plus_annual');
  });

  it('CONTROL-90C54CE5E065 a Basic hint in one-plan mode confirms the one plan, not Family Basic', async () => {
    const Review = await loadSinglePlan();
    const { draw, onConfirm } = setup({ initialPlan: 'basic_annual' }, Review);
    await click(confirmButton(draw()));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('plus_annual');
  });
});
