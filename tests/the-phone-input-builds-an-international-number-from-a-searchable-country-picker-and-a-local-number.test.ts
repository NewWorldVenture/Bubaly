// components/ui/phone-input.tsx — the phone field on phone sign-in
// (components/auth/phone-auth.tsx) and on the settings profile form
// (components/modules/settings-module.tsx). A dial-code button opens a
// searchable country list; the number field takes the local digits; three
// hidden inputs carry the E.164 number, the dial code and the country code to
// the surrounding form, and `onChange` reports the same three values.
//
// The real PhoneInput and the real country table, rendered with
// tests/helpers/module-harness.tsx. Nothing here writes to a server: the
// observable outcomes are the hidden fields, the onChange report and what the
// picker shows.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, change, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { PhoneInput } = await import('@/components/ui/phone-input');

type Listener = (event: { target: unknown }) => void;
let mousedown: Listener[] = [];

type Props = Parameters<typeof PhoneInput>[0];
let props: Props = {};
const view = () => render(h.hooks, createElement(PhoneInput, props));

const hidden = (tree: ReturnType<typeof view>, name: string) => {
  const found = nodes(tree).filter((node) => node.type === 'input' && node.props.name === name);
  expect(found).toHaveLength(1);
  expect(found[0].props.type).toBe('hidden');
  return found[0].props.value;
};
const trigger = (tree: ReturnType<typeof view>) => byName(tree, /^Country: /, 'button');
const numberField = (tree: ReturnType<typeof view>) => byName(tree, 'Phone number', 'input');
const searchField = (tree: ReturnType<typeof view>) => byName(tree, 'Search country or code…', 'input');
const options = (tree: ReturnType<typeof view>) => nodes(tree).filter((node) => node.props.role === 'option');
const option = (tree: ReturnType<typeof view>, name: string) => {
  const found = options(tree).filter((node) => text(node).includes(name));
  expect(found).toHaveLength(1);
  return found[0];
};
const listbox = (tree: ReturnType<typeof view>) => nodes(tree).filter((node) => node.props.role === 'listbox');

/** Give the refs the DOM nodes a browser would, so focus moves can be seen. */
function attach(tree: ReturnType<typeof view>) {
  const button = trigger(tree);
  const triggerTarget = { id: 'trigger' };
  const focus = vi.fn();
  (button.props.ref as { current: unknown }).current = { focus, contains: (n: unknown) => n === triggerTarget };
  return { focus, triggerTarget };
}

