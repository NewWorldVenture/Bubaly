// components/app/upgrade-modal.tsx — the dialog a member sees on tapping a
// locked feature. It names the feature and the plan that unlocks it, and lets a
// family admin (parent) start Stripe checkout for that plan monthly or yearly;
// every other role reads "ask a family admin". "Compare all plans" goes to
// /pricing and "Maybe later" closes it.
//
// The REAL UpgradeModal (and the real WithdrawalConsent, step-up and checkout
// reply handling inside it), rendered with tests/helpers/module-harness.tsx
// inside a host that owns `open` the way components/app/app-shell.tsx does.
// Only module boundaries are replaced: react's hooks (slots), the locale
// provider, app context, toast, the UI primitives, next/link, the delivered-value
// server action and the network (`fetch`, `window.location`).
import { createElement, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { formatCents } from '@/lib/wallet/ledger';
import { WITHDRAWAL_CONSENT_CODE } from '@/lib/billing/withdrawal-consent';
import { BASIC_MONTHLY_CENTS, PLUS_ANNUAL_CENTS, PLUS_MONTHLY_CENTS, PLANS } from '@/lib/constants/plans';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const role = vi.hoisted(() => ({ current: 'parent' as string }));
const valueAction = vi.hoisted(() => ({ load: null as null | (() => Promise<unknown>) }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/app-context', () => ({ useApp: () => ({ ...h.app, role: role.current }) }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// The delivered-value summary mounted inside the dialog reads through this
// server action; the session-bound read itself is covered by its own tests.
vi.mock('@/app/(app)/dashboard/billing/value-actions', () => ({
  loadFamilyDeliveredValueAction: () => valueAction.load!(),
}));

const { UpgradeModal } = await import('@/components/app/upgrade-modal');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const usd = (cents: number) => formatCents(cents, 'USD', 'en-US');
const BASIC = PLANS.find((p) => p.id === 'basic')!;
const PLUS = PLANS.find((p) => p.id === 'plus')!;

type Reply = { status?: number; body: Record<string, unknown> };
let fetchMock: ReturnType<typeof vi.fn>;
let location: { href: string; pathname: string; search: string; assign: ReturnType<typeof vi.fn> };

/** Answer the next checkout POST with `reply`. */
function replyWith(...replies: Reply[]) {
  for (const reply of replies) {
    fetchMock.mockImplementationOnce(async () => ({ status: reply.status ?? 200, json: async () => reply.body }));
  }
}

/** The checkout requests the modal sent, decoded. */
const requests = () => fetchMock.mock.calls.map(([url, init]) => ({
  url, method: (init as RequestInit).method, body: JSON.parse(String((init as RequestInit).body)) as unknown,
}));

// The host owns which locked feature is open, as app-shell.tsx does: the modal
// stays mounted and `open` follows that choice; onClose clears it.
type Locked = { label: string; level: number };
let openFeature: (feature: Locked | null) => void = () => {};
function Host({ first }: { first: Locked | null }) {
  const [feature, setFeature] = useState<Locked | null>(first);
  openFeature = setFeature;
  return createElement(UpgradeModal, {
    open: feature !== null,
    onClose: () => setFeature(null),
    featureLabel: feature?.label,
    requiredLevel: feature?.level ?? 1,
  });
}

let first: Locked | null;
const screen = () => render(h.hooks, createElement(Host, { first }));
const dialog = (tree: ReactNode) => nodes(tree).find((node) => node.props.role === 'dialog');
const monthlyButton = (tree: ReactNode) => byName(tree, new RegExp(`${t('upgradeModal.chooseMonthly')}$`), 'button');
const annualButton = (tree: ReactNode) => byName(tree, new RegExp(`${t('upgradeModal.chooseAnnual')}$`), 'button');
const buttonsBy = (tree: ReactNode, label: string) => nodes(tree).filter((node) => node.type === 'button' && text(node).startsWith(label));

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  role.current = 'parent';
  first = { label: 'Recipes', level: 1 };
  valueAction.load = async () => ({ familyId: h.app.familyId, result: { available: true, data: { actions: 3, minutes: 45, hours: 1, undatedCompletedRuns: 0 } } });
  fetchMock = vi.fn(async () => { throw new Error('unexpected checkout request'); });
  vi.stubGlobal('fetch', fetchMock);
  location = { href: 'https://app.invalid/dashboard/recipes', pathname: '/dashboard/recipes', search: '', assign: vi.fn() };
  vi.stubGlobal('window', { location });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the upgrade modal', () => {
  it('CONTROL-124D7A3ACDD1 the dialog names the locked feature and its plan, and its own onClose closes it', async () => {
    let tree = screen();
    await settle();
    tree = screen();
    const modal = dialog(tree)!;
    expect(modal.props['aria-label']).toBe(t('upgradeModal.unlockFeature', { feature: 'Recipes' }));
    expect(has(tree, BASIC.name)).toBe(true);
    expect(has(tree, t('planOutcomes.heading'))).toBe(true);
    // The delivered-value summary mounted inside the open dialog read through its action.
    expect(has(tree, t('billingValue.heading'))).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    // Escape / backdrop: the Modal's own onClose.
    (modal.props.onClose as () => void)();
    expect(dialog(screen())).toBeUndefined();

    // Without a feature label the title offers the plan itself.
    first = null;
    resetHookSlots(h.hooks);
    screen();
    openFeature({ label: '', level: 2 });
    expect(dialog(screen())!.props['aria-label']).toBe(t('upgradeModal.upgradeToPlan', { plan: PLUS.name }));
  });

  it('CONTROL-2CEFDD84D6DC the monthly button starts monthly checkout for the tier the feature needs and shows Redirecting while it waits', async () => {
    const tree = screen();
    const monthly = monthlyButton(tree);
    expect(text(monthly)).toContain(t('upgradeModal.monthly'));
    expect(text(monthly)).toContain(usd(BASIC_MONTHLY_CENTS));
    expect(monthly.props.disabled).toBe(false);

    let answer: (value: unknown) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const running = (monthly.props.onClick as () => Promise<void>)();
    const waiting = screen();
    // Both purchase buttons lock while the one request is out.
    const [monthlyNow] = buttonsBy(waiting, t('upgradeModal.monthly'));
    expect(text(monthlyNow)).toMatch(new RegExp(`${t('upgradeModal.redirecting')}$`));
    expect(monthlyNow.props.disabled).toBe(true);
    expect(annualButton(waiting).props.disabled).toBe(true);
    expect(allByName(waiting, new RegExp(`${t('upgradeModal.chooseMonthly')}$`), 'button')).toHaveLength(0);
    expect(requests()).toEqual([{ url: '/api/billing/checkout', method: 'POST', body: { plan: 'basic_monthly' } }]);

    answer({ status: 200, json: async () => ({ url: 'https://checkout.stripe.invalid/session-basic-monthly' }) });
    await running;
    await settle();
    expect(location.href).toBe('https://checkout.stripe.invalid/session-basic-monthly');
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-2CEFDD84D6DC a refused monthly checkout shows the server reason and unlocks the buttons again', async () => {
    first = { label: 'Medications', level: 2 };
    replyWith({ status: 503, body: { error: 'Billing is not set up yet.' } });
    await click(monthlyButton(screen()));

    expect(requests().map((r) => r.body)).toEqual([{ plan: 'plus_monthly' }]);
    expect(h.toasts.error).toEqual([describeDbError(new Error('Billing is not set up yet.'), t('upgradeModal.couldNotStartCheckout'))]);
    expect(h.toasts.error[0]).toContain('Billing is not set up yet.');
    const after = screen();
    expect(monthlyButton(after).props.disabled).toBe(false);
    expect(text(monthlyButton(after))).not.toContain(t('upgradeModal.redirecting'));
    expect(location.href).toBe('https://app.invalid/dashboard/recipes');
  });

  it('CONTROL-2CEFDD84D6DC an aal1 session is sent to the step-up page and brought back to the page it was on', async () => {
    replyWith({ status: 403, body: { error: 'Enter your code first.', stepUp: '/auth/step-up' } });
    location.pathname = '/dashboard/kitchen';
    location.search = '?tab=pantry';
    await click(monthlyButton(screen()));
    expect(location.assign).toHaveBeenCalledTimes(1);
    const to = String(location.assign.mock.calls[0][0]);
    expect(to).toContain(`next=${encodeURIComponent('/dashboard/kitchen?tab=pantry')}`);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-646B05D919B1 the annual button starts yearly checkout for the tier and an already-subscribed family is sent to the billing review', async () => {
    first = { label: 'Medications', level: 2 };
    const tree = screen();
    const annual = annualButton(tree);
    expect(text(annual)).toContain(t('upgradeModal.annual'));
    expect(text(annual)).toContain(t('upgradeModal.billedAnnually', { amount: usd(PLUS_ANNUAL_CENTS) }));
    expect(annual.props.disabled).toBe(false);

    replyWith({ status: 409, body: { error: 'Already subscribed', review: '/dashboard/billing?view=manage&reviewPlan=plus_annual' } });
    await click(annual);
    expect(requests().map((r) => r.body)).toEqual([{ plan: 'plus_annual' }]);
    expect(location.href).toBe('/dashboard/billing?view=manage&reviewPlan=plus_annual');
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-646B05D919B1 an EU buyer is asked to start now, and only a ticked box sends the annual request again with startNow', async () => {
    replyWith(
      { status: 400, body: { error: t('withdrawalConsent.required'), code: WITHDRAWAL_CONSENT_CODE } },
      { status: 200, body: { url: 'https://checkout.stripe.invalid/basic-annual-now' } },
    );
    await click(annualButton(screen()));
    let tree = screen();
    expect(has(tree, t('withdrawalConsent.title'))).toBe(true);
    expect(allByName(tree, new RegExp(`${t('upgradeModal.chooseAnnual')}$`), 'button')).toHaveLength(0);
    expect(h.toasts.error).toEqual([]);

    const proceed = byName(tree, t('withdrawalConsent.continue'), 'button');
    expect(proceed.props.disabled).toBe(true);
    const box = nodes(tree).find((node) => node.type === 'input' && node.props.type === 'checkbox') as Node;
    (box.props.onChange as (e: unknown) => void)({ target: { checked: true } });
    tree = screen();
    expect(byName(tree, t('withdrawalConsent.continue'), 'button').props.disabled).toBe(false);
    await click(byName(tree, t('withdrawalConsent.continue'), 'button'));

    expect(requests().map((r) => r.body)).toEqual([{ plan: 'basic_annual' }, { plan: 'basic_annual', startNow: true }]);
    expect(location.href).toBe('https://checkout.stripe.invalid/basic-annual-now');
  });

  it('CONTROL-646B05D919B1 Back on the start-now question returns to the two plan buttons without a request', async () => {
    replyWith({ status: 400, body: { error: 'x', code: WITHDRAWAL_CONSENT_CODE } });
    await click(annualButton(screen()));
    await click(byName(screen(), t('withdrawalConsent.back'), 'button'));
    const tree = screen();
    expect(has(tree, t('withdrawalConsent.title'))).toBe(false);
    expect(annualButton(tree).props.disabled).toBe(false);
    expect(requests()).toHaveLength(1);
  });

  it('CONTROL-A9989D741CA9 Compare all plans is a link to /pricing that also closes the dialog', async () => {
    const tree = screen();
    const compare = byName(tree, t('upgradeModal.compareAllPlans'), 'a');
    expect(compare.props.href).toBe('/pricing');
    await click(compare);
    expect(dialog(screen())).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('CONTROL-C3808BA283B1 Maybe later is a plain button that closes the dialog without buying', async () => {
    const tree = screen();
    const later = byName(tree, t('upgradeModal.maybeLater'), 'button');
    expect(later.props.type).toBe('button');
    await click(later);
    expect(dialog(screen())).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a start-now question for one plan does not follow the family to the next locked feature', async () => {
    replyWith(
      { status: 400, body: { error: 'x', code: WITHDRAWAL_CONSENT_CODE } },
      { status: 200, body: { url: 'https://checkout.stripe.invalid/plus-monthly' } },
    );
    await click(monthlyButton(screen()));
    expect(has(screen(), t('withdrawalConsent.title'))).toBe(true);

    // The family closes the dialog and later taps a Family+ feature.
    await click(byName(screen(), t('upgradeModal.maybeLater'), 'button'));
    expect(dialog(screen())).toBeUndefined();
    openFeature({ label: 'Medications', level: 2 });
    const tree = screen();
    expect(dialog(tree)!.props['aria-label']).toBe(t('upgradeModal.unlockFeature', { feature: 'Medications' }));
    expect(has(tree, t('withdrawalConsent.title'))).toBe(false);
    const monthly = monthlyButton(tree);
    expect(text(monthly)).toContain(usd(PLUS_MONTHLY_CENTS));
    await click(monthly);
    expect(requests().map((r) => r.body)).toEqual([{ plan: 'basic_monthly' }, { plan: 'plus_monthly' }]);
    expect(location.href).toBe('https://checkout.stripe.invalid/plus-monthly');
  });

  it('a member who is not a family admin is asked to find one and has no purchase buttons', () => {
    role.current = 'adult';
    const tree = screen();
    expect(has(tree, t('upgradeModal.askAFamilyAdminToUpgrade'))).toBe(true);
    expect(allByName(tree, new RegExp(`${t('upgradeModal.chooseMonthly')}$`), 'button')).toHaveLength(0);
    expect(allByName(tree, new RegExp(`${t('upgradeModal.chooseAnnual')}$`), 'button')).toHaveLength(0);
    // The two ways out stay.
    expect(byName(tree, t('upgradeModal.compareAllPlans'), 'a').props.href).toBe('/pricing');
    expect(byName(tree, t('upgradeModal.maybeLater'), 'button')).toBeTruthy();
  });
});

