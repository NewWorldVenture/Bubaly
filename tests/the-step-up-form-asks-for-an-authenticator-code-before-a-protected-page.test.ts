// components/auth/step-up-form.tsx — the step-up prompt. It reads the member's
// authenticator factors, takes six digits, swaps the session for an aal2 one
// with `challengeAndVerify`, then goes back to the page that asked (a full
// navigation) or, in place inside a gate, hands back with `onVerified`. It also
// offers a way back and a sign-out form.
//
// The REAL StepUpForm, with its real OtpInput, MfaErrorNotice and SignOutForm,
// rendered with tests/helpers/module-harness.tsx. Only module boundaries are
// replaced: the Supabase browser client (its auth.mfa calls), the router, the
// browser sign-out session helpers, window.location, the locale provider and
// the Button primitive.
import { createElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Fn = Mock<(...args: unknown[]) => unknown>;

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const m = vi.hoisted(() => ({
  listFactors: null as unknown as Fn,
  challengeAndVerify: null as unknown as Fn,
  push: null as unknown as Fn,
  replace: null as unknown as Fn,
  refresh: null as unknown as Fn,
  signOut: null as unknown as Fn,
  signedOut: true,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { mfa: {
    listFactors: (...args: unknown[]) => m.listFactors(...args),
    challengeAndVerify: (...args: unknown[]) => m.challengeAndVerify(...args),
  } } }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: m.push, replace: m.replace, refresh: m.refresh }),
}));
vi.mock('@/lib/auth/browser-signout', () => ({
  captureSignOutIntent: () => ({ kind: 'session', userId: 'user-1', sessionId: 'session-1' }),
  isBrowserSignedOut: () => m.signedOut,
  signOutBrowserSession: (...args: unknown[]) => m.signOut(...args),
}));

const { StepUpForm } = await import('@/components/auth/step-up-form');
const { OtpInput } = await import('@/components/ui/otp-input');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const TOTP = { id: 'factor-totp-1', factor_type: 'totp', status: 'verified', friendly_name: 'Phone', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const PENDING = { ...TOTP, id: 'factor-pending', status: 'unverified' };

const assign = vi.fn();
const logged = vi.spyOn(console, 'error');

let element: ReactElement;

function draw(): ReactNode {
  return render(h.hooks, element);
}

async function mount(props: Record<string, unknown>): Promise<ReactNode> {
  element = createElement(StepUpForm as unknown as (p: Record<string, unknown>) => ReactNode, props);
  draw();
  await settle();
  return draw();
}

const digit = (tree: ReactNode, n: number): Node => byName(tree, t('phoneAuth.digitN', { n }), 'input');
/** Call the OtpInput element's onChange (the form's setCode) as the boxes do. */
function setCodeThroughOtpInput(props: Record<string, unknown>, code: string): void {
  const s = h.hooks;
  const saved = { slots: s.slots, cursor: s.cursor, pending: s.pending };
  s.slots = s.byPath.get('root>StepUpForm')!;
  s.cursor = 0;
  let out: ReactNode;
  try {
    out = (StepUpForm as unknown as (p: Record<string, unknown>) => ReactNode)(props);
  } finally {
    s.slots = saved.slots;
    s.cursor = saved.cursor;
    s.pending = saved.pending;
  }
  const otp = nodes(out).find((node) => node.type === OtpInput);
  expect(otp).toBeDefined();
  (otp!.props.onChange as (next: string) => void)(code);
}

const continueButton = (tree: ReactNode) => byName(tree, t('stepUp.continue'), 'button');

/** Type one digit per box, re-rendering between keys as React would. */
async function typeCode(code: string): Promise<ReactNode> {
  let tree = draw();
  for (const [index, d] of [...code].entries()) {
    change(digit(tree, index + 1), d);
    await settle();
    tree = draw();
  }
  return tree;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  m.listFactors = vi.fn(async () => ({ data: { all: [PENDING, TOTP], totp: [TOTP] }, error: null }));
  m.challengeAndVerify = vi.fn(async () => ({ data: { access_token: 'x' }, error: null }));
  m.push = vi.fn();
  m.replace = vi.fn();
  m.refresh = vi.fn();
  m.signOut = vi.fn(() => ({ status: 'signed-out' }));
  m.signedOut = true;
  assign.mockReset();
  vi.stubGlobal('window', { location: { assign } });
  logged.mockReset().mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  logged.mockReset();
});

