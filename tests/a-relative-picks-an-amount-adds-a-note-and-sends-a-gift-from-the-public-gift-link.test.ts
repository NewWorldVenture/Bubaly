// components/wallet/public-gift-form.tsx — the form on the public /gift/<token>
// page (app/gift/[token]/page.tsx). Someone who is not signed in picks or types
// an amount, gives their name, optionally writes (or asks the AI assistant for)
// a note, and sends a PENDING pledge the family approves later. There is no
// session and so no role: the unguessable token is the only authority, and the
// form passes it through untouched to submitGiftPledgeAction and /api/ai/gift.
//
// The real PublicGiftForm, rendered with tests/helpers/module-harness.tsx. The
// server action and the network (fetch) are the mocked boundaries.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, change, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { GIFT_MAX_CENTS, GIFT_MIN_CENTS } from '@/lib/wallet/gift';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ submitGiftPledgeAction: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/gift/actions', () => action);

const { PublicGiftForm } = await import('@/components/wallet/public-gift-form');

const TOKEN = 'tok-9f2c1e';
const element = createElement(PublicGiftForm, { token: TOKEN, suggestedCents: [2500, 5000, 10000], childName: 'Ava' });
const view = () => render(h.hooks, element);

const fetchMock = vi.fn();

function byPlaceholder(tree: ReactNode, placeholder: string): Node {
  const found = nodes(tree).filter((node) => node.props.placeholder === placeholder);
  expect(found).toHaveLength(1);
  return found[0];
}
const nameField = (tree: ReactNode) => byPlaceholder(tree, 'Your name (e.g. Grandma)');
const customField = (tree: ReactNode) => byPlaceholder(tree, 'Or enter a custom amount');
const noteField = (tree: ReactNode) => byPlaceholder(tree, 'Write a note for Ava…');
const sendButton = (tree: ReactNode) => byName(tree, 'Send gift to Ava', 'button');
const errorText = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && String(node.props.className).includes('text-danger')).map(text);
const selected = (node: Node) => String(node.props.className).includes('border-brand bg-brand/10');

