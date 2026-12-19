// components/marketplace/alert-actions.tsx — the two controls on each saved
// search card of /marketplace/alerts: "Mark seen" (shown only while the alert
// has new matches; it advances the last-seen cursor) and the trash button that
// deletes the alert. Both call a saved-search server action, refresh the route
// on success (the page is a server component, so the refresh IS the screen
// update) and toast the action's error on failure.
//
// The real AlertActions, rendered with tests/helpers/module-harness.tsx.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: true } | { ok: false; error: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

// `useTransition` as React runs an async action: pending until the action's
// promise settles. The shared harness's version is never pending, and both
// buttons here are disabled on `pending`.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n) => n + 1);
        void Promise.resolve().then(action).finally(() => setRunning((n) => n - 1));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
const asked = vi.hoisted(() => [] as { title?: string; body?: string; confirmLabel?: string }[]);
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title?: string; body?: string; confirmLabel?: string }) => { asked.push(question); return h.confirmAnswer; },
}));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const actions = vi.hoisted(() => ({
  markSearchSeenAction: vi.fn<(id: string) => Promise<Result>>(),
  deleteSavedSearchAction: vi.fn<(id: string) => Promise<Result>>(),
  createSavedSearchAction: vi.fn(),
}));
vi.mock('@/app/(app)/marketplace/alerts/actions', () => actions);

const { AlertActions } = await import('@/components/marketplace/alert-actions');

const ID = 'alert-7f3c';
const card = (newCount: number) => render(h.hooks, createElement(AlertActions, { id: ID, newCount }));

/** A promise the test resolves by hand, to look at the screen mid-flight. */
function deferred() {
  let resolve!: (value: Result) => void;
  const promise = new Promise<Result>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  h.confirmAnswer = true;
  asked.length = 0;
  router.refresh.mockReset();
  actions.markSearchSeenAction.mockReset().mockResolvedValue({ ok: true });
  actions.deleteSavedSearchAction.mockReset().mockResolvedValue({ ok: true });
});

describe('the alert card controls', () => {
  it('CONTROL-ACB84FF39899 Mark seen is shown only while there are new matches, marks this alert seen and refreshes the page', async () => {
    // No new matches: no Mark seen button at all, only delete.
    const quiet = card(0);
    expect(allByName(quiet, 'Mark seen')).toHaveLength(0);
    expect(nodes(quiet).filter((node) => node.type === 'button')).toHaveLength(1);

    resetHookSlots(h.hooks);
    const tree = card(3);
    const markSeen = byName(tree, 'Mark seen', 'button');
    expect(markSeen.props.type).toBe('button');
    expect(markSeen.props.disabled).toBe(false);
    expect(text(markSeen)).toContain('Mark seen');

    await click(markSeen);
    expect(actions.markSearchSeenAction).toHaveBeenCalledTimes(1);
    expect(actions.markSearchSeenAction).toHaveBeenCalledWith(ID);
    expect(actions.deleteSavedSearchAction).not.toHaveBeenCalled();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-ACB84FF39899 Mark seen shows the server error and does not refresh when marking fails', async () => {
    actions.markSearchSeenAction.mockResolvedValue({ ok: false, error: 'Could not mark the saved search as seen.' });
    await click(byName(card(2), 'Mark seen', 'button'));
    expect(actions.markSearchSeenAction).toHaveBeenCalledWith(ID);
    expect(h.toasts.error).toEqual(['Could not mark the saved search as seen.']);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-ACB84FF39899 CONTROL-C7E800EC43A0 both buttons are disabled while a mark-seen is in flight, and enabled again after', async () => {
    const pending = deferred();
    actions.markSearchSeenAction.mockReturnValue(pending.promise);
    await click(byName(card(1), 'Mark seen', 'button'));

    const during = card(1);
    expect(byName(during, 'Mark seen', 'button').props.disabled).toBe(true);
    expect(byName(during, 'Delete alert', 'button').props.disabled).toBe(true);

    pending.resolve({ ok: true });
    await settle();
    const after = card(1);
    expect(byName(after, 'Mark seen', 'button').props.disabled).toBe(false);
    expect(byName(after, 'Delete alert', 'button').props.disabled).toBe(false);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-C7E800EC43A0 the trash button is named Delete alert, deletes this alert and refreshes the page', async () => {
    const tree = card(0);
    const trash = byName(tree, 'Delete alert', 'button');
    expect(trash.props['aria-label']).toBe('Delete alert');
    expect(trash.props.type).toBe('button');
    expect(trash.props.disabled).toBe(false);

    await click(trash);
    expect(actions.deleteSavedSearchAction).toHaveBeenCalledTimes(1);
    expect(actions.deleteSavedSearchAction).toHaveBeenCalledWith(ID);
    expect(actions.markSearchSeenAction).not.toHaveBeenCalled();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-C7E800EC43A0 the trash button shows the server error and does not refresh when the delete fails', async () => {
    actions.deleteSavedSearchAction.mockResolvedValue({ ok: false, error: 'Could not delete the saved search.' });
    await click(byName(card(4), 'Delete alert', 'button'));
    expect(actions.deleteSavedSearchAction).toHaveBeenCalledWith(ID);
    expect(h.toasts.error).toEqual(['Could not delete the saved search.']);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-C7E800EC43A0 the trash button is disabled while its delete is in flight', async () => {
    const pending = deferred();
    actions.deleteSavedSearchAction.mockReturnValue(pending.promise);
    await click(byName(card(2), 'Delete alert', 'button'));
    const during = card(2);
    expect(byName(during, 'Delete alert', 'button').props.disabled).toBe(true);
    expect(byName(during, 'Mark seen', 'button').props.disabled).toBe(true);
    pending.resolve({ ok: false, error: 'Could not delete the saved search.' });
    await settle();
    expect(byName(card(2), 'Delete alert', 'button').props.disabled).toBe(false);
    expect(h.toasts.error).toEqual(['Could not delete the saved search.']);
  });

  it('CONTROL-C7E800EC43A0 the trash button asks first, in the reader\'s language, and declining keeps the alert', async () => {
    h.confirmAnswer = false;
    await click(byName(card(1), 'Delete alert', 'button'));
    expect(asked).toEqual([{ title: 'Delete this alert?', body: 'This can’t be undone.', confirmLabel: 'Delete alert' }]);
    expect(actions.deleteSavedSearchAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([]);
    // Nothing started: both buttons stay usable.
    const after = card(1);
    expect(byName(after, 'Delete alert', 'button').props.disabled).toBe(false);
    expect(byName(after, 'Mark seen', 'button').props.disabled).toBe(false);

    h.confirmAnswer = true;
    await click(byName(after, 'Delete alert', 'button'));
    expect(asked).toHaveLength(2);
    expect(actions.deleteSavedSearchAction).toHaveBeenCalledTimes(1);
    expect(actions.deleteSavedSearchAction).toHaveBeenCalledWith(ID);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-ACB84FF39899 Mark seen does not ask for confirmation', async () => {
    h.confirmAnswer = false;
    await click(byName(card(1), 'Mark seen', 'button'));
    expect(asked).toEqual([]);
    expect(actions.markSearchSeenAction).toHaveBeenCalledWith(ID);
  });
});
