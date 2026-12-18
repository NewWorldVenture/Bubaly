// components/marketplace/store-form.tsx — the "My Store" editor on
// Marketplace > My Store (app/(app)/marketplace/store/page.tsx). A member who
// has no store yet sees "Open your store" with empty fields and a "Create
// store" button; a member who has one sees "Your store", their saved values and
// "Save changes". Submitting hands the whole form to upsertStoreAction and
// toasts the outcome; a refused save shows the server's reason and keeps what
// was typed.
//
// The REAL StoreForm, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the server action, the toast, the locale
// provider and the UI primitives (plain host elements).
//
// The fields carry no `name`: the form never reads FormData. Each is a
// controlled input whose value lives in component state and `submit` sends
// that state. So each field is found by its label, changed through its own
// onChange, and the action's arguments prove the value went through it.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, form, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ upsert: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/marketplace/actions', () => ({
  upsertStoreAction: (...args: unknown[]) => action.upsert(...args),
}));

const { StoreForm } = await import('@/components/marketplace/store-form');

type Seed = { name: string; tagline: string; description: string; emoji: string };
const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const SAVED: Seed = { name: 'Little Wheels', tagline: 'Bikes for small riders', description: 'Balance bikes and scooters.', emoji: '🚲' };
const screen = (initial: Seed | null) => render(h.hooks, createElement(StoreForm, { initial }));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const submitButton = (tree: ReactNode, name: string) => byName(tree, name, 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success.length = 0;
  h.toasts.error.length = 0;
  action.upsert.mockReset().mockImplementation(async () => ({ ok: true }));
});

