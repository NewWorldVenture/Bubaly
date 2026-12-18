// components/marketing/contact-form.tsx — the public contact form on
// /contact. A visitor gives a name, an email, a topic and a message; the form
// checks them with contactSchema, POSTs them to /api/contact, and swaps itself
// for a "Message sent" card on success. A refused send shows the server's
// reason in a toast and keeps the form (and any field errors the server named).
//
// The REAL ContactForm with the REAL Field/Input/Textarea (so the labels, ids
// and error text are what a visitor gets), rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// network (`fetch`), the toast, the locale provider and the Button primitive.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTACT_TOPICS } from '@/lib/validation';
import { Input, Textarea } from '@/components/ui/input';
import { form, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);

const { ContactForm } = await import('@/components/marketing/contact-form');

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const reply = (status: number, body: unknown): Reply => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Reply>>();

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(ContactForm));

/**
 * The control a visible <label> points at, by the label's own text: the one
 * control in the label's Field wrapper, whose id is the label's htmlFor. (The
 * harness's useId numbers ids per component, so every Field here gets the same
 * id string; the wrapper is what tells them apart, as React's unique ids do.)
 */
function byLabel(tree: ReactNode, label: string): Node {
  const isLabel = (node: Node) => node.type === 'label' && text(node).trim() === label;
  const wrappers = nodes(tree).filter((node) => node.type === 'div'
    && (node.props.children as ReactNode[] | undefined) !== undefined
    && nodes(node.props.children as ReactNode).some(isLabel)
    && !nodes(node.props.children as ReactNode).some((inner) => inner.type === 'div'));
  expect(wrappers).toHaveLength(1);
  const inside = nodes(wrappers[0].props.children as ReactNode);
  const labelNode = inside.find(isLabel)!;
  const controls = inside.filter((node) => typeof node.props.name === 'string');
  expect(controls).toHaveLength(1);
  expect(typeof labelNode.props.htmlFor).toBe('string');
  expect(controls[0].props.id).toBe(labelNode.props.htmlFor);
  return controls[0];
}

function submitButton(tree: ReactNode): Node {
  const buttons = nodes(form(tree)).filter((node) => node.type === 'button');
  expect(buttons).toHaveLength(1);
  expect(text(buttons[0]).trim()).toBe('Send message');
  return buttons[0];
}

const errorsShown = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map((node) => text(node).trim());

const VALID = { name: 'Priya Natarajan', email: 'priya@example.org', topic: 'billing', message: 'Our annual plan renewed twice this month.' };

function sentBody(): Record<string, string> {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('/api/contact');
  expect(init.method).toBe('POST');
  expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
  return JSON.parse(String(init.body));
}

