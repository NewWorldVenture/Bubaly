// components/admin/document-row-actions.tsx — the two icon buttons on every
// row of the admin console's document table (app/(app)/admin/content). "View"
// pre-opens a blank tab inside the tap (iOS popup blocker), asks the server for
// a short-lived signed link to the row's own file, and points the tab at it.
// "Delete" asks first, removes the file and its row, says so, and refreshes the
// server-rendered table so the row leaves the screen.
//
// The real component, rendered with tests/helpers/module-harness.tsx. Mocked
// at module boundaries only: the two server actions, the router, the toast
// surface, and the browser's window.open / confirm.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  view: vi.fn<(documentId: string, storagePath: string) => Promise<{ ok: boolean; error?: string; data?: { url: string } }>>(),
  remove: vi.fn<(documentId: string, storagePath: string) => Promise<{ ok: boolean; error?: string }>>(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/admin/actions', () => ({
  adminGetDocumentUrlAction: actions.view,
  adminDeleteDocumentAction: actions.remove,
}));

const { DocumentRowActions } = await import('@/components/admin/document-row-actions');

const DOCUMENT_ID = 'doc-passport-7';
const STORAGE_PATH = '0a0a0a0a-0000-4000-8000-00000000000a/vault/1700000000000-passport.pdf';
const SIGNED = `https://signed.invalid/documents/${STORAGE_PATH}?token=abc`;

type Tab = { opener: unknown; closed: boolean; location: { href: string }; close: () => void };
let tab: Tab;
const windowOpen = vi.fn<(url: string, target: string) => Tab>();
const sameTabAssign = vi.fn<(url: string) => void>();
const confirmSpy = vi.fn<(message: string) => boolean>();

