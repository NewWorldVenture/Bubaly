// app/(app)/admin/wallet/reconciliation/reconciliation-client.tsx — the admin
// ledger reconciliation report. It reads nothing and writes nothing: the page
// hands it a ReconReport, and its only controls are the three severity cards
// (Critical, Warnings, Info). Each card filters the anomaly list to its own
// severity, and tapping the active card again shows every anomaly.
//
// The real ReconciliationClient, rendered with tests/helpers/module-harness.tsx.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import type { Anomaly, ReconReport } from '@/lib/wallet/reconcile';
import { click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { ReconciliationClient } = await import('@/app/(app)/admin/wallet/reconciliation/reconciliation-client');

const M = SOURCE_MESSAGES as Record<string, string>;
const CRITICAL = M['adminWalletReconciliationReconciliationClient.critical'];
const WARNINGS = M['adminWalletReconciliationReconciliationClient.warnings'];
const INFO = M['adminWalletReconciliationReconciliationClient.info'];

// Distinct details per severity, and different counts (1 high, 2 medium, 3 low),
// so each card's filter lands on a different set of rows.
const anomalies: Anomaly[] = [
  { kind: 'negative_wallet', severity: 'high', childWalletId: 'cw-aaaaaaaa-1', detail: 'HIGH-wallet-below-zero', amountCents: -2500 },
  { kind: 'stuck_pending', severity: 'medium', childWalletId: null, detail: 'MED-stuck-one' },
  { kind: 'unattributed_bucket', severity: 'medium', childWalletId: 'cw-bbbbbbbb-2', detail: 'MED-no-bucket', amountCents: 700 },
  { kind: 'reversal_mismatch', severity: 'low', childWalletId: null, detail: 'LOW-one' },
  { kind: 'reversal_mismatch', severity: 'low', childWalletId: null, detail: 'LOW-two' },
  { kind: 'reversal_mismatch', severity: 'low', childWalletId: null, detail: 'LOW-three' },
];
const ALL_DETAILS = anomalies.map((a) => a.detail);

const report: ReconReport = {
  totalTxns: 42, walletsChecked: 3, creditVolumeCents: 120000, debitVolumeCents: 45000,
  netCents: 75000, pendingCount: 2, reversalCount: 1, unattributedCents: 700,
  anomalies, healthy: false,
};

const page = () => render(h.hooks, createElement(ReconciliationClient, { report }));

/** The severity card whose label line reads `label`. */
function card(tree: ReturnType<typeof page>, label: string): Node {
  const found = nodes(tree).filter((n) => n.type === 'button'
    && nodes(n.props.children as never).some((c) => c.type === 'div' && text(c) === label));
  expect(found).toHaveLength(1);
  return found[0];
}

const shownDetails = (tree: ReturnType<typeof page>) => ALL_DETAILS.filter((d) => text(tree).includes(d));
const isActive = (n: Node) => String(n.props.className).includes('border-brand bg-brand/5');

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the ledger reconciliation report', () => {
  it('starts unfiltered: every anomaly is listed and each severity card shows its own count', () => {
    const tree = page();
    expect(shownDetails(tree)).toEqual(ALL_DETAILS);
    expect(text(tree)).toContain('6 shown');
    expect(text(tree)).toContain('1 critical anomaly found');
    expect(text(card(tree, CRITICAL))).toBe(`1${CRITICAL}`);
    expect(text(card(tree, WARNINGS))).toBe(`2${WARNINGS}`);
    expect(text(card(tree, INFO))).toBe(`3${INFO}`);
    for (const label of [CRITICAL, WARNINGS, INFO]) expect(isActive(card(tree, label))).toBe(false);
  });

  it('CONTROL-AC46E9CAB57E CONTROL-A3D241781B1C the Critical card filters the list to critical anomalies, and a second tap shows them all again', async () => {
    let tree = page();
    const critical = card(tree, CRITICAL);
    expect(critical.props.type).toBe('button');
    await click(critical);
    tree = page();
    expect(shownDetails(tree)).toEqual(['HIGH-wallet-below-zero']);
    expect(text(tree)).toContain('1 shown');
    expect(isActive(card(tree, CRITICAL))).toBe(true);
    expect(isActive(card(tree, WARNINGS))).toBe(false);
    // The critical row keeps its wallet hint and signed amount.
    expect(text(tree)).toContain('wallet cw-aaaaa…');
    expect(text(tree)).toContain('-$25');

    await click(card(tree, CRITICAL));
    tree = page();
    expect(shownDetails(tree)).toEqual(ALL_DETAILS);
    expect(isActive(card(tree, CRITICAL))).toBe(false);
  });

  it('CONTROL-C1A432EC8433 the Warnings card filters the list to warning anomalies, and a second tap shows them all again', async () => {
    let tree = page();
    await click(card(tree, WARNINGS));
    tree = page();
    expect(shownDetails(tree)).toEqual(['MED-stuck-one', 'MED-no-bucket']);
    expect(text(tree)).toContain('2 shown');
    expect(isActive(card(tree, WARNINGS))).toBe(true);
    expect(isActive(card(tree, CRITICAL))).toBe(false);

    await click(card(tree, WARNINGS));
    tree = page();
    expect(shownDetails(tree)).toEqual(ALL_DETAILS);
    expect(isActive(card(tree, WARNINGS))).toBe(false);
  });

  it('CONTROL-31805E9EA9E5 the Info card filters the list to info anomalies, and tapping another card switches the filter', async () => {
    let tree = page();
    await click(card(tree, INFO));
    tree = page();
    expect(shownDetails(tree)).toEqual(['LOW-one', 'LOW-two', 'LOW-three']);
    expect(text(tree)).toContain('3 shown');
    expect(isActive(card(tree, INFO))).toBe(true);

    // From Info straight to Critical: the filter moves, it does not clear.
    await click(card(tree, CRITICAL));
    tree = page();
    expect(shownDetails(tree)).toEqual(['HIGH-wallet-below-zero']);
    expect(isActive(card(tree, INFO))).toBe(false);
    expect(isActive(card(tree, CRITICAL))).toBe(true);
  });
});
