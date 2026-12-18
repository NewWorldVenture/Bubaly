// components/wallet/babysitters-view.tsx — the Family Wallet's babysitters page.
// A parent keeps each sitter's contact and hourly rate, records what a sitter
// was paid (hours × rate + tip, or an exact amount) and removes a sitter who no
// longer works for the family. Every control on the page and in its two dialogs
// is driven here the way a user would: click, type, submit; and the outcome is
// read back from the server action's arguments, the screen and the toasts.
//
// The REAL BabysittersView, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the three server actions, the router,
// toast, confirm, the locale provider and the UI primitives (plain host
// elements). The list itself is a server read handed in as props, so after a
// write the screen changes when the component asks the router to refresh.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { BabysitterRow, PaymentRow } from '@/components/wallet/babysitters-view';
import { click, change, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: boolean; error?: string };
type ConfirmRequest = { title: string; body?: string; confirmLabel?: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  save: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  archive: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  pay: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  refresh: vi.fn<() => void>(),
  asked: [] as ConfirmRequest[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: actions.refresh }) }));
vi.mock('@/app/(app)/wallet/actions', () => ({
  saveBabysitterAction: actions.save,
  archiveBabysitterAction: actions.archive,
  recordBabysitterPaymentAction: actions.pay,
}));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness's confirm (it answers h.confirmAnswer), also keeping what was asked.
vi.mock('@/components/ui/confirm', async () => {
  const ask = (await import('./helpers/module-harness')).confirmModule(h).useConfirm();
  return { useConfirm: () => async (request: ConfirmRequest) => { actions.asked.push(request); return ask(); } };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/wallet/wallet-subnav', () => ({ WalletSubnav: () => null }));

const { BabysittersView } = await import('@/components/wallet/babysitters-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const JAMIE: BabysitterRow = { id: 'sitter-1', name: 'Jamie Rivera', phone: '+1 555 0100', email: 'jamie@example.com', rateCents: 2200, notes: 'Weekends only' };
const NOOR: BabysitterRow = { id: 'sitter-2', name: 'Noor Haddad', phone: null, email: null, rateCents: null, notes: null };
const PAID: PaymentRow = { id: 'pay-1', babysitterId: 'sitter-1', hours: 4, rateCents: 2200, tipCents: 500, amountCents: 9300, status: 'completed', createdAt: '2026-10-10T23:30:00Z' };

let props: { sitters: BabysitterRow[]; payments: PaymentRow[]; canManage: boolean; seesPayouts?: boolean };

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  actions.save.mockReset().mockResolvedValue({ ok: true });
  actions.archive.mockReset().mockResolvedValue({ ok: true });
  actions.pay.mockReset().mockResolvedValue({ ok: true });
  actions.refresh.mockReset();
  actions.asked.length = 0;
  props = { sitters: [JAMIE, NOOR], payments: [PAID], canManage: true };
});
afterEach(() => { vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(BabysittersView, props));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');

/** A page button by the words on it. */
function button(tree: ReactNode, label: string): Node {
  const found = buttons(tree).filter((node) => text(node).trim() === label);
  expect(found, `one button reading "${label}"`).toHaveLength(1);
  return found[0];
}
/** A sitter row's icon button: named by its title, one per sitter, in list order. */
function rowButton(tree: ReactNode, title: string, sitter: BabysitterRow): Node {
  const found = buttons(tree).filter((node) => node.props.title === title);
  expect(found).toHaveLength(props.sitters.length);
  return found[props.sitters.indexOf(sitter)];
}
/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
/** The open form's own submit button. */
function submitButton(tree: ReactNode): Node {
  const found = buttons(form(tree).props.children as ReactNode).filter((node) => node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
}
async function open(node: Node): Promise<ReactNode> {
  await click(node);
  return screen();
}
const openAdd = () => open(button(screen(), t('babysitters.addSitter')));
const openEdit = (sitter: BabysitterRow) => open(rowButton(screen(), t('babysittersView.edit'), sitter));
const openPay = (sitter: BabysitterRow) => open(rowButton(screen(), t('babysittersView.recordPayment'), sitter));
/** A promise the test settles, to look at the screen while a save is in flight. */
function held() {
  let release!: (result: Result) => void;
  const promise = new Promise<Result>((resolve) => { release = resolve; });
  return { promise, release };
}

describe('the babysitters page', () => {
  it('lists each sitter with their rate and contact, what they were paid, and the payment on the family\'s day', () => {
    h.timeZone = 'Asia/Tokyo';
    const tree = screen();
    expect(has(tree, 'Jamie Rivera')).toBe(true);
    expect(has(tree, '$22/hr')).toBe(true);
    expect(has(tree, '+1 555 0100')).toBe(true);
    expect(has(tree, 'jamie@example.com')).toBe(true);
    expect(has(tree, '$93 paid')).toBe(true);
    expect(has(tree, '+$5 tip')).toBe(true);
    // 23:30 UTC on the 10th is already the 11th for a family in Tokyo.
    expect(has(tree, 'Oct 11')).toBe(true);
    expect(has(tree, 'Oct 10')).toBe(false);
    expect(dialogs(tree)).toHaveLength(0);
  });

  it('a member who cannot manage sees the sitters but no add, pay, edit or remove control', () => {
    props.canManage = false;
    const tree = screen();
    expect(has(tree, 'Jamie Rivera')).toBe(true);
    expect(buttons(tree)).toHaveLength(0);
    props.sitters = [];
    expect(buttons(screen())).toHaveLength(0);
  });

  it('a member who is not shown payouts sees the sitters and the notice, but no amounts', () => {
    props.seesPayouts = false;
    const tree = screen();
    expect(has(tree, t('babysittersView.payoutsAreKeptByParents'))).toBe(true);
    expect(has(tree, t('babysitters.recentPayments'))).toBe(false);
    expect(has(tree, '$93')).toBe(false);
  });

  describe('adding and opening', () => {
    it('CONTROL-BAAAF7336711 the header\'s Add Sitter button opens an empty Add babysitter dialog', async () => {
      const before = screen();
      expect(dialogs(before)).toHaveLength(0);
      const tree = await open(button(before, t('babysitters.addSitter')));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addBabysitter')]);
      expect(field(tree, t('babysitters.name')).props.defaultValue).toBe('');
      expect(field(tree, t('babysitters.hourlyRate')).props.defaultValue).toBe('');
    });

    it('CONTROL-28F19AD90735 with no sitters yet, the empty state\'s own Add Sitter button opens the Add babysitter dialog', async () => {
      props.sitters = []; props.payments = [];
      const before = screen();
      expect(has(before, t('babysitters.noBabysittersYet'))).toBe(true);
      // Two buttons read "Add Sitter": the header's, and the empty state's below it.
      const adds = buttons(before).filter((node) => text(node).trim() === t('babysitters.addSitter'));
      expect(adds).toHaveLength(2);
      const tree = await open(adds[1]);
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addBabysitter')]);
    });

    it('CONTROL-4D2B13079472 a sitter\'s Record payment button opens the Pay dialog for that sitter', async () => {
      const tree = await openPay(NOOR);
      expect(dialogTitles(tree)).toEqual([t('babysitters.payName', { name: 'Noor Haddad' })]);
      resetHookSlots(h.hooks);
      expect(dialogTitles(await openPay(JAMIE))).toEqual([t('babysitters.payName', { name: 'Jamie Rivera' })]);
    });

    it('CONTROL-E82E8816ABE1 a sitter\'s Edit button opens the Edit babysitter dialog holding that sitter\'s details', async () => {
      const tree = await openEdit(JAMIE);
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.editBabysitter')]);
      expect(field(tree, t('babysitters.name')).props.defaultValue).toBe('Jamie Rivera');
      expect(field(tree, t('babysitters.phone')).props.defaultValue).toBe('+1 555 0100');
      expect(field(tree, t('babysitters.hourlyRate')).props.defaultValue).toBe('22');
      expect(field(tree, t('babysitters.email')).props.defaultValue).toBe('jamie@example.com');
      expect(field(tree, t('babysitters.notes')).props.defaultValue).toBe('Weekends only');
      resetHookSlots(h.hooks);
      expect(field(await openEdit(NOOR), t('babysitters.name')).props.defaultValue).toBe('Noor Haddad');
    });

    it('CONTROL-04A25BD676A1 a sitter\'s Remove button archives that sitter, says so and refreshes the list; a refusal is shown instead', async () => {
      await click(rowButton(screen(), t('babysittersView.remove'), NOOR));
      expect(actions.archive.mock.calls).toEqual([[{ id: 'sitter-2' }]]);
      expect(h.toasts.success).toEqual([t('babysittersView.babysitterRemoved')]);
      expect(actions.refresh).toHaveBeenCalledTimes(1);

      actions.archive.mockResolvedValue({ ok: false, error: 'Only a parent can do that' });
      await click(rowButton(screen(), t('babysittersView.remove'), JAMIE));
      expect(actions.archive.mock.calls[1]).toEqual([{ id: 'sitter-1' }]);
      expect(h.toasts.error).toEqual(['Only a parent can do that']);
      expect(h.toasts.success).toHaveLength(1);
      expect(actions.refresh).toHaveBeenCalledTimes(1);
    });

    it('Remove asks first, naming the sitter, and a declined question removes nothing', async () => {
      h.confirmAnswer = false;
      await click(rowButton(screen(), t('babysittersView.remove'), NOOR));
      expect(actions.asked).toEqual([{
        title: t('confirm.removeNamed', { name: 'Noor Haddad' }),
        body: t('confirm.cannotBeUndone'),
        confirmLabel: t('babysittersView.remove'),
      }]);
      expect(actions.archive).not.toHaveBeenCalled();
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(actions.refresh).not.toHaveBeenCalled();

      h.confirmAnswer = true;
      await click(rowButton(screen(), t('babysittersView.remove'), JAMIE));
      expect(actions.asked[1].title).toBe('Remove “Jamie Rivera”?');
      expect(actions.archive.mock.calls).toEqual([[{ id: 'sitter-1' }]]);
    });
  });

  describe('the add / edit babysitter dialog', () => {
    it('CONTROL-EF74E7D2386D a saved sitter closes the dialog and refreshes the list, for a new sitter and for an edited one', async () => {
      await submit(form(await openAdd()), { name: 'Priya Nair' });
      expect(actions.save.mock.calls[0][0]).toMatchObject({ id: undefined, name: 'Priya Nair' });
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.refresh).toHaveBeenCalledTimes(1);

      await submit(form(await openEdit(NOOR)));
      expect(actions.save.mock.calls[1][0]).toMatchObject({ id: 'sitter-2', name: 'Noor Haddad' });
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.refresh).toHaveBeenCalledTimes(2);
      // Add again after an edit starts empty, not on the sitter just edited.
      expect(field(await openAdd(), t('babysitters.name')).props.defaultValue).toBe('');
    });

    it('CONTROL-0BA1C56442B5 closing the dialog (X, Escape or the scrim) dismisses it without saving', async () => {
      const tree = await openEdit(JAMIE);
      const [dialog] = dialogs(tree);
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.save).not.toHaveBeenCalled();
      expect(actions.refresh).not.toHaveBeenCalled();
    });

    it('CONTROL-78B5D24C5041 submitting the form saves an edit under the sitter\'s id, and a rate left blank is sent as no rate', async () => {
      const tree = await openEdit(JAMIE);
      await submit(form(tree), { rate: '' });
      expect(actions.save.mock.calls).toEqual([[{
        id: 'sitter-1', name: 'Jamie Rivera', phone: '+1 555 0100', email: 'jamie@example.com', rateCents: undefined, notes: 'Weekends only',
      }]]);
    });

    it('CONTROL-A1ED18F5E3EC the Name field is saved trimmed, and a blank name is refused with a message before anything is sent', async () => {
      const tree = await openAdd();
      const name = field(tree, t('babysitters.name'));
      expect(name.props.name).toBe('name');
      expect(name.props.placeholder).toBe(t('babysittersView.jamieRivera'));

      await submit(form(tree), { name: '   ' });
      expect(actions.save).not.toHaveBeenCalled();
      expect(h.toasts.error).toEqual([t('babysittersView.enterAName')]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addBabysitter')]);

      await submit(form(screen()), { name: '  Priya Nair ' });
      expect(actions.save.mock.calls[0][0]).toMatchObject({ name: 'Priya Nair' });
    });

    it('CONTROL-19EB67B21CA8 the Phone field is saved with the sitter', async () => {
      const tree = await openAdd();
      const phone = field(tree, t('babysitters.phone'));
      expect(phone.props.name).toBe('phone');
      await submit(form(tree), { name: 'Priya Nair', phone: ' +44 20 7946 0958 ' });
      expect(actions.save.mock.calls[0][0]).toMatchObject({ phone: '+44 20 7946 0958' });
    });

    it('CONTROL-D2BA856269F8 the Hourly rate field is a non-negative number saved in cents', async () => {
      const tree = await openAdd();
      const rate = field(tree, t('babysitters.hourlyRate'));
      expect(rate.props).toMatchObject({ name: 'rate', type: 'number', min: '0' });
      await submit(form(tree), { name: 'Priya Nair', rate: '18.5' });
      expect(actions.save.mock.calls[0][0]).toMatchObject({ rateCents: 1850 });
    });

    it('CONTROL-3A5B610E4A3F the Email field is an email input saved with the sitter', async () => {
      const tree = await openAdd();
      const email = field(tree, t('babysitters.email'));
      expect(email.props).toMatchObject({ name: 'email', type: 'email' });
      await submit(form(tree), { name: 'Priya Nair', email: ' priya@example.org ' });
      expect(actions.save.mock.calls[0][0]).toMatchObject({ email: 'priya@example.org' });
    });

    it('CONTROL-B87D69886884 the Notes box is saved with the sitter', async () => {
      const tree = await openAdd();
      const notes = field(tree, t('babysitters.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.name).toBe('notes');
      await submit(form(tree), { name: 'Priya Nair', notes: ' Has a car; CPR certified ' });
      expect(actions.save.mock.calls[0][0]).toMatchObject({ notes: 'Has a car; CPR certified' });
    });

    it('CONTROL-84665FE7D5AB Cancel closes the dialog without saving', async () => {
      const tree = await openAdd();
      const cancel = button(tree, t('babysitters.cancel'));
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.save).not.toHaveBeenCalled();
    });

    it('CONTROL-54A17D92506D the submit button is busy while the save is in flight, and a refused save keeps the dialog open with the reason', async () => {
      const tree = await openAdd();
      const save = submitButton(tree);
      expect(text(save)).toBe('Add Sitter');
      expect(save.props.disabled).toBe(false);

      const first = held();
      actions.save.mockReturnValueOnce(first.promise);
      const sending = submit(form(tree), { name: 'Priya Nair' });
      await settle();
      const busy = submitButton(screen());
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);
      // A second submit while the first is in flight sends nothing more.
      await (form(screen()).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: {} });
      expect(actions.save).toHaveBeenCalledTimes(1);

      first.release({ ok: false, error: 'Name is too long' });
      await sending;
      const after = screen();
      expect(h.toasts.error).toEqual(['Name is too long']);
      expect(dialogTitles(after)).toEqual([t('dialogTitle.addBabysitter')]);
      expect(submitButton(after).props.disabled).toBe(false);
      expect(actions.refresh).not.toHaveBeenCalled();
    });
  });

  describe('the pay dialog', () => {
    it('CONTROL-EC04DB62CEFF a recorded payment closes the dialog and refreshes the list', async () => {
      await submit(form(await openPay(NOOR)), { amount: '45' });
      expect(actions.pay.mock.calls).toEqual([[{ babysitterId: 'sitter-2', hours: undefined, rateCents: undefined, tipCents: 0, amountCents: 4500 }]]);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.refresh).toHaveBeenCalledTimes(1);
    });

    it('CONTROL-838745D6671C closing the dialog (X, Escape or the scrim) dismisses it without recording', async () => {
      const [dialog] = dialogs(await openPay(JAMIE));
      expect(dialog.props['aria-label']).toBe('Pay Jamie Rivera');
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.pay).not.toHaveBeenCalled();
    });

    it('CONTROL-8A683734D550 submitting with no hours, tip or amount is refused with a message and nothing is recorded', async () => {
      await submit(form(await openPay(JAMIE)));
      expect(actions.pay).not.toHaveBeenCalled();
      expect(h.toasts.error).toEqual([t('babysittersView.enterHoursOrAPayment')]);
      expect(dialogTitles(screen())).toEqual(['Pay Jamie Rivera']);
    });

    it('CONTROL-E9BDD832B074 typing Hours works out the pay at the sitter\'s rate and records those hours', async () => {
      let tree: ReactNode = await openPay(JAMIE);
      expect(has(tree, 'Computed ($22/hr)')).toBe(true);
      const hours = field(tree, t('babysitters.hours'));
      expect(hours.props).toMatchObject({ name: 'hours', type: 'number', min: '0', value: '' });
      change(hours, '3.5');
      tree = screen();
      expect(field(tree, t('babysitters.hours')).props.value).toBe('3.5');
      expect(has(tree, '$77')).toBe(true);
      await submit(form(tree));
      expect(actions.pay.mock.calls).toEqual([[{ babysitterId: 'sitter-1', hours: 3.5, rateCents: 2200, tipCents: 0, amountCents: 7700 }]]);
    });

    it('CONTROL-5ED88EE5A0CF typing a Tip adds it to the computed pay and records the tip', async () => {
      let tree: ReactNode = await openPay(JAMIE);
      const tip = field(tree, t('babysitters.tip'));
      expect(tip.props).toMatchObject({ name: 'tip', type: 'number', min: '0', value: '' });
      change(field(tree, t('babysitters.hours')), '2');
      change(tip, '4.5');
      tree = screen();
      expect(field(tree, t('babysitters.tip')).props.value).toBe('4.5');
      expect(has(tree, '$48.50')).toBe(true);
      await submit(form(tree));
      expect(actions.pay.mock.calls).toEqual([[{ babysitterId: 'sitter-1', hours: 2, rateCents: 2200, tipCents: 450, amountCents: 4850 }]]);
    });

    it('CONTROL-770D53B6F67D an exact amount overrides the computed pay, and suggests the computed figure until one is typed', async () => {
      let tree: ReactNode = await openPay(JAMIE);
      change(field(tree, t('babysitters.hours')), '3');
      tree = screen();
      const amount = field(tree, t('babysitters.orEnterExactAmount'));
      expect(amount.props).toMatchObject({ name: 'amount', type: 'number', min: '0', step: '0.01', placeholder: '66.00' });
      await submit(form(tree), { amount: '61.25' });
      expect(actions.pay.mock.calls).toEqual([[{ babysitterId: 'sitter-1', hours: 3, rateCents: 2200, tipCents: 0, amountCents: 6125 }]]);

      // A sitter with no rate has nothing to compute from: no computed line.
      resetHookSlots(h.hooks);
      const noRate = await openPay(NOOR);
      expect(has(noRate, t('babysitters.computed'))).toBe(false);
      expect(field(noRate, t('babysitters.orEnterExactAmount')).props.placeholder).toBe('60');
    });

    it('CONTROL-51E94808ED50 Cancel closes the dialog without recording', async () => {
      const tree = await openPay(JAMIE);
      const cancel = button(tree, t('babysitters.cancel'));
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.pay).not.toHaveBeenCalled();
    });

    it('CONTROL-6E2CC922D750 the submit button is busy while the payment is in flight, and a refused payment keeps the dialog open with the reason', async () => {
      const tree = await openPay(JAMIE);
      const record = submitButton(tree);
      expect(text(record)).toBe('Record Payment');
      expect(record.props.disabled).toBe(false);

      const first = held();
      actions.pay.mockReturnValueOnce(first.promise);
      const sending = submit(form(tree), { amount: '30' });
      await settle();
      const busy = submitButton(screen());
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);
      await (form(screen()).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: {} });
      expect(actions.pay).toHaveBeenCalledTimes(1);

      first.release({ ok: false, error: 'Household policy blocked this payment' });
      await sending;
      const after = screen();
      expect(h.toasts.error).toEqual(['Household policy blocked this payment']);
      expect(dialogTitles(after)).toEqual(['Pay Jamie Rivera']);
      expect(submitButton(after).props.disabled).toBe(false);
      expect(actions.refresh).not.toHaveBeenCalled();
    });
  });
});
