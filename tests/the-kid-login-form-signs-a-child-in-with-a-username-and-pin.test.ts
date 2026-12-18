// components/auth/kid-login-form.tsx — the /kid-login screen. A child types a
// username and a 4-digit PIN, may reveal the PIN, and signs in; the form hands
// the normalised username and PIN to childSignInAction, turns the returned
// tokens into a browser session, and goes to /home. A grown-up follows the
// "Sign in here" link to /login instead.
//
// The REAL KidLoginForm, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the server action, the browser session
// exchange (lib/auth/password-client, which talks to Supabase), the router,
// toast, the locale provider and the Button primitive.
import { createElement } from 'react';
import { Loader2 } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const boundary = vi.hoisted(() => ({
  action: null as unknown as (input: { username: string; pin: string }) => Promise<
    { ok: true; tokens: { access_token: string; refresh_token: string } } | { ok: false; error: string }>,
  push: [] as string[],
  refresh: 0,
  exchanged: [] as Array<{ access_token: string; refresh_token: string }>,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (href: string) => { boundary.push.push(href); }, refresh: () => { boundary.refresh++; } }),
}));
vi.mock('@/app/(auth)/actions', () => ({ childSignInAction: (input: { username: string; pin: string }) => boundary.action(input) }));
// The browser session exchange: run the caller's token step, then (as the real
// one does with the tokens) report the adopted session, or the error it threw.
vi.mock('@/lib/auth/password-client', () => ({
  isPasswordSessionCurrent: () => true,
  signInWithOwnedSessionTokens: async (tokens: () => Promise<{ access_token: string; refresh_token: string }>, isCurrent: () => boolean) => {
    try {
      const got = await tokens();
      if (!isCurrent()) throw new Error('superseded');
      boundary.exchanged.push(got);
      const user = { id: '00000000-0000-4000-8000-000000000001' };
      return { data: { session: { user, access_token: got.access_token }, user }, error: null };
    } catch (error) {
      return { data: { session: null, user: null }, error };
    }
  },
}));

const { KidLoginForm } = await import('@/components/auth/kid-login-form');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TOKENS = { access_token: 'access-abc', refresh_token: 'refresh-xyz' };
let calls: Array<{ username: string; pin: string }>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  boundary.push = []; boundary.refresh = 0; boundary.exchanged = [];
  calls = [];
  boundary.action = async (input) => { calls.push(input); return { ok: true, tokens: TOKENS }; };
});

const screen = () => render(h.hooks, createElement(KidLoginForm));

/** The <label> whose own text is `name`. */
function labelNamed(tree: ReturnType<typeof screen>, name: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'label' && text(node).trim() === name);
  expect(found).toHaveLength(1);
  return found[0];
}
function usernameField(tree: ReturnType<typeof screen>): Node {
  const label = labelNamed(tree, 'Username');
  const inputs = nodes(label).filter((node) => node.type === 'input');
  expect(inputs).toHaveLength(1);
  expect(inputs[0].props.id).toBe(label.props.htmlFor);
  expect(inputs[0].props.name).toBe('username');
  return inputs[0];
}
function pinField(tree: ReturnType<typeof screen>): Node {
  const label = labelNamed(tree, '4-digit PIN');
  const inputs = nodes(tree).filter((node) => node.type === 'input' && node.props.id === label.props.htmlFor);
  expect(inputs).toHaveLength(1);
  expect(inputs[0].props.name).toBe('pin');
  return inputs[0];
}
function signInButton(tree: ReturnType<typeof screen>): Node {
  const found = nodes(form(tree)).filter((node) => node.type === 'button' && text(node).trim() === 'Sign in');
  expect(found).toHaveLength(1);
  return found[0];
}
function fill(username: string, pin: string) {
  change(usernameField(screen()), username);
  change(pinField(screen()), pin);
  return screen();
}

