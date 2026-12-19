// mobile/src/components/ReconnectingScreen.tsx — what the app shows while a
// saved session is being restored (mobile/app/_layout.tsx mounts it while
// `restoring && !session`). Its one control is "Sign out of this device": it
// calls the auth context's signOut, shows the button busy meanwhile, and on a
// failure shows an alert and lets the person try again.
//
// The real ReconnectingScreen with its real Button and AppText, rendered with
// tests/helpers/module-harness.tsx. Only the module boundaries are mocked: the
// react-native host primitives, the theme, the auth context, and the device
// locale.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const auth = vi.hoisted(() => ({
  signOut: (async () => undefined) as () => Promise<void>,
  restoreIssue: null as { reason: 'network' | 'storage'; failures: number } | null,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator' }));
vi.mock('../mobile/src/theme/theme', () => ({
  useTheme: () => ({
    colors: { bg: 'bg', fg: 'fg', muted: 'muted', brand: 'brand', brandFg: 'brandFg', brandText: 'brandText', danger: 'danger' },
    glass: { background: 'glass', border: 'glassBorder' },
    radius: { lg: 12 },
    spacing: [0, 4, 8, 12, 16, 20],
    layout: { touchTarget: 44 },
    font: { size: { xs: 11, sm: 13, base: 15, lg: 17, '2xl': 22, '3xl': 28 }, weight: { regular: '400', medium: '500', semibold: '600', bold: '700' } },
  }),
}));
vi.mock('../mobile/src/lib/auth', () => ({ useAuth: () => ({ signOut: () => auth.signOut(), restoreIssue: auth.restoreIssue }) }));
vi.mock('../mobile/src/lib/mobile-i18n', async (original) => ({ ...await original<Record<string, unknown>>(), deviceLocale: () => 'en-US' }));

// Dynamic imports keep the native app out of the web TS project.
const screenModule = '../mobile/src/components/ReconnectingScreen';
const i18nModule = '../mobile/src/lib/mobile-i18n';
const { ReconnectingScreen } = await import(screenModule) as { ReconnectingScreen: () => ReactNode };
const { mobileTranslate } = await import(i18nModule) as { mobileTranslate: (locale: string, key: string) => string };
const en = (key: string) => mobileTranslate('en-US', key);

const screen = () => render(h.hooks, createElement(ReconnectingScreen));
const signOutButton = (tree: ReactNode): Node => {
  const buttons = nodes(tree).filter((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'button');
  expect(buttons).toHaveLength(1);
  return buttons[0];
};
const press = async (button: Node) => {
  await (button.props.onPress as () => Promise<void>)();
  await settle();
};
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.accessibilityRole === 'alert');

beforeEach(() => {
  resetHookSlots(h.hooks);
  auth.restoreIssue = null;
  auth.signOut = async () => undefined;
});

describe('the reconnecting screen', () => {
  it('CONTROL-972904023FC3 the Sign out of this device button is named, calls signOut once and is busy until it finishes', async () => {
    let finish!: () => void;
    const signOut = vi.fn(() => new Promise<void>((done) => { finish = done; }));
    auth.signOut = signOut;
    const tree = screen();
    expect(text(tree)).toContain(en('mobileAssistant.reconnecting'));
    const button = signOutButton(tree);
    expect(en('mobileAssistant.signOutDevice')).not.toBe('mobileAssistant.signOutDevice');
    expect(text(button)).toBe(en('mobileAssistant.signOutDevice'));
    expect(button.props.disabled).toBe(false);
    expect(button.props.accessibilityState).toEqual({ disabled: false, busy: false });

    const pending = (button.props.onPress as () => Promise<void>)();
    const busy = signOutButton(screen());
    expect(busy.props.disabled).toBe(true);
    expect(busy.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(text(busy)).toBe('');
    expect(nodes(busy).some((node) => node.type === 'ActivityIndicator')).toBe(true);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith();

    finish();
    await pending;
    await settle();
    const done = screen();
    expect(signOutButton(done).props.disabled).toBe(false);
    expect(alerts(done)).toHaveLength(0);
  });

  it('CONTROL-972904023FC3 a failed sign-out shows a translated alert without the native error, and a retry clears it', async () => {
    const signOut = vi.fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('private native diagnostic'))
      .mockResolvedValueOnce(undefined);
    auth.signOut = signOut;
    expect(alerts(screen())).toHaveLength(0);

    await press(signOutButton(screen()));
    const failed = screen();
    expect(alerts(failed)).toHaveLength(1);
    expect(text(alerts(failed)[0])).toBe(en('mobileAssistant.signOutFailed'));
    expect(alerts(failed)[0].props.style).toEqual(expect.arrayContaining([{ color: 'danger' }]));
    expect(JSON.stringify(text(failed))).not.toContain('private native diagnostic');
    expect(signOutButton(failed).props.disabled).toBe(false);

    await press(signOutButton(failed));
    expect(alerts(screen())).toHaveLength(0);
    expect(signOut).toHaveBeenCalledTimes(2);
  });

  it('CONTROL-972904023FC3 makes signing out the primary action when the saved sign-in cannot be read, and it still signs out', async () => {
    const signOut = vi.fn(async () => undefined);
    auth.signOut = signOut;
    auth.restoreIssue = { reason: 'storage', failures: 2 };
    const tree = screen();
    expect(text(tree)).toContain(en('mobileAssistant.savedSignInUnreadable'));
    expect(nodes(tree).some((node) => node.type === 'ActivityIndicator')).toBe(false);
    const button = signOutButton(tree);
    const style = (button.props.style as (state: { pressed: boolean }) => unknown[])({ pressed: false });
    expect(style[0]).toMatchObject({ backgroundColor: 'brand' });

    await press(button);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-972904023FC3 keeps the sign-out quiet (ghost) during an ordinary reconnect', () => {
    auth.restoreIssue = { reason: 'network', failures: 1 };
    const tree = screen();
    expect(nodes(tree).some((node) => node.type === 'ActivityIndicator')).toBe(true);
    const style = (signOutButton(tree).props.style as (state: { pressed: boolean }) => unknown[])({ pressed: false });
    expect(style[0]).toMatchObject({ backgroundColor: 'transparent' });
  });
});
