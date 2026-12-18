// components/marketplace/alert-composer.tsx — the inline form at the top of
// Marketplace > Alerts (app/(app)/marketplace/alerts/page.tsx). A member types a
// keyword, picks a listing type and a category, caps the price, and presses
// "Create alert"; the form calls createSavedSearchAction with what it holds,
// clears itself, toasts, and refreshes the route so the new alert shows in the
// list below. A refused save keeps the typed criteria and shows the reason.
//
// The REAL AlertComposer, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the server action, the router, the toast,
// the locale provider and the UI primitives (plain host elements).
//
// The fields carry no `name`: the form never reads FormData. Each is a
// controlled input whose value lives in component state, and `submit` hands
// that state to the action. So each field is found by its label, changed
// through its own onChange, and the action's arguments prove the value went
// through it (the harness's `submit` overrides would prove nothing here).
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { CATEGORY_LABELS, KIND_LABELS, KIND_ORDER } from '@/lib/marketplace/listings';
import { byName, change, form, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ create: vi.fn(), refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: (...args: unknown[]) => action.refresh(...args) }) }));
vi.mock('@/app/(app)/marketplace/alerts/actions', () => ({
  createSavedSearchAction: (...args: unknown[]) => action.create(...args),
}));

const { AlertComposer } = await import('@/components/marketplace/alert-composer');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const screen = () => render(h.hooks, createElement(AlertComposer));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');
const createButton = (tree: ReactNode) => byName(tree, t('alertComposer.createAlert'), 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success.length = 0;
  h.toasts.error.length = 0;
  action.create.mockReset().mockImplementation(async () => ({ ok: true }));
  action.refresh.mockReset();
});

