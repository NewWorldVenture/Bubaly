// components/wallet/activity-view.tsx — the wallet's Activity page. It lists
// the family ledger grouped by day, with three filters (child, type,
// direction), a net total for what is in view, and a Statement button that
// downloads exactly the rows in view as CSV. Nothing here writes: the page is
// read-only, and every control changes what the screen shows or what the
// download holds.
//
// The real WalletActivityView (and the real WalletSubnav and lib helpers),
// rendered with tests/helpers/module-harness.tsx.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, change, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ usePathname: () => '/wallet/activity' }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { WalletActivityView } = await import('@/components/wallet/activity-view');

type Row = {
  id: string; child_wallet_id: string | null; type: string; status: string; direction: 'credit' | 'debit';
  amount_cents: number; description: string | null; created_at: string; childName: string | null;
};

const ROWS: Row[] = [
  { id: 't1', child_wallet_id: 'cw-mia', type: 'allowance', status: 'completed', direction: 'credit', amount_cents: 500, description: 'Weekly allowance', created_at: '2026-10-12T10:00:00Z', childName: 'Mia' },
  { id: 't2', child_wallet_id: 'cw-leo', type: 'card_spend', status: 'completed', direction: 'debit', amount_cents: 300, description: 'Comic shop', created_at: '2026-10-12T09:00:00Z', childName: 'Leo' },
  { id: 't3', child_wallet_id: 'cw-mia', type: 'chore_reward', status: 'pending', direction: 'credit', amount_cents: 200, description: 'Dishes', created_at: '2026-10-11T15:00:00Z', childName: 'Mia' },
  { id: 't4', child_wallet_id: 'cw-leo', type: 'gift_received', status: 'completed', direction: 'credit', amount_cents: 1000, description: 'Gift from Grandma', created_at: '2026-10-10T12:00:00Z', childName: 'Leo' },
];
const CHILDREN = [{ id: 'cw-mia', name: 'Mia' }, { id: 'cw-leo', name: 'Leo' }];

