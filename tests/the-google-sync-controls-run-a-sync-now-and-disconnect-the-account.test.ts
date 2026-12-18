// components/sync/google-controls.tsx — the two controls on the Google page of
// /dashboard/sync/accounts/[provider]: "Sync now", which POSTs to
// /api/sync/google/sync and reports what the run imported, exported and
// skipped (or the error it answered), and "Disconnect", a native form that
// POSTs to /api/sync/google/disconnect, which revokes the grant and deletes
// the account rows.
//
// The REAL GoogleControls, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: React's hooks (the harness slots), the
// locale provider (the real en-US catalogue) and the network (`fetch`).
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
// The shared confirm primitive, recording what it was asked and answering
// h.confirmAnswer, as confirmModule(h) does.
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { asked.push(request); return h.confirmAnswer; },
}));

const { GoogleControls } = await import('@/components/sync/google-controls');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const screen = () => render(h.hooks, createElement(GoogleControls));

const fetchMock = vi.fn();
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

/** Submit the disconnect form as the browser does on a press of its submit button. */
async function pressDisconnect(formNode: Node) {
  const posted = vi.fn();
  let prevented = false;
  const onSubmit = formNode.props.onSubmit as (event: unknown) => unknown;
  await onSubmit({ preventDefault() { prevented = true; }, currentTarget: { submit: posted } });
  await settle();
  // A native POST happens unless the handler prevented it, or when it posts itself.
  return { posts: prevented ? posted.mock.calls.length : 1 + posted.mock.calls.length };
}

