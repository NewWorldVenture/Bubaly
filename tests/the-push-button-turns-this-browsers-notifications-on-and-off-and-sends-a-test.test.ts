// The notifications page's push button (components/native/enable-push-button.tsx),
// rendered for real on hook slots and driven the way a member would: turn push
// on, send a test push, turn it off. Only the browser's push helpers, the
// device memory and fetch (the network) are replaced.
import { createElement } from 'react';
import { Loader2 } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, has, nodes, render, settle, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const dev = vi.hoisted(() => ({
  subscribe: vi.fn(), unsubscribe: vi.fn(), held: vi.fn(), remember: vi.fn(), forget: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/lib/native/capacitor', () => ({ isNative: () => false }));
vi.mock('@/lib/push/web-client', () => ({
  webPushSupported: () => true, VAPID_PUBLIC_KEY: 'fixture-key',
  subscribeWebPush: dev.subscribe, unsubscribeWebPush: dev.unsubscribe, hasWebPushSubscription: dev.held,
}));
vi.mock('@/lib/push/device-registration', () => ({ rememberPushDevice: dev.remember, forgetPushDevice: dev.forget }));

const { EnablePushButton } = await import('@/components/native/enable-push-button');

const ENDPOINT = 'https://push.example.test/device-7f3';
const PAYLOAD = { platform: 'web', provider: 'webpush', endpoint: ENDPOINT, p256dh: 'p-key', auth: 'a-key', userAgent: 'fixture' };
const screen = () => render(h.hooks, createElement(EnablePushButton));
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const spinning = (button: Node) => nodes(button.props.children as never).some((n) => n.type === Loader2);
let fetchMock: ReturnType<typeof vi.fn>;
let permission: { permission: string; requestPermission: ReturnType<typeof vi.fn> };

/** A browser that already holds a subscription the server accepted: the button mounts "On". */
async function mountedOn() {
  permission.permission = 'granted';
  dev.held.mockResolvedValue(true);
  screen();
  await settle();
  const tree = screen();
  expect(has(tree, 'On — turn off')).toBe(true);
  return tree;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  for (const fn of Object.values(dev)) fn.mockReset();
  dev.subscribe.mockResolvedValue(PAYLOAD);
  dev.unsubscribe.mockResolvedValue(ENDPOINT);
  dev.held.mockResolvedValue(false);
  permission = { permission: 'default', requestPermission: vi.fn(async () => 'granted') };
  vi.stubGlobal('Notification', permission);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Enable push notifications', () => {
  it('asks the browser for permission, registers this device with the server, and then reads On', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    const button = byName(screen(), 'Enable push notifications');
    expect(button.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    await click(button);

    expect(permission.requestPermission).toHaveBeenCalledTimes(1);
    expect(dev.subscribe).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/push/subscribe');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual(PAYLOAD);
    expect(dev.remember).toHaveBeenCalledWith(PAYLOAD);

    const tree = screen();
    expect(has(tree, 'On — turn off')).toBe(true);
    expect(has(tree, 'Send test push')).toBe(true);
    expect(has(tree, 'Enable push notifications')).toBe(false);
  });

  it('is disabled and spinning while the registration is in flight', async () => {
    const reply = deferred<Response>();
    fetchMock.mockReturnValue(reply.promise);
    const pending = (byName(screen(), 'Enable push notifications').props.onClick as () => Promise<void>)();
    await settle();
    const busy = byName(screen(), 'Enable push notifications');
    expect(busy.props.disabled).toBe(true);
    expect(spinning(busy)).toBe(true);
    reply.resolve(json(200, { ok: true }));
    await pending;
    await settle();
    expect(has(screen(), 'On — turn off')).toBe(true);
  });

  it('says notifications are blocked when the member refuses the browser prompt, and registers nothing', async () => {
    permission.requestPermission.mockResolvedValue('denied');
    await click(byName(screen(), 'Enable push notifications'));
    const tree = screen();
    expect(has(tree, 'Notifications are blocked — enable them in your browser settings.')).toBe(true);
    expect(has(tree, 'Enable push notifications')).toBe(false);
    expect(dev.subscribe).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the server\'s reason as an alert and stays off when the server refuses the device', async () => {
    fetchMock.mockResolvedValue(json(503, { error: 'This device could not be registered right now.' }));
    await click(byName(screen(), 'Enable push notifications'));
    const tree = screen();
    const alert = nodes(tree).find((n) => n.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(has(alert!, 'This device could not be registered right now.')).toBe(true);
    expect(byName(tree, 'Enable push notifications').props.disabled).toBe(false);
    expect(dev.remember).not.toHaveBeenCalled();
  });
});

describe('Send test push', () => {
  it('posts to the test route and reports a delivered test on screen', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: true, result: { sent: 1, failed: 0, skipped: 0 } }));
    const button = byName(await mountedOn(), 'Send test push');
    expect(button.type).toBe('button');
    await click(button);
    expect(fetchMock).toHaveBeenCalledWith('/api/push/test', { method: 'POST' });
    expect(has(screen(), 'Sent! Check this device for the notification.')).toBe(true);
  });

  it('is disabled and spinning while the test is being sent, so it cannot be double-sent', async () => {
    const tree = await mountedOn();
    const reply = deferred<Response>();
    fetchMock.mockReturnValue(reply.promise);
    const pending = (byName(tree, 'Send test push').props.onClick as () => Promise<void>)();
    const busy = byName(screen(), 'Send test push');
    expect(busy.props.disabled).toBe(true);
    expect(spinning(busy)).toBe(true);
    reply.resolve(json(200, { ok: true, result: { sent: 2, failed: 0, skipped: 0 } }));
    await pending;
    const done = byName(screen(), 'Send test push');
    expect(done.props.disabled).toBe(false);
    expect(spinning(done)).toBe(false);
  });

  it('shows the route\'s own error when it refuses the test (rate limit)', async () => {
    fetchMock.mockResolvedValue(json(429, { error: 'Too many test pushes. Please wait a minute.' }));
    await click(byName(await mountedOn(), 'Send test push'));
    expect(has(screen(), 'Too many test pushes. Please wait a minute.')).toBe(true);
  });

  // The route answers an undelivered test with a non-2xx status and its
  // counts, and no `error`: the button must say what happened, not
  // "Could not send test." for every case.
  it('says no device could take the test when the route skipped every device (503)', async () => {
    fetchMock.mockResolvedValue(json(503, { ok: false, result: { sent: 0, failed: 0, skipped: 1 } }));
    await click(byName(await mountedOn(), 'Send test push'));
    const tree = screen();
    expect(has(tree, 'No deliverable device yet — make sure push is enabled on this device.')).toBe(true);
    expect(has(tree, 'Could not send test.')).toBe(false);
  });

  it('says no subscription was found when the route sent to nothing (409)', async () => {
    fetchMock.mockResolvedValue(json(409, { ok: false, result: { sent: 0, failed: 0, skipped: 0 } }));
    await click(byName(await mountedOn(), 'Send test push'));
    const tree = screen();
    expect(has(tree, 'No notification delivered (no active subscription found).')).toBe(true);
    expect(has(tree, 'Could not send test.')).toBe(false);
  });

  it('says the push service refused the test when delivery failed (502)', async () => {
    fetchMock.mockResolvedValue(json(502, { ok: false, result: { sent: 0, failed: 1, skipped: 0 } }));
    await click(byName(await mountedOn(), 'Send test push'));
    const tree = screen();
    expect(has(tree, 'The test could not be delivered to this device. Try turning push off and on again.')).toBe(true);
    expect(has(tree, 'Could not send test.')).toBe(false);
  });

  it('says a network error when the test request never reached the server', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await click(byName(await mountedOn(), 'Send test push'));
    const tree = screen();
    expect(has(tree, 'Network error sending test.')).toBe(true);
    expect(byName(tree, 'Send test push').props.disabled).toBe(false);
  });
});

