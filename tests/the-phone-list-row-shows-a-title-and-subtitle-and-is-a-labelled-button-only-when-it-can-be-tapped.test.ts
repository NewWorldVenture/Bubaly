// The phone's ListRow primitive (mobile/src/components/ListRow.tsx), rendered for
// real with the real AppText and the real design tokens. Only the native
// primitives (react-native) and the theme hook are stood in for: web CI has no
// native dependencies.
//
// What this holds:
//   - A row with an onPress is one Pressable with the button role, named by its
//     title (or by an explicit accessibilityLabel), that calls onPress when
//     tapped and dims while held.
//   - A row without an onPress is not a button at all.
//   - The title and the subtitle are both on screen; a muted row is struck through.
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { font, layout, palette, spacing } from '@/design/tokens';

const requireMobile = createRequire(new URL('../mobile/package.json', import.meta.url));
const resolveNative = (name: string) => { try { return requireMobile.resolve(name); } catch { return name; } };
vi.doMock(resolveNative('react-native'), () => ({ Pressable: 'Pressable', View: 'View', Text: 'Text' }));
const colors = palette('dark');
vi.doMock('../mobile/src/theme/theme', () => ({ useTheme: () => ({ colors, spacing, layout, font }) }));

// Web CI has no native dependencies. Keep native UI imports dynamic so the web
// typecheck does not absorb the separate mobile TS project; mobile CI checks it.
const rowModule = '../mobile/src/components/ListRow';
const { ListRow } = await import(rowModule) as { ListRow: (props: Record<string, unknown>) => unknown };

type Node = { type: unknown; props: Record<string, unknown> };
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const node = value as Node;
  if (typeof node.type === 'function') return nodes((node.type as (props: Record<string, unknown>) => unknown)(node.props));
  return [node, ...nodes(node.props.children)];
}
const render = (props: Record<string, unknown>) => nodes(ListRow(props));
const pressables = (tree: Node[]) => tree.filter((n) => n.type === 'Pressable');
const texts = (tree: Node[]) => tree.filter((n) => n.type === 'Text');
const flatStyle = (style: unknown): Record<string, unknown> => Array.isArray(style) ? Object.assign({}, ...style.map(flatStyle)) : (style && typeof style === 'object' ? style as Record<string, unknown> : {});

describe('a tappable row', () => {
  it('is a button named by its title that runs onPress when tapped and dims while held', () => {
    const onPress = vi.fn();
    const tree = render({ title: 'Privacy', onPress });
    const buttons = pressables(tree);
    expect(buttons).toHaveLength(1);
    const button = buttons[0];
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('Privacy');
    expect(onPress).not.toHaveBeenCalled();
    (button.props.onPress as () => void)();
    expect(onPress).toHaveBeenCalledTimes(1);
    const style = button.props.style as (state: { pressed: boolean }) => { opacity: number };
    expect(style({ pressed: true }).opacity).toBe(0.7);
    expect(style({ pressed: false }).opacity).toBe(1);
    // The row it wraps keeps the touch-target height.
    expect(flatStyle(tree.find((n) => n.type === 'View')!.props.style).minHeight).toBe(layout.touchTarget);
  });

  it('uses an explicit accessibilityLabel as the button name when one is given', () => {
    const tree = render({ title: 'Milk', onPress: vi.fn(), accessibilityLabel: 'Check Milk' });
    expect(pressables(tree)[0].props.accessibilityLabel).toBe('Check Milk');
  });
});

describe('a row with nothing to do', () => {
  it('is not a button when it has no onPress', () => {
    const tree = render({ title: 'Signed in as dana@example.test', subtitle: 'Family A' });
    expect(pressables(tree)).toHaveLength(0);
    expect(tree.some((n) => n.props.accessibilityRole === 'button')).toBe(false);
  });
});

describe('what the row shows', () => {
  it('shows the title and the subtitle, leading and trailing content beside them', () => {
    const tree = render({ title: 'Notification preferences', subtitle: 'Push + email, per module', leading: { type: 'Icon', props: { name: 'bell' } }, trailing: { type: 'Pill', props: { label: '3' } } });
    expect(texts(tree).map((n) => n.props.children)).toEqual(['Notification preferences', 'Push + email, per module']);
    expect(tree.some((n) => n.type === 'Icon')).toBe(true);
    expect(tree.some((n) => n.type === 'Pill')).toBe(true);
  });

  it('strikes a muted row through in the muted colour', () => {
    const muted = flatStyle(texts(render({ title: 'Bread', muted: true }))[0].props.style);
    expect(muted.textDecorationLine).toBe('line-through');
    expect(muted.color).toBe(colors.muted);
    const plain = flatStyle(texts(render({ title: 'Bread' }))[0].props.style);
    expect(plain.textDecorationLine).toBeUndefined();
  });
});
