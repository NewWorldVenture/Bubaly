// components/modules/inbox-queue.tsx — the one household queue at the top of
// /dashboard/inbox. It renders the rows the server page hands it, says when a
// source could not be read (with a Retry that re-reads the page), and per row
// offers: "Handle it" (files a contact-center message through
// handleInboxMessageAction), "Import linked document" for received email,
// "Open the run" after a filing that returned a run, and "Open" to the row's
// own surface.
//
// The REAL InboxQueue, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the server action, the router, the toast,
// the locale provider and next/link.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnifiedInboxItem } from '@/lib/inbox/unify';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
const action = vi.hoisted(() => ({ handle: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: nav.refresh, push: () => {}, replace: () => {} }) }));
vi.mock('@/app/(app)/dashboard/inbox/actions', () => ({ handleInboxMessageAction: action.handle }));

const { InboxQueue } = await import('@/components/modules/inbox-queue');

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

function item(over: Partial<UnifiedInboxItem> & { id: string; rowId: string }): UnifiedInboxItem {
  return {
    kind: 'message', title: 'A message', snippet: '', occurredAt: minutesAgo(5), source: 'contact_center',
    handled: false, handledBy: null, reason: 'unread', rank: 2, intent: null, channel: 'email', dueOn: null,
    canHandle: true, canImportDocument: false, href: '/dashboard/contact-center', ...over,
  };
}

const SCHOOL = item({ id: 'contact_center:msg-school', rowId: 'msg-school', title: 'School trip form', canImportDocument: true });
const DENTIST = item({ id: 'contact_center:msg-dentist', rowId: 'msg-dentist', title: 'Dentist voicemail', channel: 'voice' });
const BILL = item({
  id: 'paperwork:pw-bill', rowId: 'pw-bill', kind: 'paperwork', source: 'paperwork', title: 'Water bill',
  channel: 'bill', canHandle: false, href: '/dashboard/paperwork', dueOn: '2026-12-30', reason: 'soon',
});
const NONE = { messages: false, paperwork: false, communications: false };

type Props = Parameters<typeof InboxQueue>[0];
let props: Props;
const screen = () => render(h.hooks, createElement(InboxQueue, props));

/** The row (the flex container) that holds a given title. */
function row(tree: ReturnType<typeof screen>, title: string): Node {
  const rows = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).startsWith('flex items-start gap-3 px-4'));
  const found = rows.find((node) => text(node).includes(title));
  if (!found) throw new Error(`no row titled ${title}`);
  return found;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  nav.refresh.mockReset();
  action.handle.mockReset();
  props = { items: [SCHOOL, DENTIST, BILL], unavailable: NONE, needsYou: 2 };
});

