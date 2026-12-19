// components/auth/login-form.tsx — the /login screen. A member signs in with
// their phone number (the PhoneAuth form it swaps in), with Google, or with
// email and password; the screen also links to sign-up and to the kid login.
// Every control on it is driven here the way a user would: click, type, submit;
// and the outcome is read from what the component calls (the password sign-in,
// the landing-path action, the router) and from what the screen then shows.
//
// The REAL LoginForm — with its real PhoneAuth, PhoneInput, OtpInput,
// OAuthButtons, LegalConsent and Field — rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// router and search params, the password/SMS sign-in client, the Supabase
// client, the server actions, the OAuth initiation client, the toast, the
// locale provider and the Button primitive (a plain host button).
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({
  push: vi.fn(), refresh: vi.fn(), query: new URLSearchParams(),
  signIn: vi.fn(), verifySms: vi.fn(), current: vi.fn(), otp: vi.fn(),
  landing: vi.fn(), stitch: vi.fn(), oauth: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, refresh: nav.refresh }),
  useSearchParams: () => nav.query,
}));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/lib/auth/password-client', () => ({
  signInWithOwnedSession: nav.signIn,
  verifySmsWithOwnedSession: nav.verifySms,
  isPasswordSessionCurrent: nav.current,
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signInWithOtp: nav.otp } }) }));
vi.mock('@/app/(auth)/actions', () => ({ resolveLandingPathAction: nav.landing, stitchIdentityAction: nav.stitch }));
vi.mock('@/lib/auth/pkce-initiation-client', () => ({ signInWithOwnedOAuth: nav.oauth }));

const { LoginForm } = await import('@/components/auth/login-form');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const USER = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const SESSION = { user: USER, access_token: 'synthetic-access', refresh_token: 'synthetic-refresh', token_type: 'bearer', expires_in: 3600 };
const receipt = () => ({ data: { user: USER, session: SESSION }, error: null });
const REJECTED = Object.assign(new Error('Invalid login credentials'), { name: 'AuthApiError', status: 400, code: 'invalid_credentials' });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const screen = () => render(h.hooks, createElement(LoginForm));

/**
 * The form control a visible label names (label htmlFor → control id), looked
 * up inside the label's own Field: the harness's useId numbers ids by hook slot,
 * so two Fields share one id here where the browser's React gives each its own.
 */
function labelled(tree: ReactNode, label: string): Node {
  const isTag = (node: Node) => node.type === 'label' && text(node).replace('*', '').trim() === label;
  const field = nodes(tree).find((node) => node.type === 'div'
    && ([] as ReactNode[]).concat(node.props.children as ReactNode).some((child) => nodes(child).length > 0 && isTag(nodes(child)[0])));
  if (!field) throw new Error(`no label ${label}`);
  const tag = nodes(field).find(isTag)!;
  const control = nodes(field).find((node) => node.props.id === tag.props.htmlFor && node.type !== 'label');
  if (!control) throw new Error(`label ${label} names no control`);
  return control;
}

