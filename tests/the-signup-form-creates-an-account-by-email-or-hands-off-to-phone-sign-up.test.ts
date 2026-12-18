// components/auth/signup-form.tsx — the /signup screen (app/(auth)/signup/page.tsx).
// A visitor picks phone or email, fills name, email and password, and either
// lands in onboarding (auto-confirmed), sees "Check your email" (confirmation
// required), or gets the provider's refusal as a toast. Every path offers a
// way back to sign in that keeps the visitor's plan or invitation.
//
// The real SignupForm, PhoneAuth, OAuthButtons, LegalConsent, Field and Input,
// rendered with tests/helpers/module-harness.tsx. Mocked: the router and the
// query string, the network calls (Supabase sign-up, OAuth, SMS), the server
// actions, and the toast.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, form, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const m = vi.hoisted(() => ({
  query: new URLSearchParams(),
  push: vi.fn(), refresh: vi.fn(),
  signUp: vi.fn(), stitch: vi.fn(), remember: vi.fn(), oauth: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: m.push, refresh: m.refresh, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => m.query,
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: {} }) }));
vi.mock('@/lib/auth/signup-client', () => ({ signUpWithOwnedVerifier: m.signUp }));
vi.mock('@/lib/auth/pkce-initiation-client', () => ({ signInWithOwnedOAuth: m.oauth }));
vi.mock('@/lib/auth/password-client', () => ({ isPasswordSessionCurrent: () => true, verifySmsWithOwnedSession: vi.fn() }));
vi.mock('@/app/(auth)/actions', () => ({ stitchIdentityAction: m.stitch }));
vi.mock('@/app/(auth)/signup/actions', () => ({ rememberReferralCodeAction: m.remember }));

const { SignupForm } = await import('@/components/auth/signup-form');

const USER_ID = '6f1c2a3b-4d5e-4f60-8a7b-1c2d3e4f5a6b';
const page = () => render(h.hooks, createElement(SignupForm));

/**
 * The control a visible label points at: the label's `htmlFor` names the
 * control's `id` inside the same Field. (The harness `useId` hands every Field
 * the same id, so the lookup is scoped to the Field the label sits in.)
 */
function fieldByLabel(tree: ReactNode, label: string): Node {
  const isLabel = (node: Node) => node.type === 'label' && text(node).replace('*', '').trim() === label;
  const wrappers = nodes(tree).filter((node) => node.type === 'div'
    && nodes(node.props.children as ReactNode).some(isLabel)
    && nodes(node.props.children as ReactNode).filter((child) => child.type === 'label').length === 1);
  expect(wrappers).toHaveLength(1);
  const inside = nodes(wrappers[0].props.children as ReactNode);
  const id = inside.find(isLabel)!.props.htmlFor;
  expect(typeof id).toBe('string');
  const controls = inside.filter((node) => node.type !== 'label' && node.props.id === id);
  expect(controls).toHaveLength(1);
  return controls[0];
}

async function openEmailForm(): Promise<ReactNode> {
  await click(byName(page(), 'Continue with email', 'button'));
  return page();
}

const valid = { fullName: 'Marguerite Okonkwo', email: 'marguerite.okonkwo@example.test', password: 'larch-velvet-91' };

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.error.length = 0;
  h.toasts.success.length = 0;
  m.query = new URLSearchParams();
  m.push.mockReset(); m.refresh.mockReset(); m.signUp.mockReset(); m.oauth.mockReset();
  m.stitch.mockReset().mockResolvedValue(undefined);
  m.remember.mockReset().mockResolvedValue({ ok: true });
  Object.defineProperty(globalThis, 'window', { value: { location: { origin: 'https://app.bubaly.test' } }, configurable: true, writable: true });
});

