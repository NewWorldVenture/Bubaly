// components/auth/phone-auth.tsx — phone sign-up / sign-in, mounted by the
// log-in and sign-up forms behind "Continue with phone". The person types a
// number (PhoneInput), presses Continue (Supabase signInWithOtp), then types the
// six-digit SMS code (OtpInput) and is signed in (verifySmsWithOwnedSession),
// landing on the `next` route. On the code step they can resend the code once
// the 30 s countdown ends, or go back and use a different number.
//
// The REAL PhoneAuth, with its real PhoneInput and OtpInput, rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// Supabase browser client (the SMS send), the owned-session verify (the network
// call that checks the code), the router, toast, the locale provider (the real
// en-US catalogue) and the Button primitive.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
type Net = {
  signInWithOtp: Mock<(args: { phone: string }) => Promise<unknown>>;
  verify: Mock<(credentials: { phone: string; token: string }, canCommit: () => boolean) => Promise<unknown>>;
  push: Mock<(href: string) => void>;
  refresh: Mock<() => void>;
};
const net = vi.hoisted(() => ({}) as Net);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: net.push, refresh: net.refresh }) }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signInWithOtp: (args: { phone: string }) => net.signInWithOtp(args) } }),
}));
vi.mock('@/lib/auth/password-client', () => ({
  verifySmsWithOwnedSession: (credentials: { phone: string; token: string }, canCommit: () => boolean) => net.verify(credentials, canCommit),
  isPasswordSessionCurrent: () => true,
}));

const { PhoneAuth } = await import('@/components/auth/phone-auth');

const SESSION = { access_token: 'token', user: { id: 'user-1' } };
const signedIn = { data: { user: SESSION.user, session: SESSION }, error: null };

