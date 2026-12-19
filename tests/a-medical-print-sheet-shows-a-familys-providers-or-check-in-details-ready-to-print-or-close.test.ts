// components/medical/print-sheet.tsx — the printable Provider Info and
// Check-In sheets the medical records page opens over itself. Each is a fixed
// overlay (SheetShell) with a toolbar holding two controls: a Close button
// that hands control back to the page, and "Print / Save as PDF", which opens
// the browser's print dialog. The sheets only read; nothing is written.
//
// The real components, rendered with tests/helpers/module-harness.tsx, mounted
// the way medical-records-module.tsx mounts them: behind a piece of state the
// sheet's onClose clears.
import { createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { CheckInSheet, ProviderInfoSheet } = await import('@/components/medical/print-sheet');

const member = { id: 'm1', display_name: 'Sam Rivera', birthday: '2015-03-04' } as never;
const provider = (id: string, extra: Record<string, unknown> = {}) => ({
  id, member_id: 'm1', name: `Dr ${id}`, is_primary: false, specialty: null, practice_name: null,
  phone: null, fax: null, email: null, address: null, notes: null, ...extra,
}) as never;
const providers = [
  provider('Okafor', { is_primary: true, specialty: 'Pediatrics', practice_name: 'Elm Street Clinic', phone: '555-0101', fax: '555-0109' }),
  provider('Lindqvist', { specialty: 'Allergy', email: 'lindqvist@example.test', address: '12 Birch Rd' }),
];
const policy = {
  id: 'pol1', insurer: 'Northwind Health', plan_name: 'Gold', plan_type: 'PPO', policy_number: 'NW-7731',
  group_number: 'G-42', rx_bin: '610014', rx_pcn: 'PCN9', rx_group: 'RXG1', customer_service_phone: '800-555-0100',
} as never;
const profile = {
  blood_type: 'O+', allergies: 'Peanuts', conditions: 'Asthma', current_medications: null, immunizations: 'Up to date',
  dental_notes: 'Sealants 2024', preferred_pharmacy: 'Corner Pharmacy', pharmacy_phone: '555-0144',
  emergency_contact_name: 'Ana Rivera', emergency_contact_relation: 'Mother', emergency_contact_phone: '555-0177',
  notes: 'Prefers morning visits', primary_physician: null,
} as never;
const medications = [{ id: 'med1', name: 'Albuterol', dosage: '90 mcg' }] as never;

type Which = 'providers' | 'checkIn';

/** The page's own pattern: a sheet is shown while state holds it, and its onClose clears it. */
function Host({ which, kind, onClose, scoped = true }: { which: Which; kind: 'medical' | 'dental'; onClose: () => void; scoped?: boolean }) {
  const [open, setOpen] = useState(true);
  const close = () => { onClose(); setOpen(false); };
  if (!open) return createElement('p', null, 'records page');
  return which === 'providers'
    ? createElement(ProviderInfoSheet, { kind, member: scoped ? member : null, providers, onClose: close })
    : createElement(CheckInSheet, { kind, member, profile, policy, providers, medications, onClose: close });
}

const page = (props: { which: Which; kind: 'medical' | 'dental'; onClose: () => void; scoped?: boolean }) =>
  () => render(h.hooks, createElement(Host, props));
const isSheet = (node: Node) => String(node.props.className ?? '').includes('print-sheet');
const toolbarButtons = (tree: ReturnType<ReturnType<typeof page>>) =>
  nodes(tree).filter((node) => node.type === 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.timeZone = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-15T16:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the print sheet toolbar', () => {
  it('CONTROL-7D5EE005F111 the Close button is named Close and closes the sheet back to the records page', async () => {
    const onClose = vi.fn();
    const draw = page({ which: 'providers', kind: 'medical', onClose });
    let tree = draw();
    expect(nodes(tree).some(isSheet)).toBe(true);
    const buttons = toolbarButtons(tree);
    expect(buttons).toHaveLength(2);
    const close = byName(tree, 'Close', 'button');
    expect(close).toBe(buttons[0]);
    expect(allByName(tree, 'Close')).toHaveLength(1);
    // The X inside is decorative: the button's name comes from aria-label.
    expect(text(close).trim()).toBe('');
    expect(has(tree, 'Print preview')).toBe(true);

    expect(onClose).not.toHaveBeenCalled();
    await click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    tree = draw();
    expect(nodes(tree).some(isSheet)).toBe(false);
    expect(has(tree, 'records page')).toBe(true);
  });

  it('CONTROL-C1A5F8C84424 the Print / Save as PDF button opens the browser print dialog and leaves the sheet open', async () => {
    const print = vi.fn();
    vi.stubGlobal('window', { print });
    const onClose = vi.fn();
    const draw = page({ which: 'checkIn', kind: 'medical', onClose });
    let tree = draw();
    const buttons = toolbarButtons(tree);
    const printButton = byName(tree, 'Print / Save as PDF', 'button');
    expect(printButton).toBe(buttons[1]);
    expect(printButton.props.disabled).toBeUndefined();

    expect(print).not.toHaveBeenCalled();
    await click(printButton);
    expect(print).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    tree = draw();
    expect(nodes(tree).some(isSheet)).toBe(true);
  });
});

