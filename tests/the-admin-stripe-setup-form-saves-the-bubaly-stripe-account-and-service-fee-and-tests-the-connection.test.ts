// components/admin/stripe-setup-form.tsx — the super-admin card on
// /admin/stripe that configures the Bubaly Stripe account (publishable key,
// secret key, webhook secret, Connect platform account) and the per-transaction
// service fee, and checks the saved key with "Test connection".
//
// The REAL StripeSetupForm, rendered with tests/helpers/module-harness.tsx. The
// real Field (label, htmlFor, hint) and Card render; only module boundaries are
// replaced: the two server actions, the router, toast, the locale provider and
// the Button/Input host-element stubs.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, form, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { StripeSetupInitial } from '@/components/admin/stripe-setup-form';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  saveStripeSettingsAction: vi.fn(),
  testStripeConnectionAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
// The real Field (its label, htmlFor and hint), with Input as a plain host input.
vi.mock('@/components/ui/input', async (original) => {
  const real = await original<typeof import('@/components/ui/input')>();
  const { ui } = await import('./helpers/module-harness');
  return { ...real, Input: ui.Input };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/admin/actions', () => actions);

const { StripeSetupForm } = await import('@/components/admin/stripe-setup-form');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const INITIAL: StripeSetupInitial = {
  enabled: true,
  publishableKey: 'pk_test_old',
  connectAccountId: 'acct_old',
  serviceFeeCents: 90,
  serviceFeePriceId: 'price_old',
  hasSecret: true,
  hasWebhook: false,
  envSecretSet: false,
};

function page(initial: StripeSetupInitial = INITIAL) {
  return render(h.hooks, createElement(StripeSetupForm, { initial }));
}

/**
 * The control a Field's <label htmlFor> points at, found by the label's words:
 * the input inside the same Field whose id is the label's htmlFor. (The hook
 * harness's useId numbers by hook position, so every Field gets the same id;
 * the input is therefore looked for inside the label's own Field wrapper.)
 */
function fieldByLabel(tree: ReturnType<typeof page>, label: string): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label' && text(node).replace(/\*$/, '').trim() === label);
  expect(labels).toHaveLength(1);
  const htmlFor = labels[0].props.htmlFor;
  expect(typeof htmlFor).toBe('string');
  const wrapper = nodes(tree).find((node) => node.type === 'div'
    && ([] as unknown[]).concat(node.props.children).includes(labels[0]));
  expect(wrapper).toBeDefined();
  const controls = nodes(wrapper!).filter((node) => node.type === 'input');
  expect(controls).toHaveLength(1);
  expect(controls[0].props.id).toBe(htmlFor);
  return controls[0];
}

function checkbox(tree: ReturnType<typeof page>): { label: Node; box: Node } {
  const label = nodes(tree).find((node) => node.type === 'label' && text(node).includes(t('stripeSetup.chargeTheServiceFeeOnTransactions')));
  expect(label).toBeDefined();
  const boxes = nodes(label!).filter((node) => node.type === 'input' && node.props.type === 'checkbox');
  expect(boxes).toHaveLength(1);
  return { label: label!, box: boxes[0] };
}

const saveName = new RegExp(t('stripeSetup.saveStripeSetup'));
const testName = new RegExp(t('stripeSetup.testConnection'));

function saved() {
  expect(actions.saveStripeSettingsAction).toHaveBeenCalledTimes(1);
  return actions.saveStripeSettingsAction.mock.calls[0][0] as Record<string, unknown>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  actions.saveStripeSettingsAction.mockReset().mockResolvedValue({ ok: true });
  actions.testStripeConnectionAction.mockReset();
  router.refresh.mockReset();
});