function ideasResponse(body: unknown, ok = true) {
  return { ok, json: async () => body };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  action.submitGiftPledgeAction.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the public gift form', () => {
  it('CONTROL-12BB237D0D7D submitting the form sends the pledge with the link token and replaces the form with a thank-you naming the amount and child', async () => {
    action.submitGiftPledgeAction.mockResolvedValue({ ok: true });
    let tree = view();
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(1);
    change(nameField(tree), 'Grandma Rose');
    tree = view();
    await click(byName(tree, '$50', 'button'));
    tree = view();
    change(noteField(tree), 'Happy birthday, sweetheart!');
    tree = view();

    await submit(form(tree));
    expect(action.submitGiftPledgeAction).toHaveBeenCalledTimes(1);
    expect(action.submitGiftPledgeAction).toHaveBeenCalledWith({
      token: TOKEN, giverName: 'Grandma Rose', amountCents: 5000, message: 'Happy birthday, sweetheart!',
    });
    tree = view();
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(0);
    expect(text(tree)).toContain('Thank you!');
    expect(text(tree)).toContain('Your $50 gift to Ava was sent. The family will add it to their wallet.');
  });

  it('CONTROL-12BB237D0D7D the form refuses to send without a name or without an amount, and says which', async () => {
    let tree = view();
    await submit(form(tree));
    tree = view();
    expect(errorText(tree)).toEqual(['Please enter your name.']);

    change(nameField(tree), '   ');
    tree = view();
    await submit(form(tree));
    tree = view();
    expect(errorText(tree)).toEqual(['Please enter your name.']);

    change(nameField(tree), 'Uncle Jo');
    change(customField(tree), '0');
    tree = view();
    await submit(form(tree));
    tree = view();
    expect(errorText(tree)).toEqual(['Pick or enter an amount.']);
    expect(action.submitGiftPledgeAction).not.toHaveBeenCalled();
  });

  it('CONTROL-B8E0CC9A560E the "Choose an amount" caption names the group of suggested amount buttons', () => {
    const tree = view();
    const group = nodes(tree).find((node) => node.props.role === 'group');
    expect(group).toBeDefined();
    const labelId = group!.props['aria-labelledby'];
    expect(typeof labelId).toBe('string');
    const caption = nodes(tree).filter((node) => node.props.id === labelId);
    expect(caption).toHaveLength(1);
    expect(text(caption[0])).toBe('Choose an amount');
    expect(nodes(group!).filter((node) => node.type === 'button').map(text)).toEqual(['$25', '$50', '$100']);
  });

  it('CONTROL-DB66439304FD a suggested amount button selects that amount, clears a typed amount, and is what gets sent', async () => {
    action.submitGiftPledgeAction.mockResolvedValue({ ok: true });
    let tree = view();
    // The first suggestion starts selected.
    expect(selected(byName(tree, '$25', 'button'))).toBe(true);
    change(customField(tree), '42');
    tree = view();
    expect(allByName(tree, /^\$\d+$/, 'button').some(selected)).toBe(false);

    const hundred = byName(tree, '$100', 'button');
    expect(hundred.props.type).toBe('button');
    await click(hundred);
    tree = view();
    expect(customField(tree).props.value).toBe('');
    expect(selected(byName(tree, '$100', 'button'))).toBe(true);
    expect(selected(byName(tree, '$25', 'button'))).toBe(false);

    change(nameField(tree), 'Nana');
    tree = view();
    await submit(form(tree));
    expect(action.submitGiftPledgeAction).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 10000 }));
  });

  it('CONTROL-8B9DEAFDB42C typing a custom amount deselects the suggestions and sends that amount in cents', async () => {
    action.submitGiftPledgeAction.mockResolvedValue({ ok: true });
    let tree = view();
    const custom = customField(tree);
    expect(custom.type).toBe('input');
    expect(custom.props.type).toBe('number');
    expect(custom.props.inputMode).toBe('decimal');
    // The field's bounds are the server's (lib/wallet/gift.ts).
    expect(Number(custom.props.min) * 100).toBe(GIFT_MIN_CENTS);
    expect(Number(custom.props.max) * 100).toBe(GIFT_MAX_CENTS);

    change(custom, '37');
    tree = view();
    expect(customField(tree).props.value).toBe('37');
    expect(allByName(tree, /^\$\d+$/, 'button').some(selected)).toBe(false);
    change(nameField(tree), 'Aunt Mei');
    tree = view();
    await submit(form(tree));
    expect(action.submitGiftPledgeAction).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 3700 }));
    tree = view();
    expect(text(tree)).toContain('Your $37 gift to Ava was sent.');
  });

  it('CONTROL-8B9DEAFDB42C the custom amount field lets a giver type dollars and cents, as its decimal keyboard invites', () => {
    const custom = customField(view());
    // A browser refuses to submit a number field whose value is off its step
    // ("nearest valid values are 12 and 13"), so the step must admit cents.
    const step = Number(custom.props.step);
    expect(Number.isFinite(step)).toBe(true);
    expect(Math.round(12.5 * 100) % Math.round(step * 100)).toBe(0);
  });

  it('CONTROL-92930CF79467 the name field carries the giver\'s name to the pledge', async () => {
    action.submitGiftPledgeAction.mockResolvedValue({ ok: true });
    let tree = view();
    const field = nameField(tree);
    expect(field.type).toBe('input');
    expect(field.props.value).toBe('');
    change(field, 'Grandpa Luis');
    tree = view();
    expect(nameField(tree).props.value).toBe('Grandpa Luis');
    await submit(form(tree));
    expect(action.submitGiftPledgeAction).toHaveBeenCalledWith(expect.objectContaining({ giverName: 'Grandpa Luis', amountCents: 2500 }));
  });

  it('CONTROL-CB7E04B3CEB9 "Help me write something" asks the gift assistant with the link token and the giver\'s name, shows its ideas, and is disabled while it works', async () => {
    let tree = view();
    change(nameField(tree), '  Grandma  ');
    tree = view();
    let answer!: (value: unknown) => void;
    fetchMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const help = byName(tree, 'Help me write something', 'button');
    expect(help.props.type).toBe('button');
    expect(help.props.disabled).toBe(false);

    const pending = (help.props.onClick as () => Promise<void>)();
    tree = view();
    expect(byName(tree, 'Help me write something', 'button').props.disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/ai/gift');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ token: TOKEN, relationship: 'Grandma' });

    answer(ideasResponse({ messages: ['Happy birthday, Ava!', 'Save it for something big.'], amountsCents: [3700, 7500] }));
    await pending;
    await settle();
    tree = view();
    expect(byName(tree, 'Help me write something', 'button').props.disabled).toBe(false);
    expect(text(tree)).toContain('“Happy birthday, Ava!”');
    expect(text(tree)).toContain('“Save it for something big.”');
    expect(text(tree)).toContain('Suggested amounts');
    expect(errorText(tree)).toEqual([]);
  });

  it('CONTROL-CB7E04B3CEB9 "Help me write something" shows the assistant\'s refusal, or a fallback when the request fails', async () => {
    let tree = view();
    fetchMock.mockResolvedValueOnce(ideasResponse({ error: 'Please wait a moment before asking again.' }, false));
    await click(byName(tree, 'Help me write something', 'button'));
    tree = view();
    expect(errorText(tree)).toEqual(['Please wait a moment before asking again.']);
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({ token: TOKEN });

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(tree, 'Help me write something', 'button'));
    tree = view();
    expect(errorText(tree)).toEqual(['Could not get ideas right now.']);
    expect(byName(tree, 'Help me write something', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-B64998A11776 an assistant-suggested amount button selects that amount and is what gets sent', async () => {
    action.submitGiftPledgeAction.mockResolvedValue({ ok: true });
    fetchMock.mockResolvedValue(ideasResponse({ messages: [], amountsCents: [3700, 7500] }));
    let tree = view();
    expect(allByName(tree, '$75', 'button')).toHaveLength(0);
    await click(byName(tree, 'Help me write something', 'button'));
    tree = view();
    change(customField(tree), '12');
    tree = view();
    const seventyFive = byName(tree, '$75', 'button');
    expect(seventyFive.props.type).toBe('button');
    expect(selected(seventyFive)).toBe(false);
    await click(seventyFive);
    tree = view();
    expect(selected(byName(tree, '$75', 'button'))).toBe(true);
    expect(selected(byName(tree, '$37', 'button'))).toBe(false);
    expect(customField(tree).props.value).toBe('');

    change(nameField(tree), 'Godmother');
    tree = view();
    await submit(form(tree));
    expect(action.submitGiftPledgeAction).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 7500 }));
  });

  it('CONTROL-1CB9F0D23A08 the "Add a message (optional)" label is tied to the note field', () => {
    const tree = view();
    const label = nodes(tree).filter((node) => node.type === 'label' && text(node) === 'Add a message (optional)');
    expect(label).toHaveLength(1);
    const note = noteField(tree);
    expect(note.type).toBe('textarea');
    expect(typeof note.props.id).toBe('string');
    expect(label[0].props.htmlFor).toBe(note.props.id);
  });

  it('CONTROL-55598E3F80C8 the note field carries what the giver writes to the pledge', async () => {
    action.submitGiftPledgeAction.mockResolvedValue({ ok: true });
    let tree = view();
    change(nameField(tree), 'Oma');
    change(noteField(tree), 'For your piggy bank 🐷');
    tree = view();
    expect(noteField(tree).props.value).toBe('For your piggy bank 🐷');
    await submit(form(tree));
    expect(action.submitGiftPledgeAction).toHaveBeenCalledWith({ token: TOKEN, giverName: 'Oma', amountCents: 2500, message: 'For your piggy bank 🐷' });
  });

  it('CONTROL-196C8A030F43 an idea button puts that idea in the note field, and it is sent as the message', async () => {
    action.submitGiftPledgeAction.mockResolvedValue({ ok: true });
    fetchMock.mockResolvedValue(ideasResponse({ messages: ['Happy birthday, Ava!', 'Save it for something big.'], amountsCents: [] }));
    let tree = view();
    change(noteField(tree), 'draft');
    tree = view();
    await click(byName(tree, 'Help me write something', 'button'));
    tree = view();
    const second = byName(tree, '“Save it for something big.”', 'button');
    expect(second.props.type).toBe('button');
    await click(second);
    tree = view();
    expect(noteField(tree).props.value).toBe('Save it for something big.');
    await click(byName(tree, '“Happy birthday, Ava!”', 'button'));
    tree = view();
    expect(noteField(tree).props.value).toBe('Happy birthday, Ava!');

    change(nameField(tree), 'Papa');
    tree = view();
    await submit(form(tree));
    expect(action.submitGiftPledgeAction).toHaveBeenCalledWith(expect.objectContaining({ message: 'Happy birthday, Ava!' }));
  });

  it('CONTROL-69439B635AE4 the Send gift button is the form\'s submit, shows Sending… and is disabled while the pledge is in flight', async () => {
    let finish!: (value: unknown) => void;
    action.submitGiftPledgeAction.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    let tree = view();
    const send = sendButton(tree);
    expect(send.props.type).toBe('submit');
    expect(nodes(form(tree)).includes(send)).toBe(true);
    expect(send.props.disabled).toBe(false);

    change(nameField(tree), 'Grandma');
    tree = view();
    const sending = submit(form(tree));
    tree = view();
    expect(allByName(tree, 'Send gift to Ava', 'button')).toHaveLength(0);
    const busy = byName(tree, 'Sending…', 'button');
    expect(busy.props.type).toBe('submit');
    expect(busy.props.disabled).toBe(true);

    finish({ ok: true });
    await sending;
    tree = view();
    expect(text(tree)).toContain('Thank you!');
  });

  it('CONTROL-69439B635AE4 a refused pledge keeps the form, shows the server\'s reason, and re-enables Send', async () => {
    action.submitGiftPledgeAction.mockResolvedValueOnce({ ok: false, error: 'This gift link is no longer active.' });
    let tree = view();
    change(nameField(tree), 'Grandma');
    tree = view();
    await submit(form(tree));
    tree = view();
    expect(errorText(tree)).toEqual(['This gift link is no longer active.']);
    expect(sendButton(tree).props.disabled).toBe(false);

    action.submitGiftPledgeAction.mockResolvedValueOnce({ ok: false });
    await submit(form(tree));
    tree = view();
    expect(errorText(tree)).toEqual(['Could not send your gift.']);
    expect(sendButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-69439B635AE4 a pledge that cannot reach the server says so and does not leave Send stuck on Sending…', async () => {
    action.submitGiftPledgeAction.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    let tree = view();
    change(nameField(tree), 'Grandma');
    tree = view();
    await expect(submit(form(tree))).resolves.toBeUndefined();
    tree = view();
    expect(errorText(tree)).toEqual(['Could not send your gift.']);
    expect(allByName(tree, 'Sending…', 'button')).toHaveLength(0);
    expect(sendButton(tree).props.disabled).toBe(false);
  });
});
