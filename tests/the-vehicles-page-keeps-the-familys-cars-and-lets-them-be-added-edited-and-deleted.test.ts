// components/auto/vehicles-client.tsx — Auto › Vehicles. A card for each of the
// family's cars with Edit and Delete on it, an Add vehicle button (and a second
// one in the empty state), and one dialog with one form that posts to the auto
// server actions. Every control is driven here the way a user would: click,
// type, pick, submit; and the outcome is read from the server action's
// arguments and from the screen.
//
// The REAL VehiclesClient, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, the locale
// provider, the confirm prompt and the UI primitives (plain host elements).
// `useTransition` is the one hook given a pending flag, so the submit button's
// busy state can be read while a save is in flight.
//
// The list is a server-rendered prop: a save or a delete revalidates the route
// (inside the action, mocked here), so the screen assertions after a write are
// about what THIS component owns — the dialog and the error line.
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
const actions = vi.hoisted(() => ({ saveVehicleAction: vi.fn(), deleteVehicleAction: vi.fn() }));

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

const { VehiclesClient } = await import('@/components/auto/vehicles-client');

const t = (key: string) => translate(SOURCE_MESSAGES, key);

type Vehicle = Tables<'vehicles'>;
type Member = { id: string; display_name: string | null };

const VAN = {
  id: 'vehicle-1', nickname: 'Blue van', year: 2019, make: 'Toyota', model: 'Sienna', trim: 'XLE', color: 'Blue',
  vin: '5TDKZ3DC8KS012345', license_plate: '7ABC123', plate_state: 'CA', body_type: 'van', fuel_type: 'gas',
  mileage: 48210, purchase_date: '2019-06-01', primary_driver: 'member-1', status: 'active', notes: 'Roof box in the garage',
} as Vehicle;
const CIVIC = {
  id: 'vehicle-2', nickname: null, year: 2020, make: 'Honda', model: 'Civic', trim: null, color: null,
  vin: null, license_plate: null, plate_state: null, body_type: null, fuel_type: null,
  mileage: null, purchase_date: null, primary_driver: null, status: 'sold', notes: null,
} as Vehicle;
const MEMBERS: Member[] = [
  { id: 'member-1', display_name: 'Ada' },
  { id: 'member-2', display_name: 'Ben' },
  { id: 'member-3', display_name: null },
];

let props: { vehicles: Vehicle[]; members: Member[] };

beforeEach(() => {
  resetHookSlots(h.hooks);
  tx.pending = false;
  h.timeZone = 'UTC';
  h.confirmAnswer = true;
  asked.length = 0;
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue(undefined);
  props = { vehicles: [VAN, CIVIC], members: MEMBERS };
});

const screen = () => render(h.hooks, createElement(VehiclesClient, props));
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
const options = (select: Node) => inside(select).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);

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
const posted = (call = 0) => Object.fromEntries((actions.saveVehicleAction.mock.calls[call][0] as FormData).entries());

