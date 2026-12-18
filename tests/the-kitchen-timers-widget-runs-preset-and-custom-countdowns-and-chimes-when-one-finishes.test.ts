// components/display/kitchen-timers.tsx — the "timers" tile on the kitchen
// display (components/display/display-grid.tsx). One tap on a preset, or a
// number of minutes, starts a named countdown; a finished one chimes, says
// "Done!" and stays until it is dismissed. Everything is device-local: the
// list lives in localStorage under `display.timers`, keyed on absolute end
// times, so a reload of the kiosk keeps it.
//
// The real KitchenTimers, rendered with tests/helpers/module-harness.tsx. The
// module boundaries are the browser's: localStorage, Web Audio, the clock and
// the one-second interval, each replaced by a recorder the test drives.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { asked.push(request); return h.confirmAnswer; },
}));

const { KitchenTimers } = await import('@/components/display/kitchen-timers');

const START = Date.UTC(2026, 11, 18, 17, 0, 0);
const KEY = 'display.timers';

let store: Map<string, string>;
let ticks: (() => void)[];
let chimes: number;

type Saved = { id: string; label: string; emoji: string; endsAt: number; totalSeconds: number; done: boolean };
const saved = (): Saved[] => JSON.parse(store.get(KEY) ?? '[]') as Saved[];

class FakeAudioContext {
  currentTime = 0;
  destination = {};
  constructor() { chimes += 1; }
  createOscillator() { return { frequency: { value: 0 }, type: '', connect: (n: unknown) => n, start() {}, stop() {} }; }
  createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (n: unknown) => n }; }
  close() { return Promise.resolve(); }
}

