// components/modules/utilities-module.tsx — Utility Tracking. A family logs its
// utility bills (utility_bills), reads the current monthly run-rate and each
// utility's trend, asks for a savings analysis, and deletes a bill it logged by
// mistake. Every control on the screen and in the add-bill dialog is driven
// here the way a user would: click, type, pick, submit; and the outcome is read
// back from the database, the screen and the toasts.
//
// The REAL UtilitiesModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the realtime
// hook, the Supabase client, app context, toast, the locale provider, the UI
// primitives (plain host elements), the browser's confirm() and fetch().
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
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
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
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

const { UtilitiesModule } = await import('@/components/modules/utilities-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let confirmSpy: ReturnType<typeof vi.fn>;

const bill = (id: string, kind: string, period_month: string, amount_cents: number, extra: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, kind, period_month, amount_cents, provider: null, usage: null, unit: null, note: null, created_by: 'user-1', ...extra,
});
// Two electric bills (August, then September) and one water bill.
const BILLS = [
  bill('bill-e1', 'electric', '2026-08-01', 10000, { provider: 'City Power' }),
  bill('bill-e2', 'electric', '2026-09-01', 12000, { provider: 'City Power', usage: 640, unit: 'kWh' }),
  bill('bill-w1', 'water', '2026-09-01', 4000),
];

