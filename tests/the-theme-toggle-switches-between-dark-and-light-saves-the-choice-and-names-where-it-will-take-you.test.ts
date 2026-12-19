// components/theme/theme-toggle.tsx — the round sun/moon button on the sign-in
// pages (app/(auth)/layout.tsx), onboarding (app/onboarding/layout.tsx), the
// admin console and the marketing header. One tap flips the site between dark
// and light, saves the choice in this browser and applies it to <html>. It
// writes nothing to the server, so there is no role or plan to refuse.
//
// The real ThemeToggle with its real useTheme and theme-core, rendered with
// tests/helpers/module-harness.tsx. The only things mocked are the browser
// globals the node test environment lacks (window.matchMedia, localStorage,
// document.documentElement).
import { createElement } from 'react';
import { Moon, Sun } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { ThemeToggle } = await import('@/components/theme/theme-toggle');

// ── the browser, as far as the toggle reaches into it ────────────────────────

type Listener = () => void;
const LIGHT = '(prefers-color-scheme: light)';
let os: { light: boolean; listeners: Listener[]; asked: string[] };
let storage: Map<string, string>;
let rootClasses: Set<string>;
let rootStyle: Record<string, string>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  os = { light: false, listeners: [], asked: [] };
  storage = new Map();
  // What the pre-paint script leaves behind for a first-time visitor.
  rootClasses = new Set(['dark']);
  rootStyle = {};
  vi.stubGlobal('window', {
    matchMedia: (query: string) => {
      os.asked.push(query);
      return {
        get matches() { return os.light; },
        addEventListener: (_: string, fn: Listener) => { os.listeners.push(fn); },
        removeEventListener: (_: string, fn: Listener) => { os.listeners = os.listeners.filter((l) => l !== fn); },
      };
    },
  });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); },
  });
  vi.stubGlobal('document', {
    documentElement: {
      classList: { add: (c: string) => rootClasses.add(c), remove: (...cs: string[]) => cs.forEach((c) => rootClasses.delete(c)) },
      style: rootStyle,
    },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const screen = (className?: string) => render(h.hooks, createElement(ThemeToggle, { className }));
const icons = (tree: ReturnType<typeof screen>) =>
  nodes(tree).map((n) => n.type as unknown).filter((type) => type === Moon || type === Sun);

describe('the theme toggle', () => {
  it('CONTROL-0586505756C3 the button flips the site from dark to light and back, saves each choice, applies it to the page and renames itself', async () => {
    let tree = screen();
    // A first-time visitor: nothing saved, the product default is dark.
    const buttons = nodes(tree).filter((n) => n.type === 'button');
    expect(buttons).toHaveLength(1);
    let toggle = byName(tree, 'Switch to light mode', 'button');
    expect(toggle).toBe(buttons[0]);
    expect(toggle.props.type).toBe('button');
    expect(toggle.props.disabled).toBeUndefined();
    expect(String(toggle.props.className)).toContain('focus-ring');
    expect(icons(tree)).toEqual([Moon]);
    expect(storage.size).toBe(0);

    await click(toggle);
    expect(storage.get('bubaly-theme')).toBe('light');
    expect([...rootClasses]).toEqual(['light']);
    expect(rootStyle.colorScheme).toBe('light');
    tree = screen();
    expect(allByName(tree, 'Switch to light mode')).toHaveLength(0);
    toggle = byName(tree, 'Switch to dark mode', 'button');
    expect(icons(tree)).toEqual([Sun]);

    await click(toggle);
    expect(storage.get('bubaly-theme')).toBe('dark');
    expect([...rootClasses]).toEqual(['dark']);
    expect(rootStyle.colorScheme).toBe('dark');
    tree = screen();
    expect(allByName(tree, 'Switch to dark mode')).toHaveLength(0);
    expect(byName(tree, 'Switch to light mode', 'button')).toBeTruthy();
    expect(icons(tree)).toEqual([Moon]);
  });

  it('a visitor who saved light comes back to a button that offers dark, and one tap takes them there', async () => {
    storage.set('bubaly-theme', 'light');
    rootClasses = new Set(['light']);
    const tree = screen();
    expect(allByName(tree, 'Switch to light mode')).toHaveLength(0);
    expect(icons(tree)).toEqual([Sun]);

    await click(byName(tree, 'Switch to dark mode', 'button'));
    expect(storage.get('bubaly-theme')).toBe('dark');
    expect([...rootClasses]).toEqual(['dark']);
    expect(byName(screen(), 'Switch to light mode', 'button')).toBeTruthy();
  });

  it('a visitor following a light operating system sees the offer of dark, and tapping pins dark instead of following', async () => {
    storage.set('bubaly-theme', 'system');
    rootClasses = new Set(['light']);
    os.light = true;
    const tree = screen();
    expect(os.asked).toContain(LIGHT);
    expect(icons(tree)).toEqual([Sun]);
    // While following the system the hook listens for the OS changing.
    expect(os.listeners).toHaveLength(1);

    await click(byName(tree, 'Switch to dark mode', 'button'));
    expect(storage.get('bubaly-theme')).toBe('dark');
    expect([...rootClasses]).toEqual(['dark']);
    expect(rootStyle.colorScheme).toBe('dark');
    expect(byName(screen(), 'Switch to light mode', 'button')).toBeTruthy();
  });

  it('a visitor following a dark operating system sees the offer of light', async () => {
    storage.set('bubaly-theme', 'system');
    const tree = screen();
    expect(icons(tree)).toEqual([Moon]);
    await click(byName(tree, 'Switch to light mode', 'button'));
    expect(storage.get('bubaly-theme')).toBe('light');
    expect([...rootClasses]).toEqual(['light']);
  });

  it('a saved value that is not a theme is ignored and the button starts from dark', () => {
    storage.set('bubaly-theme', 'sepia');
    const tree = screen();
    expect(byName(tree, 'Switch to light mode', 'button')).toBeTruthy();
    expect(icons(tree)).toEqual([Moon]);
  });

  it('a caller can restyle the button without losing its own look or its name', () => {
    const toggle = byName(screen('h-8 w-8 coarse:min-h-11'), 'Switch to light mode', 'button');
    const classes = String(toggle.props.className);
    expect(classes).toContain('coarse:min-h-11');
    expect(classes).toContain('h-8');
    expect(classes).toContain('rounded-full');
    expect(classes).toContain('focus-ring');
  });

  it('a browser that blocks site storage still gets a working button: the page renders and a tap changes the theme for this visit', async () => {
    // Chrome with "block all cookies" throws a SecurityError on touching
    // localStorage at all; the pre-paint script already survives that.
    vi.unstubAllGlobals();
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
    vi.stubGlobal('document', {
      documentElement: {
        classList: { add: (c: string) => rootClasses.add(c), remove: (...cs: string[]) => cs.forEach((c) => rootClasses.delete(c)) },
        style: rootStyle,
      },
    });
    let touched = 0;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { touched += 1; throw new DOMException('The operation is insecure.', 'SecurityError'); },
    });
    try {
      let tree = screen();
      expect(touched).toBeGreaterThan(0);
      expect(icons(tree)).toEqual([Moon]);

      await click(byName(tree, 'Switch to light mode', 'button'));
      expect([...rootClasses]).toEqual(['light']);
      expect(rootStyle.colorScheme).toBe('light');
      tree = screen();
      expect(icons(tree)).toEqual([Sun]);

      await click(byName(tree, 'Switch to dark mode', 'button'));
      expect([...rootClasses]).toEqual(['dark']);
      expect(byName(screen(), 'Switch to light mode', 'button')).toBeTruthy();
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it('a browser whose storage is full still switches the theme on a tap', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); },
    });
    await click(byName(screen(), 'Switch to light mode', 'button'));
    expect([...rootClasses]).toEqual(['light']);
    expect(rootStyle.colorScheme).toBe('light');
    expect(byName(screen(), 'Switch to dark mode', 'button')).toBeTruthy();
  });
});
