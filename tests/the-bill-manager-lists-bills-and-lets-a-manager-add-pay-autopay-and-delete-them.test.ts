// components/finance/bills-view.tsx — Bill Manager, Auto Pay and Due Reminders
// are one view in three modes. A manager adds a bill through the Add bill
// dialog, and on each row marks it paid (or reopens it), switches Auto Pay and
// deletes it. Every control is driven here the way a user would: click, type,
// pick, tick, submit; and the outcome is read back from the database, the
// screen and the toasts.
//
// The REAL BillsView, rendered with tests/helpers/module-harness.tsx against an
// InMemorySupabase. Only module boundaries are replaced: the realtime hook, the
// Supabase client, app context, toast, confirm, the locale provider and the UI
// primitives (plain host elements). `bills` is not in the realtime publication
// (lib/realtime/published-tables.ts), so the harness's rule holds exactly: the
// list on screen changes only when the view re-reads it.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { REALTIME_TABLES } from '@/lib/realtime/published-tables';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { BillsView } = await import('@/components/finance/bills-view');
type Mode = Parameters<typeof BillsView>[0]['mode'];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const NOT_SAVED = t('errors.thatChangeWasNotSaved');
const STAMP = '2026-09-01T00:00:00+00:00';

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let asked: string[];
let nativeAnswer: boolean;

