// components/assistant/conversation-pane.tsx — the header of the assistant's
// conversation column: a disclosure that lists the family's saved chats, a
// "New chat" button, and per-chat rename and delete targets. It owns no data:
// every tap is reported to the assistant module through a callback, so these
// tests assert the callback and its arguments, and the disclosure state the
// pane itself keeps.
//
// The real ConversationPane and the real ErrorState / SkeletonText, rendered
// with tests/helpers/module-harness.tsx. Only Button is a host stub.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);

const { ConversationPane } = await import('@/components/assistant/conversation-pane');
type Props = Parameters<typeof ConversationPane>[0];

const chats = [
  { id: 'c1', title: 'Weekend plans', updated_at: '2026-12-17T09:00:00Z' },
  { id: 'c2', title: 'Grocery run', updated_at: '2026-12-16T09:00:00Z' },
  { id: 'c3', title: '', updated_at: '2026-12-15T09:00:00Z' },
];

function callbacks() {
  return { onSelect: vi.fn(), onNew: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(), onRetry: vi.fn(), onLoadMore: vi.fn() };
}

function pane(props: Partial<Props> & ReturnType<typeof callbacks>) {
  return render(h.hooks, createElement(ConversationPane, { conversations: chats, activeId: 'c1', ...props }));
}

