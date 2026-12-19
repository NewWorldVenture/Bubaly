// app/(marketing)/f/[id]/form-renderer.tsx — the public marketing form a
// visitor fills in at /f/<id>. It renders one labelled control per field
// (a textarea for a `textarea` field, an input of the right type otherwise),
// checks the values in the browser the way the server does, then POSTs them to
// /api/forms/submit and swaps itself for a thank-you card. A refused submit
// keeps the form, shows the server's per-field errors and toasts its message.
//
// The REAL PublicForm, with the REAL Field (so labels, required markers and
// field errors are the production markup) rendered by
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// network (`fetch` and the conversion beacon), toast, the locale provider and
// the host-element stubs for Button, Input and Textarea.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { describeDbError } from '@/lib/supabase/errors';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const beacon = vi.hoisted(() => ({ trackConversion: vi.fn(async () => {}) }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
// The real Field (label, required marker, role="alert" error); host stubs for
// the forwardRef Input and Textarea the harness cannot call.
vi.mock('@/components/ui/input', async (original) => {
  const real = await original<typeof import('@/components/ui/input')>();
  const { ui } = await import('./helpers/module-harness');
  return { ...ui, Field: real.Field };
});
vi.mock('@/lib/marketing/visitor', () => beacon);

const { PublicForm } = await import('@/app/(marketing)/f/[id]/form-renderer');
type FormField = import('@/lib/marketing/forms').FormField;

const FORM_ID = '5b0c1d2e-3f40-4a51-8b62-7c83d94ea5f6';
const FIELDS: FormField[] = [
  { key: 'full_name', label: 'Full name', type: 'text', required: true },
  { key: 'email', label: 'Email', type: 'email', required: true },
  { key: 'phone', label: 'Phone', type: 'tel', required: false },
  { key: 'guests', label: 'Guests', type: 'number', required: false },
  { key: 'message', label: 'Message', type: 'textarea', required: true },
];

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Reply>>();
const reply = (status: number, body: unknown): Reply => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
});

let props: Parameters<typeof PublicForm>[0];
const view = () => render(h.hooks, createElement(PublicForm, props));

/** The Field block whose <label> reads `label`, and the control it labels. */
function field(tree: ReactNode, label: string): { block: Node; control: Node; labelNode: Node } {
  const blocks = nodes(tree).filter((node) => node.type === 'div'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'label' && text(child).replace('*', '') === label));
  expect(blocks).toHaveLength(1);
  const block = blocks[0];
  const labelNode = nodes(block.props.children as ReactNode).find((child) => child.type === 'label')!;
  const controls = nodes(block.props.children as ReactNode).filter((child) => child.type === 'input' || child.type === 'textarea');
  expect(controls).toHaveLength(1);
  // The label points at the control it sits beside.
  expect(labelNode.props.htmlFor).toBe(controls[0].props.id);
  return { block, control: controls[0], labelNode };
}

