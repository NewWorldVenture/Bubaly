// app/(app)/display/error.tsx — the Kitchen Display's error boundary, the
// screen an always-open kitchen tablet shows when the display throws. Nobody is
// at the keyboard, so it heals itself: it counts 15 seconds down, soft-resets
// the display twice (a true transient), then reloads the page (a bundle a
// deploy replaced); a stale-bundle error skips straight to the reload, and the
// network coming back recovers at once. It has ONE control, "Refresh now", for
// the person who is standing there: clear the failure count and reload.
//
// While the browser reports no network it does none of that. A reload then
// cannot load the display: the service worker answers it with the static
// offline page (public/sw.js, app/offline/page.tsx), which asks for a manual
// reload and never refreshes itself, so the kiosk would sit on "You're offline"
// long after the network returned. The screen says there is no connection,
// offers no Refresh now, and picks the policy up again when the network is back.
//
// The REAL DisplayError, rendered with tests/helpers/module-harness.tsx. Only
// the browser is replaced: the window (a bare EventTarget with a location),
// navigator.onLine, session storage, and the interval clock. The recovery
// policy (lib/display/recover.ts) and the catalogues are the real ones.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRawMessages } from '@/lib/i18n/messages';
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
/** What navigator.onLine answers: false is the browser being sure there is no network. */
let online: boolean;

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
  online = true;
  vi.stubGlobal('navigator', { get onLine() { return online; } });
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
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const refreshNow = (tree: ReactNode) => byName(tree, 'Refresh now', 'button');
const NO_CONNECTION = 'No connection. The display will refresh as soon as it is back.';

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

describe('the Kitchen Display error screen with no network', () => {
  it('does not reload a stale bundle onto the offline page: it says there is no connection, waits, and reloads when the network returns', () => {
    online = false;
    const paint = show(STALE);
    seconds(15);
    expect(reload).not.toHaveBeenCalled();
    const waiting = text(paint());
    expect(waiting).toContain(NO_CONNECTION);
    // No countdown to a refresh that is not going to happen.
    expect(waiting).not.toContain('Refreshing in');

    seconds(45);
    expect(reload).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();

    online = true;
    kiosk.dispatchEvent(new Event('online'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(countAtReload).toEqual(['0']);
    expect(reset).not.toHaveBeenCalled();
  });

  it('does not reload after two failed resets either, and does once the network is back', () => {
    stored.set(FAILS, '2');
    online = false;
    show(TRANSIENT);
    seconds(60);
    expect(reload).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
    expect(stored.get(FAILS)).toBe('2');

    online = true;
    kiosk.dispatchEvent(new Event('online'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(countAtReload).toEqual(['0']);
  });

  it('does not spend a soft reset it cannot use: the first one happens when the network returns', () => {
    online = false;
    show(TRANSIENT);
    seconds(30);
    expect(reset).not.toHaveBeenCalled();
    expect(stored.has(FAILS)).toBe(false);

    online = true;
    kiosk.dispatchEvent(new Event('online'));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(stored.get(FAILS)).toBe('1');
    expect(reload).not.toHaveBeenCalled();
  });

  it('picks the countdown up again when the network is back but the browser sent no online event', () => {
    online = false;
    const paint = show(TRANSIENT);
    seconds(20);
    expect(text(paint())).toContain(NO_CONNECTION);
    expect(reset).not.toHaveBeenCalled();

    online = true;
    seconds(1);
    const counting = text(paint());
    expect(counting).toMatch(/Refreshing in \d+s/);
    expect(counting).not.toContain(NO_CONNECTION);
    expect(buttons(paint())).toHaveLength(1);
    seconds(15);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(stored.get(FAILS)).toBe('1');
  });

  it('CONTROL-F3E414CEDAC8 Refresh now is not offered while there is no network, and is back, and reloads, when there is', async () => {
    online = false;
    const paint = show(TRANSIENT);
    const waiting = paint();
    expect(buttons(waiting)).toHaveLength(0);
    expect(text(waiting)).toContain(NO_CONNECTION);
    expect(text(waiting)).not.toContain('Refresh now');

    online = true;
    seconds(1);
    const back = paint();
    expect(buttons(back)).toHaveLength(1);
    expect(text(back)).not.toContain(NO_CONNECTION);
    await click(refreshNow(back));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(countAtReload).toEqual(['0']);
  });

  it('CONTROL-F3E414CEDAC8 a tap on Refresh now in the second before the screen noticed the network went does not reload: the screen says there is no connection', async () => {
    stored.set(FAILS, '1');
    const paint = show(TRANSIENT);
    const tree = paint();
    expect(text(tree)).toContain('Refreshing in 15s');
    const refresh = refreshNow(tree);

    online = false;
    await click(refresh);
    expect(reload).not.toHaveBeenCalled();
    // Nothing was reloaded, so the count it would have cleared is kept.
    expect(stored.get(FAILS)).toBe('1');
    const waiting = paint();
    expect(text(waiting)).toContain(NO_CONNECTION);
    expect(buttons(waiting)).toHaveLength(0);
  });
});

describe('the Kitchen Display error screen in the other six languages', () => {
  const raw = (locale: 'de-DE' | 'es-ES' | 'fr-FR' | 'it-IT' | 'nl-NL' | 'pt-PT', key: string) => getRawMessages(locale)[key];

  it('labels the build id as a version, not as a building site', () => {
    // "build" had been translated as construction: Aufbau, construcción,
    // construction, costruzione, opbouw, construção.
    expect({
      'de-DE': raw('de-DE', 'display.build'), 'es-ES': raw('es-ES', 'display.build'), 'fr-FR': raw('fr-FR', 'display.build'),
      'it-IT': raw('it-IT', 'display.build'), 'nl-NL': raw('nl-NL', 'display.build'), 'pt-PT': raw('pt-PT', 'display.build'),
    }).toEqual({
      'de-DE': '· Version', 'es-ES': '· versión', 'fr-FR': '· version',
      'it-IT': '· versione', 'nl-NL': '· versie', 'pt-PT': '· versão',
    });
  });

  it('says there is no connection in each of them, in its own words', () => {
    const key = 'display.noConnectionTheDisplayWill';
    const said = [raw('de-DE', key), raw('es-ES', key), raw('fr-FR', key), raw('it-IT', key), raw('nl-NL', key), raw('pt-PT', key)];
    expect(said.map((sentence) => typeof sentence)).toEqual(['string', 'string', 'string', 'string', 'string', 'string']);
    // Six sentences, none of them the English one and no two the same.
    expect(new Set([NO_CONNECTION, ...said]).size).toBe(7);
    expect(getRawMessages('en-US')[key]).toBe(NO_CONNECTION);
  });
});