const emailForm = (tree: ReactNode) => {
  const forms = nodes(tree).filter((node) => node.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
};
const fieldset = (tree: ReactNode) => nodes(emailForm(tree)).find((node) => node.type === 'fieldset')!;
const signInButton = (tree: ReactNode) => byName(emailForm(tree), t('login.signIn'), 'button');
const navigate = (link: Node) => (link.props.onClick as (event: unknown) => void)({
  defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
});

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  nav.query = new URLSearchParams();
  for (const fn of [nav.push, nav.refresh, nav.signIn, nav.verifySms, nav.current, nav.otp, nav.landing, nav.stitch, nav.oauth]) fn.mockReset();
  nav.signIn.mockResolvedValue(receipt());
  nav.verifySms.mockResolvedValue(receipt());
  nav.current.mockReturnValue(true);
  nav.otp.mockResolvedValue({ error: null });
  nav.landing.mockResolvedValue('/home');
  nav.stitch.mockResolvedValue(undefined);
  nav.oauth.mockResolvedValue(undefined);
  vi.stubGlobal('window', { location: { origin: 'https://bubaly.test', hash: '', href: 'https://bubaly.test/login' } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the login form', () => {
  it('CONTROL-B97CA9E526C4 the Continue with phone button swaps the email form for the phone sign-in form', async () => {
    const tree = screen();
    const phone = byName(tree, t('login.continueWithPhone'), 'button');
    expect(phone.props.type).toBe('button');
    expect(phone.props.disabled).toBe(false);
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(1);
    expect(has(tree, t('phoneAuth.whatRsquoSYourPhoneNumber'))).toBe(false);

    await click(phone);
    const after = screen();
    expect(has(after, t('phoneAuth.whatRsquoSYourPhoneNumber'))).toBe(true);
    expect(nodes(after).filter((node) => node.type === 'form')).toHaveLength(0);
    expect(nodes(after).some((node) => node.props['aria-label'] === t('phoneInput.phoneNumber'))).toBe(true);
    expect(has(after, t('login.continueWithPhone'))).toBe(false);
    expect(nav.otp).not.toHaveBeenCalled();
  });

  it('CONTROL-B6E76255EF1A the phone sign-in form texts a code, signs in to the redirect it was given, and its Back returns to the email form with focus on the phone button', async () => {
    nav.query = new URLSearchParams({ redirect: '/join?token=invite-7' });
    let tree = screen();
    const focus = vi.fn();
    (byName(tree, t('login.continueWithPhone'), 'button').props.ref as { current: unknown }).current = { focus };
    await click(byName(tree, t('login.continueWithPhone'), 'button'));
    tree = screen();

    // Type a number, send the code.
    const number = nodes(tree).find((node) => node.props['aria-label'] === t('phoneInput.phoneNumber'))!;
    change(number, '(415) 555-0134');
    tree = screen();
    const send = byName(tree, t('phoneAuth.continue'), 'button');
    expect(send.props.disabled).toBe(false);
    await click(send);
    expect(nav.otp).toHaveBeenCalledWith({ phone: '+14155550134' });
    tree = screen();
    expect(has(tree, t('phoneAuth.codeEntryTitle'))).toBe(true);

    // Enter the code: the form signs in and goes where the login link pointed.
    change(nodes(tree).find((node) => node.props['aria-label'] === t('phoneAuth.digitN', { n: 1 }))!, '482913');
    await settle();
    expect(nav.verifySms).toHaveBeenCalledWith({ phone: '+14155550134', token: '482913' }, expect.any(Function));
    expect(nav.push).toHaveBeenCalledWith('/join?token=invite-7');
    expect(nav.signIn).not.toHaveBeenCalled();

    // Back (from a fresh phone form) restores the email form and refocuses.
    resetHookSlots(h.hooks);
    nav.query = new URLSearchParams();
    tree = screen();
    (byName(tree, t('login.continueWithPhone'), 'button').props.ref as { current: unknown }).current = { focus };
    await click(byName(tree, t('login.continueWithPhone'), 'button'));
    tree = screen();
    expect(focus).not.toHaveBeenCalled();
    await click(byName(tree, t('phoneAuth.back'), 'button'));
    tree = screen();
    expect(has(tree, t('phoneAuth.whatRsquoSYourPhoneNumber'))).toBe(false);
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(1);
    expect(byName(tree, t('login.continueWithPhone'), 'button')).toBeDefined();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-3E520715382D the email form refuses a blank submit with an error on each field and does not sign in', async () => {
    let tree = screen();
    const f = emailForm(tree);
    expect(f.props.noValidate).toBe(true);
    await submit(f, { email: '', password: '' });
    tree = screen();
    expect(nav.signIn).not.toHaveBeenCalled();
    const alerts = nodes(tree).filter((node) => node.props.role === 'alert').map(text);
    expect(alerts).toEqual(expect.arrayContaining(['Enter a valid email address', 'Enter your password']));
    expect(labelled(tree, t('login.email')).props['aria-invalid']).toBe(true);
    expect(labelled(tree, t('login.password')).props['aria-invalid']).toBe(true);
  });

  it('CONTROL-3E520715382D the email form signs in, then goes to the landing path the server resolves', async () => {
    await submit(emailForm(screen()), { email: 'ada@example.org', password: 'correct horse' });
    expect(nav.signIn).toHaveBeenCalledWith({ email: 'ada@example.org', password: 'correct horse' }, expect.any(Function));
    expect(nav.landing).toHaveBeenCalledTimes(1);
    expect(nav.push).toHaveBeenCalledWith('/home');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    await settle();
    expect(nav.stitch).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-3E520715382D the email form shows a sign-in failure and lets the member try again', async () => {
    nav.signIn.mockResolvedValue({ data: { user: null, session: null }, error: REJECTED });
    await submit(emailForm(screen()), { email: 'ada@example.org', password: 'wrong' });
    const tree = screen();
    expect(h.toasts.error).toEqual([t('loginForm.couldNotSignIn')]);
    expect(nav.push).not.toHaveBeenCalled();
    expect(fieldset(tree).props.disabled).toBe(false);
    expect(signInButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-851D916CBB9F the Email field is labelled, named email, and its typed address is trimmed and lower-cased before sign-in', async () => {
    const tree = screen();
    const email = labelled(tree, t('login.email'));
    expect(email.props.name).toBe('email');
    expect(email.props.type).toBe('email');
    expect(email.props.autoComplete).toBe('email');
    expect(email.props['aria-required']).toBe(true);
    await submit(emailForm(tree), { email: '  Grace.Hopper@Example.ORG ', password: 'navy-1906' });
    expect(nav.signIn).toHaveBeenCalledWith({ email: 'grace.hopper@example.org', password: 'navy-1906' }, expect.any(Function));
  });

  it('CONTROL-6A7EE432009B the Password field is labelled, a masked current-password field, and its value is sent as typed', async () => {
    const tree = screen();
    const password = labelled(tree, t('login.password'));
    expect(password.props.name).toBe('password');
    expect(password.props.type).toBe('password');
    expect(password.props.autoComplete).toBe('current-password');
    expect(password.props['aria-required']).toBe(true);
    await submit(emailForm(tree), { email: 'ada@example.org', password: '  spaced Pa55 ' });
    expect(nav.signIn).toHaveBeenCalledWith({ email: 'ada@example.org', password: '  spaced Pa55 ' }, expect.any(Function));
  });

  it('CONTROL-B64B856F5CCA the Sign in button submits the form and shows a pending, locked form until the attempt ends', async () => {
    let tree = screen();
    const button = signInButton(tree);
    expect(button.props.type).toBe('submit');
    expect(button.props.disabled).toBe(false);
    expect(fieldset(tree).props.disabled).toBe(false);

    const pending = deferred<ReturnType<typeof receipt> | { data: { user: null; session: null }; error: Error }>();
    nav.signIn.mockReturnValue(pending.promise);
    const done = submit(emailForm(tree), { email: 'ada@example.org', password: 'correct horse' });
    await settle();
    tree = screen();
    expect(signInButton(tree).props['data-loading']).toBe(true);
    expect(signInButton(tree).props.disabled).toBe(true);
    expect(fieldset(tree).props.disabled).toBe(true);

    // A second submit while one is pending does not start another.
    await submit(emailForm(tree), { email: 'ada@example.org', password: 'correct horse' });
    expect(nav.signIn).toHaveBeenCalledTimes(1);

    pending.resolve({ data: { user: null, session: null }, error: REJECTED });
    await done;
    tree = screen();
    expect(signInButton(tree).props['data-loading']).toBe(false);
    expect(fieldset(tree).props.disabled).toBe(false);
    expect(h.toasts.error).toEqual([t('loginForm.couldNotSignIn')]);
  });

  it('CONTROL-4D7C78AB02FD the Create an account link goes to sign-up carrying the redirect, and following it drops a pending sign-in', async () => {
    nav.query = new URLSearchParams({ redirect: '/join?token=invite-7' });
    let tree = screen();
    const link = byName(tree, t('login.createAnAccount'), 'a');
    expect(link.props.href).toBe('/signup?redirect=%2Fjoin%3Ftoken%3Dinvite-7');
    expect(existsSync('app/(auth)/signup/page.tsx')).toBe(true);

    const pending = deferred<ReturnType<typeof receipt>>();
    nav.signIn.mockReturnValue(pending.promise);
    const done = submit(emailForm(tree), { email: 'ada@example.org', password: 'correct horse' });
    await settle();
    tree = screen();
    navigate(byName(tree, t('login.createAnAccount'), 'a'));
    tree = screen();
    expect(fieldset(tree).props.disabled).toBe(false);
    pending.resolve(receipt());
    await done;
    expect(nav.push).not.toHaveBeenCalled();
    expect(nav.stitch).not.toHaveBeenCalled();
  });

  it('CONTROL-6D6651CE3FBC the Use your username & PIN link goes to the kid login, and following it drops a pending sign-in', async () => {
    let tree = screen();
    const link = byName(tree, t('login.useYourUsernameAmpPin'), 'a');
    expect(link.props.href).toBe('/kid-login');
    expect(existsSync('app/(auth)/kid-login/page.tsx')).toBe(true);
    expect(has(tree, t('login.kidLoggingIn'))).toBe(true);

    const pending = deferred<ReturnType<typeof receipt>>();
    nav.signIn.mockReturnValue(pending.promise);
    const done = submit(emailForm(tree), { email: 'ada@example.org', password: 'correct horse' });
    await settle();
    tree = screen();
    navigate(byName(tree, t('login.useYourUsernameAmpPin'), 'a'));
    pending.resolve(receipt());
    await done;
    expect(nav.push).not.toHaveBeenCalled();
    expect(nav.landing).not.toHaveBeenCalled();
  });
});