describe('the signup form', () => {
  it('CONTROL-64F6D0A181CB Continue with phone opens the phone sign-up, and its Back returns focus to that button', async () => {
    m.query = new URLSearchParams('redirect=/invite/abc');
    let tree = page();
    const phone = byName(tree, 'Continue with phone', 'button');
    expect(phone.props.type).toBe('button');
    expect(phone.props.disabled).toBe(false);
    expect(text(tree)).not.toContain("What’s your phone number?");

    await click(phone);
    tree = page();
    // The phone form replaced the choices; the email choice and the OAuth row are gone.
    expect(allByName(tree, 'Continue with email')).toHaveLength(0);
    expect(allByName(tree, 'Continue with phone')).toHaveLength(0);
    const back = byName(tree, 'Back', 'button');

    // The button that opened the phone form gets focus back when it closes.
    const focus = vi.fn();
    await click(back);
    tree = page();
    const reopened = byName(tree, 'Continue with phone', 'button');
    (reopened.props.ref as { current: unknown }).current = { focus };
    (byName(tree, 'Continue without email', 'button').props.ref as { current: unknown }).current = { focus: vi.fn() };
    // Re-open and go back again now that the button has a node to focus.
    await click(reopened);
    page();
    await click(byName(page(), 'Back', 'button'));
    page();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-E16A93B038A0 the phone sign-up form opens in place of the choices and its Back control brings the choices back', async () => {
    let tree = page();
    await click(byName(tree, 'Continue with phone', 'button'));
    tree = page();
    expect(text(tree)).toContain(String((await import('@/lib/i18n/messages')).SOURCE_MESSAGES['phoneAuth.continue']));
    const back = byName(tree, 'Back', 'button');
    expect(back.props.type).toBe('button');

    await click(back);
    tree = page();
    expect(allByName(tree, 'Back')).toHaveLength(0);
    expect(byName(tree, 'Continue with phone', 'button').props.disabled).toBe(false);
    expect(byName(tree, 'Continue with email', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-86A8B5905D82 Continue with email swaps the choices for the name, email and password form', async () => {
    let tree = page();
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(0);
    await click(byName(tree, 'Continue with email', 'button'));
    tree = page();
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(1);
    expect(allByName(tree, 'Continue with email')).toHaveLength(0);
    expect(fieldByLabel(tree, 'Your name').props.name).toBe('fullName');
    expect(fieldByLabel(tree, 'Email').props.name).toBe('email');
    expect(fieldByLabel(tree, 'Password').props.name).toBe('password');
  });

  it('CONTROL-0EBAC7C4D62C Continue without email opens the phone sign-up and Back returns focus to it, not the phone button', async () => {
    let tree = page();
    const noEmail = byName(tree, 'Continue without email', 'button');
    expect(noEmail.props.type).toBe('button');
    const noEmailFocus = vi.fn();
    const phoneFocus = vi.fn();
    (noEmail.props.ref as { current: unknown }).current = { focus: noEmailFocus };
    (byName(tree, 'Continue with phone', 'button').props.ref as { current: unknown }).current = { focus: phoneFocus };

    await click(noEmail);
    tree = page();
    expect(allByName(tree, 'Continue without email')).toHaveLength(0);
    await click(byName(tree, 'Back', 'button'));
    tree = page();
    expect(noEmailFocus).toHaveBeenCalledTimes(1);
    expect(phoneFocus).not.toHaveBeenCalled();
    expect(byName(tree, 'Continue without email', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-6A16625C3448 CONTROL-0B2F397BA1FE Create account submits the form, shows the pending state, and sends the new family to onboarding', async () => {
    let tree: ReactNode = await openEmailForm();
    const signupForm = form(tree);
    expect(signupForm.props.noValidate).toBe(true);
    const create = byName(tree, 'Create account', 'button');
    expect(create.props.type).toBe('submit');
    expect(nodes(signupForm).includes(create)).toBe(true);
    expect(create.props.disabled).toBe(false);

    let answer!: (value: unknown) => void;
    m.signUp.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const running = submit(signupForm, valid);
    await settle();
    tree = page();
    // While the request is out the button says so and the fieldset is disabled.
    expect(byName(tree, 'Create account', 'button').props['data-loading']).toBe(true);
    expect(byName(tree, 'Create account', 'button').props.disabled).toBe(true);
    expect(nodes(tree).find((node) => node.type === 'fieldset')!.props.disabled).toBe(true);

    answer({ data: { user: { id: USER_ID }, session: { user: { id: USER_ID } } }, error: null });
    await running;
    expect(m.signUp).toHaveBeenCalledTimes(1);
    expect(m.signUp.mock.calls[0][1]).toEqual({
      email: valid.email,
      password: valid.password,
      options: {
        data: { full_name: valid.fullName },
        emailRedirectTo: 'https://app.bubaly.test/auth/callback?next=%2Fonboarding',
      },
    });
    expect(m.stitch).toHaveBeenCalledTimes(1);
    expect(m.push).toHaveBeenCalledWith('/onboarding');
    expect(m.refresh).toHaveBeenCalledTimes(1);
    tree = page();
    expect(byName(tree, 'Create account', 'button').props['data-loading']).toBe(false);
  });

  it('CONTROL-6A16625C3448 a submit with bad fields marks each field and sends nothing', async () => {
    let tree: ReactNode = await openEmailForm();
    await submit(form(tree), { fullName: 'Q', email: 'not-an-address', password: 'short' });
    tree = page();
    expect(m.signUp).not.toHaveBeenCalled();
    for (const label of ['Your name', 'Email', 'Password']) {
      expect(fieldByLabel(tree, label).props['aria-invalid']).toBe(true);
    }
    expect(nodes(tree).filter((node) => node.props.role === 'alert')).toHaveLength(3);
  });

  it('CONTROL-95558D9B7672 the Your name field is what becomes the account full name', async () => {
    const tree = await openEmailForm();
    const name = fieldByLabel(tree, 'Your name');
    expect(name.props.name).toBe('fullName');
    expect(name.props.autoComplete).toBe('name');
    expect(name.props['aria-required']).toBe(true);
    m.signUp.mockResolvedValue({ data: { user: { id: USER_ID }, session: null }, error: null });
    await submit(form(tree), { ...valid, fullName: '  Théodore Vasquez-Lindqvist  ' });
    expect(m.signUp.mock.calls[0][1].options.data.full_name).toBe('Théodore Vasquez-Lindqvist');
  });

  it('CONTROL-AF52E1DE7367 the Email field is the sign-in address, normalised before it is sent', async () => {
    const tree = await openEmailForm();
    const email = fieldByLabel(tree, 'Email');
    expect(email.props.name).toBe('email');
    expect(email.props.type).toBe('email');
    m.signUp.mockResolvedValue({ data: { user: { id: USER_ID }, session: null }, error: null });
    await submit(form(tree), { ...valid, email: '  Zelda.Quarry@Example.TEST ' });
    expect(m.signUp.mock.calls[0][1].email).toBe('zelda.quarry@example.test');
  });

  it('CONTROL-5AD3B5FC5D7C the Password field is a new-password input whose value is sent untrimmed', async () => {
    let tree: ReactNode = await openEmailForm();
    const password = fieldByLabel(tree, 'Password');
    expect(password.props.name).toBe('password');
    expect(password.props.type).toBe('password');
    expect(password.props.autoComplete).toBe('new-password');
    // The hint is announced with the field.
    expect(text(tree)).toContain('At least 8 characters');
    m.signUp.mockResolvedValue({ data: { user: { id: USER_ID }, session: null }, error: null });
    await submit(form(tree), { ...valid, password: ' quartz lantern 7 ' });
    expect(m.signUp.mock.calls[0][1].password).toBe(' quartz lantern 7 ');
    tree = page();
    expect(text(tree)).toContain('Check your email');
  });

  it('CONTROL-6A16625C3448 a refused signup is shown as a toast and the form stays usable', async () => {
    let tree: ReactNode = await openEmailForm();
    m.signUp.mockResolvedValue({ data: { user: null, session: null }, error: Object.assign(new Error('Password is known to be weak'), { status: 422, name: 'AuthApiError' }) });
    await submit(form(tree), valid);
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.error[0].length).toBeGreaterThan(0);
    expect(m.push).not.toHaveBeenCalled();
    tree = page();
    expect(byName(tree, 'Create account', 'button').props.disabled).toBe(false);
    // A second try goes out.
    m.signUp.mockResolvedValue({ data: { user: { id: USER_ID }, session: null }, error: null });
    await submit(form(tree), valid);
    expect(m.signUp).toHaveBeenCalledTimes(2);
  });

  it('CONTROL-EA8C05AD98B0 Back to sign in on the check-your-email screen keeps the invitation destination', async () => {
    m.query = new URLSearchParams('redirect=/invite/abc');
    let tree: ReactNode = await openEmailForm();
    m.signUp.mockResolvedValue({ data: { user: { id: USER_ID }, session: null }, error: null });
    await submit(form(tree), valid);
    expect(m.signUp.mock.calls[0][1].options.emailRedirectTo).toBe('https://app.bubaly.test/auth/callback?next=%2Finvite%2Fabc');
    expect(m.push).not.toHaveBeenCalled();
    tree = page();
    expect(text(tree)).toContain('Check your email');
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(0);
    const back = byName(tree, 'Back to sign in', 'a');
    expect(back.props.href).toBe('/login?redirect=%2Finvite%2Fabc');
  });

  it('CONTROL-2632817B34FE the Sign in link under the form leads to login and keeps the selected plan', () => {
    m.query = new URLSearchParams('reviewPlan=plus_annual');
    const tree = page();
    expect(text(tree)).toContain('Already have an account?');
    const signIn = byName(tree, 'Sign in', 'a');
    expect(signIn.props.href).toBe('/login?reviewPlan=plus_annual');
    expect(allByName(tree, 'Sign in')).toHaveLength(1);
  });
});
