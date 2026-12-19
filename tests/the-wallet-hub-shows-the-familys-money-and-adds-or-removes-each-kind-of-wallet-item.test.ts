// components/wallet/wallet-hub.tsx — "My Wallet": the household's accounts,
// cards, passes, rewards and transactions on one page, with an "Add to Wallet"
// menu, a "More" menu, six tabs, a right rail, a remove control on every row,
// and an add form for each kind of item.
//
// The REAL WalletHub, driven through tests/helpers/module-harness.tsx as a
// parent sees it. The five add actions and the delete action are the seam: each
// is a vi.fn that writes to the in-memory database the way the server would, so
// the component's own refresh re-reads with its own fetcher and the screen
// shows what the family would see next.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stepUpPath } from '@/lib/auth/mfa';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  addAccountAction: vi.fn(),
  addCardAction: vi.fn(),
  addPassAction: vi.fn(),
  addRewardAction: vi.fn(),
  addTransactionAction: vi.fn(),
  deleteWalletRowAction: vi.fn(),
}));
const asked = vi.hoisted(() => [] as { title: string; body: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title: string; body: string }) => { asked.push(question); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: make } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry: () => void }) => make('div', { role: 'alert' },
      message, make('button', { onClick: onRetry }, 'Try again')),
  };
});
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/wallet/hub-actions', () => actions);

const { WalletHub } = await import('@/components/wallet/wallet-hub');

const FAMILY = h.app.familyId;
const SELF = 'member-1';

let db: ReturnType<typeof createInMemorySupabase>;
let tree: ReactNode;
const draw = () => (tree = render(h.hooks, createElement(WalletHub)));

// A window with a real listener list, so the menus' Escape handler can be
// driven, and a location the step-up refusal can send the family to.
let listeners: Map<string, Set<(event: unknown) => void>>;
const assign = vi.fn();
function press(key: string): void {
  for (const listener of [...(listeners.get('keydown') ?? [])]) listener({ key });
}

function seedHousehold(): void {
  db.seed('financial_accounts', [
    { id: 'acct-1', family_id: FAMILY, name: 'Family Checking', type: 'checking', institution: 'Chase', last_four: '1234', balance: 2500, created_at: '2026-01-01T00:00:00Z' },
  ]);
  db.seed('transactions', [
    { id: 'txn-1', family_id: FAMILY, name: 'Weekly shop', merchant: 'Grocer Joe', amount: 87.65, type: 'expense', status: 'posted', category: 'Groceries', date: '2026-10-08', member_id: SELF, account_id: 'acct-1' },
    { id: 'txn-2', family_id: FAMILY, name: 'Salary', merchant: 'Acme Payroll', amount: 3000, type: 'income', status: 'pending', category: 'Pay', date: '2026-10-01', member_id: SELF, account_id: 'acct-1' },
  ]);
  db.seed('wallet_cards', [
    { id: 'card-1', family_id: FAMILY, member_id: null, name: 'Travel Visa', brand: 'visa', kind: 'credit', last_four: '4242', available_cents: 125_000, limit_cents: 500_000, is_active: true, sort_order: 0 },
  ]);
  db.seed('wallet_passes', [
    { id: 'pass-1', family_id: FAMILY, member_id: null, name: 'Museum Membership', kind: 'membership', status: 'Member', detail: 'Expires Dec 31', is_active: true, sort_order: 0 },
  ]);
  db.seed('wallet_rewards', [
    { id: 'reward-1', family_id: FAMILY, member_id: null, name: 'Sky Miles', kind: 'miles', unit: 'miles', balance: 42_000, value_cents: 42_000, program: 'Airline', is_active: true, sort_order: 0 },
  ]);
}

/** The control inside the form field labelled `label`. */
function field(label: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'label' && text((node.props.children as ReactNode[])[0]) === label);
  expect(found, `one field labelled ${label}`).toHaveLength(1);
  const control = nodes(found[0].props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  expect(control, `a control in ${label}`).toBeDefined();
  return control!;
}

const dialogs = () => nodes(tree).filter((node) => node.props.role === 'dialog');
function dialog(title: string): Node {
  const open = dialogs();
  expect(open.map((node) => node.props['aria-label'])).toEqual([title]);
  return open[0];
}
/** The submit button of the open add form. */
const addButton = () => allByName(form(tree), 'Add', 'button').find((node) => node.props.type === 'submit')!;
const aside = () => nodes(tree).find((node) => node.type === 'aside')!;
const scrims = () => nodes(tree).filter((node) => node.type === 'button' && node.props['aria-hidden'] === true);
/** The heading of the main column's panel (the rail's headings come after it). */
function mainPanelTitle(): string {
  const railHeadings = new Set(nodes(aside()).filter((node) => node.type === 'h3'));
  return text(nodes(tree).find((node) => node.type === 'h3' && !railHeadings.has(node)));
}
const TAB_NAMES = ['Accounts', 'Cards', 'Passes', 'Rewards', 'Transactions', 'Documents'];
const tabButtons = () => nodes(tree).filter((node) => node.type === 'button' && TAB_NAMES.includes(text(node))
  && String(node.props.className).includes('shrink-0 px-3'));
