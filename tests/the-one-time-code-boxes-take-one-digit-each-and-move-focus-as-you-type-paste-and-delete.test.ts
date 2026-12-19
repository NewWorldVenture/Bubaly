// components/ui/otp-input.tsx — the segmented one-time-code field that phone
// sign-in, the step-up form and the security panel's MFA enrolment and removal
// all render. One box per digit; the parent owns the digit string. Its one
// control (the repeated digit box) handles typing, autofill, paste, Backspace
// and the arrow keys, and calls onComplete when the last digit lands.
//
// The real OtpInput, rendered with tests/helpers/module-harness.tsx and driven
// by a controlled parent: every onChange re-renders with the new value, as the
// parents' useState does. There is no DOM, so each box's ref is handed a small
// element that records focus() and select().
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, change, nodes, render, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { OtpInput } = await import('@/components/ui/otp-input');

type Box = { index: number; focus: () => void; select: () => void };

function field(initial: string, extra: { disabled?: boolean; autoFocus?: boolean; ariaLabel?: string; length?: number } = {}) {
  const state = { value: initial, changes: [] as string[], completed: [] as string[], focused: -1, selected: [] as number[] };
  const elements: Box[] = Array.from({ length: extra.length ?? 6 }, (_, index) => ({
    index,
    focus: () => { state.focused = index; },
    select: () => { state.selected.push(index); },
  }));
  let tree = render(h.hooks, createElement('div'));
  const paint = () => {
    tree = render(h.hooks, createElement(OtpInput, {
      value: state.value,
      onChange: (next: string) => { state.changes.push(next); state.value = next; },
      onComplete: (code: string) => { state.completed.push(code); },
      ...extra,
    }));
    // React hands each box its element after every commit.
    boxes().forEach((box, i) => (box.props.ref as (el: unknown) => void)(elements[i]));
    return tree;
  };
  const boxes = (): Node[] => nodes(tree).filter((node) => node.type === 'input');
  const box = (n: number) => byName(tree, `Digit ${n}`, 'input');
  const shown = () => boxes().map((b) => String(b.props.value)).join('|');
  const type = (n: number, raw: string) => { change(box(n), raw); paint(); };
  const key = (n: number, name: string) => {
    const event = { key: name, prevented: false, preventDefault() { event.prevented = true; } };
    (box(n).props.onKeyDown as (e: unknown) => void)(event);
    paint();
    return event;
  };
  const paste = (n: number, clip: string) => {
    const event = { prevented: false, preventDefault() { event.prevented = true; }, clipboardData: { getData: (kind: string) => (kind === 'text' ? clip : '') } };
    (box(n).props.onPaste as (e: unknown) => void)(event);
    paint();
    return event;
  };
  paint();
  return { state, boxes, box, shown, type, key, paste, tree: () => tree };
}

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the one-time-code boxes', () => {
  it('CONTROL-8B4C0C14B72F renders six named, numeric, one-character digit boxes inside a named group', () => {
    const f = field('');
    const group = nodes(f.tree()).find((node) => node.props.role === 'group')!;
    expect(group.props['aria-label']).toBe('Verification code');
    expect(f.boxes()).toHaveLength(6);
    expect(allByName(f.tree(), /^Digit \d$/, 'input').map((b) => b.props['aria-label']))
      .toEqual(['Digit 1', 'Digit 2', 'Digit 3', 'Digit 4', 'Digit 5', 'Digit 6']);
    for (const b of f.boxes()) {
      expect(b.props.inputMode).toBe('numeric');
      expect(b.props.maxLength).toBe(1);
      expect(b.props.disabled).toBe(false);
      expect(b.props.autoFocus).toBe(false);
      expect(b.props.value).toBe('');
    }
    // Only the first box offers the SMS code to the platform autofill.
    expect(f.boxes().map((b) => b.props.autoComplete)).toEqual(['one-time-code', 'off', 'off', 'off', 'off', 'off']);
  });

  it('CONTROL-8B4C0C14B72F takes the parent\'s group name and focuses only the first box when asked', () => {
    const f = field('', { ariaLabel: 'Authenticator code', autoFocus: true });
    const group = nodes(f.tree()).find((node) => node.props.role === 'group')!;
    expect(group.props['aria-label']).toBe('Authenticator code');
    expect(f.boxes().map((b) => b.props.autoFocus)).toEqual([true, false, false, false, false, false]);
  });

  it('CONTROL-8B4C0C14B72F typing a digit shows it in that box, publishes it and moves focus to the next box', () => {
    const f = field('');
    expect(String(f.box(1).props.className)).toContain('border-border');
    f.type(1, '4');
    expect(f.state.changes).toEqual(['4']);
    expect(f.shown()).toBe('4|||||');
    expect(String(f.box(1).props.className)).toContain('border-brand');
    expect(f.state.focused).toBe(1);
    f.type(2, '7');
    expect(f.state.value).toBe('47');
    expect(f.shown()).toBe('4|7||||');
    expect(f.state.focused).toBe(2);
    expect(f.state.completed).toEqual([]);
  });

  it('CONTROL-8B4C0C14B72F typing over a filled box replaces that digit', () => {
    const f = field('123456');
    f.type(3, '9');
    expect(f.state.value).toBe('129456');
    expect(f.shown()).toBe('1|2|9|4|5|6');
    expect(f.state.focused).toBe(3);
  });

  it('CONTROL-8B4C0C14B72F a digit typed into a box past the first empty one lands in the first empty box and focus moves to the box after it', () => {
    const f = field('12');
    f.type(5, '7');
    expect(f.state.value).toBe('127');
    expect(f.shown()).toBe('1|2|7|||');
    // Focus follows the digit to box 4, not to box 6 past two empty boxes.
    expect(f.state.focused).toBe(3);
    f.type(4, '0');
    expect(f.shown()).toBe('1|2|7|0||');
    expect(f.state.focused).toBe(4);
  });

  it('CONTROL-8B4C0C14B72F the sixth digit completes the code once and keeps focus on the last box', () => {
    const f = field('80531');
    f.type(6, '2');
    expect(f.state.value).toBe('805312');
    expect(f.state.completed).toEqual(['805312']);
    expect(f.shown()).toBe('8|0|5|3|1|2');
    expect(f.state.focused).toBe(-1);
  });

  it('CONTROL-8B4C0C14B72F a letter or symbol typed into a box is ignored', () => {
    const f = field('12');
    f.type(3, 'a');
    f.type(3, '-');
    expect(f.state.changes).toEqual([]);
    expect(f.shown()).toBe('1|2||||');
  });

  it('CONTROL-8B4C0C14B72F autofill dropping several digits into a box fills forward and completes', () => {
    const f = field('9');
    f.type(2, '4 1-772');
    expect(f.state.changes).toEqual(['941772']);
    expect(f.shown()).toBe('9|4|1|7|7|2');
    expect(f.state.completed).toEqual(['941772']);
    expect(f.state.focused).toBe(5);
  });

  it('CONTROL-8B4C0C14B72F pasting a whole code fills every box, completes, and focuses the last box', () => {
    const f = field('');
    const event = f.paste(1, ' 314-159 ');
    expect(event.prevented).toBe(true);
    expect(f.state.changes).toEqual(['314159']);
    expect(f.shown()).toBe('3|1|4|1|5|9');
    expect(f.state.completed).toEqual(['314159']);
    expect(f.state.focused).toBe(5);
  });

  it('CONTROL-8B4C0C14B72F pasting part of a code fills from the start and focuses the first empty box; pasting no digits changes nothing', () => {
    const f = field('');
    f.paste(4, '27');
    expect(f.shown()).toBe('2|7||||');
    expect(f.state.focused).toBe(2);
    expect(f.state.completed).toEqual([]);
    const nothing = f.paste(1, 'code');
    expect(nothing.prevented).toBe(true);
    expect(f.state.changes).toEqual(['27']);
    expect(f.shown()).toBe('2|7||||');
  });

  it('CONTROL-8B4C0C14B72F Backspace clears the focused digit, and in an empty box clears the previous one and moves back', () => {
    const f = field('583');
    const first = f.key(3, 'Backspace');
    expect(first.prevented).toBe(true);
    expect(f.state.value).toBe('58');
    expect(f.shown()).toBe('5|8||||');
    expect(f.state.focused).toBe(-1);
    f.key(3, 'Backspace');
    expect(f.state.value).toBe('5');
    expect(f.shown()).toBe('5|||||');
    expect(f.state.focused).toBe(1);
    expect(f.state.selected).toContain(1);
  });

  it('CONTROL-8B4C0C14B72F Backspace in the first, empty box does nothing', () => {
    const f = field('');
    f.key(1, 'Backspace');
    expect(f.state.changes).toEqual([]);
    expect(f.state.focused).toBe(-1);
  });

  it('CONTROL-8B4C0C14B72F the arrow keys move focus left and right without changing the code, and stop at the ends', () => {
    const f = field('2468');
    expect(f.key(3, 'ArrowLeft').prevented).toBe(true);
    expect(f.state.focused).toBe(1);
    expect(f.key(3, 'ArrowRight').prevented).toBe(true);
    expect(f.state.focused).toBe(3);
    f.key(1, 'ArrowLeft');
    expect(f.state.focused).toBe(0);
    f.key(6, 'ArrowRight');
    expect(f.state.focused).toBe(5);
    expect(f.state.changes).toEqual([]);
    // Other keys are left to the browser.
    expect(f.key(2, 'Tab').prevented).toBe(false);
  });

  it('CONTROL-8B4C0C14B72F focusing a box selects its digit so the next keystroke replaces it', () => {
    const f = field('12');
    const target = { select: vi.fn() };
    (f.box(2).props.onFocus as (e: unknown) => void)({ target });
    expect(target.select).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-8B4C0C14B72F disabled turns off every box while a code is being checked', () => {
    const f = field('123', { disabled: true });
    expect(f.boxes().map((b) => b.props.disabled)).toEqual([true, true, true, true, true, true]);
    expect(String(f.box(1).props.className)).toContain('disabled:opacity-50');
  });

  it('CONTROL-8B4C0C14B72F a shorter length draws that many boxes and completes at that length', () => {
    const f = field('12', { length: 4 });
    expect(f.boxes()).toHaveLength(4);
    f.paste(1, '987654');
    expect(f.state.value).toBe('9876');
    expect(f.state.completed).toEqual(['9876']);
    expect(f.state.focused).toBe(3);
  });
});
