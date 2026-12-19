// app/(app)/admin/tier-features/tier-features-client.tsx — the super-admin
// screen that sets which plan (Off / Free / Basic / Plus) each feature needs,
// and puts every feature back on its catalog default. It has two controls:
// the four tier buttons on each feature's row, and "Reset to defaults".
//
// The REAL client, rendered with tests/helpers/module-harness.tsx. Only the
// module boundaries are mocked: the two server actions, the toast, the
// translations (the real en-US catalogue), the browser's confirm() and reload.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureTier } from '@/lib/constants/feature-catalog';
import { allByName, byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  setFeatureTierAction: vi.fn(),
  resetFeatureTiersAction: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/app/(app)/admin/tier-features/actions', () => actions);

const { TierFeaturesClient } = await import('@/app/(app)/admin/tier-features/tier-features-client');

const confirmSpy = vi.fn<(message?: string) => boolean>();
const reload = vi.fn();

// Calendar is Off and AI Concierge is Plus, so the two rows highlight
// different tiers and a move on one row must leave the other alone.
const RESOLVED: Record<string, FeatureTier> = { calendar: 'off', 'ai-concierge': 'plus', meals: 'free' };

function mount(resolved: Record<string, FeatureTier> = RESOLVED) {
  const element = createElement(TierFeaturesClient, { resolved });
  return () => render(h.hooks, element);
}

/** A feature's row: the card that holds its label. */
function row(tree: ReturnType<ReturnType<typeof mount>>, label: string): Node {
  const rows = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className).includes('sm:justify-between')
    && nodes(node).some((child) => child.type === 'p' && text(child) === label));
  expect(rows).toHaveLength(1);
  return rows[0];
}

const ACTIVE = /\bbg-(slate-600|emerald-700|blue-600|violet-600)\b/;
/** The tier a row shows as selected: the text of its one highlighted button. */
function activeTier(rowNode: Node): string {
  const lit = nodes(rowNode).filter((node) => node.type === 'button' && ACTIVE.test(String(node.props.className)));
  expect(lit).toHaveLength(1);
  return text(lit[0]).trim();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  actions.setFeatureTierAction.mockReset().mockResolvedValue({ ok: true });
  actions.resetFeatureTiersAction.mockReset().mockResolvedValue({ ok: true });
  confirmSpy.mockReset().mockReturnValue(true);
  reload.mockReset();
  vi.stubGlobal('confirm', confirmSpy);
  vi.stubGlobal('window', { location: { reload } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the admin tier features page', () => {
  it('CONTROL-209B9B8433CD a tier button on a feature row saves that feature at that tier and moves the highlight', async () => {
    const view = mount();
    let tree = view();
    const calendar = row(tree, 'Calendar');
    // Four named tier buttons on the row; the stored tier is the lit one.
    const buttons = nodes(calendar).filter((node) => node.type === 'button');
    expect(buttons.map((b) => text(b).trim())).toEqual(['Off', 'Free', 'Basic', 'Plus']);
    expect(allByName(calendar, 'Basic', 'button')).toHaveLength(1);
    expect(activeTier(calendar)).toBe('Off');
    expect(activeTier(row(tree, 'AI Concierge'))).toBe('Plus');
    expect(byName(calendar, 'Basic', 'button').props.disabled).toBe(false);

    await click(byName(calendar, 'Basic', 'button'));
    expect(actions.setFeatureTierAction).toHaveBeenCalledTimes(1);
    expect(actions.setFeatureTierAction).toHaveBeenCalledWith('calendar', 'basic');
    expect(h.toasts.success).toEqual(['Saved · pricing updated']);
    expect(h.toasts.error).toEqual([]);

    // The screen: Calendar now shows Basic; the other row is untouched.
    tree = view();
    expect(activeTier(row(tree, 'Calendar'))).toBe('Basic');
    expect(activeTier(row(tree, 'AI Concierge'))).toBe('Plus');
    expect(activeTier(row(tree, 'Meals'))).toBe('Free');
  });

  it('CONTROL-209B9B8433CD the tier button already selected saves nothing', async () => {
    const tree = mount()();
    await click(byName(row(tree, 'AI Concierge'), 'Plus', 'button'));
    expect(actions.setFeatureTierAction).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-209B9B8433CD a refused tier change puts the old tier back on screen and says it failed', async () => {
    actions.setFeatureTierAction.mockResolvedValue({ ok: false, error: 'Not authorized' });
    const view = mount();
    await click(byName(row(view(), 'Meals'), 'Off', 'button'));
    expect(actions.setFeatureTierAction).toHaveBeenCalledWith('meals', 'off');
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);
    expect(activeTier(row(view(), 'Meals'))).toBe('Free');
  });

  it('CONTROL-209B9B8433CD a refused tier change shows the reason the server gave, not a blanket admin-only message', async () => {
    // A super admin who only needs to step up, or who raced another edit, was
    // told "admin only": the action's own message was dropped.
    actions.setFeatureTierAction.mockResolvedValue({ ok: false, error: 'The feature tiers changed while saving. Reload and try again.' });
    const view = mount();
    await click(byName(row(view(), 'Calendar'), 'Plus', 'button'));
    expect(h.toasts.error).toEqual(['The feature tiers changed while saving. Reload and try again.']);
    expect(activeTier(row(view(), 'Calendar'))).toBe('Off');
  });

  it('CONTROL-209B9B8433CD a refused tier change with no reason falls back to the generic message', async () => {
    actions.setFeatureTierAction.mockResolvedValue({ ok: false, error: '' });
    const view = mount();
    await click(byName(row(view(), 'Calendar'), 'Free', 'button'));
    expect(h.toasts.error).toEqual(['Could not update — admin only']);
  });

  it('CONTROL-EE23D0871AEC Reset to defaults asks first and does nothing on a decline', async () => {
    const tree = mount()();
    const reset = byName(tree, 'Reset to defaults', 'button');
    expect(reset.props.disabled).toBe(false);
    confirmSpy.mockReturnValue(false);
    await click(reset);
    expect(confirmSpy).toHaveBeenCalledWith('Reset every feature back to the default tier?');
    expect(actions.resetFeatureTiersAction).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('CONTROL-EE23D0871AEC Reset to defaults resets every feature after a confirm and reloads the page to show the defaults', async () => {
    const tree = mount()();
    await click(byName(tree, 'Reset to defaults', 'button'));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(actions.resetFeatureTiersAction).toHaveBeenCalledTimes(1);
    expect(actions.resetFeatureTiersAction).toHaveBeenCalledWith();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-EE23D0871AEC a failed reset shows the reason the server gave', async () => {
    actions.resetFeatureTiersAction.mockResolvedValue({ ok: false, error: 'Enter your admin code to continue.' });
    await click(byName(mount()(), 'Reset to defaults', 'button'));
    expect(h.toasts.error).toEqual(['Enter your admin code to continue.']);
    expect(reload).not.toHaveBeenCalled();
  });

  it('CONTROL-EE23D0871AEC a failed reset says so and leaves the page as it was', async () => {
    actions.resetFeatureTiersAction.mockResolvedValue({ ok: false, error: 'Could not reset feature tiers.' });
    const view = mount();
    await click(byName(view(), 'Reset to defaults', 'button'));
    expect(actions.resetFeatureTiersAction).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(h.toasts.error).toHaveLength(1);
    expect(activeTier(row(view(), 'Calendar'))).toBe('Off');
  });
});