describe('the admin Stripe setup form', () => {
  it('the form submits the whole Stripe setup to saveStripeSettingsAction and the screen shows it saved', async () => {
    const tree = page();
    expect(text(tree)).toContain(t('stripeSetup.stripeSetup'));
    const theForm = form(tree);
    expect(theForm.props.onSubmit).toBeTypeOf('function');

    await submit(theForm);
    expect(saved()).toEqual({
      enabled: true,
      publishableKey: 'pk_test_old',
      secretKey: null,
      webhookSecret: null,
      connectAccountId: 'acct_old',
      serviceFeeCents: 90,
      serviceFeePriceId: 'price_old',
    });
    expect(h.toasts.success).toEqual([t('stripeSetupForm.stripeSetupSaved')]);
    expect(h.toasts.error).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('the form shows the server refusal and does not refresh when the save is refused', async () => {
    actions.saveStripeSettingsAction.mockResolvedValue({ ok: false, error: 'Only a super admin can change this.' });
    const tree = page();
    change(fieldByLabel(tree, t('stripeSetup.secretKey')), 'sk_live_new');
    await submit(form(page()));
    expect(h.toasts.error).toEqual(['Only a super admin can change this.']);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    // The typed secret is kept so the admin can retry without re-pasting it.
    const after = page();
    expect(fieldByLabel(after, t('stripeSetup.secretKey')).props.value).toBe('sk_live_new');
    expect(byName(after, saveName, 'button').props.disabled).toBe(false);
  });

  it('the "Charge the service fee" checkbox is labelled and turning it off saves enabled: false', async () => {
    const tree = page();
    const { label, box } = checkbox(tree);
    expect(text(label).trim()).toBe(t('stripeSetup.chargeTheServiceFeeOnTransactions'));
    expect(box.props.checked).toBe(true);

    (box.props.onChange as (e: unknown) => void)({ target: { checked: false } });
    const after = page();
    expect(checkbox(after).box.props.checked).toBe(false);

    await submit(form(after));
    expect(saved().enabled).toBe(false);
  });

  it('the checkbox turns charging on when it was off', async () => {
    const tree = page({ ...INITIAL, enabled: false });
    expect(checkbox(tree).box.props.checked).toBe(false);
    (checkbox(tree).box.props.onChange as (e: unknown) => void)({ target: { checked: true } });
    await submit(form(page({ ...INITIAL, enabled: false })));
    expect(saved().enabled).toBe(true);
  });

  it('the service fee field takes dollars and saves them as cents', async () => {
    const tree = page();
    const fee = fieldByLabel(tree, t('stripeSetup.serviceFeePerTransaction'));
    expect(fee.props.type).toBe('number');
    expect(fee.props.inputMode).toBe('decimal');
    expect(fee.props.value).toBe('0.90');

    change(fee, '1.25');
    const after = page();
    expect(fieldByLabel(after, t('stripeSetup.serviceFeePerTransaction')).props.value).toBe('1.25');
    await submit(form(after));
    expect(saved().serviceFeeCents).toBe(125);
  });

  it('the service fee field refuses a negative fee with an error and saves nothing', async () => {
    const tree = page();
    change(fieldByLabel(tree, t('stripeSetup.serviceFeePerTransaction')), '-1');
    await submit(form(page()));
    expect(actions.saveStripeSettingsAction).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('stripeSetupForm.enterAValidServiceFee')]);
  });

  it('the Stripe Price ID field saves the typed price id', async () => {
    const tree = page();
    const price = fieldByLabel(tree, t('stripeSetup.serviceFeeStripePriceId'));
    expect(price.props.value).toBe('price_old');
    change(price, 'price_1NewFee');
    await submit(form(page()));
    expect(saved().serviceFeePriceId).toBe('price_1NewFee');
  });

  it('the Stripe Price ID field cleared saves null', async () => {
    change(fieldByLabel(page(), t('stripeSetup.serviceFeeStripePriceId')), '');
    await submit(form(page()));
    expect(saved().serviceFeePriceId).toBeNull();
  });

  it('the publishable key field saves the typed key', async () => {
    const tree = page();
    const pk = fieldByLabel(tree, t('stripeSetup.publishableKey'));
    expect(pk.props.value).toBe('pk_test_old');
    change(pk, 'pk_live_brandNew');
    await submit(form(page()));
    expect(saved().publishableKey).toBe('pk_live_brandNew');
  });

  it('the Connect platform account ID field saves the typed account', async () => {
    const tree = page();
    const acct = fieldByLabel(tree, t('stripeSetup.connectPlatformAccountId'));
    expect(acct.props.value).toBe('acct_old');
    expect(text(tree)).toContain(t('stripeSetupForm.bubalyPlatformAccountForRouting'));
    change(acct, 'acct_1Platform');
    await submit(form(page()));
    expect(saved().connectAccountId).toBe('acct_1Platform');
  });

  it('the secret key field is a password field, sends the typed key, and is emptied on screen after the save', async () => {
    const tree = page();
    const sk = fieldByLabel(tree, t('stripeSetup.secretKey'));
    expect(sk.props.type).toBe('password');
    expect(sk.props.autoComplete).toBe('off');
    expect(sk.props.value).toBe('');
    // A key is saved: the placeholder says so instead of showing it.
    expect(String(sk.props.placeholder)).toContain('saved');

    change(sk, 'sk_live_rotated');
    expect(fieldByLabel(page(), t('stripeSetup.secretKey')).props.value).toBe('sk_live_rotated');
    await submit(form(page()));
    expect(saved().secretKey).toBe('sk_live_rotated');
    expect(fieldByLabel(page(), t('stripeSetup.secretKey')).props.value).toBe('');
  });

  it('the secret key field left blank keeps the saved key (sends null)', async () => {
    await submit(form(page()));
    expect(saved().secretKey).toBeNull();
  });

  it('the webhook signing secret field is a password field, sends the typed secret, and is emptied on screen after the save', async () => {
    const tree = page();
    const wh = fieldByLabel(tree, t('stripeSetup.webhookSigningSecret'));
    expect(wh.props.type).toBe('password');
    expect(wh.props.autoComplete).toBe('off');
    expect(wh.props.value).toBe('');
    expect(wh.props.placeholder).toBe('whsec_…');

    change(wh, 'whsec_fresh');
    await submit(form(page()));
    expect(saved().webhookSecret).toBe('whsec_fresh');
    expect(fieldByLabel(page(), t('stripeSetup.webhookSigningSecret')).props.value).toBe('');
  });

  it('the Save Stripe Setup button is the form submit and is disabled while the save runs', async () => {
    const pending = deferred<{ ok: true }>();
    actions.saveStripeSettingsAction.mockReturnValue(pending.promise);
    const tree = page();
    const button = byName(tree, saveName, 'button');
    expect(button.props.type).toBe('submit');
    expect(button.props.disabled).toBe(false);
    expect(nodes(form(tree)).includes(button)).toBe(true);

    const running = submit(form(tree));
    const during = nodes(page()).filter((node) => node.type === 'button' && node.props.type === 'submit');
    expect(during).toHaveLength(1);
    expect(during[0].props.disabled).toBe(true);
    expect(text(during[0])).not.toMatch(saveName);

    pending.resolve({ ok: true });
    await running;
    expect(byName(page(), saveName, 'button').props.disabled).toBe(false);
    expect(h.toasts.success).toEqual([t('stripeSetupForm.stripeSetupSaved')]);
  });

  it('the Test connection button checks the saved key and shows the connected mode and currencies', async () => {
    const pending = deferred<{ ok: true; data: { livemode: boolean; currencies: number } }>();
    actions.testStripeConnectionAction.mockReturnValue(pending.promise);
    const tree = page();
    const button = byName(tree, testName, 'button');
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    const running = click(button);
    expect(byName(page(), testName, 'button').props.disabled).toBe(true);
    pending.resolve({ ok: true, data: { livemode: false, currencies: 2 } });
    await running;

    expect(actions.testStripeConnectionAction).toHaveBeenCalledTimes(1);
    expect(actions.testStripeConnectionAction).toHaveBeenCalledWith();
    expect(actions.saveStripeSettingsAction).not.toHaveBeenCalled();
    const after = page();
    expect(byName(after, testName, 'button').props.disabled).toBe(false);
    const result = nodes(after).find((node) => node.type === 'p' && String(node.props.className).includes('text-success'));
    expect(result).toBeDefined();
    expect(text(result!)).toContain('2');
    expect(text(result!)).toContain('test');
  });

  it('the Test connection button shows the refusal when the key does not work', async () => {
    actions.testStripeConnectionAction.mockResolvedValue({ ok: false, error: 'Invalid API Key provided' });
    await click(byName(page(), testName, 'button'));
    const after = page();
    const result = nodes(after).find((node) => node.type === 'p' && String(node.props.className).includes('text-danger'));
    expect(result).toBeDefined();
    expect(text(result!)).toContain('Invalid API Key provided');
    expect(byName(after, testName, 'button').props.disabled).toBe(false);
  });
  it('the service fee field left blank is refused, not saved as a $0 fee', async () => {
    const fee = fieldByLabel(page(), t('stripeSetup.serviceFeePerTransaction'));
    change(fee, '');
    expect(fieldByLabel(page(), t('stripeSetup.serviceFeePerTransaction')).props.value).toBe('');
    await submit(form(page()));
    expect(actions.saveStripeSettingsAction).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('stripeSetupForm.enterAValidServiceFee')]);
  });

  it('the Save Stripe Setup button comes back and says so when the save cannot reach the server', async () => {
    actions.saveStripeSettingsAction.mockRejectedValue(new TypeError('Failed to fetch'));
    const tree = page();
    change(fieldByLabel(tree, t('stripeSetup.secretKey')), 'sk_live_kept');
    await submit(form(page())).catch(() => {});
    const after = page();
    const button = byName(after, saveName, 'button');
    expect(button.props.type).toBe('submit');
    expect(button.props.disabled).toBe(false);
    expect(h.toasts.error).toEqual([t('actions.couldNotSaveStripeSettings')]);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(fieldByLabel(after, t('stripeSetup.secretKey')).props.value).toBe('sk_live_kept');
  });

  it('the Test connection button comes back and shows a failure when the check cannot reach the server', async () => {
    actions.testStripeConnectionAction.mockRejectedValue(new TypeError('Failed to fetch'));
    await click(byName(page(), testName, 'button')).catch(() => {});
    const after = page();
    expect(byName(after, testName, 'button').props.disabled).toBe(false);
    const result = nodes(after).find((node) => node.type === 'p' && String(node.props.className).includes('text-danger'));
    expect(result).toBeDefined();
    expect(text(result!)).toContain(t('actions.couldNotConnectToStripe'));
  });
});
