// components/app/display-comfort.tsx — Settings → Display comfort. One row of
// four choices: Auto (follow the member's role) and the three densities. A
// choice is kept in this browser's localStorage and announced with the
// comfort-change event, which <RoleDensity/> (mounted app-wide) answers by
// stamping `data-density` on <html>; that stamp is what rescales the app.
//
// The REAL DisplayComfort, rendered beside the REAL RoleDensity with
// tests/helpers/module-harness.tsx, so each click is read back three ways:
// the pressed button, the stored value, and the density the page carries.
// Only module boundaries are replaced: app context (the member's role), the
// locale provider (the real en-US catalogue) and the browser globals the suite
// has no DOM for (window, document, localStorage).
import { createElement, Fragment, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberRole } from '@/lib/constants/roles';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const member = vi.hoisted(() => ({ role: 'parent' as string }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/app/app-context', () => ({ useApp: () => ({ ...h.app, role: member.role }) }));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { DisplayComfort } = await import('@/components/app/display-comfort');
const { RoleDensity, COMFORT_STORAGE_KEY, COMFORT_CHANGE_EVENT } = await import('@/components/app/role-density');

/** This browser's localStorage. `blocked` is a browser that refuses storage. */
const storage = {
  values: new Map<string, string>(),
  blocked: false,
  getItem(key: string) {
    if (this.blocked) throw new Error('SecurityError');
    return this.values.has(key) ? this.values.get(key)! : null;
  },
  setItem(key: string, value: string) {
    if (this.blocked) throw new Error('SecurityError');
    this.values.set(key, value);
  },
  removeItem(key: string) {
    if (this.blocked) throw new Error('SecurityError');
    this.values.delete(key);
  },
};
const page = { documentElement: { dataset: {} as Record<string, string | undefined> } };
let announced: string[] = [];

/** Settings as the app shows it: the density applier and the card. */
const settings = () => render(h.hooks, createElement(Fragment, null, createElement(RoleDensity), createElement(DisplayComfort)));
const as = (role: MemberRole) => { member.role = role; };

const choices = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const pressed = (tree: ReactNode) => choices(tree).filter((node) => node.props['aria-pressed'] === true).map(label);
const label = (button: Node) => text(nodes(button).find((node) => node.type === 'span' && String(node.props.className).includes('font-semibold')));
const ticks = (node: ReactNode) => nodes(node).filter((child) => child.type === Check).length;

const AUTO = /^Auto/;
const STANDARD = /^Standard/;
const COZY = /^Cozy/;
const RELAXED = /^Relaxed/;

beforeEach(() => {
  resetHookSlots(h.hooks);
  storage.values = new Map();
  storage.blocked = false;
  page.documentElement.dataset = {};
  announced = [];
  const win = new EventTarget();
  win.addEventListener(COMFORT_CHANGE_EVENT, (event) => { announced.push(event.type); });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', page);
  vi.stubGlobal('localStorage', storage);
  as('parent');
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('Settings → Display comfort', () => {
  it('offers Auto and the three densities as named toggle buttons, with Auto on until this device has a choice', () => {
    const tree = settings();
    expect(text(tree)).toContain('Display comfort');
    expect(choices(tree).map((button) => text(button))).toEqual([
      'AutoFollow your role — Standard for you.',
      'StandardThe default text size and spacing.',
      'CozyA little larger text and spacing.',
      'RelaxedThe biggest text and roomiest tap targets.',
    ]);
    // Every choice says whether it is on, and exactly one is.
    expect(choices(tree).map((button) => button.props['aria-pressed'])).toEqual([true, false, false, false]);
    expect(ticks(tree)).toBe(1);
    expect(ticks(byName(tree, AUTO, 'button'))).toBe(1);
    expect(page.documentElement.dataset.density).toBe('comfortable');
    expect(storage.values.size).toBe(0);
  });

  it('Auto names the density the member\'s own role gets', () => {
    as('child');
    expect(text(byName(settings(), AUTO, 'button'))).toBe('AutoFollow your role — Relaxed for you.');
    expect(page.documentElement.dataset.density).toBe('playful');

    resetHookSlots(h.hooks);
    as('teen');
    expect(text(byName(settings(), AUTO, 'button'))).toBe('AutoFollow your role — Cozy for you.');
  });

  it('CONTROL-FF52E27D6224 choosing Cozy keeps it on this device, rescales the app at once and moves the tick', async () => {
    const before = settings();
    expect(pressed(before)).toEqual(['Auto']);
    expect(page.documentElement.dataset.density).toBe('comfortable');

    await click(byName(before, COZY, 'button'));

    expect(storage.values.get(COMFORT_STORAGE_KEY)).toBe('cozy');
    expect(announced).toEqual([COMFORT_CHANGE_EVENT]);
    expect(page.documentElement.dataset.density).toBe('cozy');
    const after = settings();
    expect(pressed(after)).toEqual(['Cozy']);
    expect(ticks(after)).toBe(1);
    expect(ticks(byName(after, COZY, 'button'))).toBe(1);
    expect(ticks(byName(after, AUTO, 'button'))).toBe(0);
  });

  it.each([
    { name: STANDARD, shown: 'Standard', stored: 'comfortable' },
    { name: COZY, shown: 'Cozy', stored: 'cozy' },
    { name: RELAXED, shown: 'Relaxed', stored: 'playful' },
  ])('CONTROL-FF52E27D6224 a child who picks $shown gets $stored instead of the role default', async ({ name, shown, stored }) => {
    as('child');
    const before = settings();
    expect(page.documentElement.dataset.density).toBe('playful');

    // Leave the role default first, so picking it back is a real change too.
    await click(byName(before, stored === 'playful' ? COZY : RELAXED, 'button'));
    await click(byName(settings(), name, 'button'));

    expect(storage.values.get(COMFORT_STORAGE_KEY)).toBe(stored);
    expect(page.documentElement.dataset.density).toBe(stored);
    expect(pressed(settings())).toEqual([shown]);
    expect(announced).toHaveLength(2);
  });

  it('CONTROL-FF52E27D6224 choosing Auto forgets the device choice and returns to the role default', async () => {
    as('teen');
    await click(byName(settings(), RELAXED, 'button'));
    expect(storage.values.get(COMFORT_STORAGE_KEY)).toBe('playful');
    expect(page.documentElement.dataset.density).toBe('playful');
    expect(pressed(settings())).toEqual(['Relaxed']);

    await click(byName(settings(), AUTO, 'button'));

    expect(storage.values.has(COMFORT_STORAGE_KEY)).toBe(false);
    expect(page.documentElement.dataset.density).toBe('cozy');
    expect(pressed(settings())).toEqual(['Auto']);
    expect(announced).toHaveLength(2);
  });

  it('a choice made earlier on this device is the one shown on when Settings opens again', async () => {
    await click(byName(settings(), RELAXED, 'button'));
    // Leave Settings and come back: a fresh mount, the same browser.
    resetHookSlots(h.hooks);
    page.documentElement.dataset = {};
    const again = settings();
    expect(pressed(again)).toEqual(['Relaxed']);
    expect(page.documentElement.dataset.density).toBe('playful');
  });

  it('a stored value that is not a density is shown as Auto, which is what the app applies', () => {
    storage.values.set(COMFORT_STORAGE_KEY, 'enormous');
    const tree = settings();
    expect(pressed(tree)).toEqual(['Auto']);
    expect(page.documentElement.dataset.density).toBe('comfortable');
  });

  it('a choice the browser refuses to store is not shown as on, and the member is told nothing changed', async () => {
    as('parent');
    const before = settings();
    expect(nodes(before).filter((node) => node.props.role === 'alert')).toHaveLength(0);

    storage.blocked = true;
    await click(byName(before, COZY, 'button'));

    // Nothing was kept and the app was not rescaled, so the card must not
    // tick Cozy: what is on is still what the page is really using.
    expect(storage.values.has(COMFORT_STORAGE_KEY)).toBe(false);
    expect(page.documentElement.dataset.density).toBe('comfortable');
    const refused = settings();
    expect(pressed(refused)).toEqual(['Auto']);
    expect(ticks(byName(refused, COZY, 'button'))).toBe(0);
    const alerts = nodes(refused).filter((node) => node.props.role === 'alert');
    expect(alerts.map((node) => text(node))).toEqual([
      "This browser wouldn't save your choice, so nothing changed. Allow site data for Bubaly and try again.",
    ]);

    // Storage allowed again: the same tap now lands and the message goes.
    storage.blocked = false;
    await click(byName(refused, COZY, 'button'));
    const saved = settings();
    expect(storage.values.get(COMFORT_STORAGE_KEY)).toBe('cozy');
    expect(page.documentElement.dataset.density).toBe('cozy');
    expect(pressed(saved)).toEqual(['Cozy']);
    expect(nodes(saved).filter((node) => node.props.role === 'alert')).toHaveLength(0);
  });

  it('a choice made in another tab moves the tick here too, as it moves the density', () => {
    const before = settings();
    expect(pressed(before)).toEqual(['Auto']);

    // The other tab wrote; this tab hears the browser's storage event.
    storage.values.set(COMFORT_STORAGE_KEY, 'playful');
    window.dispatchEvent(new Event('storage'));

    expect(page.documentElement.dataset.density).toBe('playful');
    expect(pressed(settings())).toEqual(['Relaxed']);

    storage.values.delete(COMFORT_STORAGE_KEY);
    window.dispatchEvent(new Event('storage'));
    expect(page.documentElement.dataset.density).toBe('comfortable');
    expect(pressed(settings())).toEqual(['Auto']);
  });
});
