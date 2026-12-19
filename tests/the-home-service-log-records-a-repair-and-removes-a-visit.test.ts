// components/home/service-client.tsx — the home Service log
// (/dashboard/home/service). A member logs a repair or maintenance visit in the
// "Log a service" dialog (what was done, which asset, the date, who did it, the
// cost, when it is next due, notes), reads the history as a table with its
// total spend, and removes a visit from its row.
//
// The REAL ServiceClient, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: its two server actions, the locale provider
// (the real en-US catalogue, the family zone from `h.timeZone`) and the UI
// primitives (plain host elements). `useFamilyClock`, `useFormat`,
// `useActionError`, `formatCents` and the home Field are the real ones.
//
// `useTransition` is the harness's, except that it reports pending while the
// work it started is still running, as React's does, so the Save button's
// spinner is observable.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tables } from '@/lib/database.types';
import { allByName, byName, click, form, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ save: vi.fn(), remove: vi.fn() }));
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);

vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks) as {
    useState: (initial: unknown) => [unknown, (value: unknown) => void];
  };
  return {
    ...react,
    useTransition: () => {
      const [pending, setPending] = react.useState(false);
      return [pending, (work: () => unknown) => {
        setPending(true);
        void Promise.resolve(work()).finally(() => setPending(false));
      }];
    },
  };
});
vi.mock('@/app/(app)/dashboard/home/actions', () => ({
  saveServiceRecordAction: actions.save,
  deleteServiceRecordAction: actions.remove,
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// What the shared confirm dialog was asked, answered with `h.confirmAnswer`.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/ui/badge', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);

const { ServiceClient } = await import('@/components/home/service-client');

type ServiceRecord = Tables<'home_service_records'>;
type Asset = Tables<'home_assets'>;

const FAMILY = 'fam-1';
const STAMPS = { created_at: '2026-09-01T09:00:00Z', updated_at: '2026-09-01T09:00:00Z' };
const FURNACE = { id: 'asset-furnace', family_id: FAMILY, name: 'Furnace' } as unknown as Asset;
const HEATER = { id: 'asset-heater', family_id: FAMILY, name: 'Water heater' } as unknown as Asset;

const record = (over: Partial<ServiceRecord>): ServiceRecord => ({
  id: 'rec-x', family_id: FAMILY, home_id: null, asset_id: null, contractor_id: null, title: 'Visit',
  service_date: '2026-03-04', provider: null, cost: null, description: null, next_due_on: null,
  created_by: null, updated_by: null, deleted_at: null, metadata: {}, ...STAMPS, ...over,
});
const TUNE_UP = record({ id: 'rec-1', title: 'HVAC tune-up', asset_id: 'asset-furnace', provider: 'Acme Heating', cost: 1234.5, service_date: '2026-03-04', next_due_on: '2027-03-04' });
const FLUSH = record({ id: 'rec-2', title: 'Tank flush', asset_id: null, cost: null, service_date: '2026-05-20' });

let records: ServiceRecord[];
let assets: Asset[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 23:30 UTC: already the 11th in Tokyo, still the 10th in Los Angeles.
  vi.setSystemTime(new Date('2026-10-10T23:30:00Z'));
  resetHookSlots(h.hooks);
  h.timeZone = 'America/Los_Angeles';
  h.confirmAnswer = true;
  asked.length = 0;
  records = [TUNE_UP, FLUSH];
  assets = [FURNACE, HEATER];
  actions.save.mockReset().mockResolvedValue(undefined);
  actions.remove.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(ServiceClient, { records, assets }));
const dialog = (tree: ReactNode) => nodes(tree).find((node) => node.props.role === 'dialog');
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert');
const rowOf = (tree: ReactNode, title: string) => {
  const row = nodes(tree).find((node) => node.type === 'tr' && text(node).includes(title));
  if (!row) throw new Error(`no row for ${title}`);
  return row;
};

/** The control a home Field wraps, found by the label text the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'span' && text(child) === label));
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}

/**
 * Submit the dialog's form the way the browser does for a function `action`:
 * a FormData of every named field, each at its default unless the user typed
 * into it. Only a field that EXISTS in the form can be typed into.
 */
async function submitDialog(tree: ReactNode, typed: Map<Node, string> = new Map()): Promise<void> {
  const formNode = form(tree);
  const fields = nodes(formNode.props.children as ReactNode).filter((node) => typeof node.props.name === 'string');
  for (const control of typed.keys()) {
    if (!fields.includes(control)) throw new Error(`typed into ${String(control.props.name)}, which is not in this form`);
  }
  const fd = new FormData();
  for (const control of fields) {
    if (control.props.disabled) continue;
    fd.append(control.props.name as string, typed.get(control) ?? String(control.props.defaultValue ?? control.props.value ?? ''));
  }
  await (formNode.props.action as (fd: FormData) => unknown)(fd);
  await settle();
}

async function openDialog(): Promise<ReactNode> {
  await click(allByName(screen(), 'Log service', 'button')[0]);
  const tree = screen();
  expect(dialog(tree)?.props['aria-label']).toBe('Log a service');
  return tree;
}

const sentOf = (call: number) => actions.save.mock.calls[call][0] as FormData;

describe('the home service log', () => {
  it('shows the history with each visit’s asset, provider, date, cost and next due, and the total spend', () => {
    const tree = screen();
    expect(has(tree, 'Service log')).toBe(true);
    const tuneUp = text(rowOf(tree, 'HVAC tune-up'));
    expect(tuneUp).toContain('Furnace');
    expect(tuneUp).toContain('Acme Heating');
    expect(tuneUp).toContain('$1,234.50');
    // A date-only column reads as the day it names in every zone.
    expect(tuneUp).toContain('Mar 4');
    // The next due date is a warning badge.
    expect(tuneUp.split('Mar 4').length - 1).toBe(2);
    const flush = text(rowOf(tree, 'Tank flush'));
    expect(flush).toContain('May 20');
    expect(flush.match(/—/g)?.length).toBe(3); // no asset, no cost, nothing due
    expect(has(tree, 'Total logged spend')).toBe(true);
    expect(has(tree, 'Records')).toBe(true);
  });

  it('CONTROL-668EAB5D1784 the header Log service button opens the Log a service dialog', async () => {
    const tree = screen();
    expect(dialog(tree)).toBeUndefined();
    const buttons = allByName(tree, 'Log service', 'button');
    // With history on screen there is no empty state, so this is the header's.
    expect(buttons).toHaveLength(1);
    expect(buttons[0].props.type).toBe('button');
    await click(buttons[0]);
    expect(dialog(screen())?.props['aria-label']).toBe('Log a service');
  });

  it('CONTROL-C324B58B0A81 with no history the empty state says so and its own Log service button opens the dialog', async () => {
    records = [];
    const tree = screen();
    expect(has(tree, 'No service history yet')).toBe(true);
    expect(nodes(tree).some((node) => node.type === 'table')).toBe(false);
    const buttons = allByName(tree, 'Log service', 'button');
    expect(buttons).toHaveLength(2);
    // The second one is the empty state's, after its title.
    const emptyStateButton = buttons[1];
    await click(emptyStateButton);
    expect(dialog(screen())?.props['aria-label']).toBe('Log a service');
  });

  it('CONTROL-746A6A2FD33F a row’s Delete button removes that visit, and a refused delete is reported on the page', async () => {
    const tree = screen();
    const deletes = allByName(tree, 'Delete', 'button');
    expect(deletes).toHaveLength(2);
    await click(byName(rowOf(tree, 'Tank flush'), 'Delete', 'button'));
    expect(actions.remove).toHaveBeenCalledTimes(1);
    expect(actions.remove).toHaveBeenCalledWith('rec-2');
    expect(alerts(screen())).toHaveLength(0);

    actions.remove.mockRejectedValueOnce(new Error('Could not delete that service.'));
    await click(byName(rowOf(screen(), 'HVAC tune-up'), 'Delete', 'button'));
    expect(actions.remove).toHaveBeenLastCalledWith('rec-1');
    const after = screen();
    expect(alerts(after).map((node) => text(node))).toEqual(['Could not delete that service.']);
  });

  it('CONTROL-746A6A2FD33F a row’s Delete asks first, naming the visit, and a declined ask deletes nothing', async () => {
    h.confirmAnswer = false;
    await click(byName(rowOf(screen(), 'Tank flush'), 'Delete', 'button'));
    expect(asked).toEqual([{ title: 'Delete “Tank flush”?', body: 'This can’t be undone.', confirmLabel: 'Delete' }]);
    expect(actions.remove).not.toHaveBeenCalled();
    expect(has(screen(), 'Tank flush')).toBe(true);

    h.confirmAnswer = true;
    await click(byName(rowOf(screen(), 'Tank flush'), 'Delete', 'button'));
    expect(asked).toHaveLength(2);
    expect(actions.remove).toHaveBeenCalledWith('rec-2');
  });

  it('CONTROL-E89BCCAFBD53 a refused save is said inside the dialog, and leaving the dialog clears it', async () => {
    actions.save.mockRejectedValueOnce(new Error('Could not save that service.'));
    const tree = await openDialog();
    await submitDialog(tree, new Map([[field(tree, 'What was done'), 'Roof patch']]));
    const failed = screen();
    // The dialog covers the page: the reason has to be in it to be read.
    const inDialog = alerts(dialog(failed)!.props.children as ReactNode);
    expect(inDialog.map((node) => text(node))).toEqual(['Could not save that service.']);
    expect(alerts(failed)).toHaveLength(1);

    (dialog(failed)!.props.onClose as () => void)();
    const closed = screen();
    expect(dialog(closed)).toBeUndefined();
    expect(alerts(closed)).toHaveLength(0);
    // Opened again, it starts clean.
    expect(alerts(await openDialog())).toHaveLength(0);
  });

  it('CONTROL-746A6A2FD33F a refused delete’s reason does not follow the member into the dialog', async () => {
    actions.remove.mockRejectedValueOnce(new Error('Could not delete that service.'));
    await click(byName(rowOf(screen(), 'HVAC tune-up'), 'Delete', 'button'));
    expect(alerts(screen()).map((node) => text(node))).toEqual(['Could not delete that service.']);
    const opened = await openDialog();
    expect(alerts(opened)).toHaveLength(0);
  });

  it('CONTROL-E89BCCAFBD53 the dialog’s own close removes it without saving', async () => {
    const tree = await openDialog();
    (dialog(tree)!.props.onClose as () => void)();
    expect(dialog(screen())).toBeUndefined();
    expect(actions.save).not.toHaveBeenCalled();
  });

  it('CONTROL-3A5D31A1E276 CONTROL-B7D679B39445 CONTROL-0BE2AD9AFA65 CONTROL-0F83A18546AF CONTROL-7128B8B4D687 CONTROL-CCF9FFD748A7 CONTROL-FDD86CADA315 the form sends every field the member filled and closes on success', async () => {
    const tree = await openDialog();
    const title = field(tree, 'What was done');
    expect(title.props.name).toBe('title');
    expect(title.props.required).toBe(true);
    expect(title.props.placeholder).toBe('HVAC annual tune-up');
    const asset = field(tree, 'Asset');
    expect(asset.props.name).toBe('asset_id');
    expect(asset.props.defaultValue).toBe('');
    const options = nodes(asset.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((node) => [node.props.value, text(node)])).toEqual([['', '— none —'], ['asset-furnace', 'Furnace'], ['asset-heater', 'Water heater']]);
    const date = field(tree, 'Date');
    expect(date.props.name).toBe('service_date');
    expect(date.props.type).toBe('date');
    const provider = field(tree, 'Provider');
    expect(provider.props.name).toBe('provider');
    const cost = field(tree, 'Cost');
    expect(cost.props.name).toBe('cost');
    expect(cost.props.type).toBe('number');
    expect(cost.props.step).toBe('0.01');
    expect(cost.props.inputMode).toBe('decimal');
    const nextDue = field(tree, 'Next due (optional)');
    expect(nextDue.props.name).toBe('next_due_on');
    expect(nextDue.props.type).toBe('date');
    const notes = field(tree, 'Notes');
    expect(notes.props.name).toBe('description');
    expect(notes.type).toBe('textarea');

    await submitDialog(tree, new Map([
      [title, 'Replaced igniter'],
      [asset, 'asset-heater'],
      [date, '2026-09-30'],
      [provider, 'Bright Plumbing'],
      [cost, '412.75'],
      [nextDue, '2027-09-30'],
      [notes, 'Pilot kept going out'],
    ]));

    expect(actions.save).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(sentOf(0).entries())).toEqual({
      title: 'Replaced igniter', asset_id: 'asset-heater', service_date: '2026-09-30', provider: 'Bright Plumbing',
      cost: '412.75', next_due_on: '2027-09-30', description: 'Pilot kept going out',
    });
    expect(dialog(screen())).toBeUndefined();
    expect(alerts(screen())).toHaveLength(0);

    // The action revalidates /dashboard/home/service, and the page hands the
    // client the re-read history: the new visit is on screen with its asset.
    records = [record({ id: 'rec-3', title: 'Replaced igniter', asset_id: 'asset-heater', provider: 'Bright Plumbing', cost: 412.75, service_date: '2026-09-30' }), ...records];
    const row = text(rowOf(screen(), 'Replaced igniter'));
    expect(row).toContain('Water heater');
    expect(row).toContain('$412.75');
    expect(row).toContain('Sep 30');
  });

  it('CONTROL-4715F034E342 the Date field starts on the family’s today, not the device’s or UTC’s', async () => {
    h.timeZone = 'America/Los_Angeles';
    expect(field(await openDialog(), 'Date').props.defaultValue).toBe('2026-10-10');

    resetHookSlots(h.hooks);
    h.timeZone = 'Asia/Tokyo';
    const tree = await openDialog();
    const date = field(tree, 'Date');
    expect(date.props.defaultValue).toBe('2026-10-11');
    // Submitted untouched, the family's day is what is saved.
    await submitDialog(tree, new Map([[field(tree, 'What was done'), 'Gutter clean']]));
    expect(sentOf(0).get('service_date')).toBe('2026-10-11');
    expect(sentOf(0).get('asset_id')).toBe('');
  });

  it('CONTROL-C9A49990710B the Save button is the form’s submit and spins while the save runs', async () => {
    let finish!: () => void;
    actions.save.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const tree = await openDialog();
    const save = byName(form(tree), 'Save', 'button');
    expect(save.props.type).toBe('submit');
    expect(save.props['data-loading']).toBe(false);

    await submitDialog(tree, new Map([[field(tree, 'What was done'), 'Chimney sweep']]));
    const busy = screen();
    expect(byName(form(busy), 'Save', 'button').props['data-loading']).toBe(true);
    expect(byName(form(busy), 'Save', 'button').props.disabled).toBe(true);
    expect(dialog(busy)).toBeDefined();

    finish();
    await settle();
    const done = screen();
    expect(dialog(done)).toBeUndefined();
    expect(actions.save).toHaveBeenCalledTimes(1);
    expect(sentOf(0).get('title')).toBe('Chimney sweep');
  });

  it('CONTROL-C9A49990710B a refused save keeps the dialog open and says why', async () => {
    actions.save.mockRejectedValueOnce(new Error('Could not save that service.'));
    const tree = await openDialog();
    await submitDialog(tree, new Map([[field(tree, 'What was done'), 'Roof patch']]));
    const after = screen();
    expect(dialog(after)).toBeDefined();
    expect(alerts(after).map((node) => text(node))).toEqual(['Could not save that service.']);
    expect(byName(form(after), 'Save', 'button').props['data-loading']).toBe(false);
  });

  it('CONTROL-47C265DE3C89 the Cancel button closes the dialog without saving and is not a submit', async () => {
    const tree = await openDialog();
    const cancel = byName(form(tree), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialog(screen())).toBeUndefined();
    expect(actions.save).not.toHaveBeenCalled();
  });
});