describe('the step-up form', () => {
  it('CONTROL-4992C5647183 the six-box code input is labelled, and filling the last box verifies the code against the verified factor and returns to the page that asked', async () => {
    const tree = await mount({ next: '/finance?tab=budget', serverReadFailed: false });
    expect(text(tree)).toContain(t('stepUp.title'));
    expect(m.listFactors).toHaveBeenCalledTimes(1);

    const group = nodes(tree).find((node) => node.props.role === 'group');
    expect(group?.props['aria-label']).toBe(t('stepUp.codeLabel'));
    const boxes = nodes(group).filter((node) => node.type === 'input');
    expect(boxes).toHaveLength(6);
    expect(boxes[0]).toBe(digit(tree, 1));
    expect(boxes[0].props.autoComplete).toBe('one-time-code');
    expect(boxes[0].props.inputMode).toBe('numeric');
    expect(boxes[0].props.disabled).toBe(false);

    // A partial code does nothing on its own.
    let after: ReactNode = await typeCode('48215');
    expect(digit(after, 5).props.value).toBe('5');
    expect(m.challengeAndVerify).not.toHaveBeenCalled();

    // The sixth digit completes the code and submits it without a click.
    change(digit(after, 6), '7');
    await settle();
    after = draw();
    expect(m.challengeAndVerify).toHaveBeenCalledTimes(1);
    expect(m.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'factor-totp-1', code: '482157' });
    expect(assign).toHaveBeenCalledWith('/finance?tab=budget');
    // While the browser navigates, the boxes and the button stay locked.
    expect(digit(after, 1).props.disabled).toBe(true);
    expect(continueButton(after).props.disabled).toBe(true);
  });

  it('CONTROL-7753B9C32536 a refused code shows the error notice and clears the boxes; a failed factor read shows the notice with a Try again that reads again', async () => {
    m.challengeAndVerify = vi.fn(async () => ({ data: null, error: { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' } }));
    let tree: ReactNode = await mount({ next: '/vault', serverReadFailed: false });
    tree = await typeCode('111111');
    expect(m.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'factor-totp-1', code: '111111' });
    expect(assign).not.toHaveBeenCalled();
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(text(alert)).toContain(t('securityPanel.errorInvalidCode'));
    // A wrong code has no retry: the person types another code.
    expect(nodes(alert).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(digit(tree, 1).props.value).toBe('');
    expect(digit(tree, 1).props.disabled).toBe(false);
    expect(continueButton(tree).props.disabled).toBe(true);

    // A factor read that fails: no boxes, the notice with Supabase's words and a retry.
    resetHookSlots(h.hooks);
    m.listFactors = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } })
      .mockResolvedValueOnce({ data: { all: [TOTP] }, error: null });
    tree = await mount({ next: '/vault', serverReadFailed: false });
    expect(nodes(tree).some((node) => node.props.role === 'group')).toBe(false);
    expect(text(tree)).toContain(t('securityPanel.errorNetwork'));
    expect(text(tree)).toContain(t('securityPanel.supabaseSaid', { message: 'Failed to fetch' }));
    expect(text(tree)).not.toContain(t('stepUp.loading'));
    const retry = byName(tree, t('securityPanel.tryAgain'), 'button');
    expect(retry.props.type).toBe('button');
    await click(retry);
    draw();
    await settle();
    tree = draw();
    expect(m.listFactors).toHaveBeenCalledTimes(2);
    expect(text(tree)).not.toContain(t('securityPanel.errorNetwork'));
    expect(digit(tree, 1).props.disabled).toBe(false);
  });

  it('CONTROL-CAA82B27525A the Continue button stays disabled until a six-digit code is in, then verifies that code and hands back in place', async () => {
    // A gate renders the form in place: a verified code hands back instead of navigating.
    const onVerified = vi.fn();
    const onBack = vi.fn();
    let tree: ReactNode = await mount({ serverReadFailed: false, onVerified, onBack });
    expect(continueButton(tree).props.type).toBe('button');
    expect(continueButton(tree).props.disabled).toBe(true);
    expect(continueButton(tree).props['data-loading']).toBe(false);

    // Five digits typed box by box: still disabled, nothing sent.
    for (const [index, d] of [...'73019'].entries()) {
      change(digit(tree, index + 1), d);
      tree = draw();
    }
    expect(continueButton(tree).props.disabled).toBe(true);
    expect(m.challengeAndVerify).not.toHaveBeenCalled();

    // Every box hands the whole code to the form's own setter (OtpInput's
    // onChange). A six-digit code that reaches the form without the boxes'
    // onComplete (the case the button exists for) is that setter alone.
    setCodeThroughOtpInput({ serverReadFailed: false, onVerified, onBack }, '730192');
    tree = draw();
    expect(digit(tree, 6).props.value).toBe('2');
    expect(m.challengeAndVerify).not.toHaveBeenCalled();
    expect(continueButton(tree).props.disabled).toBe(false);

    // Hold the verify open so the pending state is visible.
    let release: (value: { data: unknown; error: null }) => void = () => {};
    m.challengeAndVerify = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    const pending = (continueButton(tree).props.onClick as () => Promise<void>)();
    tree = draw();
    expect(m.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'factor-totp-1', code: '730192' });
    expect(continueButton(tree).props['data-loading']).toBe(true);
    expect(continueButton(tree).props.disabled).toBe(true);
    expect(byName(tree, t('stepUp.notNow'), 'button').props.disabled).toBe(true);
    release({ data: {}, error: null });
    await pending;
    await settle();
    tree = draw();
    expect(onVerified).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled();
    // Handed back: the boxes are empty and unlocked for the next ask.
    expect(digit(tree, 1).props.value).toBe('');
    expect(continueButton(tree).props.disabled).toBe(true);
    expect(continueButton(tree).props['data-loading']).toBe(false);
  });

  it('CONTROL-59A8DC696E91 the Back to dashboard button pushes the dashboard, and in a gate the same slot is Not now and hands back', async () => {
    let tree: ReactNode = await mount({ next: '/vault', serverReadFailed: true });
    expect(text(nodes(tree).find((node) => node.props.role === 'alert'))).toBe(t('stepUp.couldNotRead'));
    const back = byName(tree, t('stepUp.back'), 'button');
    expect(back.props.disabled).toBe(false);
    await click(back);
    expect(m.push).toHaveBeenCalledWith('/dashboard');
    expect(assign).not.toHaveBeenCalled();

    resetHookSlots(h.hooks);
    const onBack = vi.fn();
    tree = await mount({ serverReadFailed: false, onVerified: vi.fn(), onBack, titleId: 'gate-title', description: 'Billing needs a code.' });
    expect(nodes(tree).find((node) => node.type === 'h1')?.props.id).toBe('gate-title');
    expect(text(tree)).toContain('Billing needs a code.');
    expect(() => byName(tree, t('stepUp.back'), 'button')).toThrow();
    await click(byName(tree, t('stepUp.notNow'), 'button'));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(m.push).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-105422D391EC the sign-out form posts to /auth/signout and, submitted, signs this browser out and goes to login', async () => {
    let tree: ReactNode = await mount({ next: '/vault', serverReadFailed: false });
    const signOutForm = nodes(tree).find((node) => node.type === 'form');
    expect(signOutForm?.props.action).toBe('/auth/signout');
    expect(signOutForm?.props.method).toBe('post');
    expect(signOutForm?.props['aria-busy']).toBe(false);
    await (signOutForm!.props.onSubmit as (e: unknown) => unknown)({ preventDefault() {} });
    tree = draw();
    expect(m.signOut).toHaveBeenCalledWith({ kind: 'session', userId: 'user-1', sessionId: 'session-1' });
    expect(m.replace).toHaveBeenCalledWith('/login');
    expect(m.refresh).toHaveBeenCalledTimes(1);
    expect(nodes(tree).find((node) => node.type === 'form')?.props['aria-busy']).toBe(true);
  });

  it('CONTROL-0BC8A1F9359D the Sign out instead button is the sign-out form\'s submit and locks while signing out', async () => {
    let tree: ReactNode = await mount({ next: '/vault', serverReadFailed: false });
    const signOutForm = nodes(tree).find((node) => node.type === 'form')!;
    const button = byName(signOutForm, t('stepUp.signOut'), 'button');
    expect(button.props.type).toBe('submit');
    expect(button.props.disabled).toBe(false);
    // The browser submits the button's form.
    await (signOutForm.props.onSubmit as (e: unknown) => unknown)({ preventDefault() {} });
    tree = draw();
    expect(m.signOut).toHaveBeenCalledTimes(1);
    expect(byName(tree, t('stepUp.signOut'), 'button').props.disabled).toBe(true);
  });
});