beforeEach(() => {
  // 03:00 UTC on 1 October is still 30 September in the family's zone.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-01T03:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true;
  h.timeZone = 'America/Los_Angeles';
  confirmSpy = vi.fn(() => true);
  vi.stubGlobal('confirm', confirmSpy);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(UtilitiesModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const inserts = () => h.calls.filter((call) => call.table === 'utility_bills' && call.calls.includes('insert'));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
/** The bill row (in the list under the cards) whose text contains `needle`. */
function billRow(tree: ReactNode, needle: string): Node | undefined {
  const own = (node: Node) => ([] as ReactNode[]).concat(node.props.children as ReactNode) as Node[];
  return nodes(tree).find((node) => node.type === 'div'
    && own(node).some((child) => child?.type === 'button' && child.props['aria-label'] === t('utilities.delete'))
    && text(node).includes(needle));
}
const submitButton = (tree: ReactNode) => {
  const found = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
};

async function openAddDialog(): Promise<ReactNode> {
  await click(byName(screen(), t('utilities.addBill'), 'button'));
  return screen();
}

/** Fill every field of the add-bill dialog with a non-default value, by its label. */
function fillEveryField(): void {
  change(field(screen(), t('utilities.utility')), 'water');
  change(field(screen(), t('utilities.month')), '2026-07-01');
  change(field(screen(), t('utilities.amount')), '87.65');
  change(field(screen(), t('utilities.provider')), '  Lakeside Water  ');
  change(field(screen(), t('utilities.usageOptional')), '12.5');
  change(field(screen(), t('utilities.unitKwhGal')), ' kgal ');
  change(field(screen(), t('utilities.note')), ' Leak in July ');
}

describe('the utilities page', () => {
  it('CONTROL-301FCED12B8C a failed read shows the error with a retry that re-reads the bills', async () => {
    db.seed('utility_bills', BILLS);
    h.readErrors = { utility_bills: 'network down' };
    const broken = screen();
    expect(nodes(broken).find((node) => node.props.role === 'alert')).toBeTruthy();
    expect(has(broken, t('utilitiesModule.couldNotLoadUtilityBills'))).toBe(true);
    expect(has(broken, 'City Power')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['utility_bills']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    // Newest first, as the module's own read orders them.
    expect(billRow(healed, 'Electric · $120.00')).toBeTruthy();
    expect(billRow(healed, 'Water · $40.00')).toBeTruthy();
    expect(text(healed)).toContain('$160.00');
  });

  it('CONTROL-C0B933E1505E the AI Savings button asks for an analysis, shows itself busy, and lists what it found', async () => {
    db.seed('utility_bills', BILLS);
    let answer: (value: Response) => void = () => {};
    const fetchSpy = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));
    vi.stubGlobal('fetch', fetchSpy);

    const before = screen();
    const button = byName(before, t('utilities.aiSavings'), 'button');
    expect(button.props.disabled).toBe(false);
    const running = click(button);

    // While the analysis runs the button cannot be pressed again.
    expect(byName(screen(), t('utilities.aiSavings'), 'button').props.disabled).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith('/api/ai/home/utility-savings', { method: 'POST' });

    answer(new Response(JSON.stringify({
      findings: [{ kind: 'electric', severity: 'high', title: 'Electric is up 20%', detail: 'September cost $20 more than August.' }],
      recommendations: 'Shift laundry to off-peak hours.',
      aiUsed: false,
      summary: { monthlyTotalCents: 16000, annualTotalCents: 192000, topCostKind: 'electric' },
    }), { status: 200 }));
    await running;

    const after = screen();
    expect(byName(after, t('utilities.aiSavings'), 'button').props.disabled).toBe(false);
    expect(has(after, t('utilities.savingsAnalysis'))).toBe(true);
    expect(has(after, 'Electric is up 20%')).toBe(true);
    expect(has(after, 'September cost $20 more than August.')).toBe(true);
    expect(has(after, 'Shift laundry to off-peak hours.')).toBe(true);
    expect(has(after, '$1,920.00')).toBe(true);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-C0B933E1505E the AI Savings button says so when the analysis fails, and is offered only once there are bills', async () => {
    expect(() => byName(screen(), t('utilities.aiSavings'), 'button')).toThrow();
    expect(has(screen(), t('utilities.noUtilityBillsYet'))).toBe(true);

    resetHookSlots(h.hooks); h.rows = {};
    db.seed('utility_bills', BILLS);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'The analysis is busy, try later' }), { status: 503 })));
    await click(byName(screen(), t('utilities.aiSavings'), 'button'));
    expect(h.toasts.error).toEqual(['The analysis is busy, try later']);
    expect(has(screen(), t('utilities.savingsAnalysis'))).toBe(false);

    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await click(byName(screen(), t('utilities.aiSavings'), 'button'));
    expect(h.toasts.error).toEqual(['The analysis is busy, try later', t('utilitiesModule.couldNotAnalyseUtilities')]);
    expect(byName(screen(), t('utilities.aiSavings'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-2DA5EE47C565 Add bill opens an empty add-bill dialog dated to the family\'s current month', async () => {
    expect(dialogs(screen())).toHaveLength(0);
    const open = await openAddDialog();
    expect(dialogs(open).map((node) => node.props['aria-label'])).toEqual([t('utilities.addUtilityBill')]);
    expect(field(open, t('utilities.utility')).props.value).toBe('electric');
    // 03:00 UTC on 1 October is 30 September in Los Angeles: the family's month.
    expect(field(open, t('utilities.month')).props.value).toBe('2026-09-01');
    expect(field(open, t('utilities.amount')).props.value).toBe('');
    expect(field(open, t('utilities.provider')).props.value).toBe('');
  });

  it('CONTROL-DF7B41C81510 Delete asks first, and removes the bill only when the user agrees', async () => {
    db.seed('utility_bills', BILLS);
    const tree = screen();
    const row = billRow(tree, 'Water · $40.00');
    expect(row).toBeTruthy();
    const del = nodes(row!.props.children as ReactNode).find((node) => node.type === 'button')!;
    expect(del.props['aria-label']).toBe(t('utilities.delete'));

    confirmSpy.mockReturnValueOnce(false);
    await click(del);
    expect(confirmSpy).toHaveBeenCalledWith(t('utilitiesModule.deleteThisBill'));
    expect(db.table('utility_bills').map((r) => r.id).sort()).toEqual(['bill-e1', 'bill-e2', 'bill-w1']);
    expect(h.toasts.success).toEqual([]);

    await click(del);
    expect(db.table('utility_bills').map((r) => r.id).sort()).toEqual(['bill-e1', 'bill-e2']);
    expect(h.toasts.success).toEqual([t('utilitiesModule.deleted')]);
    expect(h.toasts.error).toEqual([]);
    // The bill leaves the screen at once, and the run-rate drops by its amount.
    const after = screen();
    expect(billRow(after, 'Water · $40.00')).toBeUndefined();
    expect(billRow(after, 'Electric · $120.00')).toBeTruthy();
    expect(text(after)).not.toContain('$160.00');
    expect(text(after)).toContain('$120.00/mo');
  });

  it('CONTROL-DF7B41C81510 Delete reports a refused or failed delete instead of claiming it', async () => {
    db.seed('utility_bills', BILLS);
    const row = billRow(screen(), 'Water · $40.00')!;
    const del = nodes(row.props.children as ReactNode).find((node) => node.type === 'button')!;

    faultOn = (table, calls) => (table === 'utility_bills' && calls.some((c) => c.method === 'delete') ? fail : null);
    await click(del);
    expect(h.toasts.error).toEqual([failed]);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('utility_bills')).toHaveLength(3);
    expect(billRow(screen(), 'Water · $40.00')).toBeTruthy();
  });

  it('CONTROL-2DEEFBAC89EB the add-bill dialog closes through its own close control without saving', async () => {
    const open = await openAddDialog();
    const dialog = dialogs(open)[0];
    expect(dialog.props['aria-label']).toBe(t('utilities.addUtilityBill'));
    (dialog.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
    expect(inserts()).toHaveLength(0);
  });

  it('CONTROL-EB2C539C012A the add-bill form saves every field the user filled, trimmed, for the family', async () => {
    await openAddDialog();
    fillEveryField();
    await submit(form(screen()));

    expect(db.table('utility_bills')).toHaveLength(1);
    expect(db.table('utility_bills')[0]).toMatchObject({
      family_id: FAMILY, created_by: 'user-1', kind: 'water', period_month: '2026-07-01', amount_cents: 8765,
      provider: 'Lakeside Water', usage: 12.5, unit: 'kgal', note: 'Leak in July',
    });
    expect(h.toasts.success).toEqual([t('utilitiesModule.billAdded')]);
    const after = screen();
    expect(dialogs(after)).toHaveLength(0);
    // The new bill is on the screen at once: its row, its card and the run-rate.
    expect(billRow(after, 'Water · $87.65')).toBeTruthy();
    expect(text(after)).toContain('12.5kgal');
    expect(has(after, t('utilities.noUtilityBillsYet'))).toBe(false);
  });

  it('CONTROL-C268A6F78BDA the Amount field refuses a blank amount out loud and saves nothing', async () => {
    await openAddDialog();
    change(field(screen(), t('utilities.provider')), 'City Power');
    expect(field(screen(), t('utilities.amount')).props.value).toBe('');
    await submit(form(screen()));
    expect(inserts()).toHaveLength(0);
    expect(db.table('utility_bills')).toHaveLength(0);
    expect(h.toasts.error).toEqual([t('utilitiesModule.enterTheBillAmount')]);
    expect(t('utilitiesModule.enterTheBillAmount')).toBe('Enter the bill amount.');
    expect(h.toasts.success).toEqual([]);
    // The dialog stays open with what the user typed, and can be saved once the amount is in.
    expect(dialogs(screen())).toHaveLength(1);
    expect(field(screen(), t('utilities.provider')).props.value).toBe('City Power');
    expect(submitButton(screen()).props.disabled).toBe(false);
    change(field(screen(), t('utilities.amount')), '0');
    await submit(form(screen()));
    expect(db.table('utility_bills')).toHaveLength(1);
    expect(db.table('utility_bills')[0].amount_cents).toBe(0);
  });

  it('CONTROL-EB2C539C012A the add-bill form keeps the dialog open and says why when the save fails', async () => {
    await openAddDialog();
    change(field(screen(), t('utilities.amount')), '55');
    faultOn = (table, calls) => (table === 'utility_bills' && calls.some((c) => c.method === 'insert') ? fail : null);
    await submit(form(screen()));
    expect(h.toasts.error).toEqual([failed]);
    expect(h.toasts.success).toEqual([]);
    expect(dialogs(screen())).toHaveLength(1);
    expect(field(screen(), t('utilities.amount')).props.value).toBe('55');
    expect(submitButton(screen()).props.disabled).toBe(false);
  });

  it('CONTROL-C3097D535E18 the Utility select offers every utility and saves the one picked', async () => {
    const open = await openAddDialog();
    const select = field(open, t('utilities.utility'));
    expect(select.type).toBe('select');
    expect(optionValues(select)).toEqual(['electric', 'gas', 'water', 'sewer', 'trash', 'internet', 'phone', 'cable', 'other']);
    change(select, 'internet');
    change(field(screen(), t('utilities.amount')), '60');
    expect(field(screen(), t('utilities.utility')).props.value).toBe('internet');
    await submit(form(screen()));
    expect(db.table('utility_bills')[0].kind).toBe('internet');
  });

  it('CONTROL-8D257866F673 the Month field saves the month the user picked, not the default', async () => {
    const open = await openAddDialog();
    const month = field(open, t('utilities.month'));
    expect(month.props.type).toBe('date');
    change(month, '2026-05-01');
    change(field(screen(), t('utilities.amount')), '60');
    await submit(form(screen()));
    expect(db.table('utility_bills')[0].period_month).toBe('2026-05-01');
  });

  it('CONTROL-C268A6F78BDA the Amount field saves dollars and cents as whole cents', async () => {
    const open = await openAddDialog();
    const amount = field(open, t('utilities.amount'));
    expect(amount.props).toMatchObject({ type: 'number', inputMode: 'decimal', step: '0.01', min: '0' });
    change(amount, '142.37');
    await submit(form(screen()));
    expect(db.table('utility_bills')[0].amount_cents).toBe(14237);
  });

  it('CONTROL-72BB45B6A8F1 the Provider field saves the provider trimmed, and nothing when left blank', async () => {
    await openAddDialog();
    change(field(screen(), t('utilities.provider')), '  Metro Gas Co  ');
    change(field(screen(), t('utilities.amount')), '30');
    await submit(form(screen()));
    expect(db.table('utility_bills')[0].provider).toBe('Metro Gas Co');

    await openAddDialog();
    change(field(screen(), t('utilities.provider')), '   ');
    change(field(screen(), t('utilities.amount')), '31');
    await submit(form(screen()));
    expect(db.table('utility_bills')[1].provider).toBeNull();
  });

  it('CONTROL-0DD321D00E25 the Usage field saves the reading as a number, and nothing when left blank', async () => {
    const open = await openAddDialog();
    const usage = field(open, t('utilities.usageOptional'));
    expect(usage.props).toMatchObject({ type: 'number', inputMode: 'decimal' });
    change(usage, '731.25');
    change(field(screen(), t('utilities.amount')), '30');
    await submit(form(screen()));
    expect(db.table('utility_bills')[0].usage).toBe(731.25);

    await openAddDialog();
    change(field(screen(), t('utilities.amount')), '31');
    await submit(form(screen()));
    expect(db.table('utility_bills')[1].usage).toBeNull();
  });

  it('CONTROL-29D48D8436AE the Unit field saves the unit trimmed', async () => {
    await openAddDialog();
    change(field(screen(), t('utilities.unitKwhGal')), '  therms ');
    change(field(screen(), t('utilities.amount')), '30');
    await submit(form(screen()));
    expect(db.table('utility_bills')[0].unit).toBe('therms');
  });

  it('CONTROL-059A39118102 the Note field saves the note trimmed', async () => {
    await openAddDialog();
    const note = field(screen(), t('utilities.note'));
    expect(note.type).toBe('textarea');
    change(note, '  Estimated reading, meter was snowed in  ');
    change(field(screen(), t('utilities.amount')), '30');
    await submit(form(screen()));
    expect(db.table('utility_bills')[0].note).toBe('Estimated reading, meter was snowed in');
  });

  it('CONTROL-35E504EF26B7 Cancel closes the add-bill dialog and saves nothing', async () => {
    await openAddDialog();
    change(field(screen(), t('utilities.amount')), '99');
    const cancel = byName(screen(), t('utilities.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(inserts()).toHaveLength(0);
    // Opening again starts from a blank bill, not the abandoned one.
    const again = await openAddDialog();
    expect(field(again, t('utilities.amount')).props.value).toBe('');
  });

  it('CONTROL-36D56F194171 the Add button submits the form, and shows itself busy while the bill saves', async () => {
    await openAddDialog();
    change(field(screen(), t('utilities.amount')), '45.10');
    const button = submitButton(screen());
    expect(button.props.type).toBe('submit');
    expect(text(button)).toBe('Add');
    expect(button.props.disabled).toBe(false);

    const onSubmit = form(screen()).props.onSubmit as (event: unknown) => Promise<unknown>;
    const running = onSubmit({ preventDefault() {}, currentTarget: {} });
    // Pending: the button cannot be pressed twice, and Enter cannot insert twice.
    const pending = screen();
    expect(submitButton(pending).props.disabled).toBe(true);
    await (form(pending).props.onSubmit as (event: unknown) => Promise<unknown>)({ preventDefault() {}, currentTarget: {} });
    await running;
    await settle();

    expect(inserts()).toHaveLength(1);
    expect(db.table('utility_bills')).toHaveLength(1);
    expect(db.table('utility_bills')[0].amount_cents).toBe(4510);
  });
});