const owned = { family_id: FAMILY, created_by: 'user-1', created_at: STAMP, updated_at: STAMP };
// Today is 2026-10-10 in the family's zone.
const RENT = { ...owned, id: 'bill-rent', name: 'Rent', amount: 1200, due_date: '2026-10-15', status: 'upcoming', is_recurring: true, recurrence: 'monthly', due_day: 15, category: 'Housing', autopay: false };
const PHONE = { ...owned, id: 'bill-phone', name: 'Phone', amount: 45.5, due_date: '2026-10-01', status: 'upcoming', is_recurring: false, recurrence: null, due_day: null, category: 'Phone', autopay: true };
const GYM = { ...owned, id: 'bill-gym', name: 'Gym', amount: 30, due_date: '2026-09-20', status: 'paid', is_recurring: false, recurrence: null, due_day: null, category: 'Other', autopay: false };
const CAR = { ...owned, id: 'bill-car', name: 'Car insurance', amount: 310, due_date: '2026-12-01', status: 'upcoming', is_recurring: false, recurrence: null, due_day: null, category: 'Insurance', autopay: false };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  Object.assign(h.app, { role: 'parent' });
  asked = []; nativeAnswer = true;
  // The delete asks through the browser's own dialog.
  vi.stubGlobal('confirm', (message: string) => { asked.push(message); return nativeAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = (mode: Mode = 'all') => render(h.hooks, createElement(BillsView, { mode }));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = (kind: 'insert' | 'update' | 'delete') => h.calls.filter((call) => call.table === 'bills' && call.calls.includes(kind));
const stored = (id: string) => db.table('bills').find((row) => row.id === id);
const added = () => db.table('bills').filter((row) => !String(row.id).startsWith('bill-'));
const failing = (method: string) => { faultOn = (table, calls) => (table === 'bills' && calls.some((c) => c.method === method) ? fail : null); };

/** A bill's row on screen, found by the name the user reads. */
function rows(tree: ReactNode): Node[] {
  return nodes(tree).filter((node) => node.type === 'div' && String(node.props.className ?? '').startsWith('group '));
}
function rowOf(tree: ReactNode, name: string): Node {
  const found = rows(tree).filter((row) => nodes(row).some((node) => node.type === 'p' && text(node) === name));
  expect(found, `one row named ${name}`).toHaveLength(1);
  return found[0];
}
const rowNames = (tree: ReactNode) => rows(tree).map((row) => text(nodes(row).find((node) => node.type === 'p')));
/** An icon-only button, by the title a pointer (and a screen reader) reads. */
function titled(scope: ReactNode, title: string): Node {
  const found = nodes(scope).filter((node) => node.type === 'button' && node.props.title === title);
  expect(found, `one button titled ${title}`).toHaveLength(1);
  return found[0];
}
const titles = (scope: ReactNode) => nodes(scope).filter((node) => node.type === 'button').map((node) => node.props.title ?? node.props['aria-label'] ?? text(node).trim());

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const labelled = (tree: ReactNode, label: string) => nodes(tree).some((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
/** A tick box and the label that wraps and names it. */
function ticked(tree: ReactNode, name: string): { label: Node; box: Node } {
  const found = nodes(form(tree)).filter((node) => node.type === 'label' && text(node).trim() === name
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'input' && child.props.type === 'checkbox'));
  expect(found, `one tick box labelled ${name}`).toHaveLength(1);
  return { label: found[0], box: nodes(found[0].props.children as ReactNode).find((child) => child.type === 'input')! };
}
const tick = (box: Node, checked: boolean) => (box.props.onChange as (event: unknown) => void)({ target: { checked } });
const submitButton = (tree: ReactNode) => nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');

/** Open the Add bill dialog from the header button. */
async function openAdd(mode: Mode = 'all'): Promise<ReactNode> {
  await click(byName(nodes(screen(mode)).find((node) => node.type === 'header'), t('bills.addBill'), 'button'));
  return screen(mode);
}
/** Type into (or pick in) a labelled field, and return the screen after it. */
function fill(label: string, value: string, mode: Mode = 'all'): ReactNode {
  change(field(screen(mode), label), value);
  return screen(mode);
}
/** A valid form: the two fields the Add button waits for. */
function named(name = 'Water', amount = '87.65'): ReactNode {
  fill(t('bills.billName'), name);
  return fill(t('bills.amount'), amount);
}

describe('the bill manager', () => {
  it('lists every bill with its due date, amount and status, and the total still unpaid', () => {
    db.seed('bills', [RENT, PHONE, GYM]);
    const tree = screen();
    expect(has(tree, 'Bill Manager')).toBe(true);
    expect(rowNames(tree)).toEqual(['Rent', 'Phone', 'Gym']);
    const rent = text(rowOf(tree, 'Rent'));
    expect(rent).toContain('Due Oct 15, 2026 · Housing · recurring');
    expect(rent).toContain('$1,200.00');
    expect(rent).toContain('Due soon');
    expect(text(rowOf(tree, 'Phone'))).toContain('Overdue');
    expect(text(rowOf(tree, 'Gym'))).toContain('Paid');
    // Rent and Phone; the paid Gym bill is not owed.
    expect(text(tree)).toContain('Total unpaid$1,245.50');
  });

  it('a failed read shows the error with a retry, never an empty bill list', async () => {
    db.seed('bills', [RENT]);
    h.readErrors = { bills: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('billsView.couldNotLoadBills'));
    expect(has(broken, 'No bills yet')).toBe(false);
    expect(rows(broken)).toHaveLength(0);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['bills']);
    expect(rowNames(screen())).toEqual(['Rent']);
  });

  it('someone who is not a manager sees the bills but none of the controls', () => {
    db.seed('bills', [RENT]);
    Object.assign(h.app, { role: 'teen' });
    const tree = screen();
    expect(rowNames(tree)).toEqual(['Rent']);
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
  });

  describe('a bill row', () => {
    it('CONTROL-22B98F6D8298 the Auto Pay button switches a bill onto Auto Pay and off again, and says which', async () => {
      db.seed('bills', [RENT, PHONE]);
      const button = titled(rowOf(screen(), 'Rent'), t('bills.toggleAutoPay'));
      expect(button.props['aria-pressed']).toBe(false);
      expect(titled(rowOf(screen(), 'Phone'), t('bills.toggleAutoPay')).props['aria-pressed']).toBe(true);

      await click(button);

      expect(stored('bill-rent')).toMatchObject({ autopay: true, status: 'upcoming', due_date: '2026-10-15' });
      expect(stored('bill-phone')).toMatchObject({ autopay: true });
      expect(h.toasts).toEqual({ success: ['Auto Pay on'], error: [] });

      await click(titled(rowOf(screen(), 'Phone'), t('bills.toggleAutoPay')));

      expect(stored('bill-phone')).toMatchObject({ autopay: false });
      expect(h.toasts).toEqual({ success: ['Auto Pay on', 'Auto Pay off'], error: [] });
      expect(writes('update')).toHaveLength(2);
    });

    it('the Auto Pay button reports a failed or refused switch instead of saying it is on', async () => {
      db.seed('bills', [RENT]);
      failing('update');
      await click(titled(rowOf(screen(), 'Rent'), t('bills.toggleAutoPay')));
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(stored('bill-rent')).toMatchObject({ autopay: false });
      faultOn = null;

      // A write that matched no row (RLS filtered it, or the bill is gone) is not "on" either.
      db.replace('bills', []);
      await click(titled(rowOf(screen(), 'Rent'), t('bills.toggleAutoPay')));
      expect(h.toasts).toEqual({ success: [], error: [failed, NOT_SAVED] });
    });

    it('Due Reminders has no Auto Pay button on its rows', () => {
      db.seed('bills', [RENT]);
      expect(titles(rowOf(screen('due'), 'Rent'))).toEqual([t('bills.editSchedule'), 'Mark paid', t('bills.delete')]);
      resetHookSlots(h.hooks);
      expect(titles(rowOf(screen('all'), 'Rent'))).toEqual([t('bills.editSchedule'), t('bills.toggleAutoPay'), 'Mark paid', t('bills.delete')]);
    });

    it('CONTROL-6FBDD3F59083 the Mark paid button closes a one-off bill, and its Reopen button puts it back', async () => {
      db.seed('bills', [RENT, PHONE]);
      const before = screen();
      expect(text(before)).toContain('Total unpaid$1,245.50');

      await click(titled(rowOf(before, 'Phone'), 'Mark paid'));

      expect(stored('bill-phone')).toMatchObject({ status: 'paid', due_date: '2026-10-01' });
      expect(h.toasts).toEqual({ success: ['Marked paid'], error: [] });
      const paid = screen();
      expect(text(rowOf(paid, 'Phone'))).toContain('Paid');
      expect(text(paid)).toContain('Total unpaid$1,200.00');
      // The same button now offers the way back.
      expect(titles(rowOf(paid, 'Phone'))).toEqual([t('bills.toggleAutoPay'), 'Reopen', t('bills.delete')]);

      await click(titled(rowOf(paid, 'Phone'), 'Reopen'));

      expect(stored('bill-phone')).toMatchObject({ status: 'upcoming', due_date: '2026-10-01' });
      expect(h.toasts).toEqual({ success: ['Marked paid', 'Reopened'], error: [] });
      const reopened = screen();
      expect(text(rowOf(reopened, 'Phone'))).toContain('Overdue');
      expect(text(reopened)).toContain('Total unpaid$1,245.50');
      expect(stored('bill-rent')).toMatchObject({ status: 'upcoming', due_date: '2026-10-15' });
    });

    it('marking a recurring bill paid rolls it to its next due date and keeps it upcoming', async () => {
      db.seed('bills', [RENT]);
      await click(titled(rowOf(screen(), 'Rent'), 'Mark paid'));
      expect(stored('bill-rent')).toMatchObject({ status: 'upcoming', due_date: '2026-11-15', due_day: 15, recurrence: 'monthly' });
      expect(h.toasts).toEqual({ success: ['Marked paid'], error: [] });
      const rolled = text(rowOf(screen(), 'Rent'));
      expect(rolled).toContain('Due Nov 15, 2026');
      expect(rolled).toContain('Upcoming');
    });

    it('Mark paid reports a failed payment, and one the bill changed underneath, without saying it was paid', async () => {
      db.seed('bills', [PHONE]);
      const tree = screen();
      failing('update');
      await click(titled(rowOf(tree, 'Phone'), 'Mark paid'));
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(stored('bill-phone')).toMatchObject({ status: 'upcoming' });
      faultOn = null;

      // Someone else edited the bill since this screen read it: the write matches nothing.
      Object.assign(stored('bill-phone')!, { amount: 60, updated_at: '2026-10-10T14:00:00+00:00' });
      await click(titled(rowOf(tree, 'Phone'), 'Mark paid'));
      expect(h.toasts).toEqual({ success: [], error: [failed, NOT_SAVED] });
      expect(stored('bill-phone')).toMatchObject({ status: 'upcoming' });
      // …and the screen re-reads, so the next tap acts on the bill as it now is.
      expect(text(rowOf(screen(), 'Phone'))).toContain('$60.00');
    });

    it('Mark paid on a recurring bill with no known schedule asks for the schedule instead of guessing one', async () => {
      db.seed('bills', [{ ...RENT, recurrence: null, due_day: null }]);
      await click(titled(rowOf(screen(), 'Rent'), 'Mark paid'));
      expect(writes('update')).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
      const asking = screen();
      expect(dialogTitles(asking)).toEqual([t('bills.confirmPaymentSchedule')]);

      (dialogs(asking)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(stored('bill-rent')).toMatchObject({ status: 'upcoming', due_date: '2026-10-15' });
    });

    it('CONTROL-DDB4DC854DC7 the Delete button asks first, deletes only that bill on yes, and leaves it on no', async () => {
      db.seed('bills', [RENT, PHONE]);
      const button = byName(rowOf(screen(), 'Rent'), t('bills.delete'), 'button');

      nativeAnswer = false;
      await click(button);
      expect(asked).toEqual([t('billsView.deleteThisBill')]);
      expect(writes('delete')).toHaveLength(0);
      expect(db.table('bills').map((row) => row.id)).toEqual(['bill-rent', 'bill-phone']);
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(rowNames(screen())).toEqual(['Rent', 'Phone']);

      nativeAnswer = true;
      await click(button);
      expect(asked).toHaveLength(2);
      expect(db.table('bills').map((row) => row.id)).toEqual(['bill-phone']);
      expect(h.toasts).toEqual({ success: [t('billsView.deleted')], error: [] });
    });

    it('Delete reports a failed or refused delete instead of saying the bill is gone', async () => {
      db.seed('bills', [RENT]);
      const button = byName(rowOf(screen(), 'Rent'), t('bills.delete'), 'button');
      failing('delete');
      await click(button);
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table('bills').map((row) => row.id)).toEqual(['bill-rent']);
      faultOn = null;

      db.replace('bills', []);
      await click(button);
      expect(h.toasts).toEqual({ success: [], error: [failed, NOT_SAVED] });
    });
  });

  describe('Add bill', () => {
    it('CONTROL-1BE89D1D3CCD the Add bill button in the header opens the Add bill dialog', async () => {
      db.seed('bills', [RENT]);
      const tree = screen();
      expect(dialogs(tree)).toHaveLength(0);
      const header = nodes(tree).find((node) => node.type === 'header');
      // With bills on screen the header's is the only Add bill button.
      expect(allByName(tree, t('bills.addBill'), 'button')).toEqual([byName(header, t('bills.addBill'), 'button')]);

      await click(byName(header, t('bills.addBill'), 'button'));

      expect(dialogTitles(screen())).toEqual([t('bills.addBill')]);
      expect(writes('insert')).toHaveLength(0);
    });

    it('CONTROL-2B37B21BF43F with no bills the empty state says so and its own Add bill button opens the dialog', async () => {
      const tree = screen();
      const empty = nodes(tree).find((node) => node.type === 'div' && text(node).startsWith('No bills yet'));
      expect(text(empty)).toContain('Add a bill to start tracking due dates.');
      const button = byName(empty, t('bills.addBill'), 'button');
      expect(button).not.toBe(byName(nodes(tree).find((node) => node.type === 'header'), t('bills.addBill'), 'button'));

      await click(button);

      expect(dialogTitles(screen())).toEqual([t('bills.addBill')]);
    });

    it('the empty state names the page it is on', () => {
      expect(has(screen('autopay'), 'No Auto Pay billsTurn on Auto Pay for a bill to see it here.')).toBe(true);
      resetHookSlots(h.hooks);
      expect(has(screen('due'), 'Nothing dueAdd a bill to start tracking due dates.')).toBe(true);
    });

    it("CONTROL-62036E420ADE the dialog opens blank on the family's today, monthly and recurring, and starts over each time it is opened", async () => {
      db.seed('bills', [RENT]);
      const first = await openAdd();
      expect(field(first, t('bills.billName')).props.value).toBe('');
      expect(field(first, t('bills.amount')).props.value).toBe('');
      expect(field(first, t('bills.dueDate')).props.value).toBe('2026-10-10');
      expect(field(first, t('billing.recurrence')).props.value).toBe('monthly');
      expect(field(first, t('bills.dayOfMonth')).props.value).toBe('10');
      expect(field(first, t('bills.category')).props.value).toBe('Utilities');
      expect(ticked(first, t('bills.recurring')).box.props.checked).toBe(true);
      expect(ticked(first, t('bills.autoPay')).box.props.checked).toBe(false);

      // A half-typed bill is not kept for the next one.
      const typed = fill(t('bills.billName'), 'Half typed');
      expect(field(typed, t('bills.billName')).props.value).toBe('Half typed');
      await click(byName(form(typed), t('bills.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(field(await openAdd(), t('bills.billName')).props.value).toBe('');
    });

    it('on the Auto Pay page a new bill starts with Auto Pay ticked', async () => {
      db.seed('bills', [PHONE]);
      const tree = await openAdd('autopay');
      expect(ticked(tree, t('bills.autoPay')).box.props.checked).toBe(true);
    });

    it("CONTROL-7E9AB1CEB8DE the dialog's own close dismisses it without saving", async () => {
      db.seed('bills', [RENT]);
      await openAdd();
      const open = named();
      const dialog = dialogs(open);
      expect(dialog.map((node) => node.props['aria-label'])).toEqual([t('bills.addBill')]);

      (dialog[0].props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('insert')).toHaveLength(0);
      expect(db.table('bills')).toHaveLength(1);
    });

    it('CONTROL-9885E16A82A2 submitting the form saves the bill for this family, says so and closes the dialog', async () => {
      db.seed('bills', [RENT]);
      await openAdd();
      const ready = named('Water', '87.65');

      await submit(form(ready));

      expect(added()).toHaveLength(1);
      expect(added()[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', name: 'Water', amount: 87.65, due_date: '2026-10-10', due_day: 10,
        category: 'Utilities', is_recurring: true, recurrence: 'monthly', autopay: false, status: 'upcoming',
      });
      expect(h.toasts).toEqual({ success: [t('billsView.billAdded')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
      expect(stored('bill-rent')).toMatchObject({ name: 'Rent', amount: 1200 });
    });

    it('a save the database refuses is reported and the dialog stays open with what was typed', async () => {
      await openAdd();
      const ready = named('Water', '87.65');
      failing('insert');

      await submit(form(ready));

      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table('bills')).toHaveLength(0);
      const still = screen();
      expect(dialogTitles(still)).toEqual([t('bills.addBill')]);
      expect(field(still, t('bills.billName')).props.value).toBe('Water');
      expect(submitButton(still)[0].props.disabled).toBe(false);

      // The same form can be sent again once the database answers.
      faultOn = null;
      await submit(form(still));
      expect(added()).toHaveLength(1);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('a form sent with a blank name is refused with a reason and nothing is saved', async () => {
      await openAdd();
      const blank = named('   ', '87.65');

      await submit(form(blank));

      expect(h.toasts).toEqual({ success: [], error: [t('billsView.addANameAndAmount')] });
      expect(writes('insert')).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual([t('bills.addBill')]);
    });

    it('CONTROL-B6B7EE12270C the Bill name field is required and its text, trimmed, is the name saved', async () => {
      await openAdd();
      const input = field(screen(), t('bills.billName'));
      expect(input.props).toMatchObject({ value: '', required: true, placeholder: t('billsView.electricBill') });
      fill(t('bills.amount'), '12');

      const typed = fill(t('bills.billName'), '  Broadband  ');
      expect(field(typed, t('bills.billName')).props.value).toBe('  Broadband  ');
      await submit(form(typed));

      expect(added().map((row) => row.name)).toEqual(['Broadband']);
    });

    it('CONTROL-02B045D60B25 the Amount field is a required decimal number and what is typed is the amount saved', async () => {
      await openAdd();
      const input = field(screen(), t('bills.amount'));
      expect(input.props).toMatchObject({ value: '', required: true, type: 'number', inputMode: 'decimal', step: '0.01' });
      fill(t('bills.billName'), 'Broadband');

      const typed = fill(t('bills.amount'), '64.99');
      expect(field(typed, t('bills.amount')).props.value).toBe('64.99');
      await submit(form(typed));

      expect(added().map((row) => row.amount)).toEqual([64.99]);
    });

    it('CONTROL-89C1F9BA7E51 the Due date field sets the date saved, and the day of the month follows it', async () => {
      await openAdd();
      const input = field(screen(), t('bills.dueDate'));
      expect(input.props).toMatchObject({ value: '2026-10-10', required: true, type: 'date' });
      named();

      const picked = fill(t('bills.dueDate'), '2026-11-20');
      expect(field(picked, t('bills.dueDate')).props.value).toBe('2026-11-20');
      expect(field(picked, t('bills.dayOfMonth')).props.value).toBe('20');
      await submit(form(picked));

      expect(added()).toHaveLength(1);
      expect(added()[0]).toMatchObject({ due_date: '2026-11-20', due_day: 20 });
    });

    it('CONTROL-EFA32C612787 the Category list offers the eight categories and the one picked is saved', async () => {
      await openAdd();
      const select = field(screen(), t('bills.category'));
      expect(select.type).toBe('select');
      expect(select.props.value).toBe('Utilities');
      expect(optionValues(select)).toEqual(['Housing', 'Utilities', 'Insurance', 'Subscriptions', 'Loans', 'Phone', 'Internet', 'Other']);
      named();

      const picked = fill(t('bills.category'), 'Insurance');
      expect(field(picked, t('bills.category')).props.value).toBe('Insurance');
      await submit(form(picked));

      expect(added().map((row) => row.category)).toEqual(['Insurance']);
    });

    it('CONTROL-1580E38CC77B the Recurring label wraps its tick box, so the word itself is the target', async () => {
      const tree = await openAdd();
      const { label, box } = ticked(tree, t('bills.recurring'));
      expect(text(label).trim()).toBe('Recurring');
      expect(nodes(label.props.children as ReactNode)).toEqual([box]);
      // The box it names is the one that switches the schedule fields.
      tick(box, false);
      expect(ticked(screen(), t('bills.recurring')).box.props.checked).toBe(false);
      expect(ticked(screen(), t('bills.autoPay')).box.props.checked).toBe(false);
    });

    it('CONTROL-8D43CCED1A77 unticking Recurring hides the schedule fields and saves a one-off bill', async () => {
      await openAdd();
      const ready = named();
      expect(labelled(ready, t('billing.recurrence'))).toBe(true);
      expect(labelled(ready, t('bills.dayOfMonth'))).toBe(true);

      tick(ticked(ready, t('bills.recurring')).box, false);
      const oneOff = screen();
      expect(ticked(oneOff, t('bills.recurring')).box.props.checked).toBe(false);
      expect(labelled(oneOff, t('billing.recurrence'))).toBe(false);
      expect(labelled(oneOff, t('bills.dayOfMonth'))).toBe(false);
      await submit(form(oneOff));

      expect(added()).toHaveLength(1);
      expect(added()[0]).toMatchObject({ is_recurring: false, recurrence: null, name: 'Water' });
      expect(added()[0]).not.toHaveProperty('due_day');
    });

    it('CONTROL-AFFB7EFA5609 the Auto Pay label wraps its tick box, so the words themselves are the target', async () => {
      const tree = await openAdd();
      const { label, box } = ticked(tree, t('bills.autoPay'));
      expect(text(label).trim()).toBe('Auto Pay');
      expect(nodes(label.props.children as ReactNode)).toEqual([box]);
      tick(box, true);
      expect(ticked(screen(), t('bills.autoPay')).box.props.checked).toBe(true);
      expect(ticked(screen(), t('bills.recurring')).box.props.checked).toBe(true);
    });

    it('CONTROL-ED0A53363D89 ticking Auto Pay saves the bill as an Auto Pay bill', async () => {
      await openAdd();
      const ready = named();
      expect(ticked(ready, t('bills.autoPay')).box.props.checked).toBe(false);

      tick(ticked(ready, t('bills.autoPay')).box, true);
      const on = screen();
      expect(ticked(on, t('bills.autoPay')).box.props.checked).toBe(true);
      await submit(form(on));

      expect(added().map((row) => row.autopay)).toEqual([true]);
    });

    it('the Recurrence list and the Day of month list set the schedule saved', async () => {
      await openAdd();
      named();
      const weekly = fill(t('billing.recurrence'), 'weekly');
      expect(optionValues(field(weekly, t('billing.recurrence')))).toEqual(['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly']);
      // A weekly bill has no day of the month.
      expect(labelled(weekly, t('bills.dayOfMonth'))).toBe(false);

      const quarterly = fill(t('billing.recurrence'), 'quarterly');
      expect(field(quarterly, t('bills.dayOfMonth')).props.value).toBe('10');
      const onThe25th = fill(t('bills.dayOfMonth'), '25');
      // The first due date moves to the chosen day.
      expect(field(onThe25th, t('bills.dueDate')).props.value).toBe('2026-10-25');
      await submit(form(onThe25th));

      expect(added()).toHaveLength(1);
      expect(added()[0]).toMatchObject({ recurrence: 'quarterly', due_day: 25, due_date: '2026-10-25', is_recurring: true });
    });

    it('a weekly bill is saved without a day of the month', async () => {
      await openAdd();
      named();
      await submit(form(fill(t('billing.recurrence'), 'weekly')));
      expect(added()).toHaveLength(1);
      expect(added()[0]).toMatchObject({ recurrence: 'weekly', is_recurring: true, due_date: '2026-10-10' });
      expect(added()[0]).not.toHaveProperty('due_day');
    });

    it('CONTROL-A645B0B99A01 the Cancel button closes the dialog and saves nothing', async () => {
      db.seed('bills', [RENT]);
      await openAdd();
      const ready = named();
      const cancel = byName(form(ready), t('bills.cancel'), 'button');
      // Not the form's submit: Enter in a field must not cancel.
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('insert')).toHaveLength(0);
      expect(db.table('bills').map((row) => row.id)).toEqual(['bill-rent']);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it("CONTROL-4176D45C20EB the Add button is the form's submit, waits for a name and an amount, and locks while the bill is saving", async () => {
      const blank = await openAdd();
      const buttons = submitButton(blank);
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toBe(byName(form(blank), 'Add', 'button'));
      expect(buttons[0].props).toMatchObject({ type: 'submit', disabled: true });
      expect(submitButton(fill(t('bills.billName'), 'Water'))[0].props.disabled).toBe(true);
      const ready = fill(t('bills.amount'), '87.65');
      expect(submitButton(ready)[0].props).toMatchObject({ disabled: false, 'data-loading': false });
      // A name of spaces is not a name.
      expect(submitButton(fill(t('bills.billName'), '   '))[0].props.disabled).toBe(true);
      const again = fill(t('bills.billName'), 'Water');

      // Pressing it sends the form: while the write is in flight the button is locked…
      const event = { preventDefault() {}, currentTarget: {} };
      const saving = (form(again).props.onSubmit as (e: unknown) => Promise<void>)(event);
      const pending = screen();
      expect(submitButton(pending)[0].props).toMatchObject({ disabled: true, 'data-loading': true });
      // …and a second press does not save the bill twice.
      await (form(pending).props.onSubmit as (e: unknown) => Promise<void>)(event);
      await saving;
      await settle();

      expect(writes('insert')).toHaveLength(1);
      expect(added().map((row) => row.name)).toEqual(['Water']);
      expect(h.toasts).toEqual({ success: [t('billsView.billAdded')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
    });
  });

  // SCREEN-AFTER-WRITE
  describe('what the screen shows after a write', () => {
    it('bills are not streamed, so the list changes only when the view re-reads it', () => {
      expect(REALTIME_TABLES.has('bills')).toBe(false);
    });

    it('a bill just added is on the list, with the total that now includes it', async () => {
      db.seed('bills', [RENT]);
      await openAdd();
      await submit(form(named('Water', '87.65')));

      const tree = screen();
      expect(rowNames(tree)).toEqual(['Water', 'Rent']);
      expect(text(rowOf(tree, 'Water'))).toContain('Due Oct 10, 2026 · Utilities · recurring');
      expect(text(tree)).toContain('Total unpaid$1,287.65');
    });

    it('the first bill added replaces the empty state', async () => {
      const empty = screen();
      await click(byName(nodes(empty).find((node) => node.type === 'div' && text(node).startsWith('No bills yet')), t('bills.addBill'), 'button'));
      screen();
      await submit(form(named('Water', '87.65')));

      const tree = screen();
      expect(has(tree, 'No bills yet')).toBe(false);
      expect(rowNames(tree)).toEqual(['Water']);
    });

    it('a bill switched onto Auto Pay shows as on, and its button as pressed', async () => {
      db.seed('bills', [RENT]);
      const before = rowOf(screen(), 'Rent');
      expect(text(before)).not.toContain(t('bills.autoPay'));

      await click(titled(before, t('bills.toggleAutoPay')));

      const after = rowOf(screen(), 'Rent');
      expect(titled(after, t('bills.toggleAutoPay')).props['aria-pressed']).toBe(true);
      expect(text(after)).toContain(t('bills.autoPay'));

      // The next press acts on what the screen now shows: off again, not "on" twice.
      await click(titled(after, t('bills.toggleAutoPay')));
      expect(stored('bill-rent')).toMatchObject({ autopay: false });
      expect(h.toasts.success).toEqual(['Auto Pay on', 'Auto Pay off']);
      expect(titled(rowOf(screen(), 'Rent'), t('bills.toggleAutoPay')).props['aria-pressed']).toBe(false);
    });

    it('a bill switched off Auto Pay leaves the Auto Pay page', async () => {
      db.seed('bills', [PHONE, { ...RENT, autopay: true }]);
      const before = screen('autopay');
      expect(rowNames(before)).toEqual(['Phone', 'Rent']);

      await click(titled(rowOf(before, 'Phone'), t('bills.toggleAutoPay')));

      expect(rowNames(screen('autopay'))).toEqual(['Rent']);
    });

    it('a deleted bill is gone from the list and from the total', async () => {
      db.seed('bills', [RENT, PHONE]);
      const before = screen();
      expect(text(before)).toContain('Total unpaid$1,245.50');

      await click(byName(rowOf(before, 'Rent'), t('bills.delete'), 'button'));

      const after = screen();
      expect(rowNames(after)).toEqual(['Phone']);
      expect(text(after)).toContain('Total unpaid$45.50');
    });

    it('a switch or a delete the database refused re-reads the list, so the screen shows the bill as it now is', async () => {
      db.seed('bills', [RENT, PHONE]);
      const tree = screen();
      // Deleted on another device since this screen read it.
      db.replace('bills', db.table('bills').filter((row) => row.id !== 'bill-rent'));

      await click(titled(rowOf(tree, 'Rent'), t('bills.toggleAutoPay')));
      expect(h.toasts).toEqual({ success: [], error: [NOT_SAVED] });
      expect(rowNames(screen())).toEqual(['Phone']);

      resetHookSlots(h.hooks); h.rows = {};
      db.seed('bills', [CAR]);
      const second = screen();
      db.replace('bills', db.table('bills').filter((row) => row.id !== 'bill-car'));
      await click(byName(rowOf(second, 'Car insurance'), t('bills.delete'), 'button'));
      expect(h.toasts.error).toEqual([NOT_SAVED, NOT_SAVED]);
      expect(rowNames(screen())).toEqual(['Phone']);
    });
  });

  describe('Due Reminders', () => {
    it('groups what is owed by urgency and leaves paid bills out', () => {
      db.seed('bills', [RENT, PHONE, GYM, CAR]);
      const tree = screen('due');
      expect(nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node))).toEqual(['Overdue', 'Due soon', 'Upcoming']);
      expect(rowNames(tree)).toEqual(['Phone', 'Rent', 'Car insurance']);
      expect(text(tree)).toContain('Outstanding$1,555.50');
    });

    it('a bill marked paid there leaves the reminders', async () => {
      db.seed('bills', [RENT, PHONE]);
      await click(titled(rowOf(screen('due'), 'Phone'), 'Mark paid'));
      const tree = screen('due');
      expect(rowNames(tree)).toEqual(['Rent']);
      expect(text(tree)).toContain('Outstanding$1,200.00');
    });
  });
});