const screen = () => render(h.hooks, createElement(KitchenTimers));
const buttons = (tree: ReturnType<typeof screen>) => nodes(tree).filter((n) => n.type === 'button');
const minutesField = (tree: ReturnType<typeof screen>): Node => {
  const field = byName(tree, 'Custom timer minutes', 'input');
  // A controlled field the handler reads from state, not from FormData: it
  // carries no `name`, so nothing but typing into it can set the minutes.
  expect(field.props.name).toBeUndefined();
  expect(field.props.inputMode).toBe('numeric');
  return field;
};
/** One second of the widget's own interval. */
const elapse = (ms: number) => {
  vi.setSystemTime(Date.now() + ms);
  expect(ticks.length).toBeGreaterThan(0);
  ticks[0]();
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  store = new Map();
  ticks = [];
  chimes = 0;
  asked.length = 0;
  h.confirmAnswer = true;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  vi.stubGlobal('window', { AudioContext: FakeAudioContext });
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void) => { ticks.push(fn); return 0; }) as unknown as typeof setInterval);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the kitchen timers widget', () => {
  it('CONTROL-0FFB431F45AF Start a timer, on an empty widget, opens the preset picker and the minutes form', async () => {
    let tree = screen();
    expect(has(tree, 'Start a timer')).toBe(true);
    expect(nodes(tree).some((n) => n.type === 'form')).toBe(false);
    const open = byName(tree, 'Start a timer', 'button');
    expect(buttons(tree)).toEqual([open]);

    await click(open);
    tree = screen();
    expect(has(tree, 'Start a timer')).toBe(false);
    expect(form(tree)).toBeTruthy();
    expect(allByName(tree, /Pasta/, 'button')).toHaveLength(1);
    expect(allByName(tree, /Homework/, 'button')).toHaveLength(1);
    // Opening the picker starts nothing.
    expect(store.has(KEY)).toBe(false);
  });

  it('CONTROL-8B0D5F4BF0FC a preset button starts that named countdown at its own length and saves it on this device', async () => {
    let tree = screen();
    await click(byName(tree, 'Start a timer', 'button'));
    tree = screen();
    const rice = byName(tree, /Rice/, 'button');
    expect(text(rice)).toBe('🍚Rice18:00');

    await click(rice);
    tree = screen();
    // Back on the list, with the rice counting down from 18 minutes.
    expect(nodes(tree).some((n) => n.type === 'form')).toBe(false);
    expect(has(tree, 'Rice')).toBe(true);
    expect(has(tree, '18:00')).toBe(true);
    expect(saved()).toEqual([expect.objectContaining({ label: 'Rice', emoji: '🍚', endsAt: START + 18 * 60_000, totalSeconds: 18 * 60, done: false })]);

    elapse(61_000);
    tree = screen();
    expect(has(tree, '16:59')).toBe(true);
    expect(has(tree, '18:00')).toBe(false);
  });

  it('CONTROL-1D5D83C299FF the minutes field keeps only digits and its value names the custom timer', async () => {
    let tree = screen();
    await click(byName(tree, 'Start a timer', 'button'));
    tree = screen();
    change(minutesField(tree), '4a2 ');
    tree = screen();
    expect(minutesField(tree).props.value).toBe('42');

    await submit(form(tree));
    tree = screen();
    expect(has(tree, '42 min')).toBe(true);
    expect(has(tree, '42:00')).toBe(true);
    expect(saved()).toEqual([expect.objectContaining({ label: '42 min', emoji: '⏱️', endsAt: START + 42 * 60_000, totalSeconds: 42 * 60 })]);
  });

  it('CONTROL-0C4287C37889 the minutes form starts a custom timer without navigating, and refuses zero or more than a day', async () => {
    let tree = screen();
    await click(byName(tree, 'Start a timer', 'button'));
    tree = screen();
    const prevented = vi.fn();
    const field = () => minutesField(screen());

    change(field(), '0');
    await (form(screen()).props.onSubmit as (e: unknown) => void)({ preventDefault: prevented });
    change(field(), '1441');
    await (form(screen()).props.onSubmit as (e: unknown) => void)({ preventDefault: prevented });
    expect(prevented).toHaveBeenCalledTimes(2);
    tree = screen();
    expect(form(tree)).toBeTruthy();
    expect(store.has(KEY)).toBe(false);

    change(field(), '1440');
    await (form(screen()).props.onSubmit as (e: unknown) => void)({ preventDefault: prevented });
    expect(prevented).toHaveBeenCalledTimes(3);
    tree = screen();
    expect(nodes(tree).some((n) => n.type === 'form')).toBe(false);
    expect(has(tree, '1,440 min')).toBe(true);
    expect(has(tree, '24:00:00')).toBe(true);
    expect(saved()).toHaveLength(1);
  });

  it('CONTROL-D6B92FFECCCC Start is the form submit, disabled until minutes are typed, and starts the timer', async () => {
    let tree = screen();
    await click(byName(tree, 'Start a timer', 'button'));
    tree = screen();
    let start = byName(tree, 'Start', 'button');
    expect(start.props.type).toBe('submit');
    expect(nodes(form(tree))).toContain(start);
    expect(start.props.disabled).toBe(true);

    change(minutesField(tree), '7');
    tree = screen();
    start = byName(tree, 'Start', 'button');
    expect(start.props.disabled).toBe(false);
    await submit(form(tree));
    tree = screen();
    expect(has(tree, '7 min')).toBe(true);
    expect(has(tree, '7:00')).toBe(true);

    // The field is cleared for the next one: Start is disabled again.
    await click(byName(tree, 'Add timer', 'button'));
    tree = screen();
    expect(minutesField(tree).props.value).toBe('');
    expect(byName(tree, 'Start', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-3D87DBC72E41 the close button leaves the picker without starting a timer', async () => {
    let tree = screen();
    await click(byName(tree, 'Start a timer', 'button'));
    tree = screen();
    change(minutesField(tree), '9');
    tree = screen();
    const close = byName(tree, 'Close', 'button');
    expect(close.props.type).toBe('button');
    expect(nodes(form(tree))).toContain(close);

    await click(close);
    tree = screen();
    expect(nodes(tree).some((n) => n.type === 'form')).toBe(false);
    expect(has(tree, 'Start a timer')).toBe(true);
    expect(has(tree, '9 min')).toBe(false);
    expect(store.has(KEY)).toBe(false);
  });

  it('CONTROL-84F4087BA812 a finished timer chimes once, shows Done!, and its Dismiss button removes it from the screen and the device', async () => {
    let tree = screen();
    await click(byName(tree, 'Start a timer', 'button'));
    tree = screen();
    await click(byName(tree, /Tea/, 'button'));
    tree = screen();
    expect(chimes).toBe(0);

    elapse(4 * 60_000);
    tree = screen();
    expect(has(tree, 'Done!')).toBe(true);
    expect(chimes).toBe(1);
    expect(saved()).toEqual([expect.objectContaining({ label: 'Tea', done: true })]);
    elapse(1_000);
    tree = screen();
    expect(chimes).toBe(1);

    const dismiss = byName(tree, 'Dismiss Tea timer', 'button');
    await click(dismiss);
    tree = screen();
    // A finished timer is acknowledged, not destroyed: it goes without a question.
    expect(asked).toEqual([]);
    expect(has(tree, 'Tea')).toBe(false);
    expect(has(tree, 'Start a timer')).toBe(true);
    expect(saved()).toEqual([]);
  });

  it('CONTROL-2A6102D89676 Add timer, beside running timers, opens the picker and the new timer joins the list', async () => {
    let tree = screen();
    await click(byName(tree, 'Start a timer', 'button'));
    tree = screen();
    await click(byName(tree, /Pasta/, 'button'));
    tree = screen();
    expect(has(tree, 'Start a timer')).toBe(false);

    const add = byName(tree, 'Add timer', 'button');
    await click(add);
    tree = screen();
    expect(form(tree)).toBeTruthy();
    await click(byName(tree, /Cookies/, 'button'));
    tree = screen();
    expect(has(tree, 'Pasta')).toBe(true);
    expect(has(tree, '10:00')).toBe(true);
    expect(has(tree, 'Cookies')).toBe(true);
    expect(has(tree, '11:00')).toBe(true);
    expect(saved().map((t) => t.label)).toEqual(['Pasta', 'Cookies']);
    expect(allByName(tree, /^Dismiss .* timer$/, 'button')).toHaveLength(2);
  });

  it('Dismiss on a RUNNING timer asks before it cancels the countdown, and a no keeps it running', async () => {
    let tree = screen();
    await click(byName(tree, 'Start a timer', 'button'));
    tree = screen();
    await click(byName(tree, /Homework/, 'button'));
    tree = screen();
    expect(has(tree, '25:00')).toBe(true);

    h.confirmAnswer = false;
    await click(byName(tree, 'Dismiss Homework timer', 'button'));
    tree = screen();
    expect(asked).toEqual([{ title: 'Remove “Homework”?', body: 'This can’t be undone.' }]);
    expect(has(tree, 'Homework')).toBe(true);
    expect(has(tree, '25:00')).toBe(true);
    expect(saved()).toEqual([expect.objectContaining({ label: 'Homework', done: false })]);

    h.confirmAnswer = true;
    await click(byName(tree, 'Dismiss Homework timer', 'button'));
    tree = screen();
    expect(asked).toHaveLength(2);
    expect(has(tree, 'Homework')).toBe(false);
    expect(has(tree, 'Start a timer')).toBe(true);
    expect(saved()).toEqual([]);
  });

  it('Start stays disabled for a number of minutes the form would refuse, so a tap never silently does nothing', async () => {
    let tree = screen();
    await click(byName(tree, 'Start a timer', 'button'));
    tree = screen();
    change(minutesField(tree), '0');
    tree = screen();
    expect(byName(tree, 'Start', 'button').props.disabled).toBe(true);
    change(minutesField(tree), '1441');
    tree = screen();
    expect(byName(tree, 'Start', 'button').props.disabled).toBe(true);
    change(minutesField(tree), '1440');
    tree = screen();
    expect(byName(tree, 'Start', 'button').props.disabled).toBe(false);
  });

  it('the running timers survive a reload of the display, read back from this device', async () => {
    let tree = screen();
    await click(byName(tree, 'Start a timer', 'button'));
    tree = screen();
    await click(byName(tree, /Pizza/, 'button'));
    vi.setSystemTime(START + 2 * 60_000);
    resetHookSlots(h.hooks);
    tree = screen();
    await settle();
    expect(has(tree, 'Pizza')).toBe(true);
    expect(has(tree, '10:00')).toBe(true);
  });
});
