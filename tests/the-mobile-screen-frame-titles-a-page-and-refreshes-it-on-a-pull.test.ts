// The phone's page frame (mobile/src/components/Screen.tsx), rendered for real.
//
// Every scrolling tab hands its content to <Screen>, and the Today tab hands it
// its pull-to-refresh as well: Screen owns the RefreshControl. These cases hold
// that a pull reaches the page's own refresh, that the spinner follows the
// page's `refreshing` flag (and is off by default), that a page with nothing to
// refresh gets no pull at all, and that the title and subtitle are what the
// page asked for.
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireMobile = createRequire(new URL('../mobile/package.json', import.meta.url));
const resolveNative = (name: string) => { try { return requireMobile.resolve(name); } catch { return name; } };
vi.doMock(resolveNative('react-native'), () => ({
  RefreshControl: 'RefreshControl', ScrollView: 'ScrollView', View: 'View', Text: 'Text',
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.doMock(resolveNative('react-native-safe-area-context'), () => ({ SafeAreaView: 'SafeAreaView' }));
const theme = {
  colors: { bg: '#fff', fg: '#111', muted: '#777', brand: '#6d28d9', brandText: '#4c1d95' },
  spacing: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  font: { size: { xs: 11, sm: 13, base: 15, lg: 17, '2xl': 24, '3xl': 30 }, weight: { regular: '400', medium: '500', semibold: '600', bold: '700' } },
};
vi.doMock('../mobile/src/theme/theme', () => ({ useTheme: () => theme }));

// Web CI has no native dependencies. Keep native UI imports dynamic so the web
// typecheck does not absorb the separate mobile TS project; mobile CI checks it.
const screenPath = '../mobile/src/components/Screen';
const { Screen } = await import(screenPath) as { Screen: (props: Record<string, unknown>) => unknown };

type Node = { type: unknown; props: Record<string, unknown> };
/** Host nodes of a tree, expanding function components (AppText) for real. */
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const node = value as Node;
  if (typeof node.type === 'function') return nodes((node.type as (props: Record<string, unknown>) => unknown)(node.props));
  return [node, ...nodes(node.props.children), ...nodes(node.props.refreshControl)];
}
const ofType = (tree: Node[], type: string) => tree.filter((n) => n.type === type);
const texts = (tree: Node[]) => ofType(tree, 'Text').map((n) => n.props.children);
const body = { type: 'Text', props: { children: 'Page body' } };

beforeEach(() => { vi.clearAllMocks(); });

describe('the phone page frame', () => {
  it('pull to refresh: pulling the page calls the page\'s own refresh, and the spinner shows while it is refreshing', async () => {
    const onRefresh = vi.fn();
    const tree = nodes(Screen({ title: 'Today', refreshing: true, onRefresh, children: body }));
    const [scroll] = ofType(tree, 'ScrollView');
    expect(scroll).toBeDefined();
    const [control] = ofType(tree, 'RefreshControl');
    expect(control).toBe(scroll.props.refreshControl);
    expect(control.props.refreshing).toBe(true);
    expect(control.props.tintColor).toBe(theme.colors.brandText);
    expect(control.props.colors).toEqual([theme.colors.brand]);
    expect(onRefresh).not.toHaveBeenCalled();
    (control.props.onRefresh as () => void)();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    // The page body is inside the pullable scroll view.
    expect(nodes(scroll.props.children)).toContainEqual(body);
  });

  it('pull to refresh: the spinner is off when the page is not refreshing, including when it does not say', () => {
    const onRefresh = vi.fn();
    const idle = ofType(nodes(Screen({ refreshing: false, onRefresh, children: body })), 'RefreshControl');
    expect(idle.map((c) => c.props.refreshing)).toEqual([false]);
    const unsaid = ofType(nodes(Screen({ onRefresh, children: body })), 'RefreshControl');
    expect(unsaid.map((c) => c.props.refreshing)).toEqual([false]);
  });

  it('pull to refresh: a page with nothing to refresh offers no pull', () => {
    const tree = nodes(Screen({ title: 'Settings', children: body }));
    expect(ofType(tree, 'ScrollView')).toHaveLength(1);
    expect(ofType(tree, 'RefreshControl')).toHaveLength(0);
    expect(ofType(tree, 'ScrollView')[0].props.refreshControl).toBeUndefined();
  });

  it('a list page (scroll off) gets a plain view, so its own list keeps its own pull', () => {
    const tree = nodes(Screen({ title: 'Chores', scroll: false, children: body }));
    expect(ofType(tree, 'ScrollView')).toHaveLength(0);
    expect(ofType(tree, 'RefreshControl')).toHaveLength(0);
    expect(tree).toContainEqual(body);
  });

  it('shows the page title and subtitle, and the header slot beside them', () => {
    const right = { type: 'Pressable', props: { accessibilityRole: 'button', accessibilityLabel: 'Settings' } };
    const tree = nodes(Screen({ title: 'Good morning, Ana', subtitle: 'The Riveras', right, children: body }));
    expect(texts(tree)).toEqual(['Good morning, Ana', 'The Riveras', 'Page body']);
    expect(ofType(tree, 'Pressable').map((n) => n.props.accessibilityLabel)).toEqual(['Settings']);
    const bare = nodes(Screen({ children: body }));
    expect(texts(bare)).toEqual(['Page body']);
  });
});