function row() {
  return render(h.hooks, createElement(DocumentRowActions, { documentId: DOCUMENT_ID, storagePath: STORAGE_PATH }));
}
const viewButton = (tree: ReturnType<typeof row>) => byName(tree, 'View document', 'button');
const deleteButton = (tree: ReturnType<typeof row>) => byName(tree, 'Delete document', 'button');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  actions.view.mockReset(); actions.remove.mockReset();
  router.refresh.mockReset();
  tab = { opener: 'the console', closed: false, location: { href: 'about:blank' }, close: vi.fn(() => { tab.closed = true; }) };
  windowOpen.mockReset().mockImplementation(() => tab);
  sameTabAssign.mockReset();
  confirmSpy.mockReset().mockReturnValue(true);
  vi.stubGlobal('window', { open: windowOpen, location: { assign: sameTabAssign } });
  vi.stubGlobal('confirm', confirmSpy);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the admin content page opens or deletes a family’s document from its row', () => {
  it('shows exactly two named icon buttons, View document and Delete document, enabled at rest', () => {
    const tree = row();
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toBe(viewButton(tree));
    expect(buttons[1]).toBe(deleteButton(tree));
    expect(viewButton(tree).props.title).toBe('View');
    expect(deleteButton(tree).props.title).toBe('Delete');
    expect(buttons.map((b) => b.props.disabled)).toEqual([false, false]);
  });

  it('CONTROL-6AF405BB1374 View opens a tab inside the tap and points it at the signed link for this row’s own document', async () => {
    const reply = deferred<{ ok: boolean; data: { url: string } }>();
    actions.view.mockReturnValue(reply.promise);
    const tree = row();
    const view = viewButton(tree);
    expect(view.props.disabled).toBe(false);

    const pending = view.props.onClick as () => Promise<void>;
    const running = pending();
    // The tab is opened synchronously, in the gesture, before the await.
    expect(windowOpen).toHaveBeenCalledWith('about:blank', '_blank');
    expect(tab.opener).toBeNull();
    expect(actions.view).toHaveBeenCalledWith(DOCUMENT_ID, STORAGE_PATH);
    // While the link is signed, both row buttons are disabled.
    const busy = row();
    expect(viewButton(busy).props.disabled).toBe(true);
    expect(deleteButton(busy).props.disabled).toBe(true);
    expect(tab.location.href).toBe('about:blank');

    reply.resolve({ ok: true, data: { url: SIGNED } });
    await running;
    expect(tab.location.href).toBe(SIGNED);
    expect(tab.close).not.toHaveBeenCalled();
    expect(sameTabAssign).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([]);
    const after = row();
    expect(viewButton(after).props.disabled).toBe(false);
    expect(deleteButton(after).props.disabled).toBe(false);
    expect(actions.view).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-6AF405BB1374 View that the server refuses closes the blank tab and shows the server’s reason', async () => {
    actions.view.mockResolvedValue({ ok: false, error: 'Document not found.' });
    const tree = row();
    await click(viewButton(tree));
    expect(actions.view).toHaveBeenCalledWith(DOCUMENT_ID, STORAGE_PATH);
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(tab.location.href).toBe('about:blank');
    expect(sameTabAssign).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual(['Document not found.']);
    expect(viewButton(row()).props.disabled).toBe(false);
  });

  it('CONTROL-6AF405BB1374 View falls back to this tab when the browser blocks even the pre-opened tab', async () => {
    windowOpen.mockReturnValue(null as unknown as Tab);
    actions.view.mockResolvedValue({ ok: true, data: { url: SIGNED } });
    await click(viewButton(row()));
    expect(sameTabAssign).toHaveBeenCalledWith(SIGNED);
  });

  it('CONTROL-6AF405BB1374 View whose server action throws closes the blank tab, says so, and frees the row', async () => {
    actions.view.mockRejectedValue(new Error('Failed to fetch'));
    const tree = row();
    await click(viewButton(tree)).catch(() => undefined);
    expect(actions.view).toHaveBeenCalledWith(DOCUMENT_ID, STORAGE_PATH);
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual(['Failed to fetch']);
    const after = row();
    expect(viewButton(after).props.disabled).toBe(false);
    expect(deleteButton(after).props.disabled).toBe(false);
  });

  it('CONTROL-4ECB82ADE868 Delete asks first, deletes this row’s document, says so and refreshes the table', async () => {
    const reply = deferred<{ ok: boolean }>();
    actions.remove.mockReturnValue(reply.promise);
    const tree = row();
    const remove = deleteButton(tree);
    expect(remove.props.disabled).toBe(false);

    const running = (remove.props.onClick as () => Promise<void>)();
    expect(confirmSpy).toHaveBeenCalledWith('Delete this document permanently? This cannot be undone.');
    expect(actions.remove).toHaveBeenCalledWith(DOCUMENT_ID, STORAGE_PATH);
    const busy = row();
    expect(viewButton(busy).props.disabled).toBe(true);
    expect(deleteButton(busy).props.disabled).toBe(true);
    expect(router.refresh).not.toHaveBeenCalled();

    reply.resolve({ ok: true });
    await running;
    expect(h.toasts.success).toEqual(['Document deleted']);
    expect(h.toasts.error).toEqual([]);
    // The table is server-rendered: the refresh is what takes the row off screen.
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(windowOpen).not.toHaveBeenCalled();
    expect(deleteButton(row()).props.disabled).toBe(false);
  });

  it('CONTROL-4ECB82ADE868 Delete does nothing when the admin answers No to the question', async () => {
    confirmSpy.mockReturnValue(false);
    await click(deleteButton(row()));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(actions.remove).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(deleteButton(row()).props.disabled).toBe(false);
  });

  it('CONTROL-4ECB82ADE868 Delete that the server refuses shows the reason and leaves the table as it was', async () => {
    actions.remove.mockResolvedValue({ ok: false, error: 'Could not remove the document from storage.' });
    await click(deleteButton(row()));
    expect(actions.remove).toHaveBeenCalledWith(DOCUMENT_ID, STORAGE_PATH);
    expect(h.toasts.error).toEqual(['Could not remove the document from storage.']);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(deleteButton(row()).props.disabled).toBe(false);
  });

  it('CONTROL-4ECB82ADE868 Delete whose server action throws says so and frees the row', async () => {
    actions.remove.mockRejectedValue(new Error('Failed to fetch'));
    await click(deleteButton(row())).catch(() => undefined);
    expect(actions.remove).toHaveBeenCalledWith(DOCUMENT_ID, STORAGE_PATH);
    expect(h.toasts.error).toEqual(['Failed to fetch']);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    const after = row();
    expect(viewButton(after).props.disabled).toBe(false);
    expect(deleteButton(after).props.disabled).toBe(false);
  });
});