function key(node: Node, name: string) {
  const event = { key: name, stopPropagation: vi.fn() };
  (node.props.onKeyDown as (e: unknown) => void)(event);
  return event;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  mousedown = [];
  vi.stubGlobal('document', {
    addEventListener: (type: string, fn: Listener) => { if (type === 'mousedown') mousedown.push(fn); },
    removeEventListener: (type: string, fn: Listener) => { if (type === 'mousedown') mousedown = mousedown.filter((f) => f !== fn); },
  });
  props = { defaultCountryCode: 'US', onChange: vi.fn() };
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the phone input', () => {
  it('CONTROL-E49835E0A8D1 the Phone number field takes the local number and reports it as one E.164 value', () => {
    let tree = view();
    const field = numberField(tree);
    expect(field.props.type).toBe('tel');
    expect(field.props.inputMode).toBe('tel');
    expect(field.props.value).toBe('');
    // The placeholder is the selected country's format.
    expect(field.props.placeholder).toBe('(555) 000-0000');
    expect(props.onChange).toHaveBeenLastCalledWith('', '+1', 'US');

    change(field, '(415) 555-0134');
    tree = view();
    expect(numberField(tree).props.value).toBe('(415) 555-0134');
    expect(hidden(tree, 'phone')).toBe('+14155550134');
    expect(props.onChange).toHaveBeenLastCalledWith('+14155550134', '+1', 'US');

    // Clearing the field clears the number rather than leaving a bare dial code.
    change(numberField(tree), '');
    tree = view();
    expect(hidden(tree, 'phone')).toBe('');
    expect(props.onChange).toHaveBeenLastCalledWith('', '+1', 'US');
  });

  it('CONTROL-AB4C3496AED7 the hidden phone field carries the E.164 number the surrounding form submits', () => {
    props = { defaultDialCode: '+44', defaultCountryCode: 'GB', defaultLocalNumber: '7911 123456', onChange: vi.fn() };
    let tree = view();
    expect(hidden(tree, 'phone')).toBe('+447911123456');
    change(numberField(tree), '7700 900123');
    tree = view();
    expect(hidden(tree, 'phone')).toBe('+447700900123');
  });

  it('CONTROL-439159E5CC37 CONTROL-D9B6FCE7960A the hidden dial-code and country-code fields follow the chosen country', async () => {
    let tree = view();
    expect(hidden(tree, 'dialCode')).toBe('+1');
    expect(hidden(tree, 'countryCode')).toBe('US');
    change(numberField(tree), '151 23456789');

    await click(trigger(tree));
    tree = view();
    await click(option(tree, 'Germany'));
    tree = view();
    expect(hidden(tree, 'dialCode')).toBe('+49');
    expect(hidden(tree, 'countryCode')).toBe('DE');
    expect(hidden(tree, 'phone')).toBe('+4915123456789');
    expect(props.onChange).toHaveBeenLastCalledWith('+4915123456789', '+49', 'DE');

    // Canada shares +1 with the United States; the country code tells them apart.
    await click(trigger(tree));
    tree = view();
    await click(option(tree, 'Canada'));
    tree = view();
    expect(hidden(tree, 'dialCode')).toBe('+1');
    expect(hidden(tree, 'countryCode')).toBe('CA');
    expect(props.onChange).toHaveBeenLastCalledWith('+115123456789', '+1', 'CA');
  });

  it('CONTROL-E78F82AD067A the dial-code button is named for the country and opens and closes the country list', async () => {
    let tree = view();
    const button = trigger(tree);
    expect(button.props.type).toBe('button');
    expect(button.props['aria-label']).toBe('Country: United States');
    expect(button.props['aria-haspopup']).toBe('listbox');
    expect(button.props['aria-expanded']).toBe(false);
    expect(button.props['aria-controls']).toBeUndefined();
    expect(text(button)).toContain('+1');
    expect(listbox(tree)).toHaveLength(0);

    await click(button);
    tree = view();
    expect(trigger(tree).props['aria-expanded']).toBe(true);
    const list = listbox(tree);
    expect(list).toHaveLength(1);
    expect(list[0].props['aria-label']).toBe('Select country');
    expect(trigger(tree).props['aria-controls']).toBe(list[0].props.id);
    expect(options(tree).length).toBeGreaterThan(40);

    // A second press closes it.
    await click(trigger(tree));
    tree = view();
    expect(trigger(tree).props['aria-expanded']).toBe(false);
    expect(listbox(tree)).toHaveLength(0);

    // Escape on the button closes an open list and does not reach a dialog around it.
    await click(trigger(tree));
    tree = view();
    const { focus } = attach(tree);
    const escape = key(trigger(tree), 'Escape');
    expect(escape.stopPropagation).toHaveBeenCalled();
    tree = view();
    expect(listbox(tree)).toHaveLength(0);
    expect(focus).toHaveBeenCalled();

    // A press outside the open list closes it; a press inside it or on the button does not.
    await click(trigger(tree));
    tree = view();
    const { triggerTarget } = attach(tree);
    const panel = nodes(tree).find((node) => node.props.ref && node.type === 'div');
    const inside = { id: 'inside' };
    (panel!.props.ref as { current: unknown }).current = { contains: (n: unknown) => n === inside };
    expect(mousedown.length).toBeGreaterThan(0);
    for (const fn of mousedown) fn({ target: inside });
    for (const fn of mousedown) fn({ target: triggerTarget });
    tree = view();
    expect(listbox(tree)).toHaveLength(1);
    for (const fn of mousedown) fn({ target: { id: 'elsewhere' } });
    tree = view();
    expect(listbox(tree)).toHaveLength(0);
  });

  it('CONTROL-3A9E03B2A8F1 the country search narrows the list by name, dial code or ISO code and says when nothing matches', async () => {
    let tree = view();
    await click(trigger(tree));
    tree = view();
    const search = searchField(tree);
    expect(search.props.type).toBe('text');
    expect(search.props.placeholder).toBe('Search country or code…');
    expect(search.props['aria-controls']).toBe(listbox(tree)[0].props.id);

    change(search, 'ger');
    tree = view();
    expect(options(tree).map(text)).toEqual([expect.stringContaining('Germany'), expect.stringContaining('Nigeria')]);

    change(searchField(tree), '+44');
    tree = view();
    expect(options(tree)).toHaveLength(1);
    expect(text(options(tree)[0])).toContain('United Kingdom');

    change(searchField(tree), 'jp');
    tree = view();
    expect(options(tree)).toHaveLength(1);
    expect(text(options(tree)[0])).toContain('Japan');

    change(searchField(tree), 'zzzz');
    tree = view();
    expect(options(tree)).toHaveLength(0);
    expect(listbox(tree)).toHaveLength(0);
    expect(text(tree)).toContain('No countries found');

    // Escape in the search closes the list, clears the query and does not bubble to a dialog.
    const { focus } = attach(tree);
    const escape = key(searchField(tree), 'Escape');
    expect(escape.stopPropagation).toHaveBeenCalled();
    expect(focus).toHaveBeenCalled();
    tree = view();
    expect(listbox(tree)).toHaveLength(0);
    await click(trigger(tree));
    tree = view();
    expect(searchField(tree).props.value).toBe('');
    expect(options(tree).length).toBeGreaterThan(40);
  });

  it('CONTROL-0CBCA2A7311D a country option selects that country, marks it selected, closes the list and returns focus to the button', async () => {
    let tree = view();
    change(numberField(tree), '90 1234 5678');
    await click(trigger(tree));
    tree = view();
    expect(option(tree, 'United States').props['aria-selected']).toBe(true);
    expect(option(tree, 'Japan').props['aria-selected']).toBe(false);

    change(searchField(tree), 'japan');
    tree = view();
    const japan = option(tree, 'Japan');
    expect(japan.type).toBe('button');
    expect(japan.props.type).toBe('button');
    expect(text(japan)).toContain('+81');
    const { focus } = attach(tree);
    await click(japan);
    tree = view();

    expect(listbox(tree)).toHaveLength(0);
    expect(focus).toHaveBeenCalled();
    expect(trigger(tree).props['aria-label']).toBe('Country: Japan');
    expect(text(trigger(tree))).toContain('+81');
    expect(numberField(tree).props.placeholder).toBe('90 0000 0000');
    expect(hidden(tree, 'phone')).toBe('+819012345678');
    expect(props.onChange).toHaveBeenLastCalledWith('+819012345678', '+81', 'JP');

    // Reopened, the list shows Japan as the selected one and the query is gone.
    await click(trigger(tree));
    tree = view();
    expect(searchField(tree).props.value).toBe('');
    expect(option(tree, 'Japan').props['aria-selected']).toBe(true);
    expect(option(tree, 'United States').props['aria-selected']).toBe(false);

    // Escape on an option closes the list too, without reaching a dialog.
    const escape = key(option(tree, 'France'), 'Escape');
    expect(escape.stopPropagation).toHaveBeenCalled();
    tree = view();
    expect(listbox(tree)).toHaveLength(0);
    expect(hidden(tree, 'countryCode')).toBe('JP');
  });

  it('a saved number pre-selects its own country, not the first country that shares the dial code', () => {
    props = { defaultDialCode: '+1', defaultCountryCode: 'CA', defaultLocalNumber: '4165550100', onChange: vi.fn() };
    const tree = view();
    expect(trigger(tree).props['aria-label']).toBe('Country: Canada');
    expect(hidden(tree, 'countryCode')).toBe('CA');
    expect(hidden(tree, 'phone')).toBe('+14165550100');
  });

  it('a full international number typed or pasted into the Phone number field switches to its country instead of gaining a second dial code', () => {
    let tree = view();
    expect(hidden(tree, 'countryCode')).toBe('US');
    change(numberField(tree), '+44 7911 123456');
    tree = view();
    expect(trigger(tree).props['aria-label']).toBe('Country: United Kingdom');
    expect(numberField(tree).props.value).toBe('7911 123456');
    expect(hidden(tree, 'phone')).toBe('+447911123456');
    expect(hidden(tree, 'dialCode')).toBe('+44');
    expect(props.onChange).toHaveBeenLastCalledWith('+447911123456', '+44', 'GB');
    expect(props.onChange).not.toHaveBeenCalledWith('+1447911123456', '+1', 'US');

    // Typed one key at a time, the country switches once the dial code is complete.
    resetHookSlots(h.hooks);
    tree = view();
    change(numberField(tree), '+3');
    tree = view();
    expect(hidden(tree, 'countryCode')).toBe('US');
    change(numberField(tree), '+35');
    tree = view();
    expect(hidden(tree, 'countryCode')).toBe('US');
    change(numberField(tree), '+353');
    tree = view();
    expect(trigger(tree).props['aria-label']).toBe('Country: Ireland');
    expect(numberField(tree).props.value).toBe('');
    change(numberField(tree), '85 123 4567');
    tree = view();
    expect(hidden(tree, 'phone')).toBe('+353851234567');

    // A +1 number keeps Canada when Canada is already chosen.
    props = { defaultCountryCode: 'CA', onChange: vi.fn() };
    resetHookSlots(h.hooks);
    tree = view();
    change(numberField(tree), '+1 416 555 0100');
    tree = view();
    expect(hidden(tree, 'countryCode')).toBe('CA');
    expect(hidden(tree, 'phone')).toBe('+14165550100');
  });
});
