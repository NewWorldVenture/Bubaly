// components/display/display-self-check.tsx — "Test this display" on
// /display/setup. One control: the "Run the checks" button. It writes nothing
// and calls no server action; what it does is ask THIS browser four questions
// (full screen, screen wake lock, network, stale-bundle recovery) and show each
// answer in its own row as it lands. The module boundary is therefore the
// browser itself: `navigator` and `document` are stubbed, everything else —
// the component, the runner, lib/display/wake-lock and lib/display/recover —
// is real.
//
// The real DisplaySelfCheck, rendered with tests/helpers/module-harness.tsx.
import { createElement, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, CircleDashed, Loader2, PlayCircle, XCircle } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { DisplaySelfCheck } = await import('@/components/display/display-self-check');

const logged = vi.spyOn(console, 'error');

type Browser = {
  request?: (type: string) => Promise<unknown>;
  onLine?: boolean;
  requestFullscreen?: unknown;
  fullscreenEnabled?: boolean;
};

/** The tablet the button is pressed on. */
function browser(b: Browser) {
  vi.stubGlobal('navigator', {
    ...(b.request ? { wakeLock: { request: b.request } } : {}),
    ...(b.onLine === undefined ? {} : { onLine: b.onLine }),
  });
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
    fullscreenEnabled: b.fullscreenEnabled,
    documentElement: { requestFullscreen: b.requestFullscreen },
  });
}

const screen = () => render(h.hooks, createElement(DisplaySelfCheck));
const runButton = (tree: ReactNode) => byName(tree, 'Run the checks', 'button');

const ICONS = new Map<unknown, string>([
  [CheckCircle2, 'pass'], [AlertTriangle, 'warn'], [XCircle, 'fail'], [CircleDashed, 'idle'], [Loader2, 'running'],
]);

/** Each row as a person reads it: the check's name, its outcome mark, its one line. */
function rows(tree: ReactNode) {
  const status = nodes(tree).filter((node) => node.props.role === 'status');
  expect(status).toHaveLength(1);
  expect(status[0].props['aria-live']).toBe('polite');
  const lists = nodes(status[0]).filter((node) => node.type === 'ul');
  expect(lists).toHaveLength(1);
  const items = nodes(lists[0]).filter((node) => node.type === 'li');
  expect(items).toHaveLength(4);
  return items.map((item) => {
    const spans = nodes(item).filter((node) => node.type === 'span');
    const icons = nodes(item).filter((node) => ICONS.has(node.type));
    expect(icons).toHaveLength(1);
    expect(icons[0].props['aria-hidden']).toBe(true);
    return {
      name: text(spans.find((node) => node.props.className === 'font-medium') as Node),
      detail: text(spans.find((node) => node.props.className === 'block text-muted') as Node),
      mark: ICONS.get(icons[0].type),
    };
  });
}

const NOT_TESTED = 'Not tested yet';
const untested = [
  { name: 'Full screen', detail: NOT_TESTED, mark: 'idle' },
  { name: 'Screen stays awake', detail: NOT_TESTED, mark: 'idle' },
  { name: 'Network', detail: NOT_TESTED, mark: 'idle' },
  { name: 'Recovery after a new version', detail: NOT_TESTED, mark: 'idle' },
];

beforeEach(() => {
  resetHookSlots(h.hooks);
  logged.mockReset().mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  logged.mockReset();
});

