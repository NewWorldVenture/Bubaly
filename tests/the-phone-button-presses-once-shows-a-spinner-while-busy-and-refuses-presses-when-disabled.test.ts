// The phone app's shared Button (mobile/src/components/Button.tsx), rendered for
// real: the component and its real AppText child, fed the real design tokens.
// Only the native boundary is stood in for — react-native's host components
// become plain host strings, and `press` honours Pressable's own contract (a
// disabled Pressable does not call onPress), so what is asserted is what the
// Button hands to the native layer.
import { createRequire } from 'node:module';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createHookSlots } from './helpers/hook-slots';
import { expand, nodes, text, type Node } from './helpers/module-harness';
import { glassColors, layout, palette, radius, spacing, font, motion } from '../design/tokens';

const requireMobile = createRequire(new URL('../mobile/package.json', import.meta.url));
const resolveNative = (name: string) => { try { return requireMobile.resolve(name); } catch { return name; } };
vi.doMock(resolveNative('react-native'), () => ({ Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator', Text: 'Text' }));
const colors = palette('light');
const glass = glassColors('light');
vi.doMock('../mobile/src/theme/theme', () => ({
  useTheme: () => ({ mode: 'light', preference: 'light', colors, glass, radius, spacing, font, layout, motion, setPreference: () => {}, toggle: () => {} }),
}));

// Web CI has no native dependencies: keep the native module import dynamic so
// the web typecheck does not absorb the separate mobile TS project.
const buttonModule = '../mobile/src/components/Button';
const { Button } = await import(buttonModule) as { Button: (props: Record<string, unknown>) => ReactNode };

function renderButton(props: Record<string, unknown>): Node {
  const tree = expand(createElement(Button, props), createHookSlots());
  const pressables = nodes(tree).filter((node) => node.type === 'Pressable');
  expect(pressables).toHaveLength(1);
  return pressables[0];
}

/** Press as a finger would: Pressable calls onPress only when it is not disabled. */
function press(node: Node): void {
  if (node.props.disabled) return;
  const handler = node.props.onPress as ((event: unknown) => unknown) | undefined;
  if (!handler) throw new Error('that Pressable has no onPress');
  handler({ nativeEvent: {} });
}

type Style = Record<string, unknown>;
function styleOf(node: Node, pressed: boolean): Style {
  const style = (node.props.style as (state: { pressed: boolean }) => unknown[])({ pressed });
  return Object.assign({}, ...style.flat().filter(Boolean)) as Style;
}

describe('the phone Button', () => {
  it('presses once and reports itself to a screen reader as an enabled button named by its title', () => {
    const onPress = vi.fn();
    const button = renderButton({ title: 'Open the assistant', onPress });
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityState).toEqual({ disabled: false, busy: false });
    expect(button.props.disabled).toBe(false);
    expect(text(button)).toBe('Open the assistant');
    expect(nodes(button).some((node) => node.type === 'ActivityIndicator')).toBe(false);
    press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('refuses presses and says it is disabled when the screen disables it', () => {
    const onPress = vi.fn();
    const button = renderButton({ title: 'Add', onPress, disabled: true });
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: false });
    expect(styleOf(button, false).opacity).toBe(0.55);
    press(button);
    expect(onPress).not.toHaveBeenCalled();
    expect(text(button)).toBe('Add');
  });

  it('shows a spinner instead of its title, says it is busy and refuses a second press while loading', () => {
    const onPress = vi.fn();
    const button = renderButton({ title: 'Sign in', onPress, loading: true });
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: true });
    const spinner = nodes(button).find((node) => node.type === 'ActivityIndicator');
    expect(spinner?.props.color).toBe(colors.brandFg);
    expect(text(button)).toBe('');
    press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('dims while a finger is down and keeps a full touch target', () => {
    const button = renderButton({ title: 'Done', onPress: vi.fn() });
    expect(styleOf(button, false).opacity).toBe(1);
    expect(styleOf(button, true).opacity).toBe(0.85);
    expect(styleOf(button, false).minHeight).toBe(layout.touchTarget);
  });

  it('colours each variant from the theme and lets the caller add its own style last', () => {
    const danger = renderButton({ title: 'Sign out this device', variant: 'danger', onPress: vi.fn(), style: { paddingHorizontal: 3 } });
    const dangerStyle = styleOf(danger, false);
    expect(dangerStyle.borderColor).toBe(colors.danger);
    expect(dangerStyle.backgroundColor).toBe('transparent');
    expect(dangerStyle.paddingHorizontal).toBe(3);
    const label = nodes(danger).find((node) => node.type === 'Text');
    expect(label && Object.assign({}, ...(label.props.style as Style[]).flat().filter(Boolean)).color).toBe(colors.danger);

    const secondary = styleOf(renderButton({ title: 'Retry', variant: 'secondary', onPress: vi.fn() }), false);
    expect(secondary.backgroundColor).toBe(glass.background);
    expect(secondary.borderColor).toBe(glass.border);
    const primary = styleOf(renderButton({ title: 'Go', onPress: vi.fn() }), false);
    expect(primary.backgroundColor).toBe(colors.brand);
  });

  it('passes the caller\'s own accessible name through to the native button', () => {
    const onPress = vi.fn();
    const button = renderButton({ title: 'Done', onPress, accessibilityLabel: 'Mark Make bed done' });
    expect(button.props.accessibilityLabel).toBe('Mark Make bed done');
    press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
