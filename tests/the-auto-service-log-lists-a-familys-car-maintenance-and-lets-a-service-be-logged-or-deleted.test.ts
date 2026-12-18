// components/auto/service-client.tsx — Auto › Service. A table of the family's
// service records (what was done, which car, when, the odometer, the cost), a
// running total, a Log service button (twice: in the header, and in the empty
// state), a Delete on every row, and one dialog whose form posts to the auto
// server actions. Every control is driven here the way a user would: click,
// type, pick, submit; and the outcome is read from the server action's
// arguments and from the screen.
//
// The REAL AutoServiceClient, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, the locale
// provider, the confirm prompt and the UI primitives (plain host elements).
// `useTransition` is the one hook given a pending flag, so the Save button's
// busy state can be read while a save is in flight.
//
// The table is server-rendered props: a save or a delete revalidates the route
// (inside the action, mocked here), so the screen assertions after a write are
// about what THIS component owns — the dialog and the error line.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { Tables } from '@/lib/database.types';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const tx = vi.hoisted(() => ({ pending: false }));
// Every question the confirm prompt was asked, in order.
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);
const actions = vi.hoisted(() => ({ saveAutoServiceAction: vi.fn(), deleteAutoServiceAction: vi.fn() }));

vi.mock('react', async (original) => ({
  ...(await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks),
  // A transition that is pending for as long as what it started is running.
  useTransition: () => [tx.pending, (run: () => unknown) => {
    tx.pending = true;
    return Promise.resolve(run()).finally(() => { tx.pending = false; });
  }],
}));
vi.mock('@/app/(app)/dashboard/auto/actions', () => actions);
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/badge', async () => (await import('./helpers/module-harness')).ui);

const { AutoServiceClient } = await import('@/components/auto/service-client');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

type Vehicle = Tables<'vehicles'>;
type Service = Tables<'auto_service_records'>;

const VAN = { id: 'vehicle-1', nickname: 'Blue van', year: 2019, make: 'Toyota', model: 'Sienna' } as Vehicle;
const CIVIC = { id: 'vehicle-2', nickname: null, year: 2020, make: 'Honda', model: 'Civic' } as Vehicle;
const BRAKES = { id: 'svc-1', vehicle_id: 'vehicle-1', title: 'Brake pads', provider: 'Main St Garage', service_date: '2026-09-20', mileage: 52300, cost: 189.99 } as Service;
const OIL = { id: 'svc-2', vehicle_id: 'vehicle-2', title: 'Oil change', provider: null, service_date: '2026-08-02', mileage: 30100, cost: 45 } as Service;
// Nothing optional filled in, and for a car that is no longer on the list.
const WIPERS = { id: 'svc-3', vehicle_id: 'vehicle-gone', title: 'Wiper blades', provider: null, service_date: '2025-12-31', mileage: null, cost: null } as Service;

let lists: { records: Service[]; vehicles: Vehicle[] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  tx.pending = false;
  h.timeZone = 'UTC';
  h.confirmAnswer = true;
  asked.length = 0;
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue(undefined);
  lists = { records: [BRAKES, OIL, WIPERS], vehicles: [VAN, CIVIC] };
});
afterEach(() => { vi.useRealTimers(); });

const screen = () => render(h.hooks, createElement(AutoServiceClient, lists));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map((node) => text(node));
const inside = (node: Node) => nodes(node.props.children as ReactNode);