describe('the household queue', () => {
  it('CONTROL-653C4853A164 the Retry button appears only when a source failed and re-reads the page', async () => {
    expect(allByName(screen(), 'Retry')).toHaveLength(0);

    resetHookSlots(h.hooks);
    props = { ...props, unavailable: { messages: false, paperwork: true, communications: false } };
    const tree = screen();
    expect(text(tree)).toContain('Part of the queue is missing');
    expect(text(tree)).toContain('One source did not answer, so part of the queue is not shown.');
    const retry = byName(tree, 'Retry', 'button');
    expect(retry.props.type).toBe('button');
    expect(nav.refresh).not.toHaveBeenCalled();
    await click(retry);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(action.handle).not.toHaveBeenCalled();
  });

  it('CONTROL-99159BA972FD Handle it files that row with a stable submission id, shows its pending state, and refreshes on success', async () => {
    let tree = screen();
    expect(text(tree)).toContain('2 waiting for you');
    // Only the two contact-center rows offer it; the paperwork row does not.
    expect(allByName(tree, 'Handle it', 'button')).toHaveLength(2);
    expect(allByName(row(tree, 'Water bill'), 'Handle it')).toHaveLength(0);
    const button = byName(row(tree, 'Dentist voicemail'), 'Handle it', 'button');
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    let answer!: (value: unknown) => void;
    action.handle.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const pending = (button.props.onClick as () => void)();
    void pending;
    await settle();

    expect(action.handle).toHaveBeenCalledTimes(1);
    const [rowId, submissionId] = action.handle.mock.calls[0];
    expect(rowId).toBe('msg-dentist');
    expect(typeof submissionId).toBe('string');
    expect(String(submissionId).length).toBeGreaterThan(8);

    // While it runs: every Handle it is disabled, and only the pressed row spins.
    tree = screen();
    for (const b of allByName(tree, 'Handle it', 'button')) expect(b.props.disabled).toBe(true);
    const spinning = (node: Node) => nodes(node).some((n) => String(n.props.className ?? '').includes('animate-spin'));
    expect(spinning(byName(row(tree, 'Dentist voicemail'), 'Handle it', 'button'))).toBe(true);
    expect(spinning(byName(row(tree, 'School trip form'), 'Handle it', 'button'))).toBe(false);
    expect(nav.refresh).not.toHaveBeenCalled();

    answer({ ok: true, runPath: null, handled: true });
    await settle();
    tree = screen();
    expect(h.toasts.success).toEqual(['Filed with Bubaly.']);
    expect(h.toasts.error).toEqual([]);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    for (const b of allByName(tree, 'Handle it', 'button')) expect(b.props.disabled).toBe(false);
    // No run came back, so no run link is offered.
    expect(allByName(tree, 'Open the run')).toHaveLength(0);
  });

  it('CONTROL-99159BA972FD Handle it shows the server refusal, frees the buttons, and a second tap reuses the same submission id', async () => {
    action.handle.mockResolvedValueOnce({ ok: false, error: 'Only a parent or adult can handle this.', code: 'denied' });
    let tree = screen();
    await click(byName(row(tree, 'School trip form'), 'Handle it', 'button'));
    tree = screen();
    expect(h.toasts.error).toEqual(['Only a parent or adult can handle this.']);
    expect(h.toasts.success).toEqual([]);
    expect(nav.refresh).not.toHaveBeenCalled();
    for (const b of allByName(tree, 'Handle it', 'button')) expect(b.props.disabled).toBe(false);

    action.handle.mockResolvedValueOnce({ ok: true, runPath: null, handled: true });
    await click(byName(row(tree, 'School trip form'), 'Handle it', 'button'));
    action.handle.mockResolvedValueOnce({ ok: true, runPath: null, handled: true });
    await click(byName(row(screen(), 'Dentist voicemail'), 'Handle it', 'button'));

    const calls = action.handle.mock.calls;
    expect(calls.map((c) => c[0])).toEqual(['msg-school', 'msg-school', 'msg-dentist']);
    expect(calls[1][1]).toBe(calls[0][1]);
    expect(calls[2][1]).not.toBe(calls[0][1]);
  });

  it('CONTROL-99159BA972FD Handle it says so and frees every row when the action call itself fails', async () => {
    action.handle.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    let tree = screen();
    await click(byName(row(tree, 'Dentist voicemail'), 'Handle it', 'button'));
    tree = screen();
    expect(h.toasts.error).toEqual(['Could not reach Bubaly. Please try again.']);
    expect(h.toasts.success).toEqual([]);
    expect(nav.refresh).not.toHaveBeenCalled();
    const buttons = allByName(tree, 'Handle it', 'button');
    expect(buttons).toHaveLength(2);
    for (const b of buttons) expect(b.props.disabled).toBe(false);
    const spinning = nodes(tree).some((n) => String(n.props.className ?? '').includes('animate-spin'));
    expect(spinning).toBe(false);

    // The retry is the same request, and it can now go through.
    action.handle.mockResolvedValueOnce({ ok: true, runPath: null, handled: true });
    await click(byName(row(tree, 'Dentist voicemail'), 'Handle it', 'button'));
    const calls = action.handle.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1][1]).toBe(calls[0][1]);
    expect(h.toasts.success).toEqual(['Filed with Bubaly.']);
  });

  it('CONTROL-94B1C89E6372 Open the run links to the run a filing returned, on that row only', async () => {
    let tree = screen();
    expect(allByName(tree, 'Open the run')).toHaveLength(0);
    action.handle.mockResolvedValueOnce({ ok: true, runPath: '/dashboard/requests/run-77', handled: false });
    await click(byName(row(tree, 'School trip form'), 'Handle it', 'button'));
    tree = screen();
    const links = allByName(tree, 'Open the run', 'a');
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('/dashboard/requests/run-77');
    expect(allByName(row(tree, 'School trip form'), 'Open the run', 'a')).toHaveLength(1);
    expect(allByName(row(tree, 'Dentist voicemail'), 'Open the run')).toHaveLength(0);
  });

  it('CONTROL-E9E015B2051F Import linked document opens the link capture for that received email', () => {
    const odd = item({ id: 'contact_center:a b/c', rowId: 'a b/c?&', title: 'Odd id mail', canImportDocument: true });
    props = { ...props, items: [SCHOOL, DENTIST, odd] };
    const tree = screen();
    const links = allByName(tree, 'Import linked document', 'a');
    expect(links).toHaveLength(2);
    expect(byName(row(tree, 'School trip form'), 'Import linked document', 'a').props.href).toBe('/capture/link?messageId=msg-school');
    expect(byName(row(tree, 'Odd id mail'), 'Import linked document', 'a').props.href).toBe('/capture/link?messageId=a%20b%2Fc%3F%26');
    expect(allByName(row(tree, 'Dentist voicemail'), 'Import linked document')).toHaveLength(0);
  });

  it("CONTROL-7D76FD76BF2E Open goes to each row's own surface", () => {
    const tree = screen();
    expect(allByName(tree, 'Open', 'a')).toHaveLength(3);
    expect(byName(row(tree, 'Water bill'), 'Open', 'a').props.href).toBe('/dashboard/paperwork');
    expect(byName(row(tree, 'Dentist voicemail'), 'Open', 'a').props.href).toBe('/dashboard/contact-center');
    expect(text(row(tree, 'Water bill'))).toContain('Due 2026-12-30');
  });
});