describe('the contact form', () => {
  it('CONTROL-FDD03B5608B7 submitting the form posts the four fields to /api/contact and replaces the form with "Message sent"', async () => {
    fetchMock.mockResolvedValue(reply(200, { ok: true }));
    const tree = screen();
    const f = form(tree);
    expect(f.props.noValidate).toBe(true);
    expect(text(tree)).not.toContain('Message sent');

    await submit(f, VALID);

    expect(sentBody()).toEqual(VALID);
    const after = screen();
    expect(nodes(after).filter((node) => node.type === 'form')).toHaveLength(0);
    expect(text(after)).toContain('Message sent');
    expect(text(after)).toContain("Thanks for reaching out. We'll get back to you soon.");
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-54D369D30C07 the "Your name" input is a labelled, required name field whose typed value is sent trimmed, and a too-short name is refused in place', async () => {
    const tree = screen();
    const name = byLabel(tree, 'Your name*');
    expect(name.type).toBe(Input);
    expect(name.props.name).toBe('name');
    expect(name.props.autoComplete).toBe('name');
    expect(name.props['aria-required']).toBe(true);

    // Too short: refused before any request, the error shown beside the field.
    await submit(form(tree), { ...VALID, name: 'Q' });
    expect(fetchMock).not.toHaveBeenCalled();
    const refused = screen();
    expect(errorsShown(refused)).toEqual(['Please enter your name']);
    expect(byLabel(refused, 'Your name*').props['aria-invalid']).toBe(true);

    fetchMock.mockResolvedValue(reply(200, { ok: true }));
    await submit(form(refused), { ...VALID, name: '  Oluwaseun Adeyemi  ' });
    expect(sentBody().name).toBe('Oluwaseun Adeyemi');
  });

  it('CONTROL-F84A9402A3BC the "Email" input is a labelled email field whose value is sent normalised, and a malformed address is refused in place', async () => {
    const tree = screen();
    const email = byLabel(tree, 'Email*');
    expect(email.type).toBe(Input);
    expect(email.props.name).toBe('email');
    expect(email.props.type).toBe('email');
    expect(email.props.autoComplete).toBe('email');

    await submit(form(tree), { ...VALID, email: 'not-an-address' });
    expect(fetchMock).not.toHaveBeenCalled();
    const refused = screen();
    expect(errorsShown(refused)).toEqual(['Enter a valid email address']);
    expect(byLabel(refused, 'Email*').props['aria-invalid']).toBe(true);

    fetchMock.mockResolvedValue(reply(200, { ok: true }));
    await submit(form(refused), { ...VALID, email: '  Marta.Silva@Example.PT ' });
    expect(sentBody().email).toBe('marta.silva@example.pt');
  });

  it('CONTROL-DFAFF172BD75 the "What\'s this about?" select offers every topic by its translated label, defaults to General question, and sends the picked topic', async () => {
    const tree = screen();
    const topic = byLabel(tree, 'What’s this about?');
    expect(topic.type).toBe('select');
    expect(topic.props.name).toBe('topic');
    expect(topic.props.defaultValue).toBe('general');
    const options = nodes(topic).filter((node) => node.type === 'option');
    expect(options.map((o) => o.props.value)).toEqual(CONTACT_TOPICS.map((t) => t.value));
    expect(options.map((o) => text(o))).toEqual([
      'General question', 'Bug report — something’s broken', 'Feature request / enhancement', 'Billing & subscriptions',
      'Account & login help', 'Feedback or a suggestion', 'Partnership or press', 'Something else',
    ]);

    // Left alone, the default is sent.
    fetchMock.mockResolvedValue(reply(200, { ok: true }));
    await submit(form(tree), { name: VALID.name, email: VALID.email, message: VALID.message });
    expect(sentBody().topic).toBe('general');

    // Picking "Bug report" sends bug.
    resetHookSlots(h.hooks);
    fetchMock.mockClear();
    const again = screen();
    await submit(form(again), { ...VALID, topic: 'bug' });
    expect(sentBody().topic).toBe('bug');
  });

  it('CONTROL-A75B466F524F the "Message" textarea is labelled and required, its text is sent, and a too-short message is refused in place', async () => {
    const tree = screen();
    const message = byLabel(tree, 'Message*');
    expect(message.type).toBe(Textarea);
    expect(message.props.name).toBe('message');
    expect(message.props.placeholder).toBe('How can we help your family?');

    await submit(form(tree), { ...VALID, message: 'help' });
    expect(fetchMock).not.toHaveBeenCalled();
    const refused = screen();
    expect(errorsShown(refused)).toEqual(['Please add a little more detail']);
    expect(byLabel(refused, 'Message*').props['aria-invalid']).toBe(true);

    fetchMock.mockResolvedValue(reply(200, { ok: true }));
    await submit(form(refused), { ...VALID, message: 'The meal planner lost Tuesday’s dinner after I renamed it.' });
    expect(sentBody().message).toBe('The meal planner lost Tuesday’s dinner after I renamed it.');
  });

  it('CONTROL-1055610CEC99 the "Send message" button submits the form, is disabled while sending, and a refused send shows the server reason and keeps the form', async () => {
    const tree = screen();
    const button = submitButton(tree);
    expect(button.props.type).toBe('submit');
    expect(button.props.disabled).toBe(false);

    // Pending: the button is disabled (no double send) while the request is out.
    let answer!: (value: Reply) => void;
    fetchMock.mockReturnValue(new Promise<Reply>((resolve) => { answer = resolve; }));
    const sending = submit(form(tree), VALID);
    const pending = screen();
    expect(submitButton(pending).props.disabled).toBe(true);
    expect(submitButton(pending).props['data-loading']).toBe(true);

    // The server refuses (rate limit): its sentence is toasted, the form stays,
    // and the button is usable again.
    answer(reply(429, { error: 'Too many messages. Please try again shortly.' }));
    await sending;
    const after = screen();
    expect(h.toasts.error).toEqual(['Too many messages. Please try again shortly.']);
    expect(text(after)).not.toContain('Message sent');
    expect(submitButton(after).props.disabled).toBe(false);

    // A 422 names the fields it refused; they show beside the fields.
    fetchMock.mockResolvedValue(reply(422, { error: 'Validation failed', fields: { email: 'Enter a valid email address' } }));
    await submit(form(after), VALID);
    const refused = screen();
    expect(h.toasts.error.at(-1)).toBe('Validation failed');
    expect(errorsShown(refused)).toEqual(['Enter a valid email address']);
    expect(byLabel(refused, 'Email*').props['aria-invalid']).toBe(true);

    // A reply with no JSON body still says something.
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } });
    await submit(form(refused), VALID);
    expect(h.toasts.error.at(-1)).toBe('Something went wrong');
  });
});
