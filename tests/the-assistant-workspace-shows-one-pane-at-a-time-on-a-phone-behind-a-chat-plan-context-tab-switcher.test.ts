// components/assistant/workspace.tsx — the assistant workspace (§54). On a
// phone it shows one pane at a time behind a Chat | Plan | Context tablist
// (SegmentedControl); on a desktop all three columns are visible. It owns
// layout only and writes nothing, so there is no role to refuse: the parent
// (components/modules/assistant-module.tsx) holds the pane state and passes
// `onPaneChange={setPane}`.
//
// The real AssistantWorkspace and SegmentedControl, rendered with
// tests/helpers/module-harness.tsx. The parent's pane state is modelled by a
// variable the `onPaneChange` callback writes, exactly as setPane would.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { AssistantWorkspace, SegmentedControl } = await import('@/components/assistant/workspace');
type WorkspacePane = 'chat' | 'plan' | 'context';

const tabs = (tree: ReturnType<typeof render>) => nodes(tree).filter((node) => node.props.role === 'tab');
const tab = (tree: ReturnType<typeof render>, key: WorkspacePane): Node => {
  const found = tabs(tree).filter((node) => node.props.id === `assistant-tab-${key}`);
  expect(found).toHaveLength(1);
  return found[0];
};
const panel = (tree: ReturnType<typeof render>, key: WorkspacePane): Node => {
  const found = nodes(tree).filter((node) => node.props.role === 'tabpanel' && node.props.id === `assistant-pane-${key}`);
  expect(found).toHaveLength(1);
  return found[0];
};

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the assistant workspace', () => {
  it('CONTROL-3CC91E175C42 each Chat / Plan / Context tab is a named type=button tab that reports its own pane when tapped, and shows a new-count badge', async () => {
    const onChange = vi.fn();
    const tree = render(h.hooks, createElement(SegmentedControl, { value: 'chat', onChange, counts: { plan: 3 } }));

    const list = nodes(tree).filter((node) => node.props.role === 'tablist');
    expect(list).toHaveLength(1);
    expect(list[0].props['aria-label']).toBe('Assistant workspace');

    const all = tabs(tree);
    expect(all).toHaveLength(3);
    expect(all.map((node) => node.props.id)).toEqual(['assistant-tab-chat', 'assistant-tab-plan', 'assistant-tab-context']);
    for (const node of all) {
      expect(node.type).toBe('button');
      expect(node.props.type).toBe('button');
    }

    const chat = tab(tree, 'chat');
    const plan = tab(tree, 'plan');
    const context = tab(tree, 'context');
    expect(chat.props['aria-selected']).toBe(true);
    expect(plan.props['aria-selected']).toBe(false);
    expect(context.props['aria-selected']).toBe(false);
    expect(plan.props['aria-controls']).toBe('assistant-pane-plan');
    // A visible name on every tab.
    expect(text(chat)).toContain('Chat');
    expect(text(plan)).toContain('Plan');
    expect(text(context)).toContain('Context');

    // The badge sits on Plan only (zero hides it) and is announced as "3 new".
    const badges = nodes(tree).filter((node) => node.type === 'span' && typeof node.props['aria-label'] === 'string');
    expect(badges).toHaveLength(1);
    expect(badges[0].props['aria-label']).toBe('3 new');
    expect(text(badges[0])).toBe('3');
    expect(nodes(plan)).toContain(badges[0]);

    await click(plan);
    expect(onChange).toHaveBeenLastCalledWith('plan');
    await click(context);
    expect(onChange).toHaveBeenLastCalledWith('context');
    await click(chat);
    expect(onChange).toHaveBeenLastCalledWith('chat');
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('CONTROL-E83F6F1990BD the phone tab switcher swaps which pane is on screen: the saved chats and hero first, then the plan, then the context', async () => {
    let pane: WorkspacePane = 'chat';
    const onPaneChange = vi.fn((next: WorkspacePane) => { pane = next; });
    const page = () => render(h.hooks, createElement(AssistantWorkspace, {
      pane,
      onPaneChange,
      conversation: createElement('p', null, 'CONVERSATION BODY'),
      plan: createElement('p', null, 'PLAN BODY'),
      context: createElement('p', null, 'CONTEXT BODY'),
      hero: createElement('p', null, 'HERO BODY'),
      savedChats: createElement('p', null, 'SAVED CHATS'),
      counts: { plan: 2 },
    }));

    let tree = page();
    // One switcher, inside the phone layout (lg:hidden), carrying the counts.
    const phone = nodes(tree).filter((node) => node.type === 'div' && node.props.className === 'lg:hidden');
    expect(phone).toHaveLength(1);
    expect(tabs(tree)).toHaveLength(3);
    expect(tabs(phone[0])).toHaveLength(3);
    expect(text(tab(tree, 'plan'))).toContain('2');

    // First visit: the Chat tab shows the saved-chat switcher above the hero,
    // not the empty conversation; the others are hidden.
    expect(panel(tree, 'chat').props.hidden).toBe(false);
    expect(text(panel(tree, 'chat'))).toBe('SAVED CHATSHERO BODY');
    expect(panel(tree, 'plan').props.hidden).toBe(true);
    expect(panel(tree, 'context').props.hidden).toBe(true);
    expect(panel(tree, 'plan').props['aria-labelledby']).toBe('assistant-tab-plan');

    await click(tab(tree, 'plan'));
    expect(onPaneChange).toHaveBeenLastCalledWith('plan');
    tree = page();
    expect(tab(tree, 'plan').props['aria-selected']).toBe(true);
    expect(tab(tree, 'chat').props['aria-selected']).toBe(false);
    expect(panel(tree, 'plan').props.hidden).toBe(false);
    expect(text(panel(tree, 'plan'))).toBe('PLAN BODY');
    expect(panel(tree, 'chat').props.hidden).toBe(true);
    expect(panel(tree, 'context').props.hidden).toBe(true);

    await click(tab(tree, 'context'));
    expect(onPaneChange).toHaveBeenLastCalledWith('context');
    tree = page();
    expect(tab(tree, 'context').props['aria-selected']).toBe(true);
    expect(panel(tree, 'context').props.hidden).toBe(false);
    expect(text(panel(tree, 'context'))).toBe('CONTEXT BODY');
    expect(panel(tree, 'plan').props.hidden).toBe(true);

    await click(tab(tree, 'chat'));
    expect(onPaneChange).toHaveBeenLastCalledWith('chat');
    tree = page();
    expect(panel(tree, 'chat').props.hidden).toBe(false);
    expect(panel(tree, 'context').props.hidden).toBe(true);
    expect(onPaneChange).toHaveBeenCalledTimes(3);

    // The desktop columns are always all present, with the hero in the centre.
    const columns = nodes(tree).filter((node) => ['Conversation', 'Plan and results', 'Context'].includes(String(node.props['aria-label'])));
    expect(columns.map((node) => [node.props['aria-label'], text(node)])).toEqual([
      ['Conversation', 'CONVERSATION BODY'],
      ['Plan and results', 'HERO BODY'],
      ['Context', 'CONTEXT BODY'],
    ]);
  });

  it('once a conversation exists the phone Chat tab shows the conversation and the desktop centre shows the plan', () => {
    const tree = render(h.hooks, createElement(AssistantWorkspace, {
      pane: 'chat',
      onPaneChange: () => {},
      conversation: createElement('p', null, 'CONVERSATION BODY'),
      plan: createElement('p', null, 'PLAN BODY'),
      context: createElement('p', null, 'CONTEXT BODY'),
    }));
    expect(text(panel(tree, 'chat'))).toBe('CONVERSATION BODY');
    const centre = nodes(tree).filter((node) => node.props['aria-label'] === 'Plan and results');
    expect(centre).toHaveLength(1);
    expect(text(centre[0])).toBe('PLAN BODY');
    // No counts: no badge.
    expect(nodes(tree).filter((node) => node.type === 'span' && typeof node.props['aria-label'] === 'string')).toHaveLength(0);
  });
});