describe('the marketplace store form', () => {
  it('CONTROL-DE77AC9191DE submitting the form for a member with no store creates it from every field and says it is live', async () => {
    let tree = screen(null);
    expect(form(tree).type).toBe('form');
    expect(text(tree)).toContain('Open your store');
    change(field(tree, t('store.storeName')), 'Tiny Treads');
    tree = screen(null);
    change(field(tree, t('store.emoji')), '👟');
    tree = screen(null);
    change(field(tree, t('store.tagline')), 'Shoes they outgrew in a week');
    tree = screen(null);
    change(field(tree, t('store.about')), 'Sizes 3 to 9, mostly worn twice.');
    tree = screen(null);

    await submit(form(tree));

    expect(action.upsert).toHaveBeenCalledTimes(1);
    expect(action.upsert).toHaveBeenCalledWith({
      name: 'Tiny Treads', emoji: '👟', tagline: 'Shoes they outgrew in a week', description: 'Sizes 3 to 9, mostly worn twice.',
    });
    expect(h.toasts.success).toEqual(['Your store is live 🎉']);
    expect(h.toasts.error).toEqual([]);
    // The screen keeps what was saved in the fields.
    tree = screen(null);
    expect(field(tree, t('store.storeName')).props.value).toBe('Tiny Treads');
    expect(field(tree, t('store.about')).props.value).toBe('Sizes 3 to 9, mostly worn twice.');
  });

  it('CONTROL-DE77AC9191DE submitting the form for a member with a store saves the edit over the saved values and says it is updated', async () => {
    let tree = screen(SAVED);
    expect(text(tree)).toContain('Your store');
    expect(text(tree)).not.toContain('Open your store');
    change(field(tree, t('store.tagline')), 'Bikes, helmets and scooters');
    tree = screen(SAVED);

    await submit(form(tree));

    expect(action.upsert).toHaveBeenCalledWith({ ...SAVED, tagline: 'Bikes, helmets and scooters' });
    expect(h.toasts.success).toEqual(['Store updated']);
    expect(field(screen(SAVED), t('store.tagline')).props.value).toBe('Bikes, helmets and scooters');
  });

  it('CONTROL-DE77AC9191DE a refused save shows the server reason and keeps what was typed', async () => {
    const reason = t('marketplace.couldNotSaveTheStorefront');
    action.upsert.mockImplementation(async () => ({ ok: false, error: reason }));
    let tree = screen(null);
    change(field(tree, t('store.storeName')), 'Cot Corner');
    tree = screen(null);

    await submit(form(tree));

    expect(action.upsert).toHaveBeenCalledWith({ name: 'Cot Corner', tagline: '', description: '', emoji: '' });
    expect(h.toasts.error).toEqual([reason]);
    expect(h.toasts.success).toEqual([]);
    tree = screen(null);
    expect(field(tree, t('store.storeName')).props.value).toBe('Cot Corner');
    expect(submitButton(tree, 'Create store').props.disabled).toBe(false);
  });

  it('CONTROL-DE77AC9191DE a save that throws is reported, keeps what was typed and leaves the button usable', async () => {
    action.upsert.mockImplementation(async () => { throw new Error('Failed to fetch'); });
    let tree = screen(null);
    change(field(tree, t('store.storeName')), 'Nursery Nook');
    tree = screen(null);
    change(field(tree, t('store.tagline')), 'Cots and changing tables');
    tree = screen(null);

    await submit(form(tree));

    expect(action.upsert).toHaveBeenCalledWith({ name: 'Nursery Nook', tagline: 'Cots and changing tables', description: '', emoji: '' });
    expect(h.toasts.error).toEqual(['Failed to fetch']);
    expect(h.toasts.success).toEqual([]);
    tree = screen(null);
    expect(field(tree, t('store.storeName')).props.value).toBe('Nursery Nook');
    expect(field(tree, t('store.tagline')).props.value).toBe('Cots and changing tables');
    expect(submitButton(tree, 'Create store').props.disabled).toBe(false);
  });

  it('CONTROL-DE77AC9191DE a save that throws without a message falls back to the translated generic error', async () => {
    action.upsert.mockImplementation(async () => { throw new Error(''); });
    let tree = screen(SAVED);
    change(field(tree, t('store.emoji')), '🧺');
    tree = screen(SAVED);

    await submit(form(tree));

    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(t('globalError.somethingWentWrong')).not.toBe('globalError.somethingWentWrong');
    expect(field(screen(SAVED), t('store.emoji')).props.value).toBe('🧺');
  });

  it('CONTROL-A9ADAF987910 the Store name box is required, shows the saved name and sends what the member types as the name', async () => {
    let tree = screen(SAVED);
    const name = field(tree, t('store.storeName'));
    expect(name.type).toBe('input');
    expect(name.props.required).toBe(true);
    expect(name.props.placeholder).toBe(t('storeForm.eGBabyGearCo'));
    expect(name.props.value).toBe('Little Wheels');

    change(name, 'Big Wheels Swap');
    tree = screen(SAVED);
    expect(field(tree, t('store.storeName')).props.value).toBe('Big Wheels Swap');

    await submit(form(tree));
    expect(action.upsert).toHaveBeenCalledWith({ ...SAVED, name: 'Big Wheels Swap' });
  });

  it('CONTROL-BB1F2E66D644 the Emoji box takes up to four characters and sends the picked emoji', async () => {
    let tree = screen(null);
    const emoji = field(tree, t('store.emoji'));
    expect(emoji.type).toBe('input');
    expect(emoji.props.maxLength).toBe(4);
    expect(emoji.props.placeholder).toBe('🧸');
    expect(emoji.props.value).toBe('');

    change(emoji, '🍼');
    tree = screen(null);
    change(field(tree, t('store.storeName')), 'Bottle Shop');
    tree = screen(null);
    expect(field(tree, t('store.emoji')).props.value).toBe('🍼');

    await submit(form(tree));
    expect(action.upsert).toHaveBeenCalledWith({ name: 'Bottle Shop', emoji: '🍼', tagline: '', description: '' });
  });

  it('CONTROL-9A4DB39DCD3E the Tagline box sends the one-line pitch the member types', async () => {
    let tree = screen(SAVED);
    const tagline = field(tree, t('store.tagline'));
    expect(tagline.type).toBe('input');
    expect(tagline.props.placeholder).toBe(t('storeForm.qualityHandMeDownsPriced'));
    expect(tagline.props.value).toBe('Bikes for small riders');

    change(tagline, 'Ride it, outgrow it, pass it on');
    tree = screen(SAVED);
    expect(field(tree, t('store.tagline')).props.value).toBe('Ride it, outgrow it, pass it on');

    await submit(form(tree));
    expect(action.upsert).toHaveBeenCalledWith({ ...SAVED, tagline: 'Ride it, outgrow it, pass it on' });
  });

  it('CONTROL-F1FD0D530F6B the About box is a multi-line description sent as the store description', async () => {
    let tree = screen(SAVED);
    const about = field(tree, t('store.about'));
    expect(about.type).toBe('textarea');
    expect(about.props.rows).toBe(3);
    expect(about.props.placeholder).toBe(t('storeForm.whatDoYouList'));
    expect(about.props.value).toBe('Balance bikes and scooters.');

    change(about, 'Balance bikes.\nHelmets checked before listing.');
    tree = screen(SAVED);
    expect(field(tree, t('store.about')).props.value).toBe('Balance bikes.\nHelmets checked before listing.');

    await submit(form(tree));
    expect(action.upsert).toHaveBeenCalledWith({ ...SAVED, description: 'Balance bikes.\nHelmets checked before listing.' });
  });

  it('CONTROL-E8F9BD455655 the submit button reads Create store or Save changes, submits the form, and stays off until the store has a name', async () => {
    let tree = screen(null);
    let button = submitButton(tree, 'Create store');
    expect(button.props.type).toBe('submit');
    expect(button.props.disabled).toBe(true);
    expect(nodes(form(tree).props.children as ReactNode)).toContain(button);

    // Spaces are not a name.
    change(field(tree, t('store.storeName')), '   ');
    tree = screen(null);
    expect(submitButton(tree, 'Create store').props.disabled).toBe(true);

    change(field(tree, t('store.storeName')), 'Pram Place');
    tree = screen(null);
    button = submitButton(tree, 'Create store');
    expect(button.props.disabled).toBe(false);

    // An existing store's button names the edit, and clearing the name turns it off.
    resetHookSlots(h.hooks);
    tree = screen(SAVED);
    const save = submitButton(tree, 'Save changes');
    expect(save.props.type).toBe('submit');
    expect(save.props.disabled).toBe(false);
    expect(() => submitButton(tree, 'Create store')).toThrow();
    change(field(tree, t('store.storeName')), '');
    expect(submitButton(screen(SAVED), 'Save changes').props.disabled).toBe(true);
  });
});