const list = (tree: ReturnType<typeof pane>) => nodes(tree).find((node) => node.props.id === 'assistant-conversation-list') as Node;
const toggle = (tree: ReturnType<typeof pane>) => nodes(tree).find((node) => node.type === 'button' && node.props['aria-controls'] === 'assistant-conversation-list') as Node;

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the assistant conversation pane', () => {
  it('CONTROL-E3C050D81ED6 the header button opens and closes the saved-chat list and names the active chat', async () => {
    const cb = callbacks();
    let tree = pane(cb);
    const button = toggle(tree);
    expect(button.props.type).toBe('button');
    expect(text(button)).toContain('Weekend plans');
    expect(text(button)).toContain('3 saved');
    expect(button.props['aria-expanded']).toBe(false);
    expect(list(tree).props.hidden).toBe(true);

    await click(button);
    tree = pane(cb);
    expect(toggle(tree).props['aria-expanded']).toBe(true);
    expect(list(tree).props.hidden).toBe(false);
    expect(text(list(tree))).toContain('Grocery run');

    await click(toggle(tree));
    tree = pane(cb);
    expect(toggle(tree).props['aria-expanded']).toBe(false);
    expect(list(tree).props.hidden).toBe(true);
    // Nothing was reported to the module: the disclosure is the pane's own state.
    expect(cb.onSelect).not.toHaveBeenCalled();
    expect(cb.onNew).not.toHaveBeenCalled();
  });

  it('CONTROL-4C03FC2EA6B2 the New chat button is named and starts a new conversation', async () => {
    const cb = callbacks();
    const tree = pane(cb);
    const button = byName(tree, 'New chat', 'button');
    expect(allByName(tree, 'New chat')).toHaveLength(1);
    expect(button.props.type).toBe('button');
    expect(cb.onNew).not.toHaveBeenCalled();
    await click(button);
    expect(cb.onNew).toHaveBeenCalledTimes(1);
    expect(cb.onNew).toHaveBeenCalledWith(expect.anything());
    expect(cb.onSelect).not.toHaveBeenCalled();
  });

  it('CONTROL-F6537D4361BC a failed list load shows the error in place of the list, and Try again retries it', async () => {
    const cb = callbacks();
    let tree = pane({ ...cb, conversations: [], error: 'Could not load your conversations.', hasMore: true });
    await click(toggle(tree));
    tree = pane({ ...cb, conversations: [], error: 'Could not load your conversations.', hasMore: true });
    const body = list(tree);
    expect(body.props.hidden).toBe(false);
    expect(text(body)).toContain('Could not load your conversations.');
    expect(text(body)).not.toContain('No saved chats yet.');
    // A failed load offers no "Load more" either.
    expect(allByName(tree, 'Load more conversations')).toHaveLength(0);
    const retry = byName(body, 'Try again', 'button');
    expect(cb.onRetry).not.toHaveBeenCalled();
    await click(retry);
    expect(cb.onRetry).toHaveBeenCalledTimes(1);

    // Once the list loads, the error gives way to the chats.
    tree = pane({ ...cb, error: null });
    expect(text(list(tree))).not.toContain('Could not load your conversations.');
    expect(text(list(tree))).toContain('Weekend plans');
  });

  it('CONTROL-381D92819C5E tapping a saved chat opens that chat and folds the list away', async () => {
    const cb = callbacks();
    let tree = pane(cb);
    await click(toggle(tree));
    tree = pane(cb);
    const rows = nodes(list(tree)).filter((node) => node.type === 'button' && node.props.onClick && !node.props['aria-label']);
    expect(rows.map((row) => text(row))).toEqual(['Weekend plans', 'Grocery run', 'New conversation']);
    expect(rows.map((row) => row.props['aria-current'])).toEqual(['true', undefined, undefined]);
    expect(rows[1].props.type).toBe('button');

    await click(rows[1]);
    expect(cb.onSelect).toHaveBeenCalledTimes(1);
    expect(cb.onSelect).toHaveBeenCalledWith('c2');

    // The module moves the active chat; the pane re-renders with it marked and closed.
    tree = pane({ ...cb, activeId: 'c2' });
    expect(list(tree).props.hidden).toBe(true);
    expect(toggle(tree).props['aria-expanded']).toBe(false);
    expect(text(toggle(tree))).toContain('Grocery run');
    const after = nodes(list(tree)).filter((node) => node.type === 'button' && !node.props['aria-label']);
    expect(after.map((row) => row.props['aria-current'])).toEqual([undefined, 'true', undefined]);
  });

  it('CONTROL-35601EF17F82 each chat has a named Rename button that hands the module its id and current title', async () => {
    const cb = callbacks();
    let tree = pane(cb);
    await click(toggle(tree));
    tree = pane(cb);
    const rename = byName(tree, 'Rename: Grocery run', 'button');
    expect(rename.props.type).toBe('button');
    await click(rename);
    expect(cb.onRename).toHaveBeenCalledTimes(1);
    expect(cb.onRename).toHaveBeenCalledWith('c2', 'Grocery run');

    // An untitled chat is named for what the list shows, and its current title is empty.
    await click(byName(tree, 'Rename: New conversation', 'button'));
    expect(cb.onRename).toHaveBeenLastCalledWith('c3', '');
    expect(cb.onSelect).not.toHaveBeenCalled();
    expect(cb.onDelete).not.toHaveBeenCalled();
  });

  it('CONTROL-AB17ED2CE934 each chat has a named Delete button that reports that chat, and the module drops it from the list', async () => {
    const cb = callbacks();
    let tree = pane(cb);
    await click(toggle(tree));
    tree = pane(cb);
    expect(allByName(tree, /^Delete: /)).toHaveLength(3);
    const remove = byName(tree, 'Delete: Grocery run', 'button');
    expect(remove.props.type).toBe('button');
    await click(remove);
    expect(cb.onDelete).toHaveBeenCalledTimes(1);
    expect(cb.onDelete).toHaveBeenCalledWith('c2');
    expect(cb.onSelect).not.toHaveBeenCalled();
    expect(cb.onRename).not.toHaveBeenCalled();

    // The module owns the confirm and the write; once it hands back the shorter
    // list, the pane shows it and the count follows.
    tree = pane({ ...cb, conversations: chats.filter((chat) => chat.id !== 'c2') });
    expect(text(list(tree))).not.toContain('Grocery run');
    expect(allByName(tree, /^Delete: /)).toHaveLength(2);
    expect(text(toggle(tree))).toContain('2 saved');
  });

  it('the Load more button asks for the next page and is disabled while it loads', async () => {
    const cb = callbacks();
    let tree = pane({ ...cb, hasMore: true });
    const more = byName(tree, 'Load more conversations', 'button');
    expect(more.props.disabled).toBe(false);
    await click(more);
    expect(cb.onLoadMore).toHaveBeenCalledTimes(1);
    tree = pane({ ...cb, hasMore: true, loadingMore: true });
    expect(byName(tree, 'Load more conversations', 'button').props.disabled).toBe(true);
  });

  it('shows a loading skeleton, then the empty line when there are no saved chats', () => {
    const cb = callbacks();
    let tree = pane({ ...cb, conversations: [], loading: true });
    expect(nodes(list(tree)).some((node) => node.props.role === 'status' && node.props['aria-label'] === 'Loading')).toBe(true);
    tree = pane({ ...cb, conversations: [] });
    expect(text(list(tree))).toContain('No saved chats yet.');
    expect(text(toggle(tree))).toContain('New conversation');
    expect(text(toggle(tree))).not.toContain('saved');
  });
});
