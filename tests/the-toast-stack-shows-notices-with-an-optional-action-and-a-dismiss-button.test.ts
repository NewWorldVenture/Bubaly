// components/ui/toast.tsx — the app-wide notice stack every signed-in page is
// wrapped in (app/(app)/layout.tsx). Each notice can carry one action (e.g.
// "Undo") and always carries a Dismiss button. Taking the action runs it and
// removes that notice; Dismiss removes that notice alone. Neither writes
// anything itself, so there is no role to check here: the action belongs to
// whichever module raised the notice.
//
// The real ToastProvider, rendered with tests/helpers/module-harness.tsx on
// the desktop stack (useMediaQuery answers false; the queue below lg has its
// own suite in tests/toast-mobile-queue.test.ts).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/lib/hooks/use-media-query', () => ({ useMediaQuery: () => false }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

const { ToastProvider, LIFETIME } = await import('@/components/ui/toast');
type Api = { toast: (m: string, tone?: string, action?: { label: string; onClick: () => void }) => void;
  success: (m: string, action?: { label: string; onClick: () => void }) => void;
  error: (m: string, action?: { label: string; onClick: () => void }) => void };

const page = () => render(h.hooks, createElement(ToastProvider, null, createElement('main', null, 'Page content')));
const apiOf = (tree: ReactNode): Api => {
  const provider = nodes(tree).find((node) => (node.props.value as Api | undefined)?.success);
  if (!provider) throw new Error('no toast context in the tree');
  return provider.props.value as Api;
};
// The harness click() settles on a real setTimeout, which the fake clock
// here would hold forever; the handlers are synchronous, so press runs the
// element's own onClick exactly as click() does, without the settle.
const press = (node: Node) => {
  const handler = node.props.onClick as ((event: unknown) => void) | undefined;
  if (!handler) throw new Error('that element has no onClick');
  handler({ preventDefault() {}, stopPropagation() {} });
};
const notices = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.props['data-toast'] === true);

beforeEach(() => {
  resetHookSlots(h.hooks);
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); });

describe('the toast stack', () => {
  it('CONTROL-C1753A0DCC1B the action button is named by its label, runs the action once and removes only its own notice', () => {
    const undo = vi.fn();
    let tree = page();
    expect(text(tree)).toContain('Page content');
    apiOf(tree).toast('Other notice');
    apiOf(tree).success('Task captured', { label: 'Undo', onClick: undo });
    tree = page();
    expect(notices(tree)).toHaveLength(2);
    const captured = notices(tree)[1];
    expect(captured.props.role).toBe('status');
    expect(text(captured)).toContain('Task captured');

    const action = byName(captured, 'Undo', 'button');
    expect(allByName(tree, 'Undo')).toHaveLength(1);
    // The action is not a dismiss control and carries no other name.
    expect(action.props['data-toast-dismiss']).toBeUndefined();
    expect(action.props.tabIndex).toBeUndefined();
    expect(undo).not.toHaveBeenCalled();

    press(action);
    expect(undo).toHaveBeenCalledTimes(1);
    tree = page();
    expect(text(tree)).not.toContain('Task captured');
    expect(allByName(tree, 'Undo')).toHaveLength(0);
    expect(notices(tree)).toHaveLength(1);
    expect(text(tree)).toContain('Other notice');

    // The removed notice's own clock is gone with it: nothing fires later.
    vi.advanceTimersByTime(LIFETIME.action + 1000);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-09234B201C13 the Dismiss button is named Dismiss and removes only the notice it sits in', () => {
    let tree = page();
    apiOf(tree).error('Could not save the list');
    apiOf(tree).success('Saved the recipe');
    tree = page();
    expect(notices(tree)).toHaveLength(2);
    const failed = notices(tree)[0];
    expect(failed.props.role).toBe('alert');
    expect(failed.props['aria-live']).toBe('assertive');

    const dismissButtons = allByName(tree, 'Dismiss', 'button');
    expect(dismissButtons).toHaveLength(2);
    const dismiss = byName(failed, 'Dismiss', 'button');
    expect(dismiss.props['data-toast-dismiss']).toBe(true);

    press(dismiss);
    tree = page();
    expect(text(tree)).not.toContain('Could not save the list');
    expect(notices(tree)).toHaveLength(1);
    expect(text(tree)).toContain('Saved the recipe');
    expect(allByName(tree, 'Dismiss', 'button')).toHaveLength(1);

    // The survivor still leaves on its own window.
    vi.advanceTimersByTime(LIFETIME.plain + 10);
    tree = page();
    expect(notices(tree)).toHaveLength(0);
  });
});
