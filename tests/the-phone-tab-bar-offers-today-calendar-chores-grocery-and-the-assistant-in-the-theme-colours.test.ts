// The phone's tab bar (mobile/app/(tabs)/_layout.tsx), rendered for real.
//
// Expo Router mounts this layout for every signed-in screen: it is the row of
// five tabs at the bottom of the phone app. The navigator itself is native, so
// `Tabs` is the module boundary mocked here; the layout's own output — the
// navigator options, one screen per tab, each tab's label and the icon it
// draws when focused or not — is what a user sees and taps, and is asserted.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { palette } from '../design/tokens';

const requireMobile = createRequire(new URL('../mobile/package.json', import.meta.url));
const resolveNative = (name: string) => { try { return requireMobile.resolve(name); } catch { return name; } };

type Props = Record<string, unknown>;
type Node = { type: unknown; props: Props; key: string | null };
function Tabs(props: Props) { return props.children; }
function TabScreen() { return null; }
Tabs.Screen = TabScreen;
function Ionicons() { return null; }

let mode: 'light' | 'dark' = 'dark';
vi.doMock(resolveNative('expo-router'), () => ({ Tabs }));
vi.doMock(resolveNative('@expo/vector-icons'), () => ({ Ionicons }));
vi.doMock('../mobile/src/theme/theme', () => ({ useTheme: () => ({ mode, colors: palette(mode) }) }));

// Web CI has no native dependencies. Keep native UI imports dynamic so the web
// typecheck does not absorb the separate mobile TS project; mobile CI checks it.
const layoutModule = '../mobile/app/(tabs)/_layout';
const { default: TabsLayout } = await import(layoutModule) as { default: () => Node };

function renderBar(as: 'light' | 'dark') {
  mode = as;
  const bar = TabsLayout();
  const screens = (bar.props.children as Node[]).flat();
  return { bar, screens };
}
type ScreenOptions = { title: string; tabBarIcon: (p: { color: string; size: number; focused: boolean }) => Node };
const optionsOf = (screen: Node) => screen.props.options as ScreenOptions;

const TAB_ROUTE_FILES = readdirSync(new URL('../mobile/app/(tabs)/', import.meta.url))
  .filter((file) => file.endsWith('.tsx') && !file.startsWith('_'))
  .map((file) => file.replace(/\.tsx$/, ''))
  .sort();

describe('the phone tab bar', () => {
  it('lays out the tab navigator with no header and the theme colours for active, inactive, bar and scene', () => {
    for (const as of ['dark', 'light'] as const) {
      const { bar } = renderBar(as);
      const colors = palette(as);
      expect(bar.type).toBe(Tabs);
      expect(bar.props.screenOptions).toEqual({
        headerShown: false,
        tabBarActiveTintColor: colors.brandText,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        sceneStyle: { backgroundColor: colors.bg },
      });
    }
    // The two themes really differ, so the bar is following the theme, not a constant.
    expect(palette('dark').surface).not.toBe(palette('light').surface);
  });

  it('offers exactly the five tabs, in order, each labelled and each reaching a screen that exists', () => {
    const { screens } = renderBar('dark');
    expect(screens.map((s) => s.type)).toEqual(Array(5).fill(TabScreen));
    expect(screens.map((s) => [s.props.name, optionsOf(s).title])).toEqual([
      ['index', 'Today'],
      ['calendar', 'Calendar'],
      ['chores', 'Chores'],
      ['grocery', 'Grocery'],
      ['assistant', 'Assistant'],
    ]);
    expect(screens.map((s) => s.key)).toEqual(['index', 'calendar', 'chores', 'grocery', 'assistant']);
    // Every route file under (tabs) has its tab, and every tab names a route file:
    // no tab leads nowhere and Expo Router adds no unlabelled extra tab.
    expect(screens.map((s) => String(s.props.name)).sort()).toEqual(TAB_ROUTE_FILES);
  });

  it('draws each tab icon filled when the tab is focused and outlined when it is not, in the colour and size the bar passes', () => {
    const { screens } = renderBar('dark');
    const drawn = screens.map((s) => {
      const icon = optionsOf(s).tabBarIcon;
      const on = icon({ color: '#111111', size: 26, focused: true });
      const off = icon({ color: '#999999', size: 22, focused: false });
      expect(on.type).toBe(Ionicons);
      expect(off.type).toBe(Ionicons);
      expect(on.props).toMatchObject({ color: '#111111', size: 26 });
      expect(off.props).toMatchObject({ color: '#999999', size: 22 });
      return [on.props.name, off.props.name];
    });
    expect(drawn).toEqual([
      ['sunny', 'sunny-outline'],
      ['calendar', 'calendar-outline'],
      ['checkmark-circle', 'checkmark-circle-outline'],
      ['cart', 'cart-outline'],
      ['sparkles', 'sparkles-outline'],
    ]);
  });
});
