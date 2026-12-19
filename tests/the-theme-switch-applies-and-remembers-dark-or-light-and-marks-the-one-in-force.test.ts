// components/app/theme-switch.tsx — the Dark / Light segmented control in the
// sidebar account card and the avatar menu. Each button applies its theme to
// <html>, remembers it in localStorage under THEME_KEY, and is marked
// aria-pressed while it is the theme in force (a stored "system" resolves to the
// OS preference).
//
// The REAL ThemeSwitch and the REAL useTheme hook, rendered with
// tests/helpers/module-harness.tsx. Only boundaries are replaced: the locale
// provider and the browser (document root, localStorage, the OS colour query).
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { THEME_KEY } from '@/components/theme/theme-core';
import { byName, click, nodes, render, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

const env = vi.hoisted(() => {
  const rootClasses = new Set<string>();
  const values = new Map<string, string>();
  const local = {
    values,
    getItem: (key: string) => (values.has(key) ? values.get(key)! : null),
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  const os = { prefersLight: false };
  const events = { target: new EventTarget() };
  const style: Record<string, string> = {};
  vi.stubGlobal('document', {
    documentElement: {
      classList: {
        add: (...names: string[]) => { for (const name of names) rootClasses.add(name); },
        remove: (...names: string[]) => { for (const name of names) rootClasses.delete(name); },
      },
      style,
    },
  });
  vi.stubGlobal('window', {
    matchMedia: (query: string) => ({
      matches: query === '(prefers-color-scheme: light)' && os.prefersLight,
      addEventListener() {},
      removeEventListener() {},
    }),
    localStorage: local,
    addEventListener: (type: string, listener: EventListener) => events.target.addEventListener(type, listener),
    removeEventListener: (type: string, listener: EventListener) => events.target.removeEventListener(type, listener),
    dispatchEvent: (event: Event) => events.target.dispatchEvent(event),
  });
  vi.stubGlobal('localStorage', local);
  return { rootClasses, local, os, events, style };
});

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { ThemeSwitch } = await import('@/components/app/theme-switch');

const t = (key: string) => translate(SOURCE_MESSAGES, key);
const DARK = t('themeSwitch.dark');
const LIGHT = t('themeSwitch.light');

const screen = (): ReactNode => render(h.hooks, createElement(ThemeSwitch));
const buttons = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.type === 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  env.local.values.clear();
  env.rootClasses.clear();
  env.os.prefersLight = false;
  env.events.target = new EventTarget();
});

describe('the theme switch', () => {
  it('shows exactly two named, non-submitting buttons, Dark then Light, with Dark in force by default', () => {
    expect(DARK).toBe('Dark');
    expect(LIGHT).toBe('Light');
    const tree = screen();
    const all = buttons(tree);
    expect(all).toHaveLength(2);
    expect(byName(tree, DARK, 'button')).toBe(all[0]);
    expect(byName(tree, LIGHT, 'button')).toBe(all[1]);
    for (const button of all) expect(button.props.type).toBe('button');
    expect(all[0].props['aria-pressed']).toBe(true);
    expect(all[1].props['aria-pressed']).toBe(false);
    expect(String(all[0].props.className)).toContain('font-semibold');
    expect(String(all[1].props.className)).not.toContain('font-semibold');
  });

  it('CONTROL-4D55F619213D the Light button applies light to the page, remembers it, and becomes the pressed one', async () => {
    const tree = screen();
    const light = byName(tree, LIGHT, 'button');
    expect(light.props.type).toBe('button');
    expect(light.props['aria-pressed']).toBe(false);

    await click(light);
    expect(env.local.values.get(THEME_KEY)).toBe('light');
    expect([...env.rootClasses]).toEqual(['light']);
    expect(env.style.colorScheme).toBe('light');

    const after = screen();
    expect(byName(after, LIGHT, 'button').props['aria-pressed']).toBe(true);
    expect(byName(after, DARK, 'button').props['aria-pressed']).toBe(false);
    expect(String(byName(after, LIGHT, 'button').props.className)).toContain('font-semibold');
  });

  it('CONTROL-3D8B432E2B9B the Dark button applies dark to the page, remembers it over a stored Light, and becomes the pressed one', async () => {
    env.local.values.set(THEME_KEY, 'light');
    const tree = screen();
    // The stored choice is what the switch shows on mount.
    expect(byName(tree, LIGHT, 'button').props['aria-pressed']).toBe(true);
    const dark = byName(tree, DARK, 'button');
    expect(dark.props.type).toBe('button');
    expect(dark.props['aria-pressed']).toBe(false);

    await click(dark);
    expect(env.local.values.get(THEME_KEY)).toBe('dark');
    expect([...env.rootClasses]).toEqual(['dark']);
    expect(env.style.colorScheme).toBe('dark');

    const after = screen();
    expect(byName(after, DARK, 'button').props['aria-pressed']).toBe(true);
    expect(byName(after, LIGHT, 'button').props['aria-pressed']).toBe(false);
  });

  it('marks the button matching the OS preference when the stored choice is system', () => {
    env.local.values.set(THEME_KEY, 'system');
    env.os.prefersLight = true;
    const onLightOs = screen();
    expect(byName(onLightOs, LIGHT, 'button').props['aria-pressed']).toBe(true);
    expect(byName(onLightOs, DARK, 'button').props['aria-pressed']).toBe(false);

    resetHookSlots(h.hooks);
    env.os.prefersLight = false;
    const onDarkOs = screen();
    expect(byName(onDarkOs, DARK, 'button').props['aria-pressed']).toBe(true);
    expect(byName(onDarkOs, LIGHT, 'button').props['aria-pressed']).toBe(false);
  });

  it('a choice made in one switch (the avatar menu) also moves the pressed mark in the other one on screen (the sidebar card)', async () => {
    // Desktop shows both at once: the sidebar account card and the avatar menu.
    const both = () => render(h.hooks, createElement('div', null,
      createElement(ThemeSwitch, { key: 'sidebar' }),
      createElement(ThemeSwitch, { key: 'menu' })));
    const pressed = (tree: ReactNode) => buttons(tree).map((button) => button.props['aria-pressed']);

    const tree = both();
    expect(buttons(tree)).toHaveLength(4);
    expect(pressed(tree)).toEqual([true, false, true, false]);

    // Light, from the menu's switch.
    await click(buttons(tree)[3]);
    expect([...env.rootClasses]).toEqual(['light']);
    expect(pressed(both())).toEqual([false, true, false, true]);

    // Dark, from the sidebar's switch.
    await click(buttons(both())[0]);
    expect([...env.rootClasses]).toEqual(['dark']);
    expect(pressed(both())).toEqual([true, false, true, false]);
  });
});