/** The one open dialog. */
function dialog(tree: ReactNode): Node {
  const open = dialogs(tree);
  expect(open).toHaveLength(1);
  return open[0];
}
/** The form inside the open dialog. */
function formIn(tree: ReactNode): Node {
  const forms = inside(dialog(tree)).filter((node) => node.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
}
/** The control a Field wraps, found by the label the user reads. */
function field(scope: Node, label: string): Node {
  const wrappers = inside(scope).filter((node) => node.type === 'label' && text(inside(node).find((child) => child.type === 'span')) === label);
  expect(wrappers.map((node) => text(inside(node).find((child) => child.type === 'span')))).toEqual([label]);
  const controls = inside(wrappers[0]).filter((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  expect(controls).toHaveLength(1);
  return controls[0];
}
const options = (select: Node) => inside(select).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);

/**
 * Submit a form the way the browser would: every named control inside it
 * posts its current value. `typed` holds what the user changed, keyed by the
 * control they changed — a control that is not in the form posts nothing.
 */
function send(formNode: Node, typed: Map<Node, string> = new Map()): unknown {
  const data = new FormData();
  for (const control of inside(formNode)) {
    const name = control.props.name;
    if (typeof name !== 'string' || control.props.disabled) continue;
    data.set(name, typed.get(control) ?? String(control.props.value ?? control.props.defaultValue ?? ''));
  }
  expect([...typed.keys()].filter((control) => !inside(formNode).includes(control))).toEqual([]);
  return (formNode.props.action as (data: FormData) => unknown)(data);
}
async function post(formNode: Node, typed: Map<Node, string> = new Map()): Promise<void> {
  await send(formNode, typed);
  await settle();
}
const posted = (call = 0) => Object.fromEntries((actions.saveAutoServiceAction.mock.calls[call][0] as FormData).entries());

/** A table row, by the service title only it carries. */
function row(tree: ReactNode, title: string): Node {
  const rows = nodes(tree).filter((node) => node.type === 'tr' && inside(node).some((cell) => cell.type === 'p' && text(cell) === title));
  expect(rows).toHaveLength(1);
  return rows[0];
}
const cells = (rowNode: Node) => inside(rowNode).filter((node) => node.type === 'td').map((node) => text(node));
const logButtons = (tree: ReactNode) => allByName(tree, t('serviceClient.logService'), 'button');
/** Open the dialog from the header's Log service button. */
async function openDialog(): Promise<ReactNode> {
  await click(logButtons(screen())[0]);
  return screen();
}
/** The open form with a title typed, so a save has the one thing it requires. */
async function openForm() {
  const form = formIn(await openDialog());
  return { form, title: field(form, t('serviceClient.whatWasDone')) };
}

describe('the auto service log', () => {
  it('lists each service with its vehicle, date, odometer and cost, and totals what was spent', () => {
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(alerts(tree)).toEqual([]);
    expect(text(tree)).toContain(t('serviceClient.serviceLog'));
    // A history runs over years, so each date carries its year.
    expect(cells(row(tree, 'Brake pads'))).toEqual(['Brake padsMain St Garage', 'Blue van', 'Sep 20, 2026', '52,300 mi', '$189.99', '']);
    expect(cells(row(tree, 'Oil change'))).toEqual(['Oil change', '2020 Honda Civic', 'Aug 2, 2026', '30,100 mi', '$45', '']);
    // No odometer, no cost, and a car that is no longer listed: dashes, not blanks or "null".
    expect(cells(row(tree, 'Wiper blades'))).toEqual(['Wiper blades', '—', 'Dec 31, 2025', '—', '—', '']);
    expect(text(tree)).toContain(t('serviceClient.totalLoggedAmount', { amount: '$234.99' }));
    expect(text(tree)).not.toContain(t('serviceClient.noServiceHistory'));
  });

  it('CONTROL-D775717F1D70 the Log service button in the header opens a blank Log a service dialog', async () => {
    const before = screen();
    // With records on screen there is only the header's button.
    expect(logButtons(before)).toHaveLength(1);
    await click(logButtons(before)[0]);
    const tree = screen();
    expect(dialog(tree).props['aria-label']).toBe(t('serviceClient.logAService'));
    const form = formIn(tree);
    expect(field(form, t('serviceClient.whatWasDone')).props.defaultValue).toBeUndefined();
    expect(field(form, t('serviceClient.vehicle')).props.defaultValue).toBe('');
    expect(actions.saveAutoServiceAction).not.toHaveBeenCalled();
  });

  it('CONTROL-CF41C1C3A101 the Log service button in the empty state opens the Log a service dialog when nothing is logged yet', async () => {
    lists = { records: [], vehicles: [VAN] };
    const before = screen();
    expect(text(before)).toContain(t('serviceClient.noServiceHistory'));
    expect(text(before)).toContain(t('serviceClient.logMaintenanceAsItHappens'));
    expect(nodes(before).filter((node) => node.type === 'table')).toHaveLength(0);
    // The header's button first, the empty state's second.
    const buttons = logButtons(before);
    expect(buttons).toHaveLength(2);
    expect(dialogs(before)).toHaveLength(0);
    await click(buttons[1]);
    expect(dialog(screen()).props['aria-label']).toBe(t('serviceClient.logAService'));
  });

  it('CONTROL-F1194D1D1E8F the Delete button on a row deletes that service record, and shows the reason when the delete is refused', async () => {
    const remove = byName(row(screen(), 'Oil change'), t('a11y.delete'), 'button');
    expect(remove.props['aria-label']).toBe('Delete');
    await click(remove);
    expect(asked).toEqual([{ title: 'Delete “Oil change”?', body: t('confirm.cannotBeUndone'), confirmLabel: t('a11y.delete') }]);
    expect(actions.deleteAutoServiceAction.mock.calls).toEqual([['svc-2']]);
    expect(actions.saveAutoServiceAction).not.toHaveBeenCalled();
    expect(alerts(screen())).toEqual([]);

    actions.deleteAutoServiceAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
    await click(byName(row(screen(), 'Brake pads'), t('a11y.delete'), 'button'));
    expect(actions.deleteAutoServiceAction.mock.calls).toEqual([['svc-2'], ['svc-1']]);
    expect(alerts(screen())).toEqual(['Could not delete that record.']);
  });

  it('the Delete button on a row asks first, naming the service, and deletes nothing when the answer is no', async () => {
    h.confirmAnswer = false;
    await click(byName(row(screen(), 'Brake pads'), t('a11y.delete'), 'button'));
    expect(asked).toEqual([{ title: 'Delete “Brake pads”?', body: t('confirm.cannotBeUndone'), confirmLabel: t('a11y.delete') }]);
    expect(actions.deleteAutoServiceAction).not.toHaveBeenCalled();
    expect(alerts(screen())).toEqual([]);
  });

  it('a refused delete is not still on screen once the Log a service dialog is opened', async () => {
    actions.deleteAutoServiceAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
    await click(byName(row(screen(), 'Brake pads'), t('a11y.delete'), 'button'));
    expect(alerts(screen())).toEqual(['Could not delete that record.']);
    const tree = await openDialog();
    expect(dialogs(tree)).toHaveLength(1);
    expect(alerts(tree)).toEqual([]);
  });

  describe('the Log a service dialog', () => {
    it('CONTROL-1EC42943CFE6 the dialog closes through its own close control without saving anything', async () => {
      const tree = await openDialog();
      (dialog(tree).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveAutoServiceAction).not.toHaveBeenCalled();
    });

    it('CONTROL-BECBBE731C8B the form saves the service with every field as filled in and closes the dialog', async () => {
      const form = formIn(await openDialog());
      const typed = new Map<Node, string>([
        [field(form, t('serviceClient.whatWasDone')), 'Timing belt'],
        [field(form, t('serviceClient.vehicle')), 'vehicle-2'],
        [field(form, t('serviceClient.date')), '2026-09-28'],
        [field(form, t('serviceClient.provider')), 'Belt & Brake Co'],
        [field(form, t('serviceClient.cost')), '612.4'],
        [field(form, t('serviceClient.mileage')), '61250'],
        [field(form, t('serviceClient.nextDueDate')), '2031-09-28'],
        [field(form, t('serviceClient.nextDueMileage')), '121250'],
        [field(form, t('serviceClient.notes')), 'Water pump replaced too'],
      ]);
      await post(form, typed);
      expect(actions.saveAutoServiceAction).toHaveBeenCalledTimes(1);
      expect(posted()).toEqual({
        title: 'Timing belt', vehicle_id: 'vehicle-2', service_date: '2026-09-28', provider: 'Belt & Brake Co',
        cost: '612.4', mileage: '61250', next_due_on: '2031-09-28', next_due_mileage: '121250', description: 'Water pump replaced too',
      });
      expect(actions.deleteAutoServiceAction).not.toHaveBeenCalled();
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(alerts(after)).toEqual([]);
    });

    it('a refused save keeps the dialog open and shows the reason, and the next save clears it', async () => {
      const { form, title } = await openForm();
      actions.saveAutoServiceAction.mockRejectedValueOnce(new Error('Could not save that service.'));
      await post(form, new Map([[title, 'Tyre rotation']]));
      const refused = screen();
      expect(dialogs(refused)).toHaveLength(1);
      expect(alerts(refused)).toEqual(['Could not save that service.']);
      // In the dialog, which covers the page: not behind it.
      expect(alerts(formIn(refused))).toEqual(['Could not save that service.']);

      await post(formIn(refused), new Map([[field(formIn(refused), t('serviceClient.whatWasDone')), 'Tyre rotation']]));
      expect(actions.saveAutoServiceAction).toHaveBeenCalledTimes(2);
      const saved = screen();
      expect(dialogs(saved)).toHaveLength(0);
      expect(alerts(saved)).toEqual([]);
    });

    it('a refused save is not still on screen after the dialog is cancelled, nor when it is opened again', async () => {
      const { form, title } = await openForm();
      actions.saveAutoServiceAction.mockRejectedValueOnce(new Error('Could not save that service.'));
      await post(form, new Map([[title, 'Tyre rotation']]));
      const refused = screen();
      expect(alerts(refused)).toEqual(['Could not save that service.']);
      await click(byName(formIn(refused), t('serviceClient.cancel'), 'button'));
      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(alerts(closed)).toEqual([]);
      expect(alerts(await openDialog())).toEqual([]);
    });

    it('CONTROL-F87C7E538483 the What was done field is required and is saved as the service title', async () => {
      const { form, title } = await openForm();
      expect(title.type).toBe('input');
      expect(title.props.name).toBe('title');
      expect(title.props.required).toBe(true);
      expect(title.props.placeholder).toBe(t('serviceClient.oilChangeRotation'));
      await post(form, new Map([[title, 'Cabin air filter']]));
      expect(posted().title).toBe('Cabin air filter');
    });

    it('CONTROL-45D6B57A1898 the Vehicle picker offers each of the family’s vehicles and saves the one picked', async () => {
      const { form, title } = await openForm();
      const vehicle = field(form, t('serviceClient.vehicle'));
      expect(vehicle.type).toBe('select');
      expect(vehicle.props.name).toBe('vehicle_id');
      expect(vehicle.props.defaultValue).toBe('');
      expect(options(vehicle)).toEqual([['', '—'], ['vehicle-1', 'Blue van'], ['vehicle-2', '2020 Honda Civic']]);
      await post(form, new Map([[title, 'Alignment'], [vehicle, 'vehicle-2']]));
      expect(posted().vehicle_id).toBe('vehicle-2');
    });

    it('CONTROL-945341176E78 the Date field starts on the family’s today and saves the date picked', async () => {
      // 02:00 UTC on the 11th is still the 10th in Los Angeles.
      vi.setSystemTime(new Date('2026-10-11T02:00:00Z'));
      h.timeZone = 'America/Los_Angeles';
      const { form, title } = await openForm();
      const date = field(form, t('serviceClient.date'));
      expect(date.props.type).toBe('date');
      expect(date.props.name).toBe('service_date');
      expect(date.props.defaultValue).toBe('2026-10-10');
      await post(form, new Map([[title, 'Alignment'], [date, '2026-07-04']]));
      expect(posted().service_date).toBe('2026-07-04');
    });

    it('CONTROL-A02DFD09DD77 the Provider field is saved as the provider', async () => {
      const { form, title } = await openForm();
      const provider = field(form, t('serviceClient.provider'));
      expect(provider.type).toBe('input');
      expect(provider.props.name).toBe('provider');
      await post(form, new Map([[title, 'Alignment'], [provider, 'Quick Lube on 5th']]));
      expect(posted().provider).toBe('Quick Lube on 5th');
    });

    it('CONTROL-DA0C83B74F4F the Cost field takes dollars and cents, never below zero, and is saved as the cost', async () => {
      const { form, title } = await openForm();
      const cost = field(form, t('serviceClient.cost'));
      expect(cost.props.type).toBe('number');
      expect(cost.props.name).toBe('cost');
      // Without a step the browser refuses 129.95 ("nearest values are 129 and 130").
      expect(cost.props.step).toBe('0.01');
      expect(cost.props.min).toBe('0');
      expect(cost.props.inputMode).toBe('decimal');
      await post(form, new Map([[title, 'Alignment'], [cost, '129.95']]));
      expect(posted().cost).toBe('129.95');
    });

    it('CONTROL-337100CB8DD6 the Mileage field is a number that cannot go below zero, saved as the odometer reading', async () => {
      const { form, title } = await openForm();
      const mileage = field(form, t('serviceClient.mileage'));
      expect(mileage.props.type).toBe('number');
      expect(mileage.props.name).toBe('mileage');
      expect(mileage.props.min).toBe('0');
      await post(form, new Map([[title, 'Alignment'], [mileage, '48211']]));
      expect(posted().mileage).toBe('48211');
    });

    it('CONTROL-50C9550E2CA1 the Next due (date) field is saved as the next due date', async () => {
      const { form, title } = await openForm();
      const nextDate = field(form, t('serviceClient.nextDueDate'));
      expect(nextDate.props.type).toBe('date');
      expect(nextDate.props.name).toBe('next_due_on');
      await post(form, new Map([[title, 'Alignment'], [nextDate, '2027-04-15']]));
      expect(posted().next_due_on).toBe('2027-04-15');
    });

    it('CONTROL-F6B1AADDC8FE the Next due (mileage) field is a number that cannot go below zero, saved as the next due mileage', async () => {
      const { form, title } = await openForm();
      const nextMileage = field(form, t('serviceClient.nextDueMileage'));
      expect(nextMileage.props.type).toBe('number');
      expect(nextMileage.props.name).toBe('next_due_mileage');
      expect(nextMileage.props.min).toBe('0');
      await post(form, new Map([[title, 'Alignment'], [nextMileage, '58000']]));
      expect(posted().next_due_mileage).toBe('58000');
    });

    it('CONTROL-09D5E6D1F699 the Notes box is saved as the description', async () => {
      const { form, title } = await openForm();
      const notes = field(form, t('serviceClient.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.name).toBe('description');
      await post(form, new Map([[title, 'Alignment'], [notes, 'Pulls left above 60']]));
      expect(posted().description).toBe('Pulls left above 60');
    });

    it('CONTROL-0F8EBFDF130D the Cancel button closes the dialog without saving', async () => {
      const tree = await openDialog();
      const cancel = byName(formIn(tree), t('serviceClient.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveAutoServiceAction).not.toHaveBeenCalled();
    });

    it('CONTROL-2755E4AA05C3 the Save button is the form’s submit, and is busy and disabled while a save is in flight', async () => {
      const { form, title } = await openForm();
      const save = byName(form, t('serviceClient.save'), 'button');
      expect(save.props.type).toBe('submit');
      expect(save.props.disabled).toBe(false);
      // The only submit in the form, so Enter and a click both reach the form's action.
      expect(inside(form).filter((node) => node.props.type === 'submit')).toEqual([save]);

      let finish: () => void = () => {};
      actions.saveAutoServiceAction.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
      const running = send(form, new Map([[title, 'Alignment']]));
      const busy = byName(formIn(screen()), t('serviceClient.save'), 'button');
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);
      expect(dialogs(screen())).toHaveLength(1);

      finish();
      await running;
      await settle();
      expect(posted().title).toBe('Alignment');
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
