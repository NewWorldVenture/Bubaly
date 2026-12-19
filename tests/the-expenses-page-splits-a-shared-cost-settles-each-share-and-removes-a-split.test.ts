// components/modules/expenses-module.tsx — the Expenses page. A household
// splits a shared cost between its members (expense_splits, one row, and
// expense_split_shares, one row per member), settles each member's share, and
// removes a split it no longer wants. Every control on the page and in its
// "Split an expense" dialog is driven here the way a user would: click, type,
// pick, submit; and the outcome is read back from the database, the screen and
// the toasts.
//
// The REAL ExpensesModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider,
// the browser's confirm() and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the
// user sees it (as tests/the-career-hub-keeps-a-members-job-search-applications-and-resumes.test.ts does).
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { ExpensesModule } = await import('@/components/modules/expenses-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

const ADA = { id: 'm-ada', family_id: FAMILY, display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'm-ben', family_id: FAMILY, display_name: 'Ben', role: 'adult', is_active: true, color: null, birthday: null };
const CY = { id: 'm-cy', family_id: FAMILY, display_name: 'Cy', role: 'teen', is_active: true, color: null, birthday: null };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let confirmed: string[];
let confirmAnswer: boolean;

beforeEach(() => {
  // 15:00 UTC on 10 October is already 11 October in Auckland, the family's
  // zone: a date the runner's own clock (UTC, Los Angeles or Tokyo) does not give.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'Pacific/Auckland';
  h.app = {
    ...h.app, familyId: FAMILY, userId: 'u-ada', members: [ADA, BEN, CY], selfMember: ADA,
    family: { id: FAMILY, name: 'Fixture family', timezone: 'Pacific/Auckland' },
  };
  (h.app as unknown as { role: string }).role = 'parent';
  confirmed = [];
  confirmAnswer = true;
  vi.stubGlobal('confirm', (message: string) => { confirmed.push(message); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db.seed('expense_splits', [
    { id: 'split-1', family_id: FAMILY, description: 'Weekly shop', total_cents: 4000, category: 'Groceries', paid_by: 'm-ada', spent_on: '2026-10-05', created_by: 'u-ada' },
  ]);
  db.seed('expense_split_shares', [
    { id: 'share-ada', family_id: FAMILY, split_id: 'split-1', member_id: 'm-ada', share_cents: 2000, settled: true, settled_at: '2026-10-05T10:00:00Z' },
    { id: 'share-ben', family_id: FAMILY, split_id: 'split-1', member_id: 'm-ben', share_cents: 2000, settled: false, settled_at: null },
  ]);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const screen = () => render(h.hooks, createElement(ExpensesModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const splitRows = () => db.table('expense_splits');
const shareRows = () => db.table('expense_split_shares');
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);

/** The card of the split described as `description`. */
function card(tree: ReactNode, description: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div'
    && String(node.props.className).startsWith('rounded-xl border border-border bg-surface/40 p-3')
    && text(node).startsWith(`${description} `));
  if (!found) throw new Error(`no split card for ${description}`);
  return found;
}
/** The settle toggle on a member's share inside a card. */
function shareToggle(tree: ReactNode, description: string, member: string): Node {
  const found = nodes(card(tree, description)).find((node) => node.type === 'button' && typeof node.props.title === 'string' && text(node).includes(member));
  if (!found) throw new Error(`no settle toggle for ${member} on ${description}`);
  return found;
}

/** Open the "Split an expense" dialog and return the screen with it open. */
async function openDialog(): Promise<ReactNode> {
  await click(byName(screen(), new RegExp(t('expenses.splitAnExpense'))));
  return screen();
}
const newSplit = () => splitRows().find((row) => row.id !== 'split-1');
const sharesOf = (splitId: unknown) => shareRows().filter((row) => row.split_id === splitId)
  .map((row) => ({ member_id: row.member_id, share_cents: row.share_cents, settled: row.settled }))
  .sort((a, b) => String(a.member_id).localeCompare(String(b.member_id)));

describe('the expenses page', () => {
  it('CONTROL-E1D4629586B4 a failed read shows the error with a retry that re-reads both the splits and the shares', async () => {
    h.readErrors = { expense_split_shares: 'network down' };
    const broken = screen();
    const alert = nodes(broken).find((node) => node.props.role === 'alert');
    expect(text(alert)).toContain(t('expensesModule.couldNotLoadSharedExpenses'));
    expect(has(broken, 'Weekly shop')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['expense_splits', 'expense_split_shares']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(text(card(healed, 'Weekly shop'))).toContain('Ben $20.00');
  });

  it('CONTROL-F31AA67B61C0 "Split an expense" opens a blank dialog dated today in the family\'s zone', async () => {
    const before = screen();
    expect(dialogs(before)).toHaveLength(0);
    const opener = byName(before, new RegExp(t('expenses.splitAnExpense')));
    expect(opener.type).toBe('button');

    const tree = await openDialog();

    expect(dialogs(tree).map((node) => node.props['aria-label'])).toEqual([t('expenses.splitAnExpense')]);
    expect(field(tree, t('expenses.description')).props.value).toBe('');
    expect(field(tree, t('expenses.amount')).props.value).toBe('');
    expect(field(tree, t('expenses.date')).props.value).toBe('2026-10-11');
    expect(field(tree, t('expenses.category')).props.value).toBe('Groceries');
    expect(field(tree, t('expenses.paidBy')).props.value).toBe('');
  });

  it('CONTROL-22050C3B1B85 the Trash asks first, then deletes the split, and does nothing when the user says no', async () => {
    const tree = screen();
    const trash = allByName(card(tree, 'Weekly shop'), t('expenses.delete'));
    expect(trash).toHaveLength(1);
    expect(trash[0].type).toBe('button');

    confirmAnswer = false;
    await click(trash[0]);
    expect(confirmed).toEqual([t('expensesModule.deleteThisExpenseAndIts')]);
    expect(splitRows().map((row) => row.id)).toEqual(['split-1']);
    expect(writes('expense_splits')).toEqual([]);

    confirmAnswer = true;
    await click(trash[0]);
    expect(confirmed).toHaveLength(2);
    expect(splitRows()).toEqual([]);
    expect(h.toasts.success).toEqual([t('expensesModule.deleted')]);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-22050C3B1B85 a Trash the database refuses says so', async () => {
    faultOn = (table, calls) => (table === 'expense_splits' && calls.some((c) => c.method === 'delete') ? fail : null);
    await click(allByName(card(screen(), 'Weekly shop'), t('expenses.delete'))[0]);

    expect(splitRows().map((row) => row.id)).toEqual(['split-1']);
    expect(h.toasts.error).toEqual([failed]);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-53E9A158407B a share toggle settles an open share and unsettles a settled one', async () => {
    const tree = screen();
    const ben = shareToggle(tree, 'Weekly shop', 'Ben');
    expect(ben.props.title).toBe(t('dialogTitle.markSettled'));
    const ada = shareToggle(tree, 'Weekly shop', 'Ada');
    expect(ada.props.title).toBe(t('dialogTitle.settledClickToUnsettle'));

    await click(ben);
    const benRow = shareRows().find((row) => row.id === 'share-ben')!;
    expect(benRow.settled).toBe(true);
    expect(benRow.settled_at).toBe('2026-10-10T15:00:00.000Z');

    await click(ada);
    const adaRow = shareRows().find((row) => row.id === 'share-ada')!;
    expect(adaRow.settled).toBe(false);
    expect(adaRow.settled_at).toBeNull();
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-53E9A158407B a settle the database refuses says so', async () => {
    faultOn = (table, calls) => (table === 'expense_split_shares' && calls.some((c) => c.method === 'update') ? fail : null);
    await click(shareToggle(screen(), 'Weekly shop', 'Ben'));

    expect(shareRows().find((row) => row.id === 'share-ben')!.settled).toBe(false);
    expect(h.toasts.error).toEqual([failed]);
  });

  it('CONTROL-E482F69646C7 the dialog\'s own close dismisses it and writes nothing', async () => {
    const tree = await openDialog();
    const [dialog] = dialogs(tree);
    expect(typeof dialog.props.onClose).toBe('function');

    (dialog.props.onClose as () => void)();

    expect(dialogs(screen())).toHaveLength(0);
    expect(writes('expense_splits')).toEqual([]);
  });

  it('CONTROL-8BC3B91F0F7D submitting the form splits the cost evenly between everyone and starts the payer\'s share settled', async () => {
    let tree: ReactNode = await openDialog();
    change(field(tree, t('expenses.description')), 'Pizza night');
    tree = screen();
    change(field(tree, t('expenses.amount')), '30');
    tree = screen();
    change(field(tree, t('expenses.paidBy')), 'm-ben');

    await submit(form(screen()));

    const split = newSplit()!;
    expect(split).toMatchObject({ family_id: FAMILY, description: 'Pizza night', total_cents: 3000, category: 'Groceries', paid_by: 'm-ben', spent_on: '2026-10-11', created_by: 'u-ada' });
    expect(sharesOf(split.id)).toEqual([
      { member_id: 'm-ada', share_cents: 1000, settled: false },
      { member_id: 'm-ben', share_cents: 1000, settled: true },
      { member_id: 'm-cy', share_cents: 1000, settled: false },
    ]);
    expect(h.toasts.success).toEqual([t('expensesModule.expenseSplit')]);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-8BC3B91F0F7D a share insert the database refuses rolls the split back and says so', async () => {
    faultOn = (table, calls) => (table === 'expense_split_shares' && calls.some((c) => c.method === 'insert') ? fail : null);
    let tree: ReactNode = await openDialog();
    change(field(tree, t('expenses.description')), 'Pizza night');
    tree = screen();
    change(field(tree, t('expenses.amount')), '30');

    await submit(form(screen()));

    expect(splitRows().map((row) => row.id)).toEqual(['split-1']);
    expect(h.toasts.error).toEqual([failed]);
    expect(h.toasts.success).toEqual([]);
    expect(dialogs(screen())).toHaveLength(1);
  });

  it('CONTROL-F580FB9056B5 the description field names the split, and a blank or too long one is refused', async () => {
    let tree: ReactNode = await openDialog();
    const description = field(tree, t('expenses.description'));
    expect(description.type).toBe('input');
    expect(description.props.placeholder).toBe(t('expenses.dinnerGroceries'));
    change(field(screen(), t('expenses.amount')), '12');

    change(field(screen(), t('expenses.description')), '   ');
    await submit(form(screen()));
    expect(h.toasts.error).toEqual([t('expensesModule.addADescription')]);

    change(field(screen(), t('expenses.description')), 'x'.repeat(121));
    await submit(form(screen()));
    expect(h.toasts.error[1]).toBe(t('validation.descriptionTooLong', { max: 120 }));
    expect(writes('expense_splits')).toEqual([]);

    change(field(screen(), t('expenses.description')), '  Cinema tickets  ');
    tree = screen();
    expect(field(tree, t('expenses.description')).props.value).toBe('  Cinema tickets  ');
    await submit(form(tree));
    expect(newSplit()!.description).toBe('Cinema tickets');
  });

  it('CONTROL-EDBA2F8876FC the amount field takes a decimal amount in cents and refuses zero', async () => {
    await openDialog();
    const amount = field(screen(), t('expenses.amount'));
    expect(amount.props.type).toBe('number');
    expect(amount.props.inputMode).toBe('decimal');
    expect(amount.props.step).toBe('0.01');
    change(field(screen(), t('expenses.description')), 'Taxi');

    change(field(screen(), t('expenses.amount')), '0');
    await submit(form(screen()));
    expect(h.toasts.error).toEqual([t('expensesModule.enterAValidAmountGreater')]);
    expect(writes('expense_splits')).toEqual([]);

    change(field(screen(), t('expenses.amount')), '12.34');
    expect(field(screen(), t('expenses.amount')).props.value).toBe('12.34');
    await submit(form(screen()));
    const split = newSplit()!;
    expect(split.total_cents).toBe(1234);
    expect(sharesOf(split.id).map((s) => s.share_cents).reduce((a, b) => Number(a) + Number(b), 0)).toBe(1234);
  });

  it('CONTROL-3F0F173C8076 the date field sets the day the money was spent', async () => {
    await openDialog();
    const date = field(screen(), t('expenses.date'));
    expect(date.props.type).toBe('date');
    change(field(screen(), t('expenses.description')), 'Museum');
    change(field(screen(), t('expenses.amount')), '18');
    change(field(screen(), t('expenses.date')), '2026-09-30');
    expect(field(screen(), t('expenses.date')).props.value).toBe('2026-09-30');

    await submit(form(screen()));

    expect(newSplit()!.spent_on).toBe('2026-09-30');
  });

  it('CONTROL-148C44856225 the category picker offers every category and files the split under the one picked', async () => {
    await openDialog();
    const category = field(screen(), t('expenses.category'));
    expect(category.type).toBe('select');
    expect(optionValues(category)).toEqual(['Groceries', 'Dining', 'Travel', 'Utilities', 'Entertainment', 'Household', 'Gifts', 'Other']);
    change(field(screen(), t('expenses.description')), 'Train');
    change(field(screen(), t('expenses.amount')), '45');
    change(field(screen(), t('expenses.category')), 'Travel');
    expect(field(screen(), t('expenses.category')).props.value).toBe('Travel');

    await submit(form(screen()));

    expect(newSplit()!.category).toBe('Travel');
  });

  it('CONTROL-16FBBB3095C6 the paid-by picker offers every member and records who paid', async () => {
    await openDialog();
    const paidBy = field(screen(), t('expenses.paidBy'));
    expect(paidBy.type).toBe('select');
    expect(optionValues(paidBy)).toEqual(['', 'm-ada', 'm-ben', 'm-cy']);
    change(field(screen(), t('expenses.description')), 'Ice cream');
    change(field(screen(), t('expenses.amount')), '9');
    change(field(screen(), t('expenses.paidBy')), 'm-cy');
    expect(field(screen(), t('expenses.paidBy')).props.value).toBe('m-cy');

    await submit(form(screen()));

    const split = newSplit()!;
    expect(split.paid_by).toBe('m-cy');
    expect(sharesOf(split.id).filter((s) => s.settled).map((s) => s.member_id)).toEqual(['m-cy']);
  });

  it('CONTROL-57A5F1EBA740 a member chip adds them to the split, and a second tap takes them out again', async () => {
    await openDialog();
    const chips = () => nodes(dialogs(screen())[0]).filter((node) => node.type === 'button' && ['Ada', 'Ben', 'Cy'].includes(text(node).trim()));
    expect(chips().map((node) => text(node).trim())).toEqual(['Ada', 'Ben', 'Cy']);
    expect(chips().every((node) => node.props.type === 'button')).toBe(true);
    const chip = (name: string) => chips().find((node) => text(node).trim() === name)!;

    await click(chip('Ben'));
    expect(String(chip('Ben').props.className)).toContain('bg-brand');
    await click(chip('Cy'));
    await click(chip('Ada'));
    await click(chip('Ada'));
    expect(String(chip('Ada').props.className)).not.toContain('bg-brand');

    change(field(screen(), t('expenses.description')), 'Concert');
    change(field(screen(), t('expenses.amount')), '50');
    await submit(form(screen()));

    expect(sharesOf(newSplit()!.id)).toEqual([
      { member_id: 'm-ben', share_cents: 2500, settled: false },
      { member_id: 'm-cy', share_cents: 2500, settled: false },
    ]);
  });

  it('CONTROL-D5C50C22A48A Cancel closes the dialog without saving what was typed', async () => {
    await openDialog();
    change(field(screen(), t('expenses.description')), 'Never saved');
    change(field(screen(), t('expenses.amount')), '10');
    const cancel = byName(dialogs(screen())[0], t('expenses.cancel'));
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialogs(screen())).toHaveLength(0);
    expect(writes('expense_splits')).toEqual([]);
    expect(splitRows().map((row) => row.id)).toEqual(['split-1']);
  });

  it('CONTROL-6622B7F55071 "Split it" is the form\'s submit button and is not busy before a save', async () => {
    await openDialog();
    const splitIt = byName(form(screen()), t('expenses.splitIt'));
    expect(splitIt.type).toBe('button');
    expect(splitIt.props.type).toBe('submit');
    expect(splitIt.props.disabled).toBe(false);
    expect(splitIt.props['data-loading']).toBe(false);
    change(field(screen(), t('expenses.description')), 'Bowling');
    change(field(screen(), t('expenses.amount')), '24');

    await submit(form(screen()));

    expect(newSplit()!.description).toBe('Bowling');
  });
});

describe('the expenses page shows its own writes at once (neither table is in the realtime publication)', () => {
  const outstanding = (tree: ReactNode) => {
    const tile = nodes(tree).find((node) => node.type === 'div' && Array.isArray(node.props.children)
      && text(node.props.children[0]) === t('expenses.outstanding'));
    if (!tile) throw new Error('no Outstanding tile');
    return text((tile.props.children as ReactNode[])[1]);
  };

  it('CONTROL-8BC3B91F0F7D a saved split is listed with its shares as soon as the dialog closes', async () => {
    await openDialog();
    change(field(screen(), t('expenses.description')), 'Pizza night');
    change(field(screen(), t('expenses.amount')), '30');
    await submit(form(screen()));

    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(text(card(tree, 'Pizza night'))).toContain('Cy $10.00');
    expect(outstanding(tree)).toBe('$50.00');
  });

  it('CONTROL-53E9A158407B a settled share reads as settled, and Outstanding drops, at once', async () => {
    expect(outstanding(screen())).toBe('$20.00');
    await click(shareToggle(screen(), 'Weekly shop', 'Ben'));

    const tree = screen();
    expect(shareToggle(tree, 'Weekly shop', 'Ben').props.title).toBe(t('dialogTitle.settledClickToUnsettle'));
    expect(outstanding(tree)).toBe('$0.00');
  });

  it('CONTROL-22050C3B1B85 a deleted split leaves the list at once', async () => {
    db.seed('expense_splits', [
      { id: 'split-2', family_id: FAMILY, description: 'Cinema', total_cents: 2400, category: 'Entertainment', paid_by: 'm-ben', spent_on: '2026-10-06', created_by: 'u-ada' },
    ]);
    const before = screen();
    expect(text(card(before, 'Cinema'))).toContain('Cinema');
    await click(allByName(card(before, 'Weekly shop'), t('expenses.delete'))[0]);

    const tree = screen();
    expect(has(tree, 'Weekly shop')).toBe(false);
    expect(text(card(tree, 'Cinema'))).toContain('Cinema');
    expect(has(tree, 'Ben $20.00')).toBe(false);
    // The database takes the shares with the split (ON DELETE CASCADE, which
    // the in-memory database does not model), so both lists are re-read.
    expect(h.refreshes).toEqual(['expense_splits', 'expense_split_shares']);
  });
});