describe('the two sheets', () => {
  it('CONTROL-F07BDA351EC7 the provider sheet is titled by kind, counts the providers, lists each one, and its Close returns to the page', async () => {
    const onClose = vi.fn();
    const draw = page({ which: 'providers', kind: 'dental', onClose });
    let tree = draw();
    const heading = nodes(tree).find((node) => node.type === 'h1');
    expect(heading && text(heading)).toBe('Dental providers');
    expect(has(tree, 'Sam Rivera · 2 providers')).toBe(true);
    for (const value of ['Dr Okafor', 'Pediatrics', 'Elm Street Clinic', '555-0101', '555-0109', 'Dr Lindqvist', 'lindqvist@example.test', '12 Birch Rd', 'Primary']) {
      expect(has(tree, value)).toBe(true);
    }
    expect(has(tree, 'Generated June 15, 2026')).toBe(true);

    await click(byName(tree, 'Close', 'button'));
    expect(onClose).toHaveBeenCalledTimes(1);
    tree = draw();
    expect(nodes(tree).some(isSheet)).toBe(false);
  });

  it('CONTROL-F07BDA351EC7 the whole-family provider sheet says Whole Family and is titled for medical', () => {
    const tree = page({ which: 'providers', kind: 'medical', onClose: () => {}, scoped: false })();
    expect(text(nodes(tree).find((node) => node.type === 'h1'))).toBe('Medical providers');
    expect(has(tree, 'Whole Family · 2 providers')).toBe(true);
  });

  it('CONTROL-B5170BE29613 the check-in sheet is titled by kind, names the member with their age, fills every section, and its Close returns to the page', async () => {
    const onClose = vi.fn();
    const draw = page({ which: 'checkIn', kind: 'dental', onClose });
    let tree = draw();
    expect(text(nodes(tree).find((node) => node.type === 'h1'))).toBe('Dental check-in');
    expect(has(tree, 'Sam Rivera · Age 11')).toBe(true);
    for (const value of [
      'March 4, 2015', 'O+', 'Northwind Health', 'Gold · PPO', 'NW-7731', 'G-42', '610014', 'PCN9', 'RXG1', '800-555-0100',
      'Dr Okafor', 'Pediatrics', 'Peanuts', 'Asthma', 'Albuterol 90 mcg', 'Up to date', 'Sealants 2024',
      'Corner Pharmacy', '555-0144', 'Ana Rivera (Mother) 555-0177', 'Prefers morning visits',
    ]) {
      expect(has(tree, value)).toBe(true);
    }
    expect(has(tree, 'Dr Lindqvist')).toBe(false);

    await click(byName(tree, 'Close', 'button'));
    expect(onClose).toHaveBeenCalledTimes(1);
    tree = draw();
    expect(nodes(tree).some(isSheet)).toBe(false);
    expect(has(tree, 'records page')).toBe(true);
  });

  it('CONTROL-B5170BE29613 a medical check-in leaves out the dental notes', () => {
    const tree = page({ which: 'checkIn', kind: 'medical', onClose: () => {} })();
    expect(text(nodes(tree).find((node) => node.type === 'h1'))).toBe('Medical check-in');
    expect(has(tree, 'Sealants 2024')).toBe(false);
  });
});