/** A vehicle's card, by the name only it carries. */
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
  const found = allByName(tree, t('vehiclesClient.addVehicle'), 'button');
  expect(found).toHaveLength(1);
  return found[0];
}
const openAdd = () => openFrom(headerAdd(screen()));
const openEdit = (marker: string) => openFrom(byName(card(screen(), marker), t('vehiclesClient.edit'), 'button'));
const submitButton = (formNode: Node) => {
  const found = inside(formNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
};

/** Open the van's Edit dialog, type into one field, save, and read what was posted. */
async function typeAndSave(label: string, expected: [type: string, name: string, was: unknown], value: string) {
  const form = formIn(await openEdit('Blue van'));
  const control = field(form, label);
  expect([control.type, control.props.name, control.props.defaultValue]).toEqual(expected);
  expect(String(expected[2])).not.toBe(value);
  await post(form, new Map([[control, value]]));
  expect(actions.saveVehicleAction).toHaveBeenCalledTimes(1);
  expect(dialogs(screen())).toHaveLength(0);
  return { control, posted: posted() };
}

describe('the vehicles page', () => {
  it('shows each car with its details, plate, VIN ending, mileage and driver, and no dialog until one is asked for', () => {
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(alerts(tree)).toEqual([]);
    const van = text(card(tree, 'Blue van'));
    expect(van).toContain('Blue · van · gas');
    expect(van).toContain('7ABC123 CA');
    expect(van).toContain('VIN …012345');
    expect(van).toContain('48,210 mi');
    expect(van).toContain('Ada');
    const civic = text(card(tree, '2020 Honda Civic'));
    expect(civic).not.toContain('VIN');
    expect(civic).not.toContain(' mi');
    expect(civic).not.toContain('Ada');
    expect(text(tree)).not.toContain(t('vehiclesClient.noVehiclesYet'));
  });

  it('CONTROL-80BA1BAE7DC3 the Add vehicle button opens a blank Add vehicle dialog, even after an edit was open', async () => {
    // Open an edit first and close it: Add must not inherit that car.
    const editing = await openEdit('Blue van');
    (dialog(editing).props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);

    const tree = await openAdd();
    expect(dialogTitles(tree)).toEqual([t('dialogTitle.addVehicle')]);
    const form = formIn(tree);
    expect(inside(form).filter((node) => node.props.name === 'id')).toEqual([]);
    expect(field(form, t('vehiclesClient.year')).props.defaultValue).toBe('');
    expect(field(form, t('vehiclesClient.make')).props.defaultValue).toBe('');
    expect(field(form, t('vehiclesClient.nickname')).props.defaultValue).toBe('');
    expect(field(form, 'VIN').props.defaultValue).toBe('');
    expect(field(form, t('vehiclesClient.primaryDriver')).props.defaultValue).toBe('');
    expect(field(form, t('vehiclesClient.status')).props.defaultValue).toBe('active');
    expect(text(submitButton(form))).toBe('Add');
  });

  it('CONTROL-7633F6900846 with no cars yet the empty state says so and its own Add vehicle button opens the Add vehicle dialog', async () => {
    props = { vehicles: [], members: MEMBERS };
    const tree = screen();
    expect(text(tree)).toContain(t('vehiclesClient.noVehiclesYet'));
    expect(text(tree)).toContain(t('vehiclesClient.addYourCarsToTrack'));
    const found = allByName(tree, t('vehiclesClient.addVehicle'), 'button');
    // The header's button, then the empty state's.
    expect(found).toHaveLength(2);
    const open = await openFrom(found[1]);
    expect(dialogTitles(open)).toEqual([t('dialogTitle.addVehicle')]);
    const form = formIn(open);
    expect(inside(form).filter((node) => node.props.name === 'id')).toEqual([]);
    expect(field(form, t('vehiclesClient.model')).props.defaultValue).toBe('');
  });

  it('CONTROL-DEE82CB9266F the Edit button on a car opens the Edit vehicle dialog filled with that car', async () => {
    const tree = await openEdit('Blue van');
    expect(dialogTitles(tree)).toEqual([t('dialogTitle.editVehicle')]);
    const form = formIn(tree);
    expect(field(form, t('vehiclesClient.year')).props.defaultValue).toBe(2019);
    expect(field(form, t('vehiclesClient.make')).props.defaultValue).toBe('Toyota');
    expect(field(form, t('vehiclesClient.model')).props.defaultValue).toBe('Sienna');
    expect(field(form, t('vehiclesClient.nickname')).props.defaultValue).toBe('Blue van');
    expect(field(form, t('vehiclesClient.color')).props.defaultValue).toBe('Blue');
    expect(field(form, t('vehiclesClient.licensePlate')).props.defaultValue).toBe('7ABC123');
    expect(field(form, t('vehiclesClient.plateState')).props.defaultValue).toBe('CA');
    expect(field(form, 'VIN').props.defaultValue).toBe('5TDKZ3DC8KS012345');
    expect(field(form, t('vehiclesClient.bodyType')).props.defaultValue).toBe('van');
    expect(field(form, t('vehiclesClient.fuel')).props.defaultValue).toBe('gas');
    expect(field(form, t('vehiclesClient.mileage')).props.defaultValue).toBe(48210);
    expect(field(form, t('vehiclesClient.primaryDriver')).props.defaultValue).toBe('member-1');
    expect(field(form, t('vehiclesClient.status')).props.defaultValue).toBe('active');
    expect(field(form, t('vehiclesClient.notes')).props.defaultValue).toBe('Roof box in the garage');
    expect(text(submitButton(form))).toBe('Save');

    // The other car's Edit opens that car, not the first one.
    (dialog(tree).props.onClose as () => void)();
    const other = formIn(await openEdit('2020 Honda Civic'));
    expect(field(other, t('vehiclesClient.make')).props.defaultValue).toBe('Honda');
    expect(field(other, t('vehiclesClient.status')).props.defaultValue).toBe('sold');
    expect(field(other, t('vehiclesClient.nickname')).props.defaultValue).toBe('');
  });

  it('CONTROL-8CA8E7AE1DDA the Delete button on a car deletes that car, and shows the reason when the delete is refused', async () => {
    await click(byName(card(screen(), '2020 Honda Civic'), t('vehiclesClient.delete'), 'button'));
    expect(asked).toEqual([{ title: 'Delete “2020 Honda Civic”?', body: t('confirm.cannotBeUndone'), confirmLabel: t('vehiclesClient.delete') }]);
    expect(actions.deleteVehicleAction.mock.calls).toEqual([['vehicle-2']]);
    expect(actions.saveVehicleAction).not.toHaveBeenCalled();
    expect(alerts(screen())).toEqual([]);

    actions.deleteVehicleAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
    await click(byName(card(screen(), 'Blue van'), t('vehiclesClient.delete'), 'button'));
    expect(actions.deleteVehicleAction.mock.calls).toEqual([['vehicle-2'], ['vehicle-1']]);
    expect(alerts(screen())).toEqual(['Could not delete that record.']);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('the Delete button on a car asks first, naming the car, and deletes nothing when the answer is no', async () => {
    h.confirmAnswer = false;
    await click(byName(card(screen(), 'Blue van'), t('vehiclesClient.delete'), 'button'));
    expect(asked.map((request) => request.title)).toEqual(['Delete “Blue van”?']);
    expect(actions.deleteVehicleAction).not.toHaveBeenCalled();
    expect(alerts(screen())).toEqual([]);
  });

  describe('the vehicle dialog', () => {
    it('CONTROL-19EAB4856909 the dialog is titled for what it does, and closing it takes it off the screen without saving', async () => {
      const adding = await openAdd();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addVehicle')]);
      (dialog(adding).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const editing = await openEdit('2020 Honda Civic');
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editVehicle')]);
      (dialog(editing).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveVehicleAction).not.toHaveBeenCalled();
    });

    it('CONTROL-6C627D71364E submitting the form saves a new car once with everything typed and closes the dialog, and a refused save keeps it open and says why', async () => {
      const form = formIn(await openAdd());
      const typed = new Map<Node, string>([
        [field(form, t('vehiclesClient.year')), '2023'],
        [field(form, t('vehiclesClient.make')), 'Kia'],
        [field(form, t('vehiclesClient.model')), 'EV6'],
        [field(form, t('vehiclesClient.fuel')), 'electric'],
      ]);
      await post(form, typed);
      expect(actions.saveVehicleAction).toHaveBeenCalledTimes(1);
      expect(posted()).toEqual({
        year: '2023', make: 'Kia', model: 'EV6', nickname: '', color: '', license_plate: '', plate_state: '', vin: '',
        body_type: '', fuel_type: 'electric', mileage: '', primary_driver: '', status: 'active', notes: '',
      });
      expect(actions.deleteVehicleAction).not.toHaveBeenCalled();
      expect(dialogs(screen())).toHaveLength(0);
      expect(alerts(screen())).toEqual([]);

      actions.saveVehicleAction.mockRejectedValueOnce(new Error('Could not save that vehicle.'));
      const again = formIn(await openAdd());
      await post(again, new Map([[field(again, t('vehiclesClient.make')), 'Saab']]));
      expect(actions.saveVehicleAction).toHaveBeenCalledTimes(2);
      const refused = screen();
      expect(dialogTitles(refused)).toEqual([t('dialogTitle.addVehicle')]);
      expect(alerts(refused)).toEqual(['Could not save that vehicle.']);
    });

    it('a refused save says why inside the dialog, once, and Cancel takes the message away with it', async () => {
      actions.saveVehicleAction.mockRejectedValueOnce(new Error('Could not save that vehicle.'));
      const form = formIn(await openEdit('Blue van'));
      await post(form, new Map([[field(form, t('vehiclesClient.make')), 'Saab']]));
      const refused = screen();
      // One message on the whole screen, and it is in the dialog being looked at.
      expect(alerts(refused)).toEqual(['Could not save that vehicle.']);
      expect(alerts(dialog(refused))).toEqual(['Could not save that vehicle.']);

      await click(byName(formIn(refused), t('vehiclesClient.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(alerts(screen())).toEqual([]);
    });

    it('a refused delete is reported on the page, and is not carried into a dialog opened afterwards', async () => {
      actions.deleteVehicleAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
      await click(byName(card(screen(), 'Blue van'), t('vehiclesClient.delete'), 'button'));
      expect(alerts(screen())).toEqual(['Could not delete that record.']);

      const open = await openAdd();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.addVehicle')]);
      expect(alerts(open)).toEqual([]);
    });

    it('an edit keeps the trim and purchase date the form has no box for, instead of blanking them', async () => {
      const form = formIn(await openEdit('Blue van'));
      await post(form, new Map([[field(form, t('vehiclesClient.color')), 'Silver']]));
      expect(posted()).toMatchObject({ id: 'vehicle-1', color: 'Silver', trim: 'XLE', purchase_date: '2019-06-01' });
    });

    it('CONTROL-9F23B3AC0BB3 an edit carries the id of the car being edited so the save updates it, and a new car carries none', async () => {
      const form = formIn(await openEdit('2020 Honda Civic'));
      const ids = inside(form).filter((node) => node.props.name === 'id');
      expect(ids.map((node) => [node.type, node.props.type, node.props.value])).toEqual([['input', 'hidden', 'vehicle-2']]);
      await post(form);
      expect(posted()).toMatchObject({ id: 'vehicle-2', make: 'Honda', model: 'Civic', status: 'sold' });

      const van = formIn(await openEdit('Blue van'));
      await post(van);
      expect(posted(1)).toMatchObject({ id: 'vehicle-1', make: 'Toyota' });

      const adding = formIn(await openAdd());
      await post(adding, new Map([[field(adding, t('vehiclesClient.make')), 'Kia']]));
      expect(posted(2)).not.toHaveProperty('id');
    });

    it('CONTROL-6EB8D3B83AED the Year box is a number box and sends the year typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('vehiclesClient.year'), ['input', 'year', 2019], '2021');
      expect(control.props.type).toBe('number');
      expect(sent).toMatchObject({ id: 'vehicle-1', year: '2021' });
    });

    it('CONTROL-B125B8C4EAFF the Make box sends the make typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('vehiclesClient.make'), ['input', 'make', 'Toyota'], 'Chrysler');
      expect(control.props.placeholder).toBe(t('vehiclesClient.toyota'));
      expect(sent).toMatchObject({ id: 'vehicle-1', make: 'Chrysler' });
    });

    it('CONTROL-98B21F450C8E the Model box sends the model typed', async () => {
      const { posted: sent } = await typeAndSave(t('vehiclesClient.model'), ['input', 'model', 'Sienna'], 'Pacifica');
      expect(sent).toMatchObject({ id: 'vehicle-1', model: 'Pacifica' });
    });

    it('CONTROL-67938EA81F41 the Nickname box sends the nickname typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('vehiclesClient.nickname'), ['input', 'nickname', 'Blue van'], 'The bus');
      expect(control.props.placeholder).toBe(t('vehiclesClient.momsCar'));
      expect(sent).toMatchObject({ id: 'vehicle-1', nickname: 'The bus' });
    });

    it('CONTROL-AF741C11353E the Color box sends the colour typed', async () => {
      const { posted: sent } = await typeAndSave(t('vehiclesClient.color'), ['input', 'color', 'Blue'], 'Silver');
      expect(sent).toMatchObject({ id: 'vehicle-1', color: 'Silver' });
    });

    it('CONTROL-57309573F047 the License plate box sends the plate typed', async () => {
      const { posted: sent } = await typeAndSave(t('vehiclesClient.licensePlate'), ['input', 'license_plate', '7ABC123'], '8XYZ999');
      expect(sent).toMatchObject({ id: 'vehicle-1', license_plate: '8XYZ999' });
    });

    it('CONTROL-AC89D4812D9B the Plate state box takes two letters and sends the state typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('vehiclesClient.plateState'), ['input', 'plate_state', 'CA'], 'NV');
      expect(control.props.maxLength).toBe(2);
      expect(sent).toMatchObject({ id: 'vehicle-1', plate_state: 'NV' });
    });

    it('CONTROL-ADF8DF5A64BD the VIN box sends the VIN typed', async () => {
      const { posted: sent } = await typeAndSave('VIN', ['input', 'vin', '5TDKZ3DC8KS012345'], '2C4RC1BG5KR654321');
      expect(sent).toMatchObject({ id: 'vehicle-1', vin: '2C4RC1BG5KR654321' });
    });

    it('CONTROL-E01C8E4F7B2C the Body type list offers every body type and sends the one picked', async () => {
      const { control, posted: sent } = await typeAndSave(t('vehiclesClient.bodyType'), ['select', 'body_type', 'van'], 'truck');
      expect(options(control).map(([value]) => value)).toEqual(['', 'sedan', 'suv', 'truck', 'van', 'coupe', 'wagon', 'ev', 'motorcycle', 'other']);
      expect(sent).toMatchObject({ id: 'vehicle-1', body_type: 'truck' });
    });

    it('CONTROL-085B97071AD5 the Fuel list offers every fuel and sends the one picked', async () => {
      const { control, posted: sent } = await typeAndSave(t('vehiclesClient.fuel'), ['select', 'fuel_type', 'gas'], 'hybrid');
      expect(options(control).map(([value]) => value)).toEqual(['', 'gas', 'diesel', 'hybrid', 'electric']);
      expect(sent).toMatchObject({ id: 'vehicle-1', fuel_type: 'hybrid' });
    });

    it('CONTROL-4829B2A23C12 the Mileage box is a number box and sends the mileage typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('vehiclesClient.mileage'), ['input', 'mileage', 48210], '51377');
      expect(control.props.type).toBe('number');
      expect(sent).toMatchObject({ id: 'vehicle-1', mileage: '51377' });
    });

    it('CONTROL-2B0998054208 the Primary driver list offers no one or any family member and sends the member picked', async () => {
      const { control, posted: sent } = await typeAndSave(t('vehiclesClient.primaryDriver'), ['select', 'primary_driver', 'member-1'], 'member-2');
      expect(options(control)).toEqual([['', '—'], ['member-1', 'Ada'], ['member-2', 'Ben'], ['member-3', 'Member']]);
      expect(sent).toMatchObject({ id: 'vehicle-1', primary_driver: 'member-2' });
    });

    it('a car whose primary driver has left the family keeps that driver when it is edited and the list is left alone', async () => {
      props = { vehicles: [{ ...VAN, primary_driver: 'member-gone' }, CIVIC], members: MEMBERS };
      const form = formIn(await openEdit('Blue van'));
      const control = field(form, t('vehiclesClient.primaryDriver'));
      // A select shows the option matching its value, and with no such option
      // the browser falls back to the first one (no one) and posts that.
      expect(control.props.defaultValue).toBe('member-gone');
      expect(options(control)).toEqual([['', '—'], ['member-gone', t('vehiclesClient.formerMember')], ['member-1', 'Ada'], ['member-2', 'Ben'], ['member-3', 'Member']]);
      await post(form);
      expect(posted()).toMatchObject({ id: 'vehicle-1', primary_driver: 'member-gone' });
    });

    it('CONTROL-2E784E582831 the Status list offers Active, Sold and Stored and sends the one picked', async () => {
      const { control, posted: sent } = await typeAndSave(t('vehiclesClient.status'), ['select', 'status', 'active'], 'stored');
      expect(options(control)).toEqual([['active', 'Active'], ['sold', 'Sold'], ['stored', 'Stored']]);
      expect(sent).toMatchObject({ id: 'vehicle-1', status: 'stored' });
    });

    it('CONTROL-C8E860ACB859 the Notes box sends the note typed', async () => {
      const { posted: sent } = await typeAndSave(t('vehiclesClient.notes'), ['textarea', 'notes', 'Roof box in the garage'], 'Winter tyres fitted');
      expect(sent).toMatchObject({ id: 'vehicle-1', notes: 'Winter tyres fitted' });
    });

    it('CONTROL-90570E7234A9 the Cancel button closes the dialog and saves nothing', async () => {
      const tree = await openEdit('Blue van');
      const cancel = byName(formIn(tree), t('vehiclesClient.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveVehicleAction).not.toHaveBeenCalled();
    });

    it('CONTROL-4D0899B32EA4 the Add or Save button is the form submit and is busy and disabled while the save is in flight', async () => {
      const form = formIn(await openEdit('Blue van'));
      const save = submitButton(form);
      expect(text(save)).toBe('Save');
      expect([save.props.disabled, save.props['data-loading']]).toEqual([false, false]);

      let finish: () => void = () => { throw new Error('the save never started'); };
      actions.saveVehicleAction.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
      const saving = post(form);
      await settle();
      const busy = submitButton(formIn(screen()));
      expect([busy.props.disabled, busy.props['data-loading']]).toEqual([true, true]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editVehicle')]);

      finish();
      await saving;
      expect(actions.saveVehicleAction).toHaveBeenCalledTimes(1);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