const syncButton = (tree: ReturnType<typeof screen>): Node => byName(tree, /^(Sync now|Syncing…)$/, 'button');
const disconnectForm = (tree: ReturnType<typeof screen>): Node => {
  const forms = nodes(tree).filter((node) => node.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.timeZone = 'UTC';
  h.confirmAnswer = true;
  asked.length = 0;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the Google sync controls', () => {
  it('CONTROL-73A6D27EB75F the Sync now button POSTs the Google sync and reports what it imported, exported and skipped', async () => {
    fetchMock.mockResolvedValue(reply(200, { imported: 7, exported: 3, skipped: 2, conflicts: 0 }));
    let tree = screen();
    const button = syncButton(tree);
    expect(text(button).trim()).toBe('Sync now');
    expect(button.props.disabled).toBe(false);
    expect(text(tree)).not.toContain(t('googleControls.syncedImported'));

    await click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/sync/google/sync', { method: 'POST' });

    tree = screen();
    expect(text(tree)).toContain('Synced — imported 7, exported 3, skipped 2.');
    expect(text(tree)).not.toContain('conflict');
    expect(syncButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-73A6D27EB75F the Sync now button shows the conflicts a run left for review', async () => {
    fetchMock.mockResolvedValue(reply(200, { imported: 1, exported: 0, skipped: 4, conflicts: 2 }));
    await click(syncButton(screen()));
    expect(text(screen())).toContain('Synced — imported 1, exported 0, skipped 4, 2 conflict(s) need review.');
  });

  it('CONTROL-73A6D27EB75F the Sync now button is disabled and says Syncing… while the run is in flight', async () => {
    let finish: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const running = (syncButton(screen()).props.onClick as () => Promise<void>)();
    await settle();

    let tree = screen();
    const button = syncButton(tree);
    expect(text(button).trim()).toBe('Syncing…');
    expect(button.props.disabled).toBe(true);
    // The refresh icon spins while the run is in flight.
    const icon = nodes(button).find((node) => typeof node.props.className === 'string' && node.props.className.includes('h-4 w-4'));
    expect(String(icon?.props.className)).toContain('animate-spin');

    finish(reply(200, { imported: 0, exported: 0, skipped: 0, conflicts: 0 }));
    await running;
    tree = screen();
    expect(text(syncButton(tree)).trim()).toBe('Sync now');
    expect(syncButton(tree).props.disabled).toBe(false);
    const idle = nodes(syncButton(tree)).find((node) => typeof node.props.className === 'string' && node.props.className.includes('h-4 w-4'));
    expect(String(idle?.props.className)).not.toContain('animate-spin');
  });

  it('CONTROL-73A6D27EB75F the Sync now button shows the error the sync route answered, and no success line', async () => {
    fetchMock.mockResolvedValue(reply(409, { imported: 0, exported: 0, skipped: 0, conflicts: 0, busy: true, error: t('sync.syncAlreadyRunning') }));
    await click(syncButton(screen()));
    const tree = screen();
    expect(text(tree)).toContain(t('sync.syncAlreadyRunning'));
    expect(text(tree)).not.toContain(t('googleControls.syncedImported'));
  });

  it('CONTROL-73A6D27EB75F the Sync now button says the status when a failed run names no error', async () => {
    fetchMock.mockResolvedValue(reply(502, { imported: 0, exported: 0, skipped: 0, conflicts: 0 }));
    await click(syncButton(screen()));
    const tree = screen();
    expect(text(tree)).toContain('Sync failed (502)');
    expect(text(tree)).not.toContain(t('googleControls.syncedImported'));
  });

  it('CONTROL-73A6D27EB75F the Sync now button says a network error when the request never arrives, and can run again', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(syncButton(screen()));
    let tree = screen();
    expect(text(tree)).toContain(t('googleControls.networkErrorPleaseTryAgain'));
    expect(syncButton(tree).props.disabled).toBe(false);

    // A second press clears the old error and reports the new run.
    fetchMock.mockResolvedValueOnce(reply(200, { imported: 5, exported: 0, skipped: 0, conflicts: 0 }));
    await click(syncButton(tree));
    tree = screen();
    expect(text(tree)).not.toContain(t('googleControls.networkErrorPleaseTryAgain'));
    expect(text(tree)).toContain('Synced — imported 5, exported 0, skipped 0.');
  });

  it('CONTROL-6E30094BD6B7 the disconnect form POSTs natively to the Google disconnect route', () => {
    const tree = screen();
    const disconnect = disconnectForm(tree);
    expect(disconnect.props.action).toBe('/api/sync/google/disconnect');
    expect(String(disconnect.props.method).toLowerCase()).toBe('post');
    // The route it posts to exists and answers POST.
    return import('@/app/api/sync/google/disconnect/route').then((route) => {
      expect(typeof route.POST).toBe('function');
    });
  });

  it('CONTROL-0161ADE07102 the Disconnect button is named Disconnect and is the submit of the disconnect form', () => {
    const tree = screen();
    const disconnect = disconnectForm(tree);
    const button = byName(tree, t('googleControls.disconnect'), 'button');
    expect(nodes(disconnect)).toContain(button);
    expect(button.props.type).toBe('submit');
    expect(button.props.onClick).toBeUndefined();
    expect(nodes(disconnect).filter((node) => node.type === 'button')).toHaveLength(1);
    // The Sync now button is not inside the form, so it never submits it.
    expect(nodes(disconnect)).not.toContain(syncButton(tree));
  });

  it('CONTROL-6E30094BD6B7 CONTROL-0161ADE07102 Disconnect asks first, and a declined question posts nothing', async () => {
    h.confirmAnswer = false;
    const tree = screen();
    const button = byName(tree, t('googleControls.disconnect'), 'button');
    expect(button.props.type).toBe('submit');
    const { posts } = await pressDisconnect(disconnectForm(tree));
    expect(asked).toEqual([{ title: 'Disconnect Google?', body: t('connections.disconnectBody'), confirmLabel: 'Disconnect' }]);
    expect(posts).toBe(0);
  });

  it('CONTROL-6E30094BD6B7 CONTROL-0161ADE07102 Disconnect posts the form once the member agrees', async () => {
    h.confirmAnswer = true;
    const { posts } = await pressDisconnect(disconnectForm(screen()));
    expect(asked).toHaveLength(1);
    expect(posts).toBe(1);
  });

  it('CONTROL-73A6D27EB75F a sync reply that is not JSON shows its status, not a network error', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 504, json: async () => { throw new SyntaxError('Unexpected token <'); } });
    await click(syncButton(screen()));
    const tree = screen();
    expect(text(tree)).toContain('Sync failed (504)');
    expect(text(tree)).not.toContain(t('googleControls.networkErrorPleaseTryAgain'));
    expect(text(tree)).not.toContain(t('googleControls.syncedImported'));
  });

  it('CONTROL-73A6D27EB75F a sync reply that is not JSON but says 200 (an expired session sent to the sign-in page) is not reported as synced or as a network error', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } });
    await click(syncButton(screen()));
    const tree = screen();
    expect(text(tree)).toContain('Sync failed (200)');
    expect(text(tree)).not.toContain(t('googleControls.networkErrorPleaseTryAgain'));
    expect(text(tree)).not.toContain(t('googleControls.syncedImported'));
  });
});
