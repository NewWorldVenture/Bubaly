// components/wallet/allowance-view.tsx — the Family Wallet's allowance page
// (app/(app)/wallet/allowance/page.tsx). A parent sees one row per child
// wallet, sets or edits each child's recurring allowance (amount + cadence) in
// a dialog, pauses and resumes it, and pays every allowance that is due with
// "Run due now". A Free family sees an upgrade prompt instead of the controls,
// and a member who cannot manage money sees the rows without them.
//
// The REAL AllowanceView (and its AllowanceModal and WalletSubnav), rendered
// with tests/helpers/module-harness.tsx. Only module boundaries are replaced:
// the three wallet server actions, the router, the toast, the locale provider
// and the UI primitives (plain host elements). The page is a server component,
// so after `router.refresh()` the test renders the view again with the rows
// the server would now send, and reads the screen.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { AllowanceRow } from '@/components/wallet/allowance-view';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const io = vi.hoisted(() => ({
  refresh: vi.fn(),
  save: vi.fn(),
  toggle: vi.fn(),
  runDue: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: io.refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/wallet/allowance',
}));
vi.mock('@/app/(app)/wallet/actions', () => ({
  saveAllowanceRuleAction: (...args: unknown[]) => io.save(...args),
  toggleAllowanceRuleAction: (...args: unknown[]) => io.toggle(...args),
  runDueAllowancesAction: (...args: unknown[]) => io.runDue(...args),
}));

const { AllowanceView } = await import('@/components/wallet/allowance-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

// The family's day is 2026-10-10 (UTC noon-ish), whatever zone the process runs in.
const TODAY = '2026-10-10';

const AVA: AllowanceRow = { childWalletId: 'wallet-ava', name: 'Ava', ruleId: 'rule-ava', amountCents: 1000, cadence: 'weekly', isActive: true, nextRunOn: TODAY };
const BEN: AllowanceRow = { childWalletId: 'wallet-ben', name: 'Ben', ruleId: 'rule-ben', amountCents: 250, cadence: 'monthly', isActive: false, nextRunOn: '2026-10-01' };
const CAL: AllowanceRow = { childWalletId: 'wallet-cal', name: 'Cal', ruleId: null, amountCents: 0, cadence: 'weekly', isActive: false, nextRunOn: null };
const DOT: AllowanceRow = { childWalletId: 'wallet-dot', name: 'Dot', ruleId: 'rule-dot', amountCents: 500, cadence: 'biweekly', isActive: true, nextRunOn: '2026-10-17' };

type ViewProps = { rows: AllowanceRow[]; enabled: boolean; canManage: boolean };
let props: ViewProps;
const screen = (next: Partial<ViewProps> = {}) => {
  props = { ...props, ...next };
  return render(h.hooks, createElement(AllowanceView, props));
};

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);

/** The row (the card) that names a child. */
function rowOf(tree: ReactNode, name: string): Node {
  const row = nodes(tree).find((node) => node.type === 'div'
    && String(node.props.className).includes('rounded-2xl border border-border bg-surface/40 p-4')
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'p' && text(child) === name));
  if (!row) throw new Error(`no row for ${name}`);
  return row;
}
const buttonsIn = (node: Node) => nodes(node.props.children as ReactNode).filter((child) => child.type === 'button');

/** The amount input, found by the label the user reads. */
function amountField(tree: ReactNode): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === t('allowance.amountUsd'));
  if (!wrapper) throw new Error('no Amount (USD) field');
  const input = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input');
  if (!input) throw new Error('the Amount (USD) label holds no input');
  return input;
}

