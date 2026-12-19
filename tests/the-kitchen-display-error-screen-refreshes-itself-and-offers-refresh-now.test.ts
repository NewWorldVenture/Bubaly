// app/(app)/display/error.tsx — the Kitchen Display's error boundary, the
// screen an always-open kitchen tablet shows when the display throws. Nobody is
// at the keyboard, so it heals itself: it counts 15 seconds down, soft-resets
// the display twice (a true transient), then reloads the page (a bundle a
// deploy replaced); a stale-bundle error skips straight to the reload, and the
// network coming back recovers at once. It has ONE control, "Refresh now", for
// the person who is standing there: clear the failure count and reload.
//
// The REAL DisplayError, rendered with tests/helpers/module-harness.tsx. Only
// the browser is replaced: the window (a bare EventTarget with a location),
// session storage, and the interval clock. The recovery policy
// (lib/display/recover.ts) and the en-US catalogue are the real ones.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const onScreen = vi.hoisted(() => ({ cleanups: [] as (() => void)[] }));

vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  // The harness runs an effect and drops what it returns. Keep the cleanups, so
  // a test can take the boundary off the screen the way React does.
  const useEffect: typeof react.useEffect = (run, deps) => react.useEffect(() => {
    const cleanup = run();
    if (typeof cleanup === 'function') onScreen.cleanups.push(cleanup);
  }, deps);
  return { ...react, useEffect };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

// The build id is read once, as the module loads: the first 7 of the commit.
vi.stubEnv('NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA', '0123456789abcdef');
const { default: DisplayError } = await import('@/app/(app)/display/error');

const FAILS = 'display.boundary.fails';
type Caught = Error & { digest?: string };
/** A server render that failed: Next hands the boundary a digest. */
const TRANSIENT: Caught = Object.assign(new Error('RangeError: Invalid time value'), { digest: 'digest-123' });
/** A chunk a deploy took away: no soft reset can load it. */
const STALE: Caught = new Error('ChunkLoadError: Loading chunk 42 failed.');

const logged = vi.spyOn(console, 'error');
const reload = vi.fn<() => void>();
const reset = vi.fn<() => void>();
let stored: Map<string, string>;
/** A browser that refuses session storage (blocked site data). */
let storageBlocked: boolean;
/** What the failure count read at the moment each reload left the page. */
let countAtReload: (string | undefined)[];
let kiosk: EventTarget;

beforeEach(() => {
  // Only the interval is faked: the harness's click waits on a real timeout.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  stored = new Map();
  storageBlocked = false;
  countAtReload = [];
  reload.mockReset().mockImplementation(() => { countAtReload.push(stored.get(FAILS)); });
  reset.mockReset();
  logged.mockReset().mockImplementation(() => {});
  kiosk = Object.assign(new EventTarget(), { location: { reload } });
  vi.stubGlobal('window', kiosk);
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => {
      if (storageBlocked) throw new Error('SecurityError: the operation is insecure');
      return stored.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (storageBlocked) throw new Error('SecurityError: the operation is insecure');
      stored.set(key, value);
    },
  });
  onScreen.cleanups.length = 0;
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  logged.mockReset();
});

/**
 * The boundary as Next puts it up each time the display throws: a NEW instance
 * (React does not reuse the error screen across a failed reset), its effects
 * run. Returns the repaint, which shows what its state has become.
 */
function show(error: Caught): () => ReactNode {
  resetHookSlots(h.hooks);
  const element = createElement(DisplayError, { error, reset });
  const paint = () => render(h.hooks, element);
  paint();
  return paint;
}

/** The boundary leaving the screen (the reset worked): its one cleanup runs. */
function leave(): void {
  const cleanups = onScreen.cleanups.splice(0);
  expect(cleanups).toHaveLength(1);
  cleanups[0]();
}

const seconds = (n: number) => { vi.advanceTimersByTime(n * 1000); };
const refreshNow = (tree: ReactNode) => byName(tree, 'Refresh now', 'button');

