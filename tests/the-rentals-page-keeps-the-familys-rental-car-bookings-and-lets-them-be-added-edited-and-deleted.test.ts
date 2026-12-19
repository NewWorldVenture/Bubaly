// components/auto/rentals-client.tsx — Auto › Rentals. A card for each rental
// car booking with Edit and Delete on it, an Add rental button (and a second
// one in the empty state), and one dialog with one form that posts to the auto
// server actions. Every control is driven here the way a user would: click,
// type, pick, submit; and the outcome is read from the server action's
// arguments and from the screen.
//
// The REAL RentalsClient, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, the locale
// provider, the confirm prompt and the UI primitives (plain host elements).
// `useTransition` is the one hook given a pending flag, so the submit button's
// busy state can be read while a save is in flight.
//
// The list is a server-rendered prop: a save or a delete revalidates the route
// (inside the action, mocked here), so the screen assertions after a write are
// about what THIS component owns — the dialog and the error line.
//
// The family lives in New York and the machine running this does not have to:
// every pickup and return below is read on the family's clock.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { Tables } from '@/lib/database.types';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const tx = vi.hoisted(() => ({ pending: false }));
// Every question the confirm prompt was asked, in order.
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);
const actions = vi.hoisted(() => ({ saveRentalAction: vi.fn(), deleteRentalAction: vi.fn() }));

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

const { RentalsClient } = await import('@/components/auto/rentals-client');

const t = (key: string) => translate(SOURCE_MESSAGES, key);

type Rental = Tables<'rental_cars'>;

// Picked up at 22:30 on the 14th in New York, which is already the 15th in UTC
// and in Tokyo: only the family's clock says "14".
const ENTERPRISE = {
  id: 'rental-1', company: 'Enterprise', confirmation_number: 'ENT-4471', vehicle_desc: 'Midsize SUV',
  pickup_at: '2026-10-15T02:30:00.000Z', return_at: '2026-10-20T15:00:00.000Z',
  pickup_location: 'JFK Terminal 4', dropoff_location: 'Boston Logan',
  daily_rate: 45.5, total_cost: 227.5, status: 'active', coverage: 'CDW included', notes: 'Child seat booked',
} as Rental;
const HERTZ = {
  id: 'rental-2', company: 'Hertz', confirmation_number: null, vehicle_desc: null,
  pickup_at: null, return_at: null, pickup_location: null, dropoff_location: null,
  daily_rate: null, total_cost: null, status: 'cancelled', coverage: null, notes: null,
} as Rental;

let props: { rentals: Rental[] };

beforeEach(() => {
  resetHookSlots(h.hooks);
  tx.pending = false;
  h.timeZone = 'America/New_York';
  h.confirmAnswer = true;
  asked.length = 0;
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue(undefined);
  props = { rentals: [ENTERPRISE, HERTZ] };
});

const screen = () => render(h.hooks, createElement(RentalsClient, props));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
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
const options = (select: Node) => inside(select).filter((node) => node.type === 'option').map((node) => node.props.value);

/**
 * Submit a form the way the browser would: every named control inside it
 * posts its current value. `typed` holds what the user changed, keyed by the
 * control they changed — a control that is not in the form posts nothing.
 */
async function post(formNode: Node, typed: Map<Node, string> = new Map()): Promise<FormData> {
  const data = new FormData();
  for (const control of inside(formNode)) {
    const name = control.props.name;
    if (typeof name !== 'string' || control.props.disabled) continue;
    data.set(name, typed.get(control) ?? String(control.props.value ?? control.props.defaultValue ?? ''));
  }
  expect([...typed.keys()].filter((control) => !inside(formNode).includes(control))).toEqual([]);
  await (formNode.props.action as (data: FormData) => unknown)(data);
  await settle();
  return data;
}
const posted = (call = 0) => Object.fromEntries((actions.saveRentalAction.mock.calls[call][0] as FormData).entries());

