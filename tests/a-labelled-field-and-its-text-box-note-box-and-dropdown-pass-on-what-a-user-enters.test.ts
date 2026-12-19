// components/ui/input.tsx — the form primitives nearly every form in the app is
// built from: `Input`, `Textarea` and `Select` (thin forwardRef wrappers that
// add the shared look and pass everything else through), and `Field`, the
// labelled wrapper that ties a label, a hint, an error and the required mark to
// the control it holds.
//
// The REAL Field renders through tests/helpers/module-harness.tsx inside a small
// profile form written here. The three wrappers are forwardRef objects, which
// the harness leaves as elements; `host()` below calls each one's own render
// function — the component's code, not a stand-in — to reach the <input>,
// <textarea> or <select> a user actually touches.
import { createElement, useState, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { change, form, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

// The harness's useId answers by slot index, so three sibling Fields would all
// get `hook-id-0`; React's own useId is unique per component, so this one is
// too (one slot, as before, holding a counter-made id).
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  let made = 0;
  return {
    ...react,
    useId: () => {
      const slot = react.useRef<string | null>(null);
      if (slot.current === null) slot.current = `field-${++made}-`;
      return slot.current;
    },
  };
});
// A German reader: Field must show a server's English refusal in German.
vi.mock('@/components/i18n/locale-provider', async () => {
  const { getMessages } = await import('@/lib/i18n/messages');
  const { translate } = await import('@/lib/i18n/translate');
  return {
    useTranslations: () => (key: string, params?: Record<string, string | number>) =>
      translate(getMessages('de-DE'), key, params),
  };
});

const { Field, Input, Textarea, Select } = await import('@/components/ui/input');
const { DB_ERROR_ENGLISH } = await import('@/lib/supabase/errors');
const { getMessages } = await import('@/lib/i18n/messages');

type Fwd = { render: (props: Record<string, unknown>, ref: unknown) => ReactElement<Record<string, unknown>> };
type Saved = { name: string; notes: string; colour: string };

const refs = { name: { current: null }, notes: { current: null }, colour: { current: null } };

function ProfileForm({ save, error }: { save: (values: Saved) => void; error?: string }) {
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [colour, setColour] = useState('green');
  return createElement(
    'form',
    {
      onSubmit: (event: { preventDefault(): void; currentTarget: HTMLFormElement }) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        save({ name: String(data.get('name')), notes: String(data.get('notes')), colour: String(data.get('colour')) });
      },
    },
    // eslint-disable-next-line react/no-children-prop -- Field's children is a render prop
    createElement(Field, {
      label: 'Child name', required: true, hint: 'As on the passport', error,
      children: (id: string) => createElement(Input, {
        id, name: 'name', value: name, ref: refs.name, className: 'font-semibold',
        onChange: (event: { target: { value: string } }) => setName(event.target.value),
      }),
    }),
    // eslint-disable-next-line react/no-children-prop -- Field's children is a render prop
    createElement(Field, {
      label: 'Notes',
      children: (id: string) => createElement(Textarea, {
        id, name: 'notes', value: notes, ref: refs.notes,
        onChange: (event: { target: { value: string } }) => setNotes(event.target.value),
      }),
    }),
    // eslint-disable-next-line react/no-children-prop -- Field's children is a render prop
    createElement(Field, {
      label: 'Favourite colour',
      children: (id: string) => createElement(
        Select,
        { id, name: 'colour', value: colour, ref: refs.colour, onChange: (event: { target: { value: string } }) => setColour(event.target.value) },
        createElement('option', { value: 'green' }, 'Green'),
        createElement('option', { value: 'purple' }, 'Purple'),
      ),
    }),
    createElement('button', { type: 'submit' }, 'Save'),
  );
}

const page = (save: (values: Saved) => void = () => {}, error?: string) =>
  render(h.hooks, createElement(ProfileForm, { save, error }));

/** The control a label names, by its htmlFor, as the wrapper element in the tree. */
function controlFor(tree: ReturnType<typeof page>, label: string): Node {
  const tag = nodes(tree).find((node) => node.type === 'label' && text(node).startsWith(label));
  expect(tag, `a <label> reading "${label}"`).toBeDefined();
  const id = tag!.props.htmlFor;
  expect(typeof id).toBe('string');
  const controls = nodes(tree).filter((node) => node.props.id === id);
  expect(controls, `exactly one control carries the id the "${label}" label points at`).toHaveLength(1);
  return controls[0];
}