describe('the Kitchen Display error screen', () => {
  it('CONTROL-F3E414CEDAC8 the Refresh now button is the one control: it clears the failure count, then reloads the page, with no soft reset', async () => {
    stored.set(FAILS, '1');
    const tree = show(TRANSIENT)();
    expect(text(tree)).toContain('One moment…');

    const controls = nodes(tree).filter((node) => node.type === 'button' || node.type === 'a' || node.type === 'input');
    expect(controls).toHaveLength(1);
    const refresh = refreshNow(tree);
    expect(refresh).toBe(controls[0]);
    expect(refresh.props.disabled).toBeUndefined();
    expect(refresh.props['aria-label']).toBeUndefined();
    expect(text(refresh).trim()).toBe('Refresh now');

    expect(reload).not.toHaveBeenCalled();
    await click(refresh);
    expect(reload).toHaveBeenCalledTimes(1);
    // The count is cleared BEFORE the page goes: nothing runs after a reload.
    expect(countAtReload).toEqual(['0']);
    expect(stored.get(FAILS)).toBe('0');
    expect(reset).not.toHaveBeenCalled();
  });

  it('CONTROL-F3E414CEDAC8 Refresh now still reloads the page on a browser that refuses session storage', async () => {
    storageBlocked = true;
    const tree = show(TRANSIENT)();
    expect(text(tree)).toContain('Refreshing in 15s');
    await click(refreshNow(tree));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
    expect(stored.size).toBe(0);
  });

  it('says the display will refresh itself and counts the seconds down from 15', () => {
    const paint = show(TRANSIENT);
    const first = text(paint());
    expect(first).toContain('Bubaly Kitchen');
    expect(first).toContain('The display hit a brief hiccup. It will refresh itself — nothing to do, your data is safe.');
    expect(first).toContain('Refreshing in 15s');

    seconds(1);
    expect(text(paint())).toContain('Refreshing in 14s');
    seconds(13);
    expect(text(paint())).toContain('Refreshing in 1s');
    expect(text(paint())).not.toContain('Refreshing in 15s');
    // Counting is all it has done so far.
    expect(reset).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(stored.has(FAILS)).toBe(false);
  });

  it('at zero it soft-resets the display, remembers the failure, and starts the count again', () => {
    const paint = show(TRANSIENT);
    seconds(14);
    expect(reset).not.toHaveBeenCalled();
    seconds(1);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(stored.get(FAILS)).toBe('1');
    expect(reload).not.toHaveBeenCalled();
    expect(text(paint())).toContain('Refreshing in 15s');
  });

  it('after two soft resets that did not hold, the third countdown reloads the page and clears the count', () => {
    show(TRANSIENT);
    expect(logged).toHaveBeenLastCalledWith('[display] kiosk error (build 0123456, fail #1) — auto-recovering:', TRANSIENT);
    seconds(15);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(stored.get(FAILS)).toBe('1');
    leave();

    // The display threw again: a fresh boundary, which reads the count back.
    show(TRANSIENT);
    expect(logged).toHaveBeenLastCalledWith('[display] kiosk error (build 0123456, fail #2) — auto-recovering:', TRANSIENT);
    seconds(15);
    expect(reset).toHaveBeenCalledTimes(2);
    expect(stored.get(FAILS)).toBe('2');
    expect(reload).not.toHaveBeenCalled();
    leave();

    show(TRANSIENT);
    expect(logged).toHaveBeenLastCalledWith('[display] kiosk error (build 0123456, fail #3) — auto-recovering:', TRANSIENT);
    seconds(14);
    expect(reload).not.toHaveBeenCalled();
    seconds(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(countAtReload).toEqual(['0']);
    // The third time is a reload INSTEAD of a reset, not as well as one.
    expect(reset).toHaveBeenCalledTimes(2);
  });

  it('a stale bundle is never soft-reset: its first countdown ends in a reload', () => {
    show(STALE);
    expect(logged).toHaveBeenLastCalledWith('[display] kiosk error (build 0123456, fail #1, stale bundle) — auto-recovering:', STALE);
    seconds(14);
    expect(reload).not.toHaveBeenCalled();
    seconds(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(countAtReload).toEqual(['0']);
    expect(reset).not.toHaveBeenCalled();
  });

  it('recovers the moment the network comes back, without waiting out the count', () => {
    const paint = show(TRANSIENT);
    seconds(3);
    expect(text(paint())).toContain('Refreshing in 12s');
    expect(reset).not.toHaveBeenCalled();

    kiosk.dispatchEvent(new Event('online'));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(stored.get(FAILS)).toBe('1');
    expect(reload).not.toHaveBeenCalled();
  });

  it('stops counting and stops listening once the display is back', () => {
    show(TRANSIENT);
    seconds(5);
    leave();
    expect(vi.getTimerCount()).toBe(0);

    seconds(60);
    kiosk.dispatchEvent(new Event('online'));
    expect(reset).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(stored.has(FAILS)).toBe(false);
  });

  it('prints the error digest and the running build, so a photo of the screen is a bug report', () => {
    expect(text(show(TRANSIENT)())).toContain('digest digest-123 · build 0123456');
    leave();

    // No digest (a client-side throw): the message itself, cut at 160 characters.
    const long = new Error(`${'x'.repeat(160)}TAIL`);
    const shown = text(show(long)());
    expect(shown).toContain(`${'x'.repeat(160)} · build 0123456`);
    expect(shown).not.toContain('TAIL');
    expect(shown).not.toContain('digest');
  });
});