describe('the kid login form', () => {
  it('CONTROL-FE8754BB2A3F submitting the form signs the child in with the normalised username and PIN and goes home', async () => {
    const tree = fill('  Emma.K ', '4821');
    const theForm = form(tree);
    expect(theForm.props.noValidate).toBe(true);
    await submit(theForm);
    expect(calls).toEqual([{ username: 'emma.k', pin: '4821' }]);
    expect(boundary.exchanged).toEqual([TOKENS]);
    expect(boundary.push).toEqual(['/home']);
    expect(boundary.refresh).toBe(1);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-3EC0584FBC22 CONTROL-9A68A4B158A1 the Username field is labelled, takes what the child types and sends it', async () => {
    let tree = screen();
    const field = usernameField(tree);
    expect(field.props.value).toBe('');
    expect(field.props.disabled).toBe(false);
    expect(field.props.autoComplete).toBe('username');
    expect(field.props.placeholder).toBe('e.g. emma');
    change(field, 'Leo_99');
    tree = screen();
    expect(usernameField(tree).props.value).toBe('Leo_99');
    change(pinField(tree), '7310');
    await submit(form(screen()));
    expect(calls).toEqual([{ username: 'leo_99', pin: '7310' }]);
  });

  it('CONTROL-D9CDEDCFC232 CONTROL-9AEAEC38420B the 4-digit PIN field is labelled, numeric, masked, keeps only four digits and sends them', async () => {
    let tree = screen();
    const pin = pinField(tree);
    expect(pin.props.inputMode).toBe('numeric');
    expect(pin.props.type).toBe('password');
    expect(pin.props.autoComplete).toBe('current-password');
    change(pin, '9a8-76 5');
    tree = screen();
    expect(pinField(tree).props.value).toBe('9876');
    change(usernameField(tree), 'mia');
    await submit(form(screen()));
    expect(calls).toEqual([{ username: 'mia', pin: '9876' }]);
  });

  it('CONTROL-5D018402685E the Show PIN button reveals the PIN and Hide PIN masks it again, in the reader\'s language', () => {
    let tree = screen();
    const show = byName(tree, t('kidLogin.showPin'), 'button');
    expect(show.props.type).toBe('button');
    expect(pinField(tree).props.type).toBe('password');
    (show.props.onClick as () => void)();
    tree = screen();
    expect(pinField(tree).props.type).toBe('text');
    const hide = byName(tree, 'Hide PIN', 'button');
    (hide.props.onClick as () => void)();
    tree = screen();
    expect(pinField(tree).props.type).toBe('password');
    expect(byName(tree, 'Show PIN', 'button')).toBeTruthy();
  });

  it('CONTROL-1EDC198FFBCD the Sign in button is the form\'s submit, waits for a full username and PIN, and is busy while signing in', async () => {
    let tree = screen();
    let button = signInButton(tree);
    expect(button.props.type).toBe('submit');
    expect(button.props.disabled).toBe(true);
    tree = fill('ab', '1234');
    expect(signInButton(tree).props.disabled).toBe(true);
    tree = fill('abc', '123');
    expect(signInButton(tree).props.disabled).toBe(true);
    tree = fill('abc', '1234');
    button = signInButton(tree);
    expect(button.props.disabled).toBe(false);

    let release!: () => void;
    boundary.action = (input) => new Promise((resolve) => {
      calls.push(input);
      release = () => resolve({ ok: true, tokens: TOKENS });
    });
    const pending = submit(form(tree));
    await settle();
    tree = screen();
    expect(signInButton(tree).props.disabled).toBe(true);
    expect(nodes(signInButton(tree)).some((node) => node.type === Loader2)).toBe(true);
    expect(usernameField(tree).props.disabled).toBe(true);
    expect(pinField(tree).props.disabled).toBe(true);
    // A second submit while one is in flight is ignored.
    await (form(tree).props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: {} });
    expect(calls).toHaveLength(1);
    release();
    await pending;
    await settle();
    expect(boundary.push).toEqual(['/home']);
  });

  it('a refused sign-in shows the action\'s own error and gives the form back', async () => {
    boundary.action = async (input) => { calls.push(input); return { ok: false, error: 'That PIN is not right.' }; };
    await submit(form(fill('emma', '1111')));
    expect(calls).toEqual([{ username: 'emma', pin: '1111' }]);
    expect(h.toasts.error).toEqual(['That PIN is not right.']);
    expect(boundary.push).toEqual([]);
    const tree = screen();
    expect(signInButton(tree).props.disabled).toBe(false);
    expect(nodes(signInButton(tree)).some((node) => node.type === Loader2)).toBe(false);
    expect(usernameField(tree).props.value).toBe('emma');
  });

  it('a username that cannot be valid is refused on the device without calling the server', async () => {
    const tree = fill('a b', '1234');
    expect(signInButton(tree).props.disabled).toBe(false);
    await submit(form(tree));
    expect(calls).toEqual([]);
    expect(h.toasts.error).toEqual([t('actions.checkTheUsernameAndPin')]);
  });

  it('CONTROL-7946F49E959D the Sign in here link takes a grown-up to /login and retires a sign-in in flight', async () => {
    let tree = screen();
    const link = byName(tree, 'Sign in here', 'a');
    expect(link.props.href).toBe('/login');
    expect(text(tree)).toContain('Grown-up?');

    let release!: () => void;
    boundary.action = (input) => new Promise((resolve) => {
      calls.push(input);
      release = () => resolve({ ok: true, tokens: TOKENS });
    });
    tree = fill('emma', '2468');
    const pending = submit(form(tree));
    await settle();
    tree = screen();
    (byName(tree, 'Sign in here', 'a').props.onClick as (e: unknown) => void)({
      defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
    });
    release();
    await pending;
    await settle();
    expect(calls).toEqual([{ username: 'emma', pin: '2468' }]);
    expect(boundary.exchanged).toEqual([]);
    expect(boundary.push).toEqual([]);
    expect(h.toasts.error).toEqual([]);
  });
});