/** A rental's card, by the name only it carries. */
function card(tree: ReactNode, marker: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).includes('glass-card') && text(node).includes(marker));
  expect(cards).toHaveLength(1);
  return cards[0];
}
async function openFrom(control: Node): Promise<ReactNode> {
  await click(control);
  return screen();
}
function headerAdd(tree: ReactNode): Node {
  const found = allByName(tree, t('rentalsClient.addRental'), 'button');
  expect(found).toHaveLength(1);
  return found[0];
}
const openAdd = () => openFrom(headerAdd(screen()));
const openEdit = (marker: string) => openFrom(byName(card(screen(), marker), t('rentalsClient.edit'), 'button'));
const submitButton = (formNode: Node) => {
  const found = inside(formNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
};

/** Open the Enterprise rental's Edit dialog, type into one field, save, and read what was posted. */
async function typeAndSave(label: string, expected: [type: string, name: string, was: unknown], value: string) {
  const form = formIn(await openEdit('Enterprise'));
  const control = field(form, label);
  expect([control.type, control.props.name, control.props.defaultValue]).toEqual(expected);
  expect(String(expected[2])).not.toBe(value);
  await post(form, new Map([[control, value]]));
  expect(actions.saveRentalAction).toHaveBeenCalledTimes(1);
  expect(dialogs(screen())).toHaveLength(0);
  return { control, posted: posted() };
}

describe('the rentals page', () => {
  it('shows each rental with its car, confirmation number, status, pickup and return on the family\'s clock, and total, and no dialog until one is asked for', () => {
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(alerts(tree)).toEqual([]);
    const enterprise = text(card(tree, 'Enterprise'));
    expect(enterprise).toContain('Midsize SUV · #ENT-4471');
    expect(enterprise).toContain('active');
    // 02:30Z on the 15th is still the 14th in New York.
    expect(enterprise).toMatch(/Wed, Oct 14\b[^·]*· JFK Terminal 4/);
    expect(enterprise).not.toContain('Oct 15');
    expect(enterprise).toMatch(/Tue, Oct 20\b[^·]*· Boston Logan/);
    // The pickup and return times are stored and are what a renter turns up
    // for, so the card shows them on the family's clock, not just the day.
    expect(enterprise).toMatch(/Wed, Oct 14, 10:30\sPM · JFK Terminal 4/);
    expect(enterprise).toMatch(/Tue, Oct 20, 11:00\sAM · Boston Logan/);
    expect(enterprise).toContain('$227.50');
    const hertz = text(card(tree, 'Hertz'));
    expect(hertz).toContain('cancelled');
    expect(hertz).not.toContain('#');
    expect(hertz).not.toContain('Oct');
    expect(hertz).not.toContain('$');
    expect(text(tree)).not.toContain(t('rentalsClient.noRentals'));
  });

  it('CONTROL-91F3413C2F37 the Add rental button opens a blank Add rental dialog, even after an edit was open', async () => {
    // Open an edit first and close it: Add must not inherit that rental.
    const editing = await openEdit('Enterprise');
    (dialog(editing).props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);

    const tree = await openAdd();
    expect(dialogTitles(tree)).toEqual([t('dialogTitle.addRental')]);
    const form = formIn(tree);
    expect(inside(form).filter((node) => node.props.name === 'id')).toEqual([]);
    expect(field(form, t('rentalsClient.company')).props.defaultValue).toBe('');
    expect(field(form, t('rentalsClient.confirmation')).props.defaultValue).toBe('');
    expect(field(form, t('rentalsClient.vehicle')).props.defaultValue).toBe('');
    expect(field(form, t('rentalsClient.pickup')).props.defaultValue).toBe('');
    expect(field(form, t('rentalsClient.return')).props.defaultValue).toBe('');
    expect(field(form, t('rentalsClient.totalCost')).props.defaultValue).toBe('');
    expect(field(form, t('rentalsClient.status')).props.defaultValue).toBe('upcoming');
    expect(field(form, t('rentalsClient.notes')).props.defaultValue).toBe('');
  });

  it('CONTROL-2977160124E7 with no rentals the empty state says so and its own Add rental button opens the Add rental dialog', async () => {
    props = { rentals: [] };
    const tree = screen();
    expect(text(tree)).toContain(t('rentalsClient.noRentals'));
    const found = allByName(tree, t('rentalsClient.addRental'), 'button');
    // The header's button, then the empty state's.
    expect(found).toHaveLength(2);
    const open = await openFrom(found[1]);
    expect(dialogTitles(open)).toEqual([t('dialogTitle.addRental')]);
    const form = formIn(open);
    expect(inside(form).filter((node) => node.props.name === 'id')).toEqual([]);
    expect(field(form, t('rentalsClient.company')).props.defaultValue).toBe('');
  });

  it('CONTROL-3FA63A53ABBE the Edit button on a rental opens the Edit rental dialog filled with that rental', async () => {
    const tree = await openEdit('Enterprise');
    expect(dialogTitles(tree)).toEqual([t('dialogTitle.editRental')]);
    const form = formIn(tree);
    expect(field(form, t('rentalsClient.company')).props.defaultValue).toBe('Enterprise');
    expect(field(form, t('rentalsClient.confirmation')).props.defaultValue).toBe('ENT-4471');
    expect(field(form, t('rentalsClient.vehicle')).props.defaultValue).toBe('Midsize SUV');
    expect(field(form, t('rentalsClient.pickup')).props.defaultValue).toBe('2026-10-14T22:30');
    expect(field(form, t('rentalsClient.return')).props.defaultValue).toBe('2026-10-20T11:00');
    expect(field(form, t('rentalsClient.pickupLocation')).props.defaultValue).toBe('JFK Terminal 4');
    expect(field(form, t('rentalsClient.dropoffLocation')).props.defaultValue).toBe('Boston Logan');
    expect(field(form, t('rentalsClient.dailyRate')).props.defaultValue).toBe(45.5);
    expect(field(form, t('rentalsClient.totalCost')).props.defaultValue).toBe(227.5);
    expect(field(form, t('rentalsClient.status')).props.defaultValue).toBe('active');
    expect(field(form, t('rentalsClient.coverage')).props.defaultValue).toBe('CDW included');
    expect(field(form, t('rentalsClient.notes')).props.defaultValue).toBe('Child seat booked');

    // The other rental's Edit opens that rental, not the first one.
    (dialog(tree).props.onClose as () => void)();
    const other = formIn(await openEdit('Hertz'));
    expect(field(other, t('rentalsClient.company')).props.defaultValue).toBe('Hertz');
    expect(field(other, t('rentalsClient.status')).props.defaultValue).toBe('cancelled');
    expect(field(other, t('rentalsClient.pickup')).props.defaultValue).toBe('');
    expect(field(other, t('rentalsClient.vehicle')).props.defaultValue).toBe('');
  });

  it('CONTROL-ECA86176479F the Delete button on a rental deletes that rental, and shows the reason when the delete is refused', async () => {
    await click(byName(card(screen(), 'Hertz'), t('rentalsClient.delete'), 'button'));
    expect(asked).toEqual([{ title: 'Delete “Hertz”?', body: t('confirm.cannotBeUndone'), confirmLabel: t('rentalsClient.delete') }]);
    expect(actions.deleteRentalAction.mock.calls).toEqual([['rental-2']]);
    expect(actions.saveRentalAction).not.toHaveBeenCalled();
    expect(alerts(screen())).toEqual([]);

    actions.deleteRentalAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
    await click(byName(card(screen(), 'Enterprise'), t('rentalsClient.delete'), 'button'));
    expect(actions.deleteRentalAction.mock.calls).toEqual([['rental-2'], ['rental-1']]);
    expect(alerts(screen())).toEqual(['Could not delete that record.']);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('the Delete button on a rental asks first, naming the rental, and deletes nothing when the answer is no', async () => {
    h.confirmAnswer = false;
    await click(byName(card(screen(), 'Enterprise'), t('rentalsClient.delete'), 'button'));
    expect(asked.map((request) => request.title)).toEqual(['Delete “Enterprise”?']);
    expect(actions.deleteRentalAction).not.toHaveBeenCalled();
    expect(alerts(screen())).toEqual([]);
  });

  it('a rental with no company is asked about by its car, and one with neither as a rental', async () => {
    props = { rentals: [{ ...HERTZ, id: 'rental-3', company: null, vehicle_desc: 'Cargo van' }, { ...HERTZ, id: 'rental-4', company: null }] };
    h.confirmAnswer = false;
    const deletes = allByName(screen(), t('rentalsClient.delete'), 'button');
    expect(deletes).toHaveLength(2);
    await click(deletes[0]);
    await click(deletes[1]);
    expect(asked.map((request) => request.title)).toEqual(['Delete “Cargo van”?', 'Delete “Rental”?']);
    expect(actions.deleteRentalAction).not.toHaveBeenCalled();
  });

  describe('the rental dialog', () => {
    it('a refused save says why inside the dialog, once, and Cancel takes the message away with it', async () => {
      actions.saveRentalAction.mockRejectedValueOnce(new Error('Could not save that rental.'));
      const form = formIn(await openEdit('Enterprise'));
      await post(form, new Map([[field(form, t('rentalsClient.company')), 'Sixt']]));
      const refused = screen();
      // One message on the whole screen, and it is in the dialog being looked at.
      expect(alerts(refused)).toEqual(['Could not save that rental.']);
      expect(alerts(dialog(refused))).toEqual(['Could not save that rental.']);

      await click(byName(formIn(refused), t('rentalsClient.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(alerts(screen())).toEqual([]);
    });

    it('a refused delete is reported on the page, and is not carried into a dialog opened afterwards', async () => {
      actions.deleteRentalAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
      await click(byName(card(screen(), 'Enterprise'), t('rentalsClient.delete'), 'button'));
      expect(alerts(screen())).toEqual(['Could not delete that record.']);

      const open = await openAdd();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.addRental')]);
      expect(alerts(open)).toEqual([]);
    });

    it('the Daily rate and Total cost boxes take dollars and cents, and never a negative amount', async () => {
      // A number box with no step accepts whole numbers only: the browser
      // refuses to submit 45.99 on a new rental.
      const form = formIn(await openAdd());
      const rate = field(form, t('rentalsClient.dailyRate'));
      const total = field(form, t('rentalsClient.totalCost'));
      expect([rate.props.name, rate.props.type, rate.props.step, rate.props.min]).toEqual(['daily_rate', 'number', '0.01', '0']);
      expect([total.props.name, total.props.type, total.props.step, total.props.min]).toEqual(['total_cost', 'number', '0.01', '0']);
      await post(form, new Map([[rate, '45.99'], [total, '229.95']]));
      expect(posted()).toMatchObject({ daily_rate: '45.99', total_cost: '229.95' });
    });

    it('CONTROL-84F81A9BBE0D the dialog is titled for what it does, and closing it takes it off the screen without saving', async () => {
      const adding = await openAdd();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addRental')]);
      (dialog(adding).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const editing = await openEdit('Hertz');
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editRental')]);
      (dialog(editing).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveRentalAction).not.toHaveBeenCalled();
    });

    it('CONTROL-0071CFC4CAA8 submitting the form saves a new rental once with everything typed and closes the dialog, and a refused save keeps it open and says why', async () => {
      const form = formIn(await openAdd());
      const typed = new Map<Node, string>([
        [field(form, t('rentalsClient.company')), 'Avis'],
        [field(form, t('rentalsClient.vehicle')), 'Compact'],
        [field(form, t('rentalsClient.pickup')), '2026-11-02T09:15'],
        [field(form, t('rentalsClient.status')), 'returned'],
      ]);
      await post(form, typed);
      expect(actions.saveRentalAction).toHaveBeenCalledTimes(1);
      expect(posted()).toEqual({
        company: 'Avis', confirmation_number: '', vehicle_desc: 'Compact', pickup_at: '2026-11-02T09:15', return_at: '',
        pickup_location: '', dropoff_location: '', daily_rate: '', total_cost: '', status: 'returned', coverage: '', notes: '',
      });
      expect(actions.deleteRentalAction).not.toHaveBeenCalled();
      expect(dialogs(screen())).toHaveLength(0);
      expect(alerts(screen())).toEqual([]);

      actions.saveRentalAction.mockRejectedValueOnce(new Error('Could not save that rental.'));
      const again = formIn(await openAdd());
      await post(again, new Map([[field(again, t('rentalsClient.company')), 'Sixt']]));
      expect(actions.saveRentalAction).toHaveBeenCalledTimes(2);
      const refused = screen();
      expect(dialogTitles(refused)).toEqual([t('dialogTitle.addRental')]);
      expect(alerts(refused)).toEqual(['Could not save that rental.']);
    });

    it('CONTROL-1D9C64D228D1 an edit carries the id of the rental being edited so the save updates it, and a new rental carries none', async () => {
      const form = formIn(await openEdit('Hertz'));
      const ids = inside(form).filter((node) => node.props.name === 'id');
      expect(ids.map((node) => [node.type, node.props.type, node.props.value])).toEqual([['input', 'hidden', 'rental-2']]);
      await post(form);
      expect(posted()).toMatchObject({ id: 'rental-2', company: 'Hertz', status: 'cancelled' });

      const enterprise = formIn(await openEdit('Enterprise'));
      await post(enterprise);
      expect(posted(1)).toMatchObject({ id: 'rental-1', company: 'Enterprise' });

      const adding = formIn(await openAdd());
      await post(adding, new Map([[field(adding, t('rentalsClient.company')), 'Avis']]));
      expect(posted(2)).not.toHaveProperty('id');
    });

    it('CONTROL-1C3E8A67A52B the Company box sends the company typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('rentalsClient.company'), ['input', 'company', 'Enterprise'], 'Avis');
      expect(control.props.placeholder).toBe(t('rentalsClient.enterprise'));
      expect(sent).toMatchObject({ id: 'rental-1', company: 'Avis' });
    });

    it('CONTROL-0E4634FCFF74 the Confirmation # box sends the confirmation number typed', async () => {
      const { posted: sent } = await typeAndSave(t('rentalsClient.confirmation'), ['input', 'confirmation_number', 'ENT-4471'], 'AV-90210');
      expect(sent).toMatchObject({ id: 'rental-1', confirmation_number: 'AV-90210' });
    });

    it('CONTROL-BAA3A4EBF334 the Vehicle box sends the car typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('rentalsClient.vehicle'), ['input', 'vehicle_desc', 'Midsize SUV'], 'Minivan');
      expect(control.props.placeholder).toBe(t('rentalsClient.midsizeSuv'));
      expect(sent).toMatchObject({ id: 'rental-1', vehicle_desc: 'Minivan' });
    });

    it('CONTROL-45F3BBBD8B17 the Pickup box is a date and time box showing the family\'s clock and sends the time picked', async () => {
      const { control, posted: sent } = await typeAndSave(t('rentalsClient.pickup'), ['input', 'pickup_at', '2026-10-14T22:30'], '2026-10-13T08:45');
      expect(control.props.type).toBe('datetime-local');
      expect(sent).toMatchObject({ id: 'rental-1', pickup_at: '2026-10-13T08:45', return_at: '2026-10-20T11:00' });
    });

    it('CONTROL-1F32499283DC the Return box is a date and time box showing the family\'s clock and sends the time picked', async () => {
      const { control, posted: sent } = await typeAndSave(t('rentalsClient.return'), ['input', 'return_at', '2026-10-20T11:00'], '2026-10-22T17:05');
      expect(control.props.type).toBe('datetime-local');
      expect(sent).toMatchObject({ id: 'rental-1', return_at: '2026-10-22T17:05', pickup_at: '2026-10-14T22:30' });
    });

    it('CONTROL-B2AE455070A3 the Pickup location box sends the place typed', async () => {
      const { posted: sent } = await typeAndSave(t('rentalsClient.pickupLocation'), ['input', 'pickup_location', 'JFK Terminal 4'], 'Newark Liberty');
      expect(sent).toMatchObject({ id: 'rental-1', pickup_location: 'Newark Liberty', dropoff_location: 'Boston Logan' });
    });

    it('CONTROL-A6313B18B4A6 the Dropoff location box sends the place typed', async () => {
      const { posted: sent } = await typeAndSave(t('rentalsClient.dropoffLocation'), ['input', 'dropoff_location', 'Boston Logan'], 'Providence');
      expect(sent).toMatchObject({ id: 'rental-1', dropoff_location: 'Providence', pickup_location: 'JFK Terminal 4' });
    });

    it('CONTROL-10ED4064A2A7 the Daily rate box is a number box and sends the rate typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('rentalsClient.dailyRate'), ['input', 'daily_rate', 45.5], '52');
      expect(control.props.type).toBe('number');
      expect(sent).toMatchObject({ id: 'rental-1', daily_rate: '52', total_cost: '227.5' });
    });

    it('CONTROL-E92C32B815D9 the Total cost box is a number box and sends the total typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('rentalsClient.totalCost'), ['input', 'total_cost', 227.5], '260');
      expect(control.props.type).toBe('number');
      expect(sent).toMatchObject({ id: 'rental-1', total_cost: '260', daily_rate: '45.5' });
    });

    it('CONTROL-657DDA2B4DEC the Status list offers upcoming, active, returned and cancelled and sends the one picked', async () => {
      const { control, posted: sent } = await typeAndSave(t('rentalsClient.status'), ['select', 'status', 'active'], 'returned');
      expect(options(control)).toEqual(['upcoming', 'active', 'returned', 'cancelled']);
      expect(sent).toMatchObject({ id: 'rental-1', status: 'returned' });
    });

    it('CONTROL-53E226358196 the Coverage box sends the cover typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('rentalsClient.coverage'), ['input', 'coverage', 'CDW included'], 'Own policy');
      expect(control.props.placeholder).toBe(t('rentalsClient.cdwLdwIncluded'));
      expect(sent).toMatchObject({ id: 'rental-1', coverage: 'Own policy' });
    });

    it('CONTROL-F12EC026F195 the Notes box sends the note typed', async () => {
      const { posted: sent } = await typeAndSave(t('rentalsClient.notes'), ['textarea', 'notes', 'Child seat booked'], 'Return with a full tank');
      expect(sent).toMatchObject({ id: 'rental-1', notes: 'Return with a full tank' });
    });

    it('CONTROL-A270033E03DF the Cancel button closes the dialog and saves nothing', async () => {
      const tree = await openEdit('Enterprise');
      const cancel = byName(formIn(tree), t('rentalsClient.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveRentalAction).not.toHaveBeenCalled();
    });

    it('CONTROL-D0DF33D4D248 the Save button is the form submit and is busy and disabled while the save is in flight', async () => {
      const form = formIn(await openEdit('Enterprise'));
      const save = submitButton(form);
      expect(text(save)).toBe(t('rentalsClient.save'));
      expect([save.props.disabled, save.props['data-loading']]).toEqual([false, false]);

      let finish: () => void = () => { throw new Error('the save never started'); };
      actions.saveRentalAction.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
      const saving = post(form);
      await settle();
      const busy = submitButton(formIn(screen()));
      expect([busy.props.disabled, busy.props['data-loading']]).toEqual([true, true]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editRental')]);

      finish();
      await saving;
      expect(actions.saveRentalAction).toHaveBeenCalledTimes(1);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