describe('the display self-check', () => {
  it('CONTROL-444827C28F86 before Run the checks is pressed the button is named and enabled, and every row reads Not tested yet', () => {
    const request = vi.fn(async () => ({ release: async () => {} }));
    browser({ request, onLine: true, requestFullscreen: () => {}, fullscreenEnabled: true });
    const tree = screen();

    expect(text(tree)).toContain('Test this display');
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const run = runButton(tree);
    expect(run).toBe(buttons[0]);
    expect(run.props.type).toBe('button');
    expect(run.props.disabled).toBeUndefined();
    expect(run.props['aria-disabled']).toBeUndefined();
    expect(nodes(run).filter((node) => node.type === PlayCircle)).toHaveLength(1);

    // Nothing is claimed, and nothing was asked of the browser, before the press.
    expect(rows(tree)).toEqual(untested);
    expect(request).not.toHaveBeenCalled();
  });

  it('CONTROL-444827C28F86 pressing Run the checks on a capable tablet asks for the screen lock, hands it back, and shows a pass on each of the four rows', async () => {
    const release = vi.fn(async () => {});
    const request = vi.fn(async () => ({ release }));
    browser({ request, onLine: true, requestFullscreen: () => {}, fullscreenEnabled: true });

    await click(runButton(screen()));

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');
    expect(release).toHaveBeenCalledTimes(1);
    const tree = screen();
    expect(rows(tree)).toEqual([
      { name: 'Full screen', detail: 'This browser can put the display full screen.', mark: 'pass' },
      { name: 'Screen stays awake', detail: 'The screen lock was granted, then handed straight back.', mark: 'pass' },
      { name: 'Network', detail: 'The browser reports this device is online. That is not proof Bubaly is reachable.', mark: 'pass' },
      { name: 'Recovery after a new version', detail: 'The recovery rules for a new version are loaded and answering.', mark: 'pass' },
    ]);
    // The run is over: the button can be pressed again.
    expect(runButton(tree).props['aria-disabled']).toBeUndefined();
    expect(logged).not.toHaveBeenCalled();
  });

  it('CONTROL-444827C28F86 pressing Run the checks on a tablet that falls short shows each shortfall on its own row, never a pass', async () => {
    const request = vi.fn(async () => { throw new Error('NotAllowedError'); });
    browser({ request, onLine: false, requestFullscreen: () => {}, fullscreenEnabled: false });

    await click(runButton(screen()));

    expect(request).toHaveBeenCalledWith('screen');
    expect(rows(screen())).toEqual([
      { name: 'Full screen', detail: 'The browser has full screen switched off here.', mark: 'warn' },
      { name: 'Screen stays awake', detail: "The browser declined the screen lock. Set the tablet's auto-lock to Never.", mark: 'warn' },
      { name: 'Network', detail: 'The browser reports this device is offline.', mark: 'fail' },
      { name: 'Recovery after a new version', detail: 'The recovery rules for a new version are loaded and answering.', mark: 'pass' },
    ]);
  });

  it('CONTROL-444827C28F86 pressing Run the checks on a browser with no full-screen, no screen lock and no network state says so on each row', async () => {
    browser({});

    await click(runButton(screen()));

    expect(rows(screen())).toEqual([
      { name: 'Full screen', detail: 'This browser has no full-screen feature.', mark: 'fail' },
      { name: 'Screen stays awake', detail: 'This browser has no screen lock at all.', mark: 'fail' },
      { name: 'Network', detail: 'This browser did not report a network state.', mark: 'idle' },
      { name: 'Recovery after a new version', detail: 'The recovery rules for a new version are loaded and answering.', mark: 'pass' },
    ]);
  });

  it('CONTROL-444827C28F86 a check that throws is shown as could not run, and the checks after it still report', async () => {
    browser({ request: async () => ({ release: async () => {} }), onLine: true });
    // A document whose documentElement cannot even be read.
    vi.stubGlobal('document', {
      get documentElement(): never { throw new Error('hostile document'); },
    });

    await click(runButton(screen()));

    const after = rows(screen());
    expect(after[0]).toEqual({ name: 'Full screen', detail: 'This check could not run.', mark: 'idle' });
    expect(after[1]).toEqual({ name: 'Screen stays awake', detail: 'The screen lock was granted, then handed straight back.', mark: 'pass' });
    expect(after[2].mark).toBe('pass');
    expect(after[3].mark).toBe('pass');
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0][0])).toContain('self-check "fullscreen" failed to run');
  });

  it('CONTROL-444827C28F86 while the checks run the button is aria-disabled with a spinner, finished rows show their answer, the row in progress spins, and a second press does not start a second run', async () => {
    let grant: (sentinel: { release: () => Promise<void> }) => void = () => {};
    const release = vi.fn(async () => {});
    const request = vi.fn(() => new Promise<{ release: () => Promise<void> }>((resolve) => { grant = resolve; }));
    browser({ request, onLine: true, requestFullscreen: () => {}, fullscreenEnabled: true });

    await click(runButton(screen()));

    // The browser has not answered the screen-lock request yet.
    const during = screen();
    const busy = runButton(during);
    expect(busy.props['aria-disabled']).toBe(true);
    // Not natively disabled: the focus that pressed it must stay on it.
    expect(busy.props.disabled).toBeUndefined();
    expect(nodes(busy).filter((node) => node.type === Loader2)).toHaveLength(1);
    expect(nodes(busy).filter((node) => node.type === PlayCircle)).toHaveLength(0);
    expect(rows(during)).toEqual([
      { name: 'Full screen', detail: 'This browser can put the display full screen.', mark: 'pass' },
      { name: 'Screen stays awake', detail: NOT_TESTED, mark: 'running' },
      { name: 'Network', detail: NOT_TESTED, mark: 'idle' },
      { name: 'Recovery after a new version', detail: NOT_TESTED, mark: 'idle' },
    ]);

    // A held Enter: the second press is refused, and wipes nothing already shown.
    await click(busy);
    expect(request).toHaveBeenCalledTimes(1);
    expect(rows(screen())[0].mark).toBe('pass');

    grant({ release });
    await settle();
    await settle();

    const done = screen();
    expect(release).toHaveBeenCalledTimes(1);
    expect(rows(done).map((row) => row.mark)).toEqual(['pass', 'pass', 'pass', 'pass']);
    expect(runButton(done).props['aria-disabled']).toBeUndefined();
    expect(nodes(runButton(done)).filter((node) => node.type === PlayCircle)).toHaveLength(1);
  });

  it('CONTROL-444827C28F86 pressing Run the checks again measures afresh and replaces the earlier answers', async () => {
    const request = vi.fn(async () => ({ release: async () => {} }));
    browser({ request, onLine: true, requestFullscreen: () => {}, fullscreenEnabled: true });
    await click(runButton(screen()));
    expect(rows(screen()).map((row) => row.mark)).toEqual(['pass', 'pass', 'pass', 'pass']);

    // The tablet drops off the network and the lock is now refused.
    const refused = vi.fn(async () => { throw new Error('NotAllowedError'); });
    browser({ request: refused, onLine: false, requestFullscreen: () => {}, fullscreenEnabled: true });
    await click(runButton(screen()));

    expect(request).toHaveBeenCalledTimes(1);
    expect(refused).toHaveBeenCalledTimes(1);
    expect(rows(screen())).toEqual([
      { name: 'Full screen', detail: 'This browser can put the display full screen.', mark: 'pass' },
      { name: 'Screen stays awake', detail: "The browser declined the screen lock. Set the tablet's auto-lock to Never.", mark: 'warn' },
      { name: 'Network', detail: 'The browser reports this device is offline.', mark: 'fail' },
      { name: 'Recovery after a new version', detail: 'The recovery rules for a new version are loaded and answering.', mark: 'pass' },
    ]);
  });
});
