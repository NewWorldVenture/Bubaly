// components/sync/provider-controls.tsx — the Sync card on a connected
// account's page (app/(app)/dashboard/sync/accounts/[provider]/page.tsx renders
// it for every registry provider but Google). It has two controls: "Sync now",
// which POSTs the provider to /api/sync/run and reports the counts or the
// error, and a Disconnect form that posts to /api/sync/[provider]/disconnect.
//
// The REAL ProviderControls (and the real SubmitButton inside it), rendered
// with tests/helpers/module-harness.tsx. Only module boundaries are replaced:
// the network (`fetch`), react-dom's form status, the router, confirm and the
// locale provider.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const status = vi.hoisted(() => ({ pending: false }));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
const asks = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('react-dom', async (original) => ({ ...await original<object>(), useFormStatus: () => ({ pending: status.pending }) }));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { asks.push(request); return h.confirmAnswer; },
}));

const { ProviderControls } = await import('@/components/sync/provider-controls');

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const reply = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } });

const card = (provider = 'microsoft') => render(h.hooks, createElement(ProviderControls, { provider }));
const syncButton = (tree: ReturnType<typeof card>): Node => {
  const found = nodes(tree).filter((node) => node.type === 'button' && typeof node.props.onClick === 'function');
  expect(found).toHaveLength(1);
  return found[0];
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  status.pending = false;
  router.refresh.mockReset();
  asks.length = 0;
  h.confirmAnswer = true;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the sync provider controls', () => {
  it('CONTROL-D700B6379039 Sync now posts this provider to the generic sync route, shows it is running, then shows the counts', async () => {
    let answer!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { answer = resolve; }));

    const before = card('microsoft');
    const button = byName(before, 'Sync now', 'button');
    expect(button).toBe(syncButton(before));
    expect(button.props.disabled).toBe(false);
    // Not inside the disconnect form: a click must never submit it.
    const form = nodes(before).find((node) => node.type === 'form')!;
    expect(nodes(form).includes(button)).toBe(false);

    const running = (button.props.onClick as () => Promise<void>)();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/sync/run');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ provider: 'microsoft' });
    expect(existsSync('app/api/sync/run/route.ts')).toBe(true);

    // While the run is in flight the button says so and cannot be pressed again.
    const busy = card('microsoft');
    const pressed = syncButton(busy);
    expect(pressed.props.disabled).toBe(true);
    expect(text(pressed)).toContain('Syncing…');
    expect(text(pressed)).not.toContain('Sync now');

    answer(reply({ imported: 3, exported: 2, skipped: 1, conflicts: 4 }));
    await running;
    await settle();

    const after = card('microsoft');
    expect(syncButton(after).props.disabled).toBe(false);
    expect(text(syncButton(after))).toContain('Sync now');
    expect(text(after)).toContain('Synced — imported 3, exported 2, skipped 1, 4 conflict(s) need review.');
  });

  it('CONTROL-D700B6379039 Sync now with no conflicts reports the counts without a conflict clause', async () => {
    fetchMock.mockResolvedValue(reply({ imported: 7, exported: 0, skipped: 5, conflicts: 0 }));
    await click(byName(card('apple'), 'Sync now', 'button'));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ provider: 'apple' });
    const after = card('apple');
    expect(text(after)).toContain('Synced — imported 7, exported 0, skipped 5.');
    expect(text(after)).not.toContain('conflict');
  });

  it('CONTROL-D700B6379039 Sync now shows the route\'s own error and no counts when the sync is refused', async () => {
    fetchMock.mockResolvedValue(reply({ imported: 0, exported: 0, skipped: 0, conflicts: 0, error: 'A sync is already running for this account.' }, 409));
    await click(byName(card(), 'Sync now', 'button'));
    const after = card();
    expect(text(after)).toContain('A sync is already running for this account.');
    expect(text(after)).not.toContain('Synced — imported');
    expect(syncButton(after).props.disabled).toBe(false);
  });

  it('CONTROL-D700B6379039 Sync now falls back to the HTTP status when a failed response carries no message', async () => {
    fetchMock.mockResolvedValue(reply({}, 502));
    await click(byName(card(), 'Sync now', 'button'));
    const after = card();
    expect(text(after)).toContain('Sync failed (502)');
    expect(text(after)).not.toContain('Synced — imported');
  });

  it('CONTROL-D700B6379039 Sync now reports a network failure and clears a previous result', async () => {
    fetchMock.mockResolvedValueOnce(reply({ imported: 1, exported: 1, skipped: 1, conflicts: 0 }));
    await click(byName(card(), 'Sync now', 'button'));
    expect(text(card())).toContain('Synced — imported 1, exported 1, skipped 1.');

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(card(), 'Sync now', 'button'));
    const after = card();
    expect(text(after)).toContain('Network error — please try again.');
    expect(text(after)).not.toContain('Synced — imported');
    expect(syncButton(after).props.disabled).toBe(false);
  });

  it('CONTROL-04293D5189DE the Disconnect form posts to this provider\'s disconnect route', () => {
    const tree = card('amazon');
    const forms = nodes(tree).filter((node) => node.type === 'form');
    expect(forms).toHaveLength(1);
    expect(forms[0].props.action).toBe('/api/sync/amazon/disconnect');
    expect(forms[0].props.method).toBe('post');
    expect(existsSync('app/api/sync/[provider]/disconnect/route.ts')).toBe(true);
    // Its one control is the Disconnect submit.
    const inside = nodes(forms[0]).filter((node) => node.type === 'button');
    expect(inside).toHaveLength(1);
    expect(inside[0]).toBe(byName(tree, 'Disconnect', 'button'));
  });

  it('CONTROL-0F571B368CDC the Disconnect button is the form\'s named submit and locks while the form is in flight', () => {
    const tree = card('amazon');
    const form = nodes(tree).find((node) => node.type === 'form')!;
    const button = byName(form, 'Disconnect', 'button');
    expect(button.props.type).toBe('submit');
    expect(button.props.disabled).toBeFalsy();
    expect(button.props['aria-busy']).toBeUndefined();

    status.pending = true;
    const busy = byName(nodes(card('amazon')).find((node) => node.type === 'form')!, 'Disconnect', 'button');
    expect(busy.props.type).toBe('submit');
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['aria-busy']).toBe(true);
  });
  it('CONTROL-04293D5189DE Disconnect asks first, and a declined ask posts nothing', async () => {
    const form = nodes(card('amazon')).find((node) => node.type === 'form')!;
    expect(form.props.action).toBe('/api/sync/amazon/disconnect');
    const onSubmit = form.props.onSubmit as ((event: unknown) => Promise<void>) | undefined;
    expect(typeof onSubmit).toBe('function');

    h.confirmAnswer = false;
    const declined = { preventDefault: vi.fn(), currentTarget: { submit: vi.fn() } };
    await onSubmit!(declined);
    // The browser's own post is held back before anything is asked …
    expect(declined.preventDefault).toHaveBeenCalledTimes(1);
    expect(asks).toEqual([{
      title: 'Disconnect this account?',
      body: 'Bubaly stops syncing with this account and forgets its sign-in. Calendars and events already imported stay.',
      confirmLabel: 'Disconnect',
    }]);
    // … and a "no" never reaches the disconnect route.
    expect(declined.currentTarget.submit).not.toHaveBeenCalled();
  });

  it('CONTROL-04293D5189DE Disconnect posts the form once the member confirms', async () => {
    const form = nodes(card('amazon')).find((node) => node.type === 'form')!;
    h.confirmAnswer = true;
    const confirmed = { preventDefault: vi.fn(), currentTarget: { submit: vi.fn() } };
    await (form.props.onSubmit as (event: unknown) => Promise<void>)(confirmed);
    expect(asks).toHaveLength(1);
    expect(confirmed.currentTarget.submit).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-D700B6379039 Sync now refreshes the page so its connection badge and last-synced time show the run', async () => {
    fetchMock.mockResolvedValueOnce(reply({ imported: 2, exported: 1, skipped: 0, conflicts: 0 }));
    await click(byName(card(), 'Sync now', 'button'));
    expect(text(card())).toContain('Synced — imported 2, exported 1, skipped 0.');
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // A run the route answered with an error may have changed the account's
    // status too (it records the failure), so that also re-reads the page.
    fetchMock.mockResolvedValueOnce(reply({ error: 'Microsoft refused the token.' }, 502));
    await click(byName(card(), 'Sync now', 'button'));
    expect(text(card())).toContain('Microsoft refused the token.');
    expect(router.refresh).toHaveBeenCalledTimes(2);

    // No answer at all: nothing changed on the server, nothing to re-read.
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(card(), 'Sync now', 'button'));
    expect(text(card())).toContain('Network error — please try again.');
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });
});