const element = createElement(WalletActivityView, { rows: ROWS, childOptions: CHILDREN });
const screen = () => render(h.hooks, element);
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const optionLabels = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node));
const listed = (tree: ReactNode) => ROWS.map((row) => row.description!).filter((d) => text(tree).includes(d));
// The big net figure under the count, as written on screen.
const net = (tree: ReactNode) => text(nodes(tree).find((n) => n.type === 'p' && String(n.props.className).includes('text-2xl')));
const statementButton = (tree: ReactNode) => byName(tree, 'Download statement as CSV', 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.timeZone = 'UTC';
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the wallet activity page', () => {
  it('shows the whole ledger by day with its net total before any filter is chosen', () => {
    const tree = screen();
    expect(nodes(tree).filter((n) => n.type === 'h1').map((n) => text(n).trim())).toEqual(['Activity']);
    expect(listed(tree)).toEqual(['Weekly allowance', 'Comic shop', 'Dishes', 'Gift from Grandma']);
    // Completed rows only: +5 − 3 + 10; the pending chore is listed, not counted.
    expect(text(tree)).toContain('Net for this view (4 transactions)');
    expect(net(tree)).toBe('+$12');
    expect(text(tree)).toContain('Mon, Oct 12, 2026');
    expect(text(tree)).toContain('Sat, Oct 10, 2026');
    expect(text(tree)).toContain('Chore reward · Mia · Pending');
  });

  it('CONTROL-799F8289ADC2 the Child filter narrows the ledger and the net to one child', () => {
    let tree = screen();
    const select = byName(tree, 'Child', 'select');
    expect(select.props.value).toBe('');
    expect(optionValues(select)).toEqual(['', 'cw-mia', 'cw-leo']);
    expect(optionLabels(select)).toEqual(['All children', 'Mia', 'Leo']);

    change(select, 'cw-mia');
    tree = screen();
    expect(byName(tree, 'Child', 'select').props.value).toBe('cw-mia');
    expect(listed(tree)).toEqual(['Weekly allowance', 'Dishes']);
    expect(text(tree)).toContain('Net for this view (2 transactions)');
    expect(net(tree)).toBe('+$5');

    change(byName(tree, 'Child', 'select'), 'cw-leo');
    tree = screen();
    expect(listed(tree)).toEqual(['Comic shop', 'Gift from Grandma']);
    expect(net(tree)).toBe('+$7');

    change(byName(tree, 'Child', 'select'), '');
    tree = screen();
    expect(listed(tree)).toHaveLength(4);
  });

  it('CONTROL-80EFA6D54555 the Type filter offers every type in the reader\'s language and narrows to one', () => {
    let tree = screen();
    const select = byName(tree, 'Type', 'select');
    expect(select.props.value).toBe('');
    const labels = optionLabels(select);
    expect(labels[0]).toBe('All types');
    expect(labels).toContain('Card spend');
    expect(labels).toContain('Allowance');
    expect(labels.some((l) => l.startsWith('walletTxn.'))).toBe(false);
    expect(optionValues(select)).toContain('card_spend');

    change(select, 'card_spend');
    tree = screen();
    expect(byName(tree, 'Type', 'select').props.value).toBe('card_spend');
    expect(listed(tree)).toEqual(['Comic shop']);
    expect(text(tree)).toContain('Net for this view (1 transaction)');
    expect(net(tree)).toBe('−$3');
  });

  it('CONTROL-05BEE8712B7D the Direction filter shows money in or money out only', () => {
    let tree = screen();
    const select = byName(tree, 'Direction', 'select');
    expect(select.props.value).toBe('');
    expect(optionValues(select)).toEqual(['', 'credit', 'debit']);
    expect(optionLabels(select)).toEqual(['In & out', 'Money in', 'Money out']);

    change(select, 'debit');
    tree = screen();
    expect(byName(tree, 'Direction', 'select').props.value).toBe('debit');
    expect(listed(tree)).toEqual(['Comic shop']);
    expect(net(tree)).toBe('−$3');

    change(byName(tree, 'Direction', 'select'), 'credit');
    tree = screen();
    expect(listed(tree)).toEqual(['Weekly allowance', 'Dishes', 'Gift from Grandma']);
    expect(text(tree)).toContain('Net for this view (3 transactions)');
    expect(net(tree)).toBe('+$15');
  });

  it('CONTROL-E58219DBD3D7 the Statement button downloads exactly the rows in view as a CSV file', async () => {
    const blobs: Blob[] = [];
    const created = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { blobs.push(blob as Blob); return 'blob:statement'; });
    const revoked = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const anchor = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
    const appended: unknown[] = [];
    vi.stubGlobal('document', { createElement: vi.fn(() => anchor), body: { appendChild: (n: unknown) => { appended.push(n); } } });

    let tree = screen();
    change(byName(tree, 'Child', 'select'), 'cw-mia');
    tree = screen();
    const button = statementButton(tree);
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    expect(text(button).trim()).toBe('Statement');

    await click(button);

    expect(created).toHaveBeenCalledTimes(1);
    expect(blobs[0].type).toBe('text/csv;charset=utf-8;');
    const csv = await blobs[0].text();
    expect(csv.split('\n')[0]).toContain('Date,Time,Type,Description,Child,Direction,Amount,Status,Balance');
    expect(csv).toContain('Weekly allowance');
    expect(csv).toContain('Dishes');
    expect(csv).not.toContain('Comic shop');
    expect(csv).not.toContain('Gift from Grandma');
    expect(anchor.href).toBe('blob:statement');
    expect(anchor.download).toMatch(/^bubaly-wallet-statement-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(appended).toEqual([anchor]);
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(anchor.remove).toHaveBeenCalledTimes(1);
    expect(revoked).toHaveBeenCalledWith('blob:statement');
  });

  it('CONTROL-E58219DBD3D7 the Statement button is disabled when the filters leave nothing to download', () => {
    let tree = screen();
    change(byName(tree, 'Child', 'select'), 'cw-leo');
    tree = screen();
    change(byName(tree, 'Type', 'select'), 'allowance');
    tree = screen();
    expect(listed(tree)).toEqual([]);
    expect(text(tree)).toContain('No transactions');
    expect(text(tree)).toContain('Wallet activity will appear here as money moves in and out.');
    expect(statementButton(tree).props.disabled).toBe(true);
  });
});
