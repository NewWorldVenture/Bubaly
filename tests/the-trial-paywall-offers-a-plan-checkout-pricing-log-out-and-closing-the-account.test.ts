// components/app/trial-paywall-gate.tsx — the paywall the (app) layout shows
// over every route once a family's free trial has ended unpaid. It offers the
// two annual plans (each row's Choose starts a Stripe checkout), a link to the
// full pricing page, a log-out form and closing the account. Every control is
// driven here the way a user would, and the outcome is read back from what the
// screen shows, the request sent, the toasts and where the browser is sent.
//
// The REAL TrialPaywallGate (and its real SignOutForm), rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// close-account server action, the checkout network, the router, the browser
// session store, toast, the locale provider and the UI primitives.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { BASIC_ANNUAL_CENTS, PLUS_ANNUAL_CENTS } from '@/lib/constants/plans';
import { PLAN_CURRENCY } from '@/lib/marketing/value';
import { formatCents } from '@/lib/wallet/ledger';
import { byName, click, form, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const mocks = vi.hoisted(() => ({
  closeAccountAction: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  signOut: vi.fn(),
  signedOut: vi.fn(),
  confirm: vi.fn(),
  reload: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: mocks.replace, refresh: mocks.refresh }) }));
// The browser's session cookies, which SignOutForm reads and clears.
vi.mock('@/lib/auth/browser-signout', () => ({
  captureSignOutIntent: () => ({ kind: 'session', userId: 'user-1', sessionId: 'session-1' }),
  signOutBrowserSession: (intent: unknown) => mocks.signOut(intent),
  isBrowserSignedOut: () => mocks.signedOut(),
}));
vi.mock('@/app/(app)/account/actions', () => ({ closeAccountAction: () => mocks.closeAccountAction() }));

const { TrialPaywallGate } = await import('@/components/app/trial-paywall-gate');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const perYear = (cents: number) => t('trialPaywallGate.pricePerYear', { amount: formatCents(cents, PLAN_CURRENCY, 'en-US') });

type Location = { href: string; reload: typeof mocks.reload; pathname: string; search: string };
let location: Location;