let onBack: (() => void) | undefined;
let next: string | undefined;
const page = () => render(h.hooks, createElement(PhoneAuth, { next, onBack }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/** What React does when a phase swap unmounts the PhoneInput: its state goes. */
function unmountPhoneInput() {
  for (const key of [...h.hooks.byPath.keys()]) if (key.includes('PhoneInput')) h.hooks.byPath.delete(key);
}

function numberField() {
  const field = byName(page(), 'Phone number', 'input');
  expect(field.props.type).toBe('tel');
  return field;
}

function continueButton(): Node {
  return byName(page(), 'Continue', 'button');
}

async function enterNumberAndContinue(local: string) {
  change(numberField(), local);
  page();
  await click(continueButton());
  return page();
}

async function typeCode(code: string) {
  for (const [index, digit] of [...code].entries()) {
    change(byName(page(), `Digit ${index + 1}`, 'input'), digit);
    await settle();
  }
  return page();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  net.signInWithOtp = vi.fn(async () => ({ data: {}, error: null }));
  net.verify = vi.fn(async () => signedIn);
  net.push = vi.fn();
  net.refresh = vi.fn();
  onBack = undefined;
  next = '/dashboard';
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('phone sign-in', () => {
  it('CONTROL-F406CA0D30ED the phone number field builds the E.164 number from the picked country and the typed digits', async () => {
    // The open country list listens for an outside click on the document.
    vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    let tree = page();
    expect(text(tree)).toContain('What’s your phone number?');
    // The country picker starts on the United States.
    const picker = byName(tree, 'Country: United States', 'button');
    await click(picker);
    tree = page();
    const uk = nodes(tree).find((n) => n.type === 'button' && n.props.role === 'option' && text(n).includes('United Kingdom'));
    expect(uk).toBeDefined();
    await click(uk!);
    tree = page();
    expect(byName(tree, 'Country: United Kingdom', 'button')).toBeDefined();

    // Continue is off until the field holds a plausible number.
    expect(continueButton().props.disabled).toBe(true);
    change(numberField(), '7700 900 123');
    page();
    const hidden = nodes(page()).find((n) => n.type === 'input' && n.props.name === 'phone');
    expect(hidden?.props.value).toBe('+447700900123');
    expect(continueButton().props.disabled).toBe(false);

    await click(continueButton());
    expect(net.signInWithOtp).toHaveBeenCalledWith({ phone: '+447700900123' });
  });

  it('CONTROL-B553AD993762 Continue texts a code to the number and moves to the code step, and shows a readable error when sending fails', async () => {
    net.signInWithOtp = vi.fn(async () => ({ data: {}, error: { code: 'phone_provider_disabled', message: 'Phone provider disabled' } }));
    change(numberField(), '(415) 555-0134');
    page();
    const button = continueButton();
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    await click(button);
    let tree = page();
    expect(net.signInWithOtp).toHaveBeenCalledWith({ phone: '+14155550134' });
    expect(h.toasts.error).toEqual(['Phone sign-in isn’t available right now. Try another way to sign in.']);
    expect(text(tree)).toContain('What’s your phone number?');
    expect(continueButton().props.disabled).toBe(false);

    // Pending: while the SMS request is out the button is busy and cannot be pressed twice.
    const send = deferred<{ data: object; error: null }>();
    net.signInWithOtp = vi.fn(() => send.promise);
    const pressed = click(continueButton());
    tree = page();
    expect(continueButton().props['data-loading']).toBe(true);
    expect(continueButton().props.disabled).toBe(true);
    send.resolve({ data: {}, error: null });
    await pressed;
    tree = page();
    expect(net.signInWithOtp).toHaveBeenCalledTimes(1);
    expect(text(tree)).toContain('Enter the code we sent you');
    expect(text(tree)).toContain('We sent a 6-digit code to +14155550134.');
    expect(text(tree)).toContain('Resend code in 00:30');
  });

  it('CONTROL-834B73948889 Back leaves the phone form through the parent’s onBack, and is absent when there is nowhere to go back to', async () => {
    let tree = page();
    expect(nodes(tree).some((n) => n.type === 'button' && text(n).trim() === 'Back')).toBe(false);

    onBack = vi.fn();
    resetHookSlots(h.hooks);
    tree = page();
    const back = byName(tree, 'Back', 'button');
    expect(back.props.type).toBe('button');
    await click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(net.signInWithOtp).not.toHaveBeenCalled();
  });

  it('CONTROL-6081DE964F0B typing the six digits of the code verifies it on its own and signs the person in to the next route', async () => {
    await enterNumberAndContinue('415 555 0134');
    let tree = page();
    expect(byName(tree, 'Verification code')).toBeDefined();
    expect(byName(tree, 'Verify & continue', 'button').props.disabled).toBe(true);
    // Non-digits are dropped, not stored.
    change(byName(page(), 'Digit 1', 'input'), 'x');
    tree = page();
    expect(byName(tree, 'Digit 1', 'input').props.value).toBe('');

    tree = await typeCode('482913');
    expect(net.verify).toHaveBeenCalledTimes(1);
    expect(net.verify.mock.calls[0][0]).toEqual({ phone: '+14155550134', token: '482913' });
    expect(net.push).toHaveBeenCalledWith('/dashboard');
    expect(net.refresh).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-C5EBCD7675F1 Verify & continue re-submits the typed code after a rejected attempt and signs the person in', async () => {
    await enterNumberAndContinue('415 555 0134');
    net.verify = vi.fn(async () => ({ data: { user: null, session: null }, error: { code: 'otp_expired', message: 'Token has expired or is invalid' } }));
    let tree: ReactNode = await typeCode('135790');
    expect(net.verify).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual(['That code didn’t work. Check it, or send a new one.']);
    expect(net.push).not.toHaveBeenCalled();

    const verify = byName(tree, 'Verify & continue', 'button');
    expect(verify.props.type).toBe('button');
    expect(verify.props.disabled).toBe(false);
    const answer = deferred<typeof signedIn>();
    net.verify = vi.fn(() => answer.promise);
    const pressed = click(verify);
    tree = page();
    expect(byName(tree, 'Verify & continue', 'button').props['data-loading']).toBe(true);
    answer.resolve(signedIn);
    await pressed;
    expect(net.verify).toHaveBeenCalledTimes(1);
    expect(net.verify.mock.calls[0][0]).toEqual({ phone: '+14155550134', token: '135790' });
    expect(net.push).toHaveBeenCalledWith('/dashboard');
  });

  it('CONTROL-BD000A60CC96 Resend code is offered once the countdown ends and texts a fresh code to the same number', async () => {
    let tree: ReactNode = await enterNumberAndContinue('415 555 0134');
    expect(text(tree)).toContain('Resend code in 00:30');
    expect(nodes(tree).some((n) => n.type === 'button' && text(n) === 'Resend code')).toBe(false);
    vi.advanceTimersByTime(10_000);
    tree = page();
    expect(text(tree)).toContain('Resend code in 00:20');
    vi.advanceTimersByTime(20_000);
    tree = page();
    const resend = byName(tree, 'Resend code', 'button');
    expect(resend.props.type).toBe('button');
    expect(resend.props.disabled).toBe(false);

    await click(resend);
    tree = page();
    expect(net.signInWithOtp).toHaveBeenCalledTimes(2);
    expect(net.signInWithOtp).toHaveBeenLastCalledWith({ phone: '+14155550134' });
    expect(h.toasts.success).toEqual(['Code sent']);
    expect(text(tree)).toContain('Resend code in 00:30');
  });

  it('CONTROL-34851EBDED44 Use a different number returns to an empty phone step without sending anything', async () => {
    let tree: ReactNode = await enterNumberAndContinue('415 555 0134');
    change(byName(tree, 'Digit 1', 'input'), '4');
    await settle();
    tree = page();
    expect(byName(tree, 'Digit 1', 'input').props.value).toBe('4');
    const different = byName(tree, 'Use a different number', 'button');
    expect(different.props.type).toBe('button');
    await click(different);
    unmountPhoneInput();
    tree = page();
    expect(text(tree)).toContain('What’s your phone number?');
    expect(has(tree, 'Enter the code we sent you')).toBe(false);
    expect(numberField().props.value).toBe('');
    expect(continueButton().props.disabled).toBe(true);
    expect(net.signInWithOtp).toHaveBeenCalledTimes(1);
    expect(net.verify).not.toHaveBeenCalled();

    // A new number goes through Continue to its own code step.
    tree = await enterNumberAndContinue('212 555 0188');
    expect(net.signInWithOtp).toHaveBeenLastCalledWith({ phone: '+12125550188' });
    expect(text(tree)).toContain('We sent a 6-digit code to +12125550188.');
    expect(byName(tree, 'Digit 1', 'input').props.value).toBe('');
  });
});