describe('the marketplace alert composer', () => {
  it('CONTROL-7CC019B173A5 submitting the form saves the alert, clears every field, says so and refreshes the alert list', async () => {
    let tree = screen();
    change(field(tree, t('alertComposer.keyword')), 'scooter');
    tree = screen();
    change(field(tree, t('alertComposer.type')), 'rent');
    tree = screen();
    change(field(tree, t('alertComposer.category')), 'sports');
    tree = screen();
    change(field(tree, t('alertComposer.maxPrice')), '35');
    tree = screen();

    await submit(form(tree));

    expect(action.create).toHaveBeenCalledTimes(1);
    expect(action.create).toHaveBeenCalledWith({ query: 'scooter', kind: 'rent', category: 'sports', maxPrice: '35' });
    expect(h.toasts.success).toEqual([t('alertComposer.alertSavedWeLlMatch')]);
    expect(h.toasts.error).toEqual([]);
    expect(action.refresh).toHaveBeenCalledTimes(1);

    // The screen: every field is back to empty, ready for the next alert.
    tree = screen();
    expect(field(tree, t('alertComposer.keyword')).props.value).toBe('');
    expect(field(tree, t('alertComposer.type')).props.value).toBe('');
    expect(field(tree, t('alertComposer.category')).props.value).toBe('');
    expect(field(tree, t('alertComposer.maxPrice')).props.value).toBe('');
  });

  it('CONTROL-7CC019B173A5 a refused save shows the server reason, keeps what was typed and does not refresh', async () => {
    const reason = t('actions.addAKeywordOrA');
    action.create.mockImplementation(async () => ({ ok: false, error: reason }));
    let tree = screen();
    change(field(tree, t('alertComposer.keyword')), 'crib');
    tree = screen();

    await submit(form(tree));

    expect(action.create).toHaveBeenCalledWith({ query: 'crib', kind: '', category: '', maxPrice: '' });
    expect(h.toasts.error).toEqual([reason]);
    expect(h.toasts.success).toEqual([]);
    expect(action.refresh).not.toHaveBeenCalled();
    expect(field(screen(), t('alertComposer.keyword')).props.value).toBe('crib');
  });

  it('CONTROL-7CC019B173A5 a save that throws is reported, keeps what was typed and leaves the button usable', async () => {
    action.create.mockImplementation(async () => { throw new Error('Failed to fetch'); });
    let tree = screen();
    change(field(tree, t('alertComposer.keyword')), 'stroller');
    tree = screen();
    change(field(tree, t('alertComposer.maxPrice')), '80');
    tree = screen();

    await submit(form(tree));

    expect(action.create).toHaveBeenCalledWith({ query: 'stroller', kind: '', category: '', maxPrice: '80' });
    expect(h.toasts.error).toEqual(['Failed to fetch']);
    expect(h.toasts.success).toEqual([]);
    expect(action.refresh).not.toHaveBeenCalled();
    tree = screen();
    expect(field(tree, t('alertComposer.keyword')).props.value).toBe('stroller');
    expect(field(tree, t('alertComposer.maxPrice')).props.value).toBe('80');
    expect(createButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-7CC019B173A5 a save that throws without a message falls back to the translated generic error', async () => {
    action.create.mockImplementation(async () => { throw new Error(''); });
    let tree = screen();
    change(field(tree, t('alertComposer.type')), 'free');
    tree = screen();

    await submit(form(tree));

    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(t('globalError.somethingWentWrong')).not.toBe('globalError.somethingWentWrong');
    expect(field(screen(), t('alertComposer.type')).props.value).toBe('free');
  });

  it('CONTROL-C868C09FF8AC the Keyword box, under its label, sends what the member types as the query', async () => {
    let tree = screen();
    const keyword = field(tree, t('alertComposer.keyword'));
    expect(keyword.type).toBe('input');
    expect(keyword.props.type).toBeUndefined();
    expect(keyword.props.placeholder).toBe(t('alertComposer.balanceBike'));
    expect(keyword.props.value).toBe('');

    change(keyword, 'balance bike blue');
    tree = screen();
    expect(field(tree, t('alertComposer.keyword')).props.value).toBe('balance bike blue');

    await submit(form(tree));
    expect(action.create).toHaveBeenCalledWith({ query: 'balance bike blue', kind: '', category: '', maxPrice: '' });
  });

  it('CONTROL-DE5C187E6D8B the Type picker offers Any type plus every listing kind and sends the chosen kind', async () => {
    let tree = screen();
    const type = field(tree, t('alertComposer.type'));
    expect(type.type).toBe('select');
    const opts = options(type);
    expect(opts.map((o) => o.props.value)).toEqual(['', ...KIND_ORDER]);
    expect(opts.map((o) => text(o))).toEqual([t('alertComposer.anyType'), ...KIND_ORDER.map((k) => KIND_LABELS[k])]);
    expect(type.props.value).toBe('');

    change(type, 'swap');
    tree = screen();
    expect(field(tree, t('alertComposer.type')).props.value).toBe('swap');

    await submit(form(tree));
    expect(action.create).toHaveBeenCalledWith({ query: '', kind: 'swap', category: '', maxPrice: '' });
  });

  it('CONTROL-17C33A1E5B92 the Category picker offers Any category plus every category and sends the chosen one', async () => {
    let tree = screen();
    const category = field(tree, t('alertComposer.category'));
    expect(category.type).toBe('select');
    const opts = options(category);
    const keys = Object.keys(CATEGORY_LABELS) as (keyof typeof CATEGORY_LABELS)[];
    expect(opts.map((o) => o.props.value)).toEqual(['', ...keys]);
    expect(opts.map((o) => text(o))).toEqual([t('alertComposer.anyCategory'), ...keys.map((c) => CATEGORY_LABELS[c])]);
    expect(category.props.value).toBe('');

    change(category, 'electronics');
    tree = screen();
    expect(field(tree, t('alertComposer.category')).props.value).toBe('electronics');

    await submit(form(tree));
    expect(action.create).toHaveBeenCalledWith({ query: '', kind: '', category: 'electronics', maxPrice: '' });
  });

  it('CONTROL-AB1122AFDF30 the Max price box is a whole-dollar number field and sends the typed cap', async () => {
    let tree = screen();
    const price = field(tree, t('alertComposer.maxPrice'));
    expect(price.type).toBe('input');
    expect(price.props.type).toBe('number');
    expect(price.props.min).toBe('0');
    expect(price.props.step).toBe('1');
    expect(price.props.value).toBe('');

    change(price, '120');
    tree = screen();
    expect(field(tree, t('alertComposer.maxPrice')).props.value).toBe('120');

    await submit(form(tree));
    expect(action.create).toHaveBeenCalledWith({ query: '', kind: '', category: '', maxPrice: '120' });
  });

  it('CONTROL-4219F9A067E2 the Create alert button is the form\'s named, enabled submit button', () => {
    const tree = screen();
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const create = createButton(tree);
    expect(create).toBe(buttons[0]);
    expect(create.props.type).toBe('submit');
    expect(create.props.disabled).toBe(false);
    expect(create.props['data-loading']).toBe(false);
    // It sits inside the form it submits.
    expect(nodes(form(tree).props.children as ReactNode)).toContain(create);
    expect(text(create).trim()).toBe(t('alertComposer.createAlert'));
  });
});