beforeEach(() => {
  vi.clearAllMocks();
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  location = { href: 'https://app.example/dashboard', reload: mocks.reload, pathname: '/dashboard', search: '' };
  mocks.confirm.mockReturnValue(true);
  mocks.signedOut.mockReturnValue(true);
  vi.stubGlobal('window', { confirm: mocks.confirm, location, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(TrialPaywallGate, { trialEndsAt: '2026-12-01T00:00:00Z' }));

/** The plan row whose name the user reads. */
function planRow(tree: ReactNode, name: string): Node {
  const rows = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).includes('p-3.5')
    && nodes(node).some((child) => child.type === 'p' && String(child.props.className).includes('font-bold') && text(child).startsWith(`${name} `)));
  expect(rows).toHaveLength(1);
  return rows[0];
}
function chooseIn(row: Node): Node {
  const buttons = nodes(row).filter((node) => node.type === 'button');
  expect(buttons).toHaveLength(1);
  return buttons[0];
}
const closeButton = (tree: ReactNode) => byName(tree, t('trialPaywallGate.closeAccount'), 'button');

/** A response the way fetch hands it back. */
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const sentBody = (call: number) => JSON.parse(String((mocks.fetch.mock.calls[call][1] as { body: string }).body));

describe('the trial paywall', () => {
  it('CONTROL-A49F8298AE93 Choose on Family Basic starts the Basic annual checkout, shows it is starting, and sends the browser to Stripe', async () => {
    const tree = screen();
    expect(nodes(tree).find((node) => node.props.role === 'dialog')?.props['aria-modal']).toBe('true');
    expect(text(tree)).toContain(t('trialPaywallGate.yourFreeTrialHasEnded'));
    const basic = planRow(tree, t('trialPaywallGate.familyBasic'));
    expect(text(basic)).toContain(perYear(BASIC_ANNUAL_CENTS));
    expect(text(basic)).toContain(t('trialPaywallGate.basicTagline'));
    const choose = chooseIn(basic);
    expect(choose.props.disabled).toBe(false);

    const answer = deferred<ReturnType<typeof reply>>();
    mocks.fetch.mockReturnValueOnce(answer.promise);
    const running = (choose.props.onClick as () => Promise<void>)();

    // While the checkout is being made: this row is busy, closing is held.
    const pending = screen();
    const busyChoose = chooseIn(planRow(pending, t('trialPaywallGate.familyBasic')));
    expect(busyChoose.props.disabled).toBe(true);
    expect(busyChoose.props['aria-busy']).toBe(true);
    expect(text(busyChoose)).toContain('Starting');
    expect(chooseIn(planRow(pending, t('trialPaywallGate.familyPlus'))).props.disabled).toBe(false);
    expect(closeButton(pending).props.disabled).toBe(true);

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0][0]).toBe('/api/billing/checkout');
    expect((mocks.fetch.mock.calls[0][1] as { method: string }).method).toBe('POST');
    expect(sentBody(0)).toEqual({ plan: 'basic_annual' });

    answer.resolve(reply(200, { url: 'https://checkout.stripe.test/c/basic' }));
    await running;
    expect(location.href).toBe('https://checkout.stripe.test/c/basic');
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-5FB5C7F37995 Choose on Family+ starts the Plus annual checkout, and a refused checkout says why and lets the family try again', async () => {
    const tree = screen();
    const plus = planRow(tree, t('trialPaywallGate.familyPlus'));
    expect(text(plus)).toContain(perYear(PLUS_ANNUAL_CENTS));
    expect(text(plus)).toContain(t('trialPaywallGate.plusTagline'));

    mocks.fetch.mockResolvedValueOnce(reply(400, { error: 'Your card was declined.' }));
    await click(chooseIn(plus));

    expect(sentBody(0)).toEqual({ plan: 'plus_annual' });
    expect(h.toasts.error).toEqual(['Your card was declined.']);
    expect(location.href).toBe('https://app.example/dashboard');
    const after = screen();
    expect(chooseIn(planRow(after, t('trialPaywallGate.familyPlus'))).props.disabled).toBe(false);
    expect(closeButton(after).props.disabled).toBe(false);

    // A network failure falls back to the catalogue's sentence.
    mocks.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(chooseIn(planRow(after, t('trialPaywallGate.familyPlus'))));
    expect(h.toasts.error).toEqual(['Your card was declined.', t('trialPaywallGate.couldNotStartCheckoutPlease')]);
    expect(sentBody(1)).toEqual({ plan: 'plus_annual' });
  });

  it('CONTROL-E6F46978EE9E a plan row\'s button is disabled and marked busy only while its own checkout is starting', async () => {
    const tree = screen();
    const basic = chooseIn(planRow(tree, t('trialPaywallGate.familyBasic')));
    const plus = chooseIn(planRow(tree, t('trialPaywallGate.familyPlus')));
    expect(basic).not.toBe(plus);
    for (const button of [basic, plus]) {
      expect(button.props.type).toBe('button');
      expect(button.props.disabled).toBe(false);
      expect(button.props['aria-busy']).toBe(false);
    }

    const answer = deferred<ReturnType<typeof reply>>();
    mocks.fetch.mockReturnValueOnce(answer.promise);
    const running = (plus.props.onClick as () => Promise<void>)();
    const pending = screen();
    const busyPlus = chooseIn(planRow(pending, t('trialPaywallGate.familyPlus')));
    expect(busyPlus.props.disabled).toBe(true);
    expect(busyPlus.props['aria-busy']).toBe(true);
    const idleBasic = chooseIn(planRow(pending, t('trialPaywallGate.familyBasic')));
    expect(idleBasic.props['aria-busy']).toBe(false);

    // A second click while one checkout is in flight starts nothing.
    await click(idleBasic);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);

    answer.resolve(reply(500, {}));
    await running;
    const settled = screen();
    expect(chooseIn(planRow(settled, t('trialPaywallGate.familyPlus'))).props.disabled).toBe(false);
    expect(chooseIn(planRow(settled, t('trialPaywallGate.familyPlus'))).props['aria-busy']).toBe(false);
    expect(h.toasts.error).toEqual([t('trialPaywallGate.couldNotStartCheckoutPlease')]);
  });

  it('CONTROL-04B9A4E4899E the See all plans link goes to the public pricing page', () => {
    const tree = screen();
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const pricing = byName(tree, t('trialPaywallGate.seeAllPlansMonthlyPricing'), 'a');
    expect(pricing).toBe(links[0]);
    expect(pricing.props.href).toBe('/pricing');
    // A marketing route, so the paywall (which covers every (app) route) does not cover it.
    expect(existsSync('app/(marketing)/pricing/page.tsx')).toBe(true);
  });

  it('CONTROL-792941B051B1 the log-out form posts to the sign-out route and, once the browser session is cleared, goes to the login page', async () => {
    const tree = screen();
    const signOut = form(tree);
    expect(signOut.props.action).toBe('/auth/signout');
    expect(signOut.props.method).toBe('post');
    expect(nodes(signOut).some((node) => node === byName(tree, t('trialPaywallGate.logOut'), 'button'))).toBe(true);

    mocks.signOut.mockReturnValue({ status: 'signed-out' });
    await submit(signOut);

    expect(mocks.signOut).toHaveBeenCalledWith({ kind: 'session', userId: 'user-1', sessionId: 'session-1' });
    expect(mocks.replace).toHaveBeenCalledWith('/login');
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    const after = screen();
    expect(form(after).props['aria-busy']).toBe(true);
  });

  it('CONTROL-414472FBC2DB the Log out button is the form\'s submit, named Log out, and is disabled while signing out', async () => {
    const tree = screen();
    const logOut = byName(tree, t('trialPaywallGate.logOut'), 'button');
    expect(logOut.props.type).toBe('submit');
    expect(logOut.props.disabled).toBe(false);
    expect(nodes(form(tree)).includes(logOut)).toBe(true);

    mocks.signOut.mockReturnValue({ status: 'signed-out' });
    await submit(form(tree));
    expect(byName(screen(), t('trialPaywallGate.logOut'), 'button').props.disabled).toBe(true);
  });

  it('CONTROL-66A23A76642F Close account asks first, closes on yes and says so, does nothing on no, and shows a refusal', async () => {
    const tree = screen();
    const close = closeButton(tree);
    expect(close.props.type).toBe('button');
    expect(close.props.disabled).toBe(false);

    // No: nothing is closed.
    mocks.confirm.mockReturnValueOnce(false);
    await click(close);
    expect(mocks.confirm).toHaveBeenCalledWith(t('trialPaywallGate.closeYourAccountNothingIs'));
    expect(mocks.closeAccountAction).not.toHaveBeenCalled();

    // Refused by the server: the reason is shown and the page stays.
    mocks.closeAccountAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent can close the account.' });
    await click(closeButton(screen()));
    expect(mocks.closeAccountAction).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual(['Only a parent can close the account.']);
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(closeButton(screen()).props.disabled).toBe(false);

    // Yes, and it closes: the family is told, and the page reloads onto the closed-account gate.
    const answer = deferred<{ ok: true }>();
    mocks.closeAccountAction.mockReturnValueOnce(answer.promise);
    const running = (closeButton(screen()).props.onClick as () => Promise<void>)();
    await Promise.resolve();
    expect(closeButton(screen()).props.disabled).toBe(true);
    answer.resolve({ ok: true });
    await running;
    expect(mocks.closeAccountAction).toHaveBeenCalledTimes(2);
    expect(h.toasts.success).toEqual([t('trialPaywallGate.yourAccountIsClosedYour')]);
    expect(mocks.reload).toHaveBeenCalledTimes(1);
  });
  it('CONTROL-66A23A76642F a close that cannot reach the server says so and leaves the plans and Close account usable', async () => {
    mocks.closeAccountAction.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(closeButton(screen()));
    expect(mocks.closeAccountAction).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual([t('account.couldNotCloseTheAccount')]);
    expect(mocks.reload).not.toHaveBeenCalled();

    const after = screen();
    expect(closeButton(after).props.disabled).toBe(false);
    // The paywall is not stuck: a plan can still be chosen.
    mocks.fetch.mockResolvedValueOnce(reply(200, { url: 'https://checkout.stripe.test/c/plus' }));
    await click(chooseIn(planRow(after, t('trialPaywallGate.familyPlus'))));
    expect(sentBody(0)).toEqual({ plan: 'plus_annual' });
    expect(location.href).toBe('https://checkout.stripe.test/c/plus');
  });
});