const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map(text);
const sentBody = (call = 0) => JSON.parse(String(fetchMock.mock.calls[call][1].body)) as { formId: string; values: Record<string, string> };

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  fetchMock.mockReset();
  beacon.trackConversion.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  props = { formId: FORM_ID, fields: FIELDS, submitLabel: 'Send my request', successMessage: 'We will call you within a day.' };
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the public marketing form', () => {
  it('CONTROL-8D02D3EA91C9 submitting the form posts the cleaned values to the form endpoint and replaces it with the thank-you card', async () => {
    fetchMock.mockResolvedValue(reply(200, { ok: true }));
    let tree = view();
    const f = form(tree);
    // The browser's own bubbles are off: the component validates itself.
    expect(f.props.noValidate).toBe(true);
    const name = field(tree, 'Full name').control;
    const email = field(tree, 'Email').control;
    const message = field(tree, 'Message').control;
    expect([name.props.name, email.props.name, message.props.name]).toEqual(['full_name', 'email', 'message']);

    await submit(f, {
      full_name: '  Grace Hopper ', email: 'grace@navy.example', message: 'Two adults, one toddler.', phone: '   ', guests: '',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/forms/submit');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    // Trimmed, and the blank optionals are left out.
    expect(sentBody()).toEqual({
      formId: FORM_ID,
      values: { full_name: 'Grace Hopper', email: 'grace@navy.example', message: 'Two adults, one toddler.' },
    });

    tree = view();
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(0);
    expect(text(tree)).toContain('Thank you!');
    expect(text(tree)).toContain('We will call you within a day.');
    expect(beacon.trackConversion).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-8D02D3EA91C9 a refused submission keeps the form, shows the server field errors and toasts the server message', async () => {
    fetchMock.mockResolvedValue(reply(422, { error: 'Validation failed', fields: { email: 'That inbox does not accept mail' } }));
    let tree = view();
    await submit(form(tree), { full_name: 'Grace', email: 'grace@navy.example', message: 'Hello' });

    tree = view();
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(1);
    expect(text(field(tree, 'Email').block)).toContain('That inbox does not accept mail');
    expect(alerts(tree)).toEqual(['That inbox does not accept mail']);
    expect(h.toasts.error).toEqual(['Validation failed']);
    expect(beacon.trackConversion).not.toHaveBeenCalled();
    expect(text(tree)).not.toContain('Thank you!');
  });

  it('CONTROL-8D02D3EA91C9 a server answer that is not JSON, or no answer at all, toasts a readable error and keeps the form', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); } });
    let tree = view();
    await submit(form(tree), { full_name: 'Grace', email: 'grace@navy.example', message: 'Hello' });
    expect(h.toasts.error).toEqual(['Something went wrong']);

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    tree = view();
    await submit(form(tree), { full_name: 'Grace', email: 'grace@navy.example', message: 'Hello' });
    expect(h.toasts.error).toHaveLength(2);
    // The transport failure reads as the network message, not the raw TypeError.
    expect(h.toasts.error[1]).toBe(describeDbError(new TypeError('Failed to fetch'), 'Something went wrong'));
    expect(h.toasts.error[1]).not.toBe('Failed to fetch');

    tree = view();
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(1);
    expect(beacon.trackConversion).not.toHaveBeenCalled();
  });

  it('CONTROL-0254A1A95911 the Message textarea is labelled, marked required, sends what was typed and says when it is left blank', async () => {
    fetchMock.mockResolvedValue(reply(200, { ok: true }));
    let tree = view();
    const { control, labelNode } = field(tree, 'Message');
    expect(control.type).toBe('textarea');
    expect(control.props.name).toBe('message');
    // The required marker is in the label.
    expect(text(labelNode)).toBe('Message*');

    // Left blank: the field says so and nothing is sent.
    await submit(form(tree), { full_name: 'Grace', email: 'grace@navy.example', [control.props.name as string]: '   ' });
    tree = view();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(text(field(tree, 'Message').block)).toContain('Message is required');
    expect(alerts(tree)).toEqual(['Message is required']);

    // Typed: the text reaches the endpoint and the form gives way to the thank-you card.
    await submit(form(tree), {
      full_name: 'Grace', email: 'grace@navy.example', [field(tree, 'Message').control.props.name as string]: 'Line one\nline two',
    });
    expect(sentBody().values.message).toBe('Line one\nline two');
    tree = view();
    expect(alerts(tree)).toEqual([]);
    expect(text(tree)).toContain('Thank you!');
  });

  it('CONTROL-1EEE738A793C each input has the type and autofill hint of its field, sends its value and flags a bad email', async () => {
    fetchMock.mockResolvedValue(reply(200, { ok: true }));
    let tree = view();
    const name = field(tree, 'Full name').control;
    const email = field(tree, 'Email').control;
    const phone = field(tree, 'Phone').control;
    const guests = field(tree, 'Guests').control;
    expect([name.type, email.type, phone.type, guests.type]).toEqual(['input', 'input', 'input', 'input']);
    expect([name.props.name, email.props.name, phone.props.name, guests.props.name]).toEqual(['full_name', 'email', 'phone', 'guests']);
    expect([name.props.type, email.props.type, phone.props.type, guests.props.type]).toEqual(['text', 'email', 'tel', 'number']);
    expect([name.props.autoComplete, email.props.autoComplete, phone.props.autoComplete, guests.props.autoComplete])
      .toEqual([undefined, 'email', 'tel', undefined]);
    expect(text(field(tree, 'Phone').labelNode)).toBe('Phone');

    // A malformed email and a missing name are caught before any request.
    await submit(form(tree), { email: 'grace-at-navy', message: 'Hello' });
    tree = view();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(text(field(tree, 'Email').block)).toContain('Enter a valid email address');
    expect(text(field(tree, 'Full name').block)).toContain('Full name is required');
    expect(alerts(tree)).toHaveLength(2);

    await submit(form(tree), {
      full_name: 'Ada Lovelace', email: 'ada@engine.example', phone: '+44 20 7946 0000', guests: '3', message: 'Hello',
    });
    expect(sentBody().values).toEqual({
      full_name: 'Ada Lovelace', email: 'ada@engine.example', phone: '+44 20 7946 0000', guests: '3', message: 'Hello',
    });
    tree = view();
    expect(text(tree)).toContain('Thank you!');
  });

  it('CONTROL-AC8FB13DE092 the submit button carries the form label, is the form submit, and is disabled while the submission is in flight', async () => {
    let answer: (value: Reply) => void = () => {};
    fetchMock.mockImplementation(() => new Promise<Reply>((resolve) => { answer = resolve; }));
    let tree = view();
    const buttons = nodes(form(tree)).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].props.type).toBe('submit');
    expect(text(buttons[0]).trim()).toBe('Send my request');
    expect(buttons[0].props.disabled).toBe(false);

    const sending = submit(form(tree), { full_name: 'Grace', email: 'grace@navy.example', message: 'Hello' });
    await settle();
    tree = view();
    const pending = nodes(form(tree)).find((node) => node.type === 'button')!;
    expect(pending.props.disabled).toBe(true);
    expect(pending.props['data-loading']).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    answer(reply(503, { error: 'This form is temporarily unavailable. Please try again in a moment.' }));
    await sending;
    tree = view();
    const after = nodes(form(tree)).find((node) => node.type === 'button')!;
    expect(after.props.disabled).toBe(false);
    expect(h.toasts.error).toEqual(['This form is temporarily unavailable. Please try again in a moment.']);
  });

  it('CONTROL-AC8FB13DE092 without a configured label the submit button reads Submit', () => {
    props = { formId: FORM_ID, fields: FIELDS };
    const tree = view();
    const button = nodes(form(tree)).find((node) => node.type === 'button')!;
    expect(button.props.type).toBe('submit');
    expect(text(button).trim()).toBe('Submit');
  });
});
