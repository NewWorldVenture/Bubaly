// components/onboarding/complete-setup.tsx — the questionnaire on
// /dashboard/setup (app/(app)/dashboard/setup/page.tsx mounts it for a parent
// or adult). It re-answers the household questions for the EXISTING family
// through saveFamilyDetailsAction and offers a reset of the onboarding flag
// through resetOnboardingAction.
//
// The real CompleteSetupForm (and its real Stepper), rendered with
// tests/helpers/module-harness.tsx. Mocked: React's hooks (slots), the router,
// the toast, the locale provider (the real en-US catalogue), the Button
// primitive (a plain <button>) and the two server actions.
import { createElement } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const io = vi.hoisted(() => ({ save: vi.fn(), reset: vi.fn(), push: vi.fn(), refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: io.push, refresh: io.refresh }) }));
vi.mock('@/app/onboarding/actions', () => ({ saveFamilyDetailsAction: io.save, resetOnboardingAction: io.reset }));

const { CompleteSetupForm } = await import('@/components/onboarding/complete-setup');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const familyId = '0f0f0f0f-0000-4000-8000-000000000001';
type Initial = { adults: number; children: number; childAges: number[]; goals: string[]; referralSource: string };
const base: Initial = { adults: 2, children: 2, childAges: [8, 12], goals: ['calendar'], referralSource: 'ad' };

let initial: Initial = base;
const screen = () => render(h.hooks, createElement(CompleteSetupForm, { familyId, initial }));
const saveButton = () => byName(screen(), 'Save my setup', 'button');
const resetButton = () => byName(screen(), 'Reset onboarding', 'button');
const saved = () => io.save.mock.calls.at(-1)?.[0] as Record<string, unknown>;
const icon = (node: Node, type: unknown) => nodes(node).some((child) => child.type === type);
const goal = (label: string) => byName(screen(), new RegExp(`${label}$`), 'button');
const ageInputs = () => nodes(screen()).filter((node) => node.type === 'input');

beforeEach(() => {
  resetHookSlots(h.hooks);
  initial = base;
  h.toasts = { success: [], error: [] };
  for (const mock of Object.values(io)) mock.mockReset();
  io.save.mockResolvedValue({ ok: true });
  io.reset.mockResolvedValue({ ok: true });
});