describe('On — turn off', () => {
  it('lets go of the browser subscription, removes the device from the server, and reads off again', async () => {
    const button = byName(await mountedOn(), 'On — turn off');
    expect(button.type).toBe('button');
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    await click(button);

    expect(dev.unsubscribe).toHaveBeenCalledTimes(1);
    expect(dev.forget).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/push/unsubscribe');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ endpoint: ENDPOINT });

    const tree = screen();
    expect(has(tree, 'On — turn off')).toBe(false);
    expect(has(tree, 'Send test push')).toBe(false);
    expect(byName(tree, 'Enable push notifications').props.disabled).toBe(false);
  });

  it('stays On and says so as an alert when the server keeps the device', async () => {
    const tree = await mountedOn();
    fetchMock.mockResolvedValue(json(500, { error: 'Could not remove this device.' }));
    await click(byName(tree, 'On — turn off'));
    const after = screen();
    expect(has(after, 'On — turn off')).toBe(true);
    const alert = nodes(after).find((n) => n.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(has(alert!, 'Could not remove this device.')).toBe(true);
  });

  it('stays On with the translated reason when the browser refuses to let go of the subscription', async () => {
    const tree = await mountedOn();
    dev.unsubscribe.mockRejectedValue(new Error('The browser kept its push subscription'));
    await click(byName(tree, 'On — turn off'));
    const after = screen();
    expect(has(after, 'On — turn off')).toBe(true);
    expect(has(after, 'Push could not be turned off for this device. Please try again.')).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