/** The cadence choices, inside the group the "How often?" caption names. */
function cadenceGroup(tree: ReactNode): Node {
  const group = nodes(tree).find((node) => node.props.role === 'group');
  if (!group) throw new Error('no cadence group');
  return group;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T12:00:00Z'));
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.timeZone = 'UTC';
  io.refresh.mockReset();
  io.save.mockReset().mockResolvedValue({ ok: true });
  io.toggle.mockReset().mockResolvedValue({ ok: true });
  io.runDue.mockReset().mockResolvedValue({ ok: true, ranCount: 0, paidCents: 0 });
  props = { rows: [AVA, BEN, CAL], enabled: true, canManage: true };
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the allowance page', () => {
  it('CONTROL-3AF056CE6382 Run due now pays the allowances due today, shows its pending state, says what it paid and refreshes', async () => {
    // Ava's is due today, Dot's next week, Ben's is paused (and so not due though dated earlier).
    let tree = screen({ rows: [AVA, BEN, CAL, DOT] });
    expect(has(tree, '1 allowance due')).toBe(true);
    expect(has(tree, `$10${t('allowance.theyPayAutomaticallyOrRunThem')}`)).toBe(true);
    const run = byName(tree, t('allowance.runDueNow'), 'button');
    expect(run.props.disabled).toBe(false);

    let answer!: (value: unknown) => void;
    io.runDue.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const clicked = click(run);
    // While the run is out, the button shows it is working and takes no second tap.
    const pending = byName(screen(), t('allowance.runDueNow'), 'button');
    expect(pending.props.disabled).toBe(true);
    expect(pending.props['data-loading']).toBe(true);
    answer({ ok: true, ranCount: 1, paidCents: 1000 });
    await clicked;

    expect(io.runDue).toHaveBeenCalledTimes(1);
    expect(io.runDue).toHaveBeenCalledWith();
    expect(h.toasts.success).toEqual(['Paid 1 allowance · $10']);
    expect(h.toasts.error).toEqual([]);
    expect(io.refresh).toHaveBeenCalledTimes(1);
    expect(byName(screen(), t('allowance.runDueNow'), 'button').props.disabled).toBe(false);

    // The server's next render: Ava's payday moved on, nothing is due, the banner is gone.
    tree = screen({ rows: [{ ...AVA, nextRunOn: '2026-10-17' }, BEN, CAL, DOT] });
    expect(allByName(tree, t('allowance.runDueNow'))).toHaveLength(0);
    expect(has(tree, 'allowance due')).toBe(false);
    expect(text(rowOf(tree, 'Ava'))).toContain('next 2026-10-17');
  });

  it('CONTROL-3AF056CE6382 Run due now counts two due allowances, says when nothing was due, and shows a refused run without refreshing', async () => {
    const tree = screen({ rows: [AVA, { ...DOT, nextRunOn: '2026-10-09' }] });
    expect(has(tree, '2 allowances due')).toBe(true);
    expect(has(tree, '$15')).toBe(true);

    io.runDue.mockResolvedValueOnce({ ok: true, ranCount: 0, paidCents: 0 });
    await click(byName(tree, t('allowance.runDueNow'), 'button'));
    expect(h.toasts.success).toEqual(['Nothing due right now']);
    expect(io.refresh).toHaveBeenCalledTimes(1);

    io.runDue.mockResolvedValueOnce({ ok: false, error: 'A household policy asks for approval first.' });
    await click(byName(screen(), t('allowance.runDueNow'), 'button'));
    expect(h.toasts.error).toEqual(['A household policy asks for approval first.']);
    expect(io.refresh).toHaveBeenCalledTimes(1);
    // The button is given back for another try.
    expect(byName(screen(), t('allowance.runDueNow'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-3AF056CE6382 Run due now is offered only to a manager on a plan with allowances', () => {
    expect(allByName(screen({ rows: [AVA], canManage: false }), t('allowance.runDueNow'))).toHaveLength(0);
    expect(allByName(screen({ rows: [AVA], canManage: true, enabled: false }), t('allowance.runDueNow'))).toHaveLength(0);
    expect(allByName(screen({ rows: [AVA], canManage: true, enabled: true }), t('allowance.runDueNow'))).toHaveLength(1);
  });

  it('CONTROL-6CFF46E48C7E a Free family sees the Upgrade link to pricing in place of the allowance controls', () => {
    const tree = screen({ enabled: false });
    expect(has(tree, t('allowance.automatedAllowancesAreABasicPlan'))).toBe(true);
    const upgrade = byName(tree, t('allowance.upgrade'), 'a');
    expect(upgrade.props.href).toBe('/pricing');
    expect(allByName(tree, t('allowance.upgrade'))).toHaveLength(1);
    // No pause, resume, set or edit while the plan has no allowances.
    expect(buttonsIn(rowOf(tree, 'Ava'))).toHaveLength(0);
    expect(buttonsIn(rowOf(tree, 'Cal'))).toHaveLength(0);

    const paid = screen({ enabled: true });
    expect(allByName(paid, t('allowance.upgrade'))).toHaveLength(0);
    expect(nodes(paid).filter((node) => node.type === 'a' && node.props.href === '/pricing')).toHaveLength(0);
  });

  it('CONTROL-09CAFD15AC89 the Pause and Resume button flips the row it sits on, toasts, refreshes and the row reads paused or running', async () => {
    let tree = screen();
    // Ava's is running (Pause), Ben's is paused (Resume); Cal has no rule, so nothing to pause.
    const pause = byName(rowOf(tree, 'Ava'), t('uiText.pause'), 'button');
    const resume = byName(rowOf(tree, 'Ben'), t('uiText.resume'), 'button');
    expect(allByName(rowOf(tree, 'Cal'), /^(Pause|Resume)$/)).toHaveLength(0);

    await click(pause);
    expect(io.toggle).toHaveBeenLastCalledWith({ id: 'rule-ava', isActive: false });
    expect(h.toasts.success).toEqual(['Allowance paused']);
    expect(io.refresh).toHaveBeenCalledTimes(1);

    await click(resume);
    expect(io.toggle).toHaveBeenLastCalledWith({ id: 'rule-ben', isActive: true });
    expect(h.toasts.success).toEqual(['Allowance paused', 'Allowance resumed']);
    expect(io.refresh).toHaveBeenCalledTimes(2);

    // The server's next render shows each row the other way round.
    tree = screen({ rows: [{ ...AVA, isActive: false }, { ...BEN, isActive: true, nextRunOn: '2026-11-01' }, CAL] });
    expect(text(rowOf(tree, 'Ava'))).toContain('$10 · weekly · paused');
    expect(byName(rowOf(tree, 'Ava'), t('uiText.resume'), 'button')).toBeTruthy();
    expect(text(rowOf(tree, 'Ben'))).toContain('$2.50 · monthly · next 2026-11-01');
    expect(byName(rowOf(tree, 'Ben'), t('uiText.pause'), 'button')).toBeTruthy();
  });

  it('CONTROL-09CAFD15AC89 a refused pause is shown and the page is not refreshed', async () => {
    io.toggle.mockResolvedValueOnce({ ok: false, error: 'Could not update that allowance.' });
    await click(byName(rowOf(screen(), 'Ava'), t('uiText.pause'), 'button'));
    expect(io.toggle).toHaveBeenCalledWith({ id: 'rule-ava', isActive: false });
    expect(h.toasts.error).toEqual(['Could not update that allowance.']);
    expect(h.toasts.success).toEqual([]);
    expect(io.refresh).not.toHaveBeenCalled();
    expect(allByName(screen({ canManage: false }), t('uiText.pause'))).toHaveLength(0);
  });

  it('CONTROL-9370DF77A384 CONTROL-79D2536DBA0C Set opens an empty allowance dialog for a child with none, and the edit button opens the rule as it stands', async () => {
    let tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(text(rowOf(tree, 'Cal'))).toContain(t('allowanceView.noAllowanceSet'));

    await click(byName(rowOf(tree, 'Cal'), 'Set', 'button'));
    tree = screen();
    expect(dialogTitles(tree)).toEqual([t('allowance.allowanceFor', { name: 'Cal' })]);
    expect(amountField(tree).props.value).toBe('');
    expect(has(dialogs(tree)[0], 'Cal')).toBe(true);
    await click(byName(tree, new RegExp(`${t('allowance.cancel')}$`), 'button'));
    expect(dialogs(screen())).toHaveLength(0);
    // React unmounts the closed dialog and its state with it; the harness keeps
    // slots by tree position, so forget them as the unmount would.
    resetHookSlots(h.hooks);

    // Ava's row: its last button (after Pause) is the edit button.
    const avaButtons = buttonsIn(rowOf(screen(), 'Ava'));
    expect(avaButtons).toHaveLength(2);
    expect(avaButtons[0].props['aria-label']).toBe(t('uiText.pause'));
    await click(avaButtons[1]);
    tree = screen();
    expect(dialogTitles(tree)).toEqual([t('allowance.allowanceFor', { name: 'Ava' })]);
    expect(amountField(tree).props.value).toBe('10');

    // Ben's (monthly, $2.50) opens with its own amount and cadence.
    await click(byName(tree, new RegExp(`${t('allowance.cancel')}$`), 'button'));
    expect(dialogs(screen())).toHaveLength(0);
    resetHookSlots(h.hooks);
    await click(buttonsIn(rowOf(screen(), 'Ben'))[1]);
    tree = screen();
    expect(dialogTitles(tree)).toEqual([t('allowance.allowanceFor', { name: 'Ben' })]);
    expect(amountField(tree).props.value).toBe('2.5');
    const picked = buttonsIn(cadenceGroup(tree)).filter((button) => String(button.props.className).includes('border-brand bg-brand/10'));
    expect(picked.map(text)).toEqual(['monthly']);
  });

  it('CONTROL-02E8F1644213 the dialog closes through its own onClose without saving', async () => {
    await click(byName(rowOf(screen(), 'Cal'), 'Set', 'button'));
    const dialog = dialogs(screen())[0];
    expect(dialog.props['aria-label']).toBe(t('allowance.allowanceFor', { name: 'Cal' }));
    (dialog.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(io.save).not.toHaveBeenCalled();
  });

  it('CONTROL-EF8B8A4F9F53 CONTROL-BBAFA36FB442 Save allowance submits a new rule for the child, shows its pending state, closes, toasts and the row shows it', async () => {
    await click(byName(rowOf(screen(), 'Cal'), 'Set', 'button'));
    let tree = screen();
    const save = byName(tree, t('allowance.saveAllowance'), 'button');
    expect(save.props.type).toBe('submit');
    expect(nodes(form(tree).props.children as ReactNode)).toContain(save);
    expect(save.props.disabled).toBe(false);

    change(amountField(tree), '12.5');
    tree = screen();
    let answer!: (value: unknown) => void;
    io.save.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const submitted = submit(form(tree));
    await settle();
    const pending = byName(screen(), t('allowance.saveAllowance'), 'button');
    expect(pending.props.disabled).toBe(true);
    expect(pending.props['data-loading']).toBe(true);
    answer({ ok: true });
    await submitted;

    expect(io.save).toHaveBeenCalledWith({ id: undefined, childWalletId: 'wallet-cal', amountCents: 1250, cadence: 'weekly' });
    expect(h.toasts.success).toEqual([t('allowanceView.allowanceSaved')]);
    expect(io.refresh).toHaveBeenCalledTimes(1);
    tree = screen({ rows: [AVA, BEN, { ...CAL, ruleId: 'rule-cal', amountCents: 1250, isActive: true, nextRunOn: '2026-10-17' }] });
    expect(dialogs(tree)).toHaveLength(0);
    expect(text(rowOf(tree, 'Cal'))).toContain('$12.50 · weekly · next 2026-10-17');
    expect(allByName(rowOf(tree, 'Cal'), 'Set')).toHaveLength(0);
  });

  it('CONTROL-EF8B8A4F9F53 a refused save keeps the dialog open with the error, and an amount of zero or blank is refused before any save', async () => {
    await click(buttonsIn(rowOf(screen(), 'Ava'))[1]);
    let tree = screen();
    change(amountField(tree), '0');
    await submit(form(screen()));
    expect(h.toasts.error).toEqual([t('allowanceView.enterAnAmountGreaterThan')]);
    change(amountField(screen()), '');
    await submit(form(screen()));
    expect(h.toasts.error).toEqual([t('allowanceView.enterAnAmountGreaterThan'), t('allowanceView.enterAnAmountGreaterThan')]);
    expect(io.save).not.toHaveBeenCalled();

    io.save.mockResolvedValueOnce({ ok: false, error: 'This child already has an allowance.' });
    change(amountField(screen()), '11');
    await submit(form(screen()));
    expect(io.save).toHaveBeenCalledWith({ id: 'rule-ava', childWalletId: 'wallet-ava', amountCents: 1100, cadence: 'weekly' });
    expect(h.toasts.error.at(-1)).toBe('This child already has an allowance.');
    expect(h.toasts.success).toEqual([]);
    expect(io.refresh).not.toHaveBeenCalled();
    tree = screen();
    expect(dialogTitles(tree)).toEqual([t('allowance.allowanceFor', { name: 'Ava' })]);
    expect(byName(tree, t('allowance.saveAllowance'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-5A88B63F96B1 the Amount (USD) field takes a decimal amount and that amount, in cents, is what is saved', async () => {
    await click(buttonsIn(rowOf(screen(), 'Ava'))[1]);
    const input = amountField(screen());
    expect(input.props.type).toBe('number');
    expect(input.props.inputMode).toBe('decimal');
    expect(input.props.step).toBe('0.01');
    expect(input.props.value).toBe('10');

    change(input, '7.25');
    expect(amountField(screen()).props.value).toBe('7.25');
    await submit(form(screen()));
    expect(io.save).toHaveBeenCalledWith({ id: 'rule-ava', childWalletId: 'wallet-ava', amountCents: 725, cadence: 'weekly' });
  });

  it('CONTROL-BAEE2291092E the How often? caption names the group of cadence choices', async () => {
    await click(byName(rowOf(screen(), 'Cal'), 'Set', 'button'));
    const tree = screen();
    const group = cadenceGroup(tree);
    const caption = nodes(tree).find((node) => node.props.id === group.props['aria-labelledby']);
    expect(caption).toBeTruthy();
    expect(text(caption)).toBe(t('allowance.howOften'));
    expect(buttonsIn(group).map(text)).toEqual(['weekly', 'biweekly', 'monthly']);
  });

  it('CONTROL-73FFF69C3434 a cadence button picks how often the allowance pays, and the picked one is what is saved', async () => {
    await click(buttonsIn(rowOf(screen(), 'Ava'))[1]);
    let tree = screen();
    const choices = buttonsIn(cadenceGroup(tree));
    expect(choices.map((choice) => choice.props.type)).toEqual(['button', 'button', 'button']);
    const biweekly = choices.find((choice) => text(choice) === 'biweekly')!;
    await click(biweekly);
    tree = screen();
    const picked = buttonsIn(cadenceGroup(tree)).filter((button) => String(button.props.className).includes('border-brand bg-brand/10'));
    expect(picked.map(text)).toEqual(['biweekly']);
    // Picking a cadence does not submit.
    expect(io.save).not.toHaveBeenCalled();

    await submit(form(tree));
    expect(io.save).toHaveBeenCalledWith({ id: 'rule-ava', childWalletId: 'wallet-ava', amountCents: 1000, cadence: 'biweekly' });
    tree = screen({ rows: [{ ...AVA, cadence: 'biweekly', nextRunOn: '2026-10-24' }, BEN, CAL] });
    expect(text(rowOf(tree, 'Ava'))).toContain('$10 · biweekly · next 2026-10-24');
  });

  it('CONTROL-AF21244756E8 Cancel closes the dialog and saves nothing', async () => {
    await click(buttonsIn(rowOf(screen(), 'Ava'))[1]);
    let tree = screen();
    change(amountField(tree), '99');
    const cancel = byName(screen(), new RegExp(`${t('allowance.cancel')}$`), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(io.save).not.toHaveBeenCalled();
    expect(text(rowOf(tree, 'Ava'))).toContain('$10 · weekly');
  });
});

describe('the allowance page, where it used to go wrong', () => {
  it('CONTROL-3AF056CE6382 a run that paid some allowances before it failed still refreshes, so the paid ones stop showing as due', async () => {
    io.runDue.mockResolvedValueOnce({ ok: false, error: 'Could not credit the wallet.', ranCount: 1, paidCents: 1000 });
    await click(byName(screen({ rows: [AVA, { ...DOT, nextRunOn: TODAY }] }), t('allowance.runDueNow'), 'button'));
    expect(h.toasts.error).toEqual(['Could not credit the wallet.']);
    expect(io.refresh).toHaveBeenCalledTimes(1);
    // The server's next render: Ava's was paid and moved on, Dot's is still due.
    const tree = screen({ rows: [{ ...AVA, nextRunOn: '2026-10-17' }, { ...DOT, nextRunOn: TODAY }] });
    expect(has(tree, '1 allowance due')).toBe(true);
    expect(has(tree, '$5')).toBe(true);
  });

  it('CONTROL-3AF056CE6382 a run whose request never answered says so and gives the button back', async () => {
    io.runDue.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(screen({ rows: [AVA] }), t('allowance.runDueNow'), 'button'));
    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(io.refresh).not.toHaveBeenCalled();
    const run = byName(screen(), t('allowance.runDueNow'), 'button');
    expect(run.props.disabled).toBe(false);
    expect(run.props['data-loading']).toBe(false);
  });

  it('CONTROL-09CAFD15AC89 a pause whose request never answered says so', async () => {
    io.toggle.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(rowOf(screen(), 'Ava'), t('uiText.pause'), 'button'));
    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(h.toasts.success).toEqual([]);
    expect(io.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-EF8B8A4F9F53 a save whose request never answered says so, keeps the dialog and gives Save back', async () => {
    await click(byName(rowOf(screen(), 'Cal'), 'Set', 'button'));
    change(amountField(screen()), '4');
    io.save.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await submit(form(screen()));
    expect(io.save).toHaveBeenCalledWith({ id: undefined, childWalletId: 'wallet-cal', amountCents: 400, cadence: 'weekly' });
    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    const tree = screen();
    expect(dialogTitles(tree)).toEqual([t('allowance.allowanceFor', { name: 'Cal' })]);
    const save = byName(tree, t('allowance.saveAllowance'), 'button');
    expect(save.props.disabled).toBe(false);
    expect(save.props['data-loading']).toBe(false);
  });

  it('CONTROL-9370DF77A384 the edit button is named for the child whose allowance it opens', async () => {
    const tree = screen();
    const edit = byName(rowOf(tree, 'Ava'), t('allowanceView.editAllowanceFor', { name: 'Ava' }), 'button');
    expect(t('allowanceView.editAllowanceFor', { name: 'Ava' })).toBe("Edit Ava's allowance");
    expect(edit).toBe(buttonsIn(rowOf(tree, 'Ava'))[1]);
    expect(allByName(tree, "Edit Ben's allowance")).toHaveLength(1);
    // A child with no rule keeps its visible "Set".
    expect(allByName(rowOf(tree, 'Cal'), /^Edit /)).toHaveLength(0);
    await click(edit);
    expect(dialogTitles(screen())).toEqual([t('allowance.allowanceFor', { name: 'Ava' })]);
  });

  it('CONTROL-73FFF69C3434 the picked cadence is announced as pressed, and only that one', async () => {
    await click(byName(rowOf(screen(), 'Cal'), 'Set', 'button'));
    const pressed = () => buttonsIn(cadenceGroup(screen())).map((button) => [text(button), button.props['aria-pressed']]);
    expect(pressed()).toEqual([['weekly', true], ['biweekly', false], ['monthly', false]]);
    await click(buttonsIn(cadenceGroup(screen()))[2]);
    expect(pressed()).toEqual([['weekly', false], ['biweekly', false], ['monthly', true]]);
  });
});