describe('the complete-setup questionnaire', () => {
  it('CONTROL-1FC6A76EA667 the Fewer button lowers a count by one and stops at the stepper minimum', async () => {
    initial = { ...base, adults: 3 };
    const fewer = byName(screen(), 'Fewer Adults', 'button');
    expect(fewer.props.type).toBe('button');
    expect(fewer.props.disabled).toBe(false);
    expect(has(screen(), '3 adults')).toBe(true);

    await click(fewer);
    expect(has(screen(), '2 adults')).toBe(true);
    await click(byName(screen(), 'Fewer Adults', 'button'));
    expect(has(screen(), '1 adult · 2 kids')).toBe(true);
    // At the adults minimum of 1 the control is off and a further press is clamped.
    const atMin = byName(screen(), 'Fewer Adults', 'button');
    expect(atMin.props.disabled).toBe(true);
    await click(atMin);
    expect(has(screen(), '1 adult ·')).toBe(true);

    await click(saveButton());
    expect(saved()).toMatchObject({ familyId, householdAdults: 1 });
  });

  it('CONTROL-631FE7B285CD the More button raises a count by one and stops at the maximum of 20', async () => {
    initial = { ...base, children: 1, childAges: [6] };
    const more = byName(screen(), 'More Kids', 'button');
    expect(more.props.type).toBe('button');
    await click(more);
    expect(has(screen(), '2 adults · 2 kids')).toBe(true);
    // A second age box appears for the new child.
    expect(ageInputs().map((input) => input.props['aria-label'])).toEqual(['Child 1 age', 'Child 2 age']);
    await click(saveButton());
    expect(saved()).toMatchObject({ householdChildren: 2, childAges: [6] });

    resetHookSlots(h.hooks);
    initial = { ...base, children: 20, childAges: [] };
    const atMax = byName(screen(), 'More Kids', 'button');
    expect(atMax.props.disabled).toBe(true);
    await click(atMax);
    expect(has(screen(), '20 kids')).toBe(true);
  });

  it('CONTROL-A2A77C5C41E8 the Adults stepper is labelled Adults, will not go below one adult, and its count is saved', async () => {
    initial = { ...base, adults: 0 };
    const tree = screen();
    expect(nodes(tree).some((node) => node.type === 'span' && text(node) === 'Adults')).toBe(true);
    // A stored 0 is shown as the one adult the household must have.
    expect(has(tree, '1 adult')).toBe(true);
    expect(byName(tree, 'Fewer Adults', 'button').props.disabled).toBe(true);
    await click(byName(tree, 'More Adults', 'button'));
    await click(byName(screen(), 'More Adults', 'button'));
    expect(has(screen(), '3 adults')).toBe(true);
    await click(saveButton());
    expect(saved()).toMatchObject({ householdAdults: 3, householdChildren: 2 });
  });

  it('CONTROL-F3BBB938B162 the Kids stepper sets the number of children, trimming the ages and hiding them at zero', async () => {
    expect(nodes(screen()).some((node) => node.type === 'span' && text(node) === 'Kids')).toBe(true);
    expect(has(screen(), 'Kids’ ages')).toBe(true);
    await click(byName(screen(), 'Fewer Kids', 'button'));
    expect(ageInputs()).toHaveLength(1);
    expect(ageInputs()[0].props.value).toBe('8');
    await click(byName(screen(), 'Fewer Kids', 'button'));
    const tree = screen();
    expect(has(tree, 'Kids’ ages')).toBe(false);
    expect(text(tree)).not.toContain('kid');
    expect(byName(tree, 'Fewer Kids', 'button').props.disabled).toBe(true);
    await click(saveButton());
    expect(saved()).toMatchObject({ householdChildren: 0, childAges: [] });
  });

  it('CONTROL-942FDFF9BC48 a child age box takes digits only, caps at 21, and the typed age is saved', async () => {
    const second = byName(screen(), 'Child 2 age', 'input');
    expect(second.props.inputMode).toBe('numeric');
    expect(second.props.placeholder).toBe('Age');
    expect(second.props.value).toBe('12');

    change(second, '7 yrs');
    expect(byName(screen(), 'Child 2 age', 'input').props.value).toBe('7');
    change(byName(screen(), 'Child 1 age', 'input'), '99');
    expect(byName(screen(), 'Child 1 age', 'input').props.value).toBe('21');
    await click(saveButton());
    expect(saved()).toMatchObject({ childAges: [21, 7] });

    // Clearing a box leaves it blank, and a blank age is not sent.
    change(byName(screen(), 'Child 1 age', 'input'), '');
    expect(byName(screen(), 'Child 1 age', 'input').props.value).toBe('');
    await click(saveButton());
    expect(saved()).toMatchObject({ childAges: [7] });
  });

  it('CONTROL-01066ACC22DD a goal button toggles that goal on and off and the chosen goals are saved', async () => {
    const meals = goal('Meal planning');
    expect(meals.props.type).toBe('button');
    expect(icon(meals, Check)).toBe(false);
    expect(icon(goal('Shared calendar'), Check)).toBe(true);

    await click(meals);
    expect(icon(goal('Meal planning'), Check)).toBe(true);
    await click(goal('Shared calendar'));
    expect(icon(goal('Shared calendar'), Check)).toBe(false);
    expect(String(goal('Meal planning').props.className)).toContain('border-brand');

    await click(saveButton());
    expect(saved()).toMatchObject({ goals: ['meals'] });
  });

  it('CONTROL-29A454D9F5EC the referral label names its select "How did you hear about us? (optional)"', () => {
    const label = nodes(screen()).find((node) => node.type === 'label' && nodes(node).some((child) => child.type === 'select'));
    expect(label).toBeDefined();
    const caption = nodes(label).find((node) => node.type === 'span')!;
    expect(text(caption)).toBe('How did you hear about us? (optional)');
    expect(nodes(label).filter((node) => node.type === 'select')).toHaveLength(1);
  });

  it('CONTROL-7D4ECF1300EE the referral select picks where they heard of us, and an empty pick is sent as nothing', async () => {
    const select = nodes(screen()).find((node) => node.type === 'select')!;
    expect(select.props.value).toBe('ad');
    const options = nodes(select).filter((node) => node.type === 'option');
    expect(options.map((o) => o.props.value)).toEqual(['', 'search', 'friend_family', 'social', 'app_store', 'blog', 'ad', 'podcast', 'other']);
    expect(text(options[0])).toBe('Select one…');
    expect(text(options[7])).toBe('Podcast');

    change(select, 'podcast');
    expect(nodes(screen()).find((node) => node.type === 'select')!.props.value).toBe('podcast');
    await click(saveButton());
    expect(saved()).toMatchObject({ referralSource: 'podcast' });

    change(nodes(screen()).find((node) => node.type === 'select')!, '');
    await click(saveButton());
    expect(saved().referralSource).toBeUndefined();
  });

  it('CONTROL-CFCC6BE0B3A6 Save my setup sends the answers for this family, shows it is working, then goes to the dashboard', async () => {
    let finish: (value: unknown) => void = () => {};
    io.save.mockImplementationOnce(() => new Promise((done) => { finish = done; }));
    const button = saveButton();
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    expect(icon(button, Check)).toBe(true);

    const pending = click(button);
    const busy = saveButton();
    expect(busy.props.disabled).toBe(true);
    expect(icon(busy, Loader2)).toBe(true);
    expect(io.save).toHaveBeenCalledExactlyOnceWith({
      familyId, householdAdults: 2, householdChildren: 2, childAges: [8, 12], goals: ['calendar'], referralSource: 'ad',
    });
    finish({ ok: true });
    await pending;

    expect(saveButton().props.disabled).toBe(false);
    expect(h.toasts.success).toEqual([t('completeSetup.setupSavedYourFamilyProfile')]);
    expect(io.push).toHaveBeenCalledExactlyOnceWith('/dashboard');
    expect(io.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-CFCC6BE0B3A6 a refused save says why and stays on the form', async () => {
    io.save.mockResolvedValueOnce({ ok: false, error: 'Only a parent or guardian can do that.' });
    await click(saveButton());
    expect(h.toasts.error).toEqual(['Only a parent or guardian can do that.']);
    io.save.mockResolvedValueOnce({ ok: false });
    await click(saveButton());
    expect(h.toasts.error.at(-1)).toBe('Could not save your setup');
    expect(h.toasts.success).toEqual([]);
    expect(io.push).not.toHaveBeenCalled();
    expect(saveButton().props.disabled).toBe(false);
  });

  it('CONTROL-5A702CC71AF6 Reset onboarding calls the reset with no arguments, shows it is working, then refreshes the page', async () => {
    let finish: (value: unknown) => void = () => {};
    io.reset.mockImplementationOnce(() => new Promise((done) => { finish = done; }));
    const button = resetButton();
    expect(button.props.type).toBe('button');

    const pending = click(button);
    const busy = resetButton();
    expect(busy.props.disabled).toBe(true);
    expect(icon(busy, Loader2)).toBe(true);
    expect(io.reset).toHaveBeenCalledExactlyOnceWith();
    finish({ ok: true });
    await pending;

    expect(resetButton().props.disabled).toBe(false);
    expect(h.toasts.success).toEqual(['Onboarding reset — walk through setup again below.']);
    expect(io.refresh).toHaveBeenCalledTimes(1);
    expect(io.push).not.toHaveBeenCalled();
    expect(io.save).not.toHaveBeenCalled();
  });

  it('CONTROL-5A702CC71AF6 a refused reset says so and does not refresh', async () => {
    io.reset.mockResolvedValueOnce({ ok: false });
    await click(resetButton());
    expect(h.toasts.error).toEqual(['Could not reset onboarding']);
    expect(io.refresh).not.toHaveBeenCalled();
    expect(resetButton().props.disabled).toBe(false);
  });

  it('a save that cannot reach the server says it was not saved and frees the button', async () => {
    io.save.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(saveButton()).catch(() => {});
    await settle();
    expect(h.toasts.error).toEqual(['Could not save your setup']);
    expect(saveButton().props.disabled).toBe(false);
    expect(icon(saveButton(), Loader2)).toBe(false);
    expect(io.push).not.toHaveBeenCalled();
  });

  it('a reset that cannot reach the server says it did not reset and frees the button', async () => {
    io.reset.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(resetButton()).catch(() => {});
    await settle();
    expect(h.toasts.error).toEqual(['Could not reset onboarding']);
    expect(resetButton().props.disabled).toBe(false);
    expect(io.refresh).not.toHaveBeenCalled();
  });
});