const activeTab = () => tabButtons().filter((node) => String(node.props.className).includes('text-brand-text')).map(text);

/** The Remove control on the one row that shows `name`. */
function removeFor(name: string): Node {
  const rows = nodes(tree).filter((node) => node.type === 'div' && text(node).includes(name)
    && nodes(node.props.children as ReactNode).filter((child) => child.props['aria-label'] === 'Remove').length === 1);
  expect(rows.length, `a row for ${name}`).toBeGreaterThan(0);
  return nodes(rows[rows.length - 1].props.children as ReactNode).find((child) => child.props['aria-label'] === 'Remove')!;
}

async function press_(node: Node): Promise<void> { await click(node); draw(); }
async function type(label: string, value: string): Promise<void> { change(field(label), value); draw(); }
async function openAdd(item: string): Promise<void> {
  await press_(byName(tree, 'Add to Wallet', 'button'));
  await press_(byName(tree, item, 'button'));
}
async function openTab(name: string): Promise<void> {
  await press_(tabButtons().find((node) => text(node) === name)!);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  Object.assign(h.app, { role: 'parent', family: { id: FAMILY, name: 'Fixture family', timezone: 'UTC' } });
  asked.length = 0;
  for (const action of Object.values(actions)) action.mockReset();
  listeners = new Map();
  assign.mockReset();
  vi.stubGlobal('window', {
    location: { assign, pathname: '/wallet', search: '' },
    addEventListener: (kind: string, listener: (event: unknown) => void) => {
      if (!listeners.has(kind)) listeners.set(kind, new Set());
      listeners.get(kind)!.add(listener);
    },
    removeEventListener: (kind: string, listener: (event: unknown) => void) => { listeners.get(kind)?.delete(listener); },
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  seedHousehold();
  draw();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the wallet hub', () => {
  it('CONTROL-C91DD4496281 the retry on a failed wallet read re-reads the accounts and the transactions and shows the wallet', async () => {
    resetHookSlots(h.hooks);
    h.rows = { financial_accounts: [], transactions: [] };
    h.readErrors = { financial_accounts: 'timeout', transactions: 'timeout' };
    draw();
    expect(nodes(tree).find((node) => node.props.role === 'alert')).toBeDefined();
    expect(has(tree, 'Could not load your wallet data. Refresh and try again.')).toBe(true);
    expect(has(tree, 'My Wallet')).toBe(false);

    await press_(byName(tree, 'Try again', 'button'));
    expect(h.refreshes).toEqual(['financial_accounts', 'transactions']);
    expect(has(tree, 'Could not load your wallet data. Refresh and try again.')).toBe(false);
    expect(has(tree, 'Family Checking')).toBe(true);
    expect(has(tree, 'Grocer Joe')).toBe(true);
  });

  it('CONTROL-8F4D5C2DE79D CONTROL-00472A014D64 the Add to Wallet button opens a menu whose five items each open their own add form and close the menu', async () => {
    const forms: [string, string][] = [
      ['Account', 'Add Account'], ['Card', 'Add Card'], ['Pass / Membership', 'Add Pass / Membership'],
      ['Reward program', 'Add Reward Program'], ['Transaction', 'Add Transaction'],
    ];
    expect(allByName(tree, 'Reward program', 'button')).toHaveLength(0);
    for (const [item, title] of forms) {
      await press_(byName(tree, 'Add to Wallet', 'button'));
      expect(allByName(tree, item, 'button')).toHaveLength(1);
      await press_(byName(tree, item, 'button'));
      expect(allByName(tree, 'Reward program', 'button'), 'the menu closed').toHaveLength(0);
      dialog(title);
      await press_(byName(form(tree), 'Cancel', 'button'));
      expect(dialogs()).toHaveLength(0);
    }
    // The button toggles: a second press closes the menu it opened.
    await press_(byName(tree, 'Add to Wallet', 'button'));
    await press_(byName(tree, 'Add to Wallet', 'button'));
    expect(allByName(tree, 'Card', 'button')).toHaveLength(0);
  });

  it('CONTROL-FB3FA4522DB8 a click outside the Add to Wallet menu, or Escape, closes it without opening a form', async () => {
    await press_(byName(tree, 'Add to Wallet', 'button'));
    const [scrim] = scrims();
    expect(scrim.props.tabIndex).toBe(-1);
    await press_(scrim);
    expect(allByName(tree, 'Account', 'button')).toHaveLength(0);
    expect(dialogs()).toHaveLength(0);

    await press_(byName(tree, 'Add to Wallet', 'button'));
    press('Enter');
    draw();
    expect(allByName(tree, 'Account', 'button')).toHaveLength(1);
    press('Escape');
    draw();
    expect(allByName(tree, 'Account', 'button')).toHaveLength(0);
    expect(dialogs()).toHaveLength(0);
  });

  it('CONTROL-95CA0E8DDFFD CONTROL-8ECAD02C94D2 CONTROL-1A1B86C8508B the More button opens links to wallet settings and activity, and following one closes the menu', async () => {
    const more = byName(tree, 'More', 'button');
    expect(more.props['aria-label']).toBe('More');
    expect(allByName(tree, 'Activity', 'a')).toHaveLength(0);

    await press_(more);
    const settings = byName(tree, 'Wallet settings', 'a');
    expect(settings.props.href).toBe('/wallet/settings');
    await press_(settings);
    expect(allByName(tree, 'Wallet settings', 'a')).toHaveLength(0);

    await press_(byName(tree, 'More', 'button'));
    const activity = byName(tree, 'Activity', 'a');
    expect(activity.props.href).toBe('/wallet/activity');
    await press_(activity);
    expect(allByName(tree, 'Activity', 'a')).toHaveLength(0);
  });

  it('CONTROL-3F267AAECD8B a click outside the More menu, or Escape, closes it', async () => {
    await press_(byName(tree, 'More', 'button'));
    const [scrim] = scrims();
    await press_(scrim);
    expect(allByName(tree, 'Wallet settings', 'a')).toHaveLength(0);

    await press_(byName(tree, 'More', 'button'));
    expect(allByName(tree, 'Wallet settings', 'a')).toHaveLength(1);
    press('Escape');
    draw();
    expect(allByName(tree, 'Wallet settings', 'a')).toHaveLength(0);
  });

  it('CONTROL-C4F954944FD3 CONTROL-DF4CBA05D5F7 CONTROL-910E374D760E Send Money and Security Settings are named links to their pages', () => {
    const send = byName(tree, 'Send Money', 'a');
    expect(send.props.href).toBe('/wallet/send');
    const security = byName(tree, 'Security Settings', 'a');
    expect(security.props.href).toBe('/wallet/settings');
    // A link, not a button inside a link.
    expect(nodes(send.props.children as ReactNode).some((node) => node.type === 'button')).toBe(false);
  });

  it('CONTROL-551B65A897B8 View Full Summary switches to the Transactions tab', async () => {
    expect(activeTab()).toEqual(['Accounts']);
    await press_(byName(tree, 'View Full Summary', 'button'));
    expect(activeTab()).toEqual(['Transactions']);
    expect(mainPanelTitle()).toBe('All Transactions');
  });

  it('CONTROL-369E0310689C each tab button shows its own panel and marks itself active', async () => {
    const titles: Record<string, string> = {
      Accounts: 'Cash & Bank Accounts', Cards: 'My Cards', Passes: 'Passes & Memberships',
      Rewards: 'Rewards', Transactions: 'All Transactions', Documents: 'Documents',
    };
    expect(tabButtons().map(text)).toEqual(TAB_NAMES);
    for (const name of [...TAB_NAMES].reverse()) {
      await openTab(name);
      expect(activeTab()).toEqual([name]);
      expect(mainPanelTitle()).toBe(titles[name]);
    }
  });

  it('CONTROL-C9C768F181E3 the Add on the bank-accounts panel opens the Add Account form', async () => {
    const panelAdd = allByName(tree, 'Add', 'button');
    expect(panelAdd).toHaveLength(1);
    await press_(panelAdd[0]);
    dialog('Add Account');
  });

  it('CONTROL-20859B3AAA9B with no accounts yet, the Add Account button in the empty panel opens the Add Account form', async () => {
    db.replace('financial_accounts', []);
    resetHookSlots(h.hooks);
    h.rows = {};
    draw();
    expect(has(tree, 'No accounts yet')).toBe(true);
    await press_(byName(tree, 'Add Account', 'button'));
    dialog('Add Account');
  });

  it('CONTROL-32D5F131E22B CONTROL-4F74B3B2A15C removing an account asks first, deletes that account, says Removed and re-reads the accounts', async () => {
    actions.deleteWalletRowAction.mockImplementation(async ({ table, id }: { table: string; id: string }) => {
      db.replace(table, db.table(table).filter((row) => row.id !== id));
      return { ok: true };
    });
    const remove = removeFor('Family Checking');
    expect(remove.type).toBe('button');
    expect(remove.props['aria-label']).toBe('Remove');

    h.confirmAnswer = false;
    await press_(remove);
    expect(asked).toEqual([{ title: 'Remove “Family Checking”?', body: 'This can’t be undone.' }]);
    expect(actions.deleteWalletRowAction).not.toHaveBeenCalled();

    h.confirmAnswer = true;
    await press_(removeFor('Family Checking'));
    expect(actions.deleteWalletRowAction).toHaveBeenCalledWith({ table: 'financial_accounts', id: 'acct-1' });
    expect(h.toasts.success).toEqual(['Removed']);
    expect(h.refreshes).toEqual(['financial_accounts']);
    expect(has(tree, 'Family Checking')).toBe(false);
  });

  it('CONTROL-32D5F131E22B a refused account removal shows why, leaves the row and, when it asks for the two-step code, goes to step-up and back', async () => {
    actions.deleteWalletRowAction.mockResolvedValue({
      ok: false, error: "Enter your two-step code before changing the family's money.", stepUp: '/auth/step-up?next=%2Fwallet',
    });
    await press_(removeFor('Family Checking'));
    expect(h.toasts.error).toEqual(["Enter your two-step code before changing the family's money."]);
    expect(h.toasts.success).toEqual([]);
    expect(assign).toHaveBeenCalledWith(stepUpPath('/wallet'));
    expect(h.refreshes).toEqual([]);
    expect(has(tree, 'Family Checking')).toBe(true);
  });

  it('CONTROL-457EFE84916F View All on Recent Transactions switches to the Transactions tab', async () => {
    const recent = allByName(tree, 'View All', 'button').filter((node) => !nodes(aside()).includes(node));
    expect(recent).toHaveLength(1);
    await press_(recent[0]);
    expect(activeTab()).toEqual(['Transactions']);
  });

  it('CONTROL-EC02B5D3D0DD CONTROL-94B33F373B1B removing a recent transaction deletes that transaction and re-reads the transactions', async () => {
    actions.deleteWalletRowAction.mockImplementation(async ({ table, id }: { table: string; id: string }) => {
      db.replace(table, db.table(table).filter((row) => row.id !== id));
      return { ok: true };
    });
    expect(has(tree, '-$87.65')).toBe(true);
    expect(has(tree, '+$3,000.00')).toBe(true);
    await press_(removeFor('Grocer Joe'));
    expect(asked[0].title).toBe('Remove “Weekly shop”?');
    expect(actions.deleteWalletRowAction).toHaveBeenCalledWith({ table: 'transactions', id: 'txn-1' });
    expect(h.refreshes).toEqual(['transactions']);
    expect(has(tree, 'Grocer Joe')).toBe(false);
    expect(has(tree, 'Acme Payroll')).toBe(true);
  });

  it('CONTROL-6AC24381C5C7 CONTROL-41D556BE1FAD CONTROL-EF9C1EF51DC2 on the Cards tab, Add Card opens its form and a card\'s Remove deletes that card and re-reads the cards', async () => {
    actions.deleteWalletRowAction.mockImplementation(async ({ table, id }: { table: string; id: string }) => {
      db.replace(table, db.table(table).filter((row) => row.id !== id));
      return { ok: true };
    });
    await openTab('Cards');
    const panelAdd = allByName(tree, 'Add Card', 'button').filter((node) => !nodes(aside()).includes(node));
    expect(panelAdd).toHaveLength(1);
    await press_(panelAdd[0]);
    dialog('Add Card');
    await press_(byName(form(tree), 'Cancel', 'button'));

    expect(has(tree, '···· 4242 · credit')).toBe(true);
    await press_(removeFor('···· 4242 · credit'));
    expect(asked[0].title).toBe('Remove “Travel Visa”?');
    expect(actions.deleteWalletRowAction).toHaveBeenCalledWith({ table: 'wallet_cards', id: 'card-1' });
    expect(h.refreshes).toEqual(['wallet_cards']);
    expect(has(tree, 'No cards yet.')).toBe(true);
  });

  it('CONTROL-F4A647BDBCBF CONTROL-A5995E2E9EB8 with no cards, the empty Cards panel offers Add Card, which opens the card form', async () => {
    db.replace('wallet_cards', []);
    resetHookSlots(h.hooks);
    h.rows = {};
    draw();
    await openTab('Cards');
    expect(has(tree, 'No cards yet.')).toBe(true);
    const empty = allByName(tree, 'Add Card', 'button').filter((node) => !nodes(aside()).includes(node) && node.props.className === undefined);
    expect(empty).toHaveLength(1);
    await press_(empty[0]);
    dialog('Add Card');
  });

  it('CONTROL-DC32E9E209B4 CONTROL-43CF758A5DD0 on the Passes tab, Add Pass opens its form and a pass\'s Remove deletes that pass and re-reads the passes', async () => {
    actions.deleteWalletRowAction.mockImplementation(async ({ table, id }: { table: string; id: string }) => {
      db.replace(table, db.table(table).filter((row) => row.id !== id));
      return { ok: true };
    });
    await openTab('Passes');
    const panelAdd = allByName(tree, 'Add Pass', 'button').filter((node) => !nodes(aside()).includes(node));
    expect(panelAdd).toHaveLength(1);
    await press_(panelAdd[0]);
    dialog('Add Pass / Membership');
    await press_(byName(form(tree), 'Cancel', 'button'));

    await press_(removeFor('Member · Expires Dec 31'));
    expect(actions.deleteWalletRowAction).toHaveBeenCalledWith({ table: 'wallet_passes', id: 'pass-1' });
    expect(h.refreshes).toEqual(['wallet_passes']);
    expect(has(tree, 'No passes or memberships yet.')).toBe(true);
  });

  it('CONTROL-2EF1F8333BC9 with no passes, the empty Passes panel offers Add Pass, which opens the pass form', async () => {
    db.replace('wallet_passes', []);
    resetHookSlots(h.hooks);
    h.rows = {};
    draw();
    await openTab('Passes');
    const empty = allByName(tree, 'Add Pass', 'button').filter((node) => !nodes(aside()).includes(node) && node.props.className === undefined);
    expect(empty).toHaveLength(1);
    await press_(empty[0]);
    dialog('Add Pass / Membership');
  });

  it('CONTROL-0BD474B8E9A7 CONTROL-D526D00A6844 on the Rewards tab, Add Program opens its form and a program\'s Remove deletes that program and re-reads the rewards', async () => {
    actions.deleteWalletRowAction.mockImplementation(async ({ table, id }: { table: string; id: string }) => {
      db.replace(table, db.table(table).filter((row) => row.id !== id));
      return { ok: true };
    });
    await openTab('Rewards');
    const panelAdd = allByName(tree, 'Add Program', 'button');
    expect(panelAdd).toHaveLength(1);
    await press_(panelAdd[0]);
    dialog('Add Reward Program');
    await press_(byName(form(tree), 'Cancel', 'button'));

    await press_(removeFor('42,000 miles · Airline'));
    expect(actions.deleteWalletRowAction).toHaveBeenCalledWith({ table: 'wallet_rewards', id: 'reward-1' });
    expect(h.refreshes).toEqual(['wallet_rewards']);
    expect(has(tree, 'No reward programs yet.')).toBe(true);
  });

  it('CONTROL-569A5D53B041 with no rewards, the empty Rewards panel offers Add Program, which opens the reward form', async () => {
    db.replace('wallet_rewards', []);
    resetHookSlots(h.hooks);
    h.rows = {};
    draw();
    await openTab('Rewards');
    const empty = allByName(tree, 'Add Program', 'button').filter((node) => node.props.className === undefined);
    expect(empty).toHaveLength(1);
    await press_(empty[0]);
    dialog('Add Reward Program');
  });

  it('CONTROL-9C5E055D1111 typing in the transactions search narrows the list by name, merchant or category, and says when nothing matches', async () => {
    await openTab('Transactions');
    const search = () => nodes(tree).find((node) => node.type === 'input' && node.props.placeholder === 'Search')!;
    expect(has(tree, 'Grocer Joe')).toBe(true);
    expect(has(tree, 'Acme Payroll')).toBe(true);

    change(search(), 'groceries');
    draw();
    expect(search().props.value).toBe('groceries');
    expect(has(tree, 'Grocer Joe')).toBe(true);
    expect(has(tree, 'Acme Payroll')).toBe(false);

    change(search(), 'SALARY');
    draw();
    expect(has(tree, 'Acme Payroll')).toBe(true);
    expect(has(tree, 'Grocer Joe')).toBe(false);

    change(search(), 'zzz');
    draw();
    expect(has(tree, 'No matching transactions.')).toBe(true);
  });

  it('CONTROL-BB9B1984E56E removing a transaction on the Transactions tab deletes that transaction and re-reads the transactions', async () => {
    actions.deleteWalletRowAction.mockImplementation(async ({ table, id }: { table: string; id: string }) => {
      db.replace(table, db.table(table).filter((row) => row.id !== id));
      return { ok: true };
    });
    await openTab('Transactions');
    await press_(removeFor('Acme Payroll'));
    expect(actions.deleteWalletRowAction).toHaveBeenCalledWith({ table: 'transactions', id: 'txn-2' });
    expect(h.refreshes).toEqual(['transactions']);
    expect(has(tree, 'Acme Payroll')).toBe(false);
    expect(activeTab()).toEqual(['Transactions']);
  });

  it('CONTROL-688428BC46D9 the Documents tab links to the family Files vault', async () => {
    await openTab('Documents');
    expect(has(tree, 'Store statements, receipts, and warranties in the family Files vault.')).toBe(true);
    expect(byName(tree, 'Open Files', 'a').props.href).toBe('/dashboard/documents');
  });

  it('CONTROL-1B51B4EFA328 CONTROL-455A08423305 CONTROL-23D29AF9093E CONTROL-EC3ADD3BE3D1 each rail card\'s View All opens its tab', async () => {
    const railViewAll = () => allByName(aside(), 'View All', 'button');
    expect(railViewAll()).toHaveLength(3);
    expect(has(aside(), 'Travel Visa')).toBe(true);
    expect(has(aside(), 'Museum Membership')).toBe(true);
    expect(has(aside(), 'Sky Miles')).toBe(true);

    await press_(railViewAll()[0]);
    expect(activeTab()).toEqual(['Cards']);
    await press_(railViewAll()[1]);
    expect(activeTab()).toEqual(['Passes']);
    await press_(railViewAll()[2]);
    expect(activeTab()).toEqual(['Rewards']);
  });

  it('CONTROL-D628C8E76F20 CONTROL-E5F4FF20E435 CONTROL-E0409E1FA615 the rail\'s Add Card and Add Pass open the card and pass forms', async () => {
    await press_(byName(aside(), 'Add Card', 'button'));
    dialog('Add Card');
    await press_(byName(form(tree), 'Cancel', 'button'));
    await press_(byName(aside(), 'Add Pass', 'button'));
    dialog('Add Pass / Membership');
  });

  it('CONTROL-4AF7433E3049 CONTROL-0B4ADF1FA477 CONTROL-834769F6542D CONTROL-51275A60CDB8 CONTROL-65CAFA4DF0E1 CONTROL-22CBF446EADA CONTROL-59AD439CB2BB CONTROL-9C016D4C4A32 CONTROL-C3E853C44B6F the Add Account form saves what was typed, says Added to wallet, closes and shows the new account', async () => {
    actions.addAccountAction.mockImplementation(async (values: Record<string, unknown>) => {
      db.seed('financial_accounts', [{ family_id: FAMILY, name: values.name, type: values.type, institution: values.institution, last_four: values.last_four, balance: Number(values.balance), created_at: '2026-10-10T15:00:00Z' }]);
      return { ok: true };
    });
    await openAdd('Account');
    dialog('Add Account');
    expect(addButton().props.disabled).toBe(true);

    await type('Account name', 'Rainy Day');
    expect(addButton().props.disabled).toBe(false);
    expect(nodes(field('Type')).filter((node) => node.type === 'option').map(text)).toEqual(['Checking', 'Savings', 'Credit', 'Investment', 'Retirement']);
    await type('Type', 'savings');
    await type('Last 4', '9876');
    expect(field('Last 4').props.maxLength).toBe(4);
    await type('Institution', 'Ally');
    await type('Balance ($)', '1200.50');
    expect(field('Balance ($)').props.type).toBe('number');

    await submit(form(tree));
    draw();
    expect(actions.addAccountAction).toHaveBeenCalledWith({ name: 'Rainy Day', type: 'savings', institution: 'Ally', last_four: '9876', balance: '1200.50' });
    expect(h.toasts.success).toEqual(['Added to wallet']);
    expect(h.refreshes).toEqual(['financial_accounts']);
    expect(dialogs()).toHaveLength(0);
    expect(has(tree, 'Rainy Day')).toBe(true);
  });

  it('CONTROL-4AF7433E3049 CONTROL-0B4ADF1FA477 a blank account name cannot be added, and dismissing the form closes it without saving', async () => {
    await openAdd('Account');
    await type('Account name', '   ');
    expect(addButton().props.disabled).toBe(true);
    (dialog('Add Account').props.onClose as () => void)();
    draw();
    expect(dialogs()).toHaveLength(0);
    expect(actions.addAccountAction).not.toHaveBeenCalled();
  });

  it('CONTROL-1C07D7652350 CONTROL-09D6EC94B867 CONTROL-B50C244EBB0D CONTROL-37E2A8FA2B95 CONTROL-6A8365B77641 CONTROL-B2D475ACE7F1 CONTROL-6B214FD0C0EF CONTROL-988C8FEBB11A CONTROL-82709555AEA6 CONTROL-A72DE6DAC3AA the Add Card form saves the card with its brand, type, last four, available and limit, then re-reads the cards', async () => {
    actions.addCardAction.mockImplementation(async (values: Record<string, unknown>) => {
      db.seed('wallet_cards', [{ family_id: FAMILY, member_id: null, name: values.name, brand: values.brand, kind: values.kind, last_four: values.last_four, available_cents: Math.round(Number(values.available) * 100), is_active: true, sort_order: 1 }]);
      return { ok: true };
    });
    await openAdd('Card');
    dialog('Add Card');
    expect(addButton().props.disabled).toBe(true);
    await type('Card name', 'Gas Card');
    expect(nodes(field('Brand')).filter((node) => node.type === 'option').map(text)).toEqual(['VISA', 'Mastercard', 'Amex', 'Discover', 'Card']);
    await type('Brand', 'mastercard');
    await type('Type', 'gas');
    await type('Last 4', '5555');
    await type('Available', '300');
    await type('Limit ($)', '1000');
    await submit(form(tree));
    draw();
    expect(actions.addCardAction).toHaveBeenCalledWith({ name: 'Gas Card', brand: 'mastercard', kind: 'gas', last_four: '5555', available: '300', limit: '1000' });
    expect(h.toasts.success).toEqual(['Added to wallet']);
    expect(h.refreshes).toEqual(['wallet_cards']);
    expect(dialogs()).toHaveLength(0);
    expect(has(aside(), 'Gas Card')).toBe(true);
  });

  it('CONTROL-C648DC21D044 CONTROL-732D43A550B7 CONTROL-DCB8F5FA8D71 CONTROL-7D45524C3179 CONTROL-5548D4AD0BCA CONTROL-9EF01B10AD6C CONTROL-2802FEE3F4C1 CONTROL-B80BAD129B33 the Add Pass form saves the pass with its kind, status and detail, then re-reads the passes', async () => {
    actions.addPassAction.mockImplementation(async (values: Record<string, unknown>) => {
      db.seed('wallet_passes', [{ family_id: FAMILY, member_id: null, name: values.name, kind: values.kind, status: values.status, detail: values.detail, is_active: true, sort_order: 1 }]);
      return { ok: true };
    });
    await openAdd('Pass / Membership');
    expect(addButton().props.disabled).toBe(true);
    await type('Name', 'Metro Card');
    await type('Kind', 'transit');
    await type('Status', 'Active');
    await type('Detail', 'Renews monthly');
    await submit(form(tree));
    draw();
    expect(actions.addPassAction).toHaveBeenCalledWith({ name: 'Metro Card', kind: 'transit', status: 'Active', detail: 'Renews monthly', member_no: '' });
    expect(h.toasts.success).toEqual(['Added to wallet']);
    expect(h.refreshes).toEqual(['wallet_passes']);
    expect(dialogs()).toHaveLength(0);
    expect(has(aside(), 'Metro Card')).toBe(true);
  });

  it('CONTROL-BB29EC191489 CONTROL-3A3CF8ED6D97 CONTROL-D45A96104A5C CONTROL-C22B56539250 CONTROL-3B1D99C81DF2 CONTROL-A149BDF2FC85 CONTROL-EF1BA69E7A8E CONTROL-E91A134690C2 the Add Reward Program form saves the program with its kind, balance and value, then re-reads the rewards', async () => {
    actions.addRewardAction.mockImplementation(async (values: Record<string, unknown>) => {
      db.seed('wallet_rewards', [{ family_id: FAMILY, member_id: null, name: values.name, kind: values.kind, unit: '$', balance: Number(values.balance), value_cents: Math.round(Number(values.value) * 100), is_active: true, sort_order: 1 }]);
      return { ok: true };
    });
    await openAdd('Reward program');
    expect(addButton().props.disabled).toBe(true);
    await type('Program name', 'Store Cashback');
    expect(nodes(field('Kind')).filter((node) => node.type === 'option').map(text)).toEqual(['Points', 'Miles', 'Cashback']);
    await type('Kind', 'cashback');
    await type('Balance ($)', '25');
    await type('Value ($)', '25');
    await submit(form(tree));
    draw();
    expect(actions.addRewardAction).toHaveBeenCalledWith({ name: 'Store Cashback', kind: 'cashback', balance: '25', value: '25', program: '' });
    expect(h.toasts.success).toEqual(['Added to wallet']);
    expect(h.refreshes).toEqual(['wallet_rewards']);
    expect(dialogs()).toHaveLength(0);
    expect(has(aside(), 'Store Cashback')).toBe(true);
  });

  it('CONTROL-1C0825CA644D CONTROL-4C0BEB84190B CONTROL-2897FBC34B1F CONTROL-5ADFBABC091C CONTROL-03ED03B32AF1 CONTROL-378601726985 CONTROL-D6085EC45D70 CONTROL-4D562502D97A CONTROL-F2584CE49F14 CONTROL-0E053B839EEA CONTROL-45FC166FB8F5 the Add Transaction form needs a description and an amount, offers the family\'s accounts, and saves the transaction', async () => {
    actions.addTransactionAction.mockImplementation(async (values: Record<string, unknown>) => {
      db.seed('transactions', [{ family_id: FAMILY, member_id: null, name: values.name, merchant: null, amount: Number(values.amount), type: values.type, status: values.status, category: values.category, date: values.date, account_id: values.account_id }]);
      return { ok: true };
    });
    await openAdd('Transaction');
    dialog('Add Transaction');
    expect(field('Date').props.value).toBe('2026-10-10');
    expect(nodes(field('Account')).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]))
      .toEqual([['', '—'], ['acct-1', 'Family Checking']]);

    await type('Description', 'Book fair');
    expect(addButton().props.disabled, 'an amount is still missing').toBe(true);
    await type('Amount ($)', '42.10');
    expect(addButton().props.disabled).toBe(false);
    await type('Type', 'income');
    await type('Status', 'cleared');
    await type('Date', '2026-10-09');
    await type('Category', 'School');
    await type('Account', 'acct-1');

    await submit(form(tree));
    draw();
    expect(actions.addTransactionAction).toHaveBeenCalledWith({
      name: 'Book fair', merchant: '', amount: '42.10', type: 'income', status: 'cleared',
      category: 'School', account_id: 'acct-1', date: '2026-10-09',
    });
    expect(h.toasts.success).toEqual(['Added to wallet']);
    expect(h.refreshes).toEqual(['transactions']);
    expect(dialogs()).toHaveLength(0);
    expect(has(tree, 'Book fair')).toBe(true);
  });

  it('the Add Transaction date starts on today in the family\'s zone, not the browser\'s', async () => {
    vi.setSystemTime(new Date('2026-10-10T23:30:00Z'));
    Object.assign(h.app, { family: { id: FAMILY, name: 'Fixture family', timezone: 'Asia/Tokyo' } });
    await openAdd('Transaction');
    expect(field('Date').props.value).toBe('2026-10-11');
    await press_(byName(form(tree), 'Cancel', 'button'));

    // A fresh mount of the page (the harness keeps a closed form's state by
    // position, where React would start it again).
    Object.assign(h.app, { family: { id: FAMILY, name: 'Fixture family', timezone: 'America/Los_Angeles' } });
    resetHookSlots(h.hooks);
    draw();
    await openAdd('Transaction');
    expect(field('Date').props.value).toBe('2026-10-10');
  });

  it('CONTROL-7DEA6D5CB939 Cancel closes the add form without saving', async () => {
    await openAdd('Card');
    await type('Card name', 'Never saved');
    const cancel = byName(form(tree), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    await press_(cancel);
    expect(dialogs()).toHaveLength(0);
    expect(actions.addCardAction).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-8615A073C76B the Add button is the form\'s submit, shows it is saving while the save runs, and a refused save keeps the form open and says why', async () => {
    let finish: (value: { ok: boolean; error?: string }) => void = () => {};
    actions.addPassAction.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await openAdd('Pass / Membership');
    await type('Name', 'Gym');
    expect(addButton().props.type).toBe('submit');
    expect(addButton().props['data-loading']).toBe(false);

    await submit(form(tree));
    draw();
    expect(addButton().props['data-loading']).toBe(true);
    expect(addButton().props.disabled).toBe(true);

    finish({ ok: false, error: 'Could not add the pass.' });
    await settle();
    draw();
    expect(h.toasts.error).toEqual(['Could not add the pass.']);
    expect(h.toasts.success).toEqual([]);
    expect(h.refreshes).toEqual([]);
    dialog('Add Pass / Membership');
    expect(addButton().props['data-loading']).toBe(false);
    expect(field('Name').props.value).toBe('Gym');
  });
});