/** What the forwardRef wrapper really renders for this element: the host control. */
function host(node: Node, wrapper: unknown): ReactElement<Record<string, unknown>> {
  expect(node.type).toBe(wrapper);
  const { ref, key: _key, ...props } = node.props;
  void _key;
  return (wrapper as Fwd).render(props, ref);
}

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the labelled form field and its controls', () => {
  it('CONTROL-8F2443973057 the text box shows what a user types under its label, forwards its ref and submits the typed name', async () => {
    let tree = page();
    let box = host(controlFor(tree, 'Child name'), Input);
    expect(box.type).toBe('input');
    expect(box.props.name).toBe('name');
    expect(box.props.ref, 'the ref reaches the real <input>').toBe(refs.name);
    const classes = String(box.props.className);
    expect(classes).toContain('h-11');
    expect(classes, 'a call site class is kept').toContain('font-semibold');
    expect(classes).toContain('focus-ring');
    expect(box.props.value).toBe('');

    change(box, 'Ada Lovelace');
    tree = page();
    box = host(controlFor(tree, 'Child name'), Input);
    expect(box.props.value, 'the screen shows the typed name').toBe('Ada Lovelace');

    const save = vi.fn();
    tree = page(save);
    await submit(form(tree));
    expect(save).toHaveBeenCalledWith({ name: 'Ada Lovelace', notes: '', colour: 'green' });
  });

  it('CONTROL-57CD06D405FC the note box takes a several-line note and submits it', async () => {
    let tree = page();
    let note = host(controlFor(tree, 'Notes'), Textarea);
    expect(note.type).toBe('textarea');
    expect(note.props.name).toBe('notes');
    expect(note.props.ref).toBe(refs.notes);
    expect(String(note.props.className)).toContain('min-h-[6rem]');

    change(note, 'Allergic to peanuts.\nBring the inhaler.');
    tree = page();
    note = host(controlFor(tree, 'Notes'), Textarea);
    expect(note.props.value).toBe('Allergic to peanuts.\nBring the inhaler.');

    const save = vi.fn();
    tree = page(save);
    await submit(form(tree));
    expect(save).toHaveBeenCalledWith({ name: '', notes: 'Allergic to peanuts.\nBring the inhaler.', colour: 'green' });
  });

  it('CONTROL-30F07B996D59 the dropdown offers its options, switches to the one picked and submits it', async () => {
    let tree = page();
    let pick = host(controlFor(tree, 'Favourite colour'), Select);
    expect(pick.type).toBe('select');
    expect(pick.props.name).toBe('colour');
    expect(pick.props.ref).toBe(refs.colour);
    expect(nodes(pick.props.children as Node[]).map((option) => option.props.value)).toEqual(['green', 'purple']);
    expect(pick.props.value).toBe('green');

    change(pick, 'purple');
    tree = page();
    pick = host(controlFor(tree, 'Favourite colour'), Select);
    expect(pick.props.value, 'the dropdown now shows Purple').toBe('purple');

    const save = vi.fn();
    tree = page(save);
    const button = nodes(tree).find((node) => node.type === 'button');
    expect(button?.props.type, 'Save submits the form').toBe('submit');
    await submit(form(tree));
    expect(save).toHaveBeenCalledWith({ name: '', notes: '', colour: 'purple' });
  });

  // `appearance-none` takes away the browser's own dropdown arrow on every
  // platform, and `pr-10` keeps room for one; something has to be drawn there,
  // or the dropdown looks exactly like a text box.
  it('CONTROL-30F07B996D59 the dropdown draws its own arrow in the space it keeps for one', () => {
    const tree = page();
    const pick = host(controlFor(tree, 'Favourite colour'), Select);
    const classes = String(pick.props.className).split(/\s+/);
    expect(classes).toContain('appearance-none');
    expect(classes).toContain('pr-10');
    const arrow = classes.find((name) => name.startsWith('bg-[url('));
    expect(arrow, 'an arrow image replaces the native one').toBeDefined();
    expect(decodeURIComponent(arrow!)).toContain('<path');
    expect(classes).toContain('bg-no-repeat');
    expect(classes.some((name) => name.startsWith('bg-[position:right_'))).toBe(true);
    // The input and the note box are not dropdowns and draw no arrow.
    expect(String(host(controlFor(tree, 'Child name'), Input).props.className)).not.toContain('bg-[url(');
    expect(String(host(controlFor(tree, 'Notes'), Textarea).props.className)).not.toContain('bg-[url(');
  });

  it('CONTROL-4458A110602C the label names its control, marks it required for a screen reader and points it at the hint', () => {
    const tree = page();
    const label = nodes(tree).find((node) => node.type === 'label' && text(node).startsWith('Child name'))!;
    const box = controlFor(tree, 'Child name');
    expect(label.props.htmlFor).toBe(box.props.id);
    // The asterisk is a picture; the requirement reaches the control instead.
    const star = nodes(label).find((node) => node.type === 'span');
    expect(text(star)).toBe('*');
    expect(star?.props['aria-hidden']).toBe(true);
    expect(box.props['aria-required']).toBe(true);
    expect(box.props['aria-invalid']).toBeUndefined();
    const hint = nodes(tree).find((node) => node.props.id === box.props['aria-describedby']);
    expect(text(hint)).toBe('As on the passport');
    // A field that is not required says nothing about it.
    expect(controlFor(tree, 'Notes').props['aria-required']).toBeUndefined();
  });

  it('CONTROL-4458A110602C a refused save shows its error under the label, in the reader language, and marks the control invalid', () => {
    const tree = page(() => {}, DB_ERROR_ENGLISH['dbError.permission']);
    const box = controlFor(tree, 'Child name');
    expect(box.props['aria-invalid']).toBe(true);
    const message = nodes(tree).find((node) => node.props.role === 'alert');
    expect(message?.props.id).toBe(box.props['aria-describedby']);
    expect(text(message)).toBe(getMessages('de-DE')['dbError.permission']);
    expect(text(message)).not.toBe(DB_ERROR_ENGLISH['dbError.permission']);
    // The hint steps aside while the error shows, and is not described either.
    expect(text(tree)).not.toContain('As on the passport');
  });
});
