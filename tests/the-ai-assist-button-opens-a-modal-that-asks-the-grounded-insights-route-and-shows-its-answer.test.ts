// components/ai/ai-insight.tsx — the per-module "AI Assist" affordance. A
// sparkle button opens a modal; kinds that allow it take a focusing question,
// and Generate posts { kind, params, question } to /api/ai/insights and shows
// the answer (or the route's error) in the modal. Kinds without a question
// generate as soon as the modal opens.
//
// The real AiInsight, rendered with tests/helpers/module-harness.tsx. The only
// boundary mocked is the network (`fetch`).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, change, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);

const { AiInsight } = await import('@/components/ai/ai-insight');

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Reply>>();
const reply = (status: number, body: unknown): Reply => ({ ok: status >= 200 && status < 300, status, json: async () => body });

type Props = Parameters<typeof AiInsight>[0];
const element = (props: Props) => createElement(AiInsight, props);
const screen = (props: Props) => render(h.hooks, element(props));

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialog = (tree: ReactNode): Node => {
  const found = dialogs(tree);
  expect(found).toHaveLength(1);
  return found[0];
};
/** The button inside the modal: Generate, Regenerate or Thinking…. */
const generateButton = (tree: ReactNode): Node => {
  const inside = nodes(dialog(tree)).filter((node) => node.type === 'button');
  expect(inside).toHaveLength(1);
  return inside[0];
};
const sentBody = (call: number) => JSON.parse(String(fetchMock.mock.calls[call][1].body)) as Record<string, unknown>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the AI Assist button and its modal', () => {
  it('CONTROL-3A173916550F the sparkle button is named for its kind, shows the label override, and opens the modal with a cleared slate', async () => {
    const props: Props = { kind: 'billing', label: 'Look at our money', variant: 'primary', size: 'md', className: 'shrink-0' };
    let tree = screen(props);
    expect(dialogs(tree)).toHaveLength(0);

    const trigger = byName(tree, 'AI finance insight', 'button');
    expect(trigger.props.type).toBe('button');
    expect(text(trigger)).toContain('Look at our money');
    expect(String(trigger.props.className)).toContain('shrink-0');
    expect(String(trigger.props.className)).toContain('gap-1.5');

    await click(trigger);
    tree = screen(props);
    const modal = dialog(tree);
    expect(modal.props['aria-label']).toBe('AI Finance Insight');
    expect(text(modal)).toContain('Grounded in your family’s own data.');
    // A question kind waits for the user: nothing was sent on open.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(text(generateButton(tree))).toContain('Generate');
  });

  it('CONTROL-3A173916550F the icon-only sparkle button keeps its accessible name without visible text', () => {
    const tree = screen({ kind: 'billing', iconOnly: true });
    const trigger = byName(tree, 'AI finance insight', 'button');
    expect(text(trigger).trim()).toBe('');
  });

  it('CONTROL-3A173916550F a kind with no question generates as soon as the sparkle button opens the modal', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { text: 'Two unread invites need a reply.' }));
    const props: Props = { kind: 'notifications', params: { scope: 'unread' } };
    let tree = screen(props);
    await click(byName(tree, 'AI digest', 'button'));
    tree = screen(props);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/insights');
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    expect(sentBody(0)).toEqual({ kind: 'notifications', params: { scope: 'unread' } });
    // No question field for this kind.
    expect(nodes(dialog(tree)).filter((node) => node.type === 'textarea')).toHaveLength(0);
    expect(text(dialog(tree))).toContain('Two unread invites need a reply.');
  });

  it('CONTROL-7410A6BA6156 the modal closes through its own onClose and reopens without the last answer', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { text: 'Cancel the second streaming plan.' }));
    const props: Props = { kind: 'billing' };
    let tree = screen(props);
    await click(byName(tree, 'AI finance insight', 'button'));
    tree = screen(props);
    await click(generateButton(tree));
    tree = screen(props);
    expect(text(dialog(tree))).toContain('Cancel the second streaming plan.');

    const onClose = dialog(tree).props.onClose as () => void;
    expect(typeof onClose).toBe('function');
    onClose();
    tree = screen(props);
    expect(dialogs(tree)).toHaveLength(0);

    await click(byName(tree, 'AI finance insight', 'button'));
    tree = screen(props);
    expect(text(dialog(tree))).not.toContain('Cancel the second streaming plan.');
    expect(text(generateButton(tree))).toContain('Generate');
  });

  it('CONTROL-5F2CD79E7A14 the Focus field is labelled, takes a typed question, and sends it trimmed', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { text: 'Groceries rose 12% this month.' }));
    const props: Props = { kind: 'billing', params: { month: '2026-11' } };
    let tree = screen(props);
    await click(byName(tree, 'AI finance insight', 'button'));
    tree = screen(props);

    const label = nodes(dialog(tree)).filter((node) => node.type === 'label' && text(node).startsWith('Focus (optional)'));
    expect(label).toHaveLength(1);
    const fields = nodes(label[0]).filter((node) => node.type === 'textarea');
    expect(fields).toHaveLength(1);
    const field = fields[0];
    expect(field.props.id).toBe('field');
    expect(field.props.value).toBe('');
    expect(field.props.placeholder).toBe('Anything specific you want the assistant to focus on?');

    change(field, '  why did groceries go up?  ');
    tree = screen(props);
    const typed = nodes(dialog(tree)).filter((node) => node.type === 'textarea')[0];
    expect(typed.props.value).toBe('  why did groceries go up?  ');

    await click(generateButton(tree));
    expect(sentBody(0)).toEqual({ kind: 'billing', params: { month: '2026-11' }, question: 'why did groceries go up?' });
  });

  it('CONTROL-5F2CD79E7A14 a blank Focus field sends no question at all', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { text: 'All good.' }));
    const props: Props = { kind: 'billing' };
    let tree = screen(props);
    await click(byName(tree, 'AI finance insight', 'button'));
    tree = screen(props);
    change(nodes(dialog(tree)).filter((node) => node.type === 'textarea')[0], '    ');
    tree = screen(props);
    await click(generateButton(tree));
    expect(sentBody(0)).toEqual({ kind: 'billing', params: {} });
    expect('question' in sentBody(0)).toBe(false);
  });

  it('CONTROL-3F1579B1B3E0 Generate is disabled and says Thinking while the route works, then shows the answer and offers Regenerate', async () => {
    let answer!: (value: Reply) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Reply>((resolve) => { answer = resolve; }));
    const props: Props = { kind: 'billing' };
    let tree = screen(props);
    await click(byName(tree, 'AI finance insight', 'button'));
    tree = screen(props);

    const button = generateButton(tree);
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    expect(String(button.props.className)).toContain('w-full');

    const running = (button.props.onClick as () => Promise<void>)();
    tree = screen(props);
    const busy = generateButton(tree);
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);
    expect(text(busy)).toContain('Thinking…');
    expect(text(dialog(tree))).not.toContain('Grounded in your family’s own data.');

    answer(reply(200, { text: 'Switch the phone plan to save $14 a month.' }));
    await running;
    tree = screen(props);
    const done = generateButton(tree);
    expect(done.props.disabled).toBe(false);
    expect(text(done)).toContain('Regenerate');
    expect(text(dialog(tree))).toContain('Switch the phone plan to save $14 a month.');

    // Regenerate asks again and replaces the answer.
    fetchMock.mockResolvedValueOnce(reply(200, { text: 'Move the insurance renewal to annual.' }));
    await click(done);
    tree = screen(props);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(text(dialog(tree))).toContain('Move the insurance renewal to annual.');
    expect(text(dialog(tree))).not.toContain('Switch the phone plan');
  });

  it('CONTROL-3F1579B1B3E0 Generate shows the route’s own error, and falls back to the unavailable message when the route gives none', async () => {
    fetchMock.mockResolvedValueOnce(reply(429, { error: 'Too many AI insight requests. Try again in a minute.' }));
    const props: Props = { kind: 'billing' };
    let tree = screen(props);
    await click(byName(tree, 'AI finance insight', 'button'));
    tree = screen(props);
    await click(generateButton(tree));
    tree = screen(props);
    expect(text(dialog(tree))).toContain('Too many AI insight requests. Try again in a minute.');
    expect(text(generateButton(tree))).toContain('Generate');
    expect(generateButton(tree).props.disabled).toBe(false);

    fetchMock.mockResolvedValueOnce(reply(500, {}));
    await click(generateButton(tree));
    tree = screen(props);
    expect(text(dialog(tree))).toContain('AI is unavailable right now.');
    expect(text(dialog(tree))).not.toContain('Too many AI insight requests');
  });

  it('CONTROL-3F1579B1B3E0 Generate says Network error when the request never reaches the route', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const props: Props = { kind: 'billing' };
    let tree = screen(props);
    await click(byName(tree, 'AI finance insight', 'button'));
    tree = screen(props);
    await click(generateButton(tree));
    tree = screen(props);
    expect(text(dialog(tree))).toContain('Network error. Please try again.');
    expect(generateButton(tree).props.disabled).toBe(false);
  });
  it('CONTROL-3F1579B1B3E0 Generate says the AI is unavailable, not Network error, when the route fails without a JSON answer', async () => {
    // A gateway timeout or a platform 5xx page: the request reached the server,
    // but the body is not JSON.
    fetchMock.mockResolvedValueOnce({ ok: false, status: 504, json: async () => { throw new SyntaxError('Unexpected token <'); } });
    const props: Props = { kind: 'billing' };
    let tree = screen(props);
    await click(byName(tree, 'AI finance insight', 'button'));
    tree = screen(props);
    await click(generateButton(tree));
    tree = screen(props);
    expect(text(dialog(tree))).toContain('AI is unavailable right now.');
    expect(text(dialog(tree))).not.toContain('Network error');
    expect(generateButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-7410A6BA6156 a reply that arrives after the modal was closed and reopened does not land in the new modal', async () => {
    let late!: (value: Reply) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Reply>((resolve) => { late = resolve; }));
    const props: Props = { kind: 'billing' };
    let tree = screen(props);
    await click(byName(tree, 'AI finance insight', 'button'));
    tree = screen(props);
    change(nodes(dialog(tree)).filter((node) => node.type === 'textarea')[0], 'old question about rent');
    tree = screen(props);
    const running = (generateButton(tree).props.onClick as () => Promise<void>)();
    tree = screen(props);
    expect(generateButton(tree).props.disabled).toBe(true);

    (dialog(tree).props.onClose as () => void)();
    tree = screen(props);
    expect(dialogs(tree)).toHaveLength(0);
    await click(byName(tree, 'AI finance insight', 'button'));
    tree = screen(props);
    // The reopened modal is ready for a new question, not stuck on the old one.
    expect(generateButton(tree).props.disabled).toBe(false);
    expect(text(generateButton(tree))).toContain('Generate');

    late(reply(200, { text: 'Rent is 41% of spending.' }));
    await running;
    tree = screen(props);
    expect(text(dialog(tree))).not.toContain('Rent is 41% of spending.');
    expect(text(dialog(tree))).toContain('Grounded in your family’s own data.');
  });

  it('CONTROL-3A173916550F reopening a no-question kind while its first request runs shows only the newest answer and keeps Thinking until it lands', async () => {
    let first!: (value: Reply) => void;
    let second!: (value: Reply) => void;
    fetchMock
      .mockImplementationOnce(() => new Promise<Reply>((resolve) => { first = resolve; }))
      .mockImplementationOnce(() => new Promise<Reply>((resolve) => { second = resolve; }));
    const props: Props = { kind: 'notifications' };
    let tree = screen(props);
    const opening = (byName(tree, 'AI digest', 'button').props.onClick as () => void)();
    tree = screen(props);
    (dialog(tree).props.onClose as () => void)();
    tree = screen(props);
    (byName(tree, 'AI digest', 'button').props.onClick as () => void)();
    tree = screen(props);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    first(reply(200, { text: 'Stale digest.' }));
    await opening;
    await new Promise((resolve) => setTimeout(resolve, 0));
    tree = screen(props);
    expect(text(dialog(tree))).not.toContain('Stale digest.');
    expect(generateButton(tree).props.disabled).toBe(true);
    expect(text(generateButton(tree))).toContain('Thinking…');

    second(reply(200, { text: 'Fresh digest.' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    tree = screen(props);
    expect(text(dialog(tree))).toContain('Fresh digest.');
    expect(generateButton(tree).props.disabled).toBe(false);
  });
});
