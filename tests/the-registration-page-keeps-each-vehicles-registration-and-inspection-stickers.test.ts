// components/auto/registration-client.tsx — Auto › Registration. Two lists, a
// vehicle's registrations and its inspection stickers, each with an Add button,
// and Edit and Delete on every card; and two dialogs, one form each, that post
// to the auto server actions. Every control is driven here the way a user
// would: click, type, pick, submit; and the outcome is read from the server
// action's arguments and from the screen.
//
// The REAL RegistrationClient, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the four server actions, the locale
// provider, the confirm prompt and the UI primitives (plain host elements).
// `useTransition` is the one hook given a pending flag, so the Save button's
// busy state can be read while a save is in flight.
//
// The lists are server-rendered props: a save or a delete revalidates the
// route (inside the action, mocked here), so the screen assertions after a
// write are about what THIS component owns — the dialog and the error line.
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
const actions = vi.hoisted(() => ({
  saveRegistrationAction: vi.fn(), deleteRegistrationAction: vi.fn(),
  saveInspectionAction: vi.fn(), deleteInspectionAction: vi.fn(),
}));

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

const { RegistrationClient } = await import('@/components/auto/registration-client');

const t = (key: string) => translate(SOURCE_MESSAGES, key);

type Vehicle = Tables<'vehicles'>;
type Registration = Tables<'vehicle_registrations'>;
type Inspection = Tables<'vehicle_inspections'>;

const VAN = { id: 'vehicle-1', nickname: 'Blue van', year: 2019, make: 'Toyota', model: 'Sienna' } as Vehicle;
const CIVIC = { id: 'vehicle-2', nickname: null, year: 2020, make: 'Honda', model: 'Civic' } as Vehicle;
// Today is 2026-10-10 for the family (UTC): 20 days left, and 9 days past.
const REG_VAN = { id: 'reg-1', vehicle_id: 'vehicle-1', plate: 'ABC123', state: 'CA', registered_on: '2025-10-30', expires_on: '2026-10-30', fee: 120, notes: 'Smog check first' } as Registration;
const REG_CIVIC = { id: 'reg-2', vehicle_id: 'vehicle-2', plate: 'XYZ789', state: 'NY', registered_on: '2024-10-01', expires_on: '2026-10-01', fee: 75.5, notes: 'Mailed renewal' } as Registration;
const INSP_VAN = { id: 'insp-1', vehicle_id: 'vehicle-1', inspection_type: 'emissions', result: 'pass', station: 'Smog Stop', inspected_on: '2026-01-05', expires_on: '2027-01-05', notes: 'New filter' } as Inspection;
const INSP_CIVIC = { id: 'insp-2', vehicle_id: 'vehicle-2', inspection_type: 'both', result: 'advisory', station: 'Main St Garage', inspected_on: '2026-09-20', expires_on: '2026-10-25', notes: 'Rear tyres soon' } as Inspection;

type Lists = { registrations?: Registration[]; inspections?: Inspection[]; vehicles?: Vehicle[]; ownOnly?: boolean };
let lists: Required<Lists>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  tx.pending = false;
  h.timeZone = 'UTC';
  h.confirmAnswer = true;
  asked.length = 0;
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue(undefined);
  lists = { registrations: [REG_VAN, REG_CIVIC], inspections: [INSP_VAN, INSP_CIVIC], vehicles: [VAN, CIVIC], ownOnly: false };
});
afterEach(() => { vi.useRealTimers(); });

const screen = () => render(h.hooks, createElement(RegistrationClient, lists));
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
const posted = (action: ReturnType<typeof vi.fn>) => Object.fromEntries((action.mock.calls[0][0] as FormData).entries());

/** A card, by the plate or station line only it carries. */
function card(tree: ReactNode, marker: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).includes('glass-card') && text(node).includes(marker));
  expect(cards).toHaveLength(1);
  return cards[0];
}
const addButtons = (tree: ReactNode) => {
  const found = allByName(tree, 'Add', 'button');
  expect(found).toHaveLength(2);
  return { registration: found[0], inspection: found[1] };
};
async function openFrom(control: Node): Promise<ReactNode> {
  await click(control);
  return screen();
}
const openAddRegistration = () => openFrom(addButtons(screen()).registration);
const openAddInspection = () => openFrom(addButtons(screen()).inspection);
const openEditRegistration = (marker: string) => openFrom(byName(card(screen(), marker), t('registrationClient.edit'), 'button'));
const openEditInspection = (marker: string) => openFrom(byName(card(screen(), marker), t('registrationClient.edit'), 'button'));

describe('the registration page', () => {
  it('lists each registration and inspection under its vehicle with its renewal badge, and says so when there are none', () => {
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(text(card(tree, 'ABC123'))).toContain('Blue van');
    expect(text(card(tree, 'ABC123'))).toContain('ABC123 · CA');
    expect(text(card(tree, 'ABC123'))).toContain('Renew in 20d');
    expect(text(card(tree, 'XYZ789'))).toContain('2020 Honda Civic');
    expect(text(card(tree, 'XYZ789'))).toContain('Expired 9d ago');
    expect(text(card(tree, 'emissions'))).toContain('Blue van');
    expect(text(card(tree, 'emissions'))).toContain('87d left');
    expect(text(card(tree, 'advisory'))).toContain('Renew in 15d');
    expect(text(tree)).not.toContain(t('householdMoney.onlyWhatYouAdded'));

    lists = { registrations: [], inspections: [], vehicles: [VAN], ownOnly: true };
    const empty = screen();
    expect(text(empty)).toContain(t('registrationClient.noRegistrations'));
    expect(text(empty)).toContain(t('registrationClient.noInspections'));
    expect(text(empty)).toContain(t('householdMoney.onlyWhatYouAdded'));
  });

  describe('the registrations list', () => {
    it('CONTROL-CF64F0269092 the Add button opens a blank Add registration dialog, even after an edit was open', async () => {
      // Open an edit first and close it: Add must not inherit that row.
      const editing = await openEditRegistration('XYZ789');
      (dialog(editing).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const tree = await openAddRegistration();
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addRegistration')]);
      const form = formIn(tree);
      expect(inside(form).filter((node) => node.props.name === 'id')).toEqual([]);
      expect(field(form, t('registrationClient.plate')).props.defaultValue).toBe('');
      expect(field(form, t('registrationClient.vehicle')).props.defaultValue).toBe('');
      expect(field(form, t('registrationClient.expires')).props.defaultValue).toBe('');
    });

    it('CONTROL-E72B9DED03E4 the Edit button on a registration opens the Edit registration dialog filled with that registration', async () => {
      const tree = await openEditRegistration('XYZ789');
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.editRegistration')]);
      const form = formIn(tree);
      expect(field(form, t('registrationClient.vehicle')).props.defaultValue).toBe('vehicle-2');
      expect(field(form, t('registrationClient.plate')).props.defaultValue).toBe('XYZ789');
      expect(field(form, t('registrationClient.state')).props.defaultValue).toBe('NY');
      expect(field(form, t('registrationClient.registered')).props.defaultValue).toBe('2024-10-01');
      expect(field(form, t('registrationClient.expires')).props.defaultValue).toBe('2026-10-01');
      expect(field(form, 'Fee').props.defaultValue).toBe(75.5);
      expect(field(form, t('registrationClient.notes')).props.defaultValue).toBe('Mailed renewal');
    });

    it('CONTROL-AFE0540DE9B5 the Delete button on a registration deletes that registration, and shows the reason when the delete is refused', async () => {
      const remove = byName(card(screen(), 'XYZ789'), t('registrationClient.delete'), 'button');
      await click(remove);
      expect(asked).toEqual([{ title: 'Delete this registration?', body: t('confirm.cannotBeUndone'), confirmLabel: t('registrationClient.delete') }]);
      expect(actions.deleteRegistrationAction.mock.calls).toEqual([['reg-2']]);
      expect(actions.deleteInspectionAction).not.toHaveBeenCalled();
      expect(alerts(screen())).toEqual([]);

      actions.deleteRegistrationAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
      await click(byName(card(screen(), 'ABC123'), t('registrationClient.delete'), 'button'));
      expect(actions.deleteRegistrationAction.mock.calls).toEqual([['reg-2'], ['reg-1']]);
      expect(alerts(screen())).toEqual(['Could not delete that record.']);
    });

    it('the Delete button on a registration asks first, and deletes nothing when the answer is no', async () => {
      h.confirmAnswer = false;
      await click(byName(card(screen(), 'XYZ789'), t('registrationClient.delete'), 'button'));
      expect(asked.map((request) => request.title)).toEqual(['Delete this registration?']);
      expect(actions.deleteRegistrationAction).not.toHaveBeenCalled();
      expect(alerts(screen())).toEqual([]);
    });
  });

  describe('the inspection stickers list', () => {
    it('CONTROL-92778D85233A the Add button opens a blank Add inspection dialog, even after an edit was open', async () => {
      const editing = await openEditInspection('advisory');
      (dialog(editing).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const tree = await openAddInspection();
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addInspection')]);
      const form = formIn(tree);
      expect(inside(form).filter((node) => node.props.name === 'id')).toEqual([]);
      expect(field(form, t('registrationClient.station')).props.defaultValue).toBe('');
      expect(field(form, t('registrationClient.vehicle')).props.defaultValue).toBe('');
      expect(field(form, t('registrationClient.type')).props.defaultValue).toBe('safety');
      expect(field(form, t('registrationClient.result')).props.defaultValue).toBe('');
    });

    it('CONTROL-25C9AE075EB3 the Edit button on an inspection opens the Edit inspection dialog filled with that inspection', async () => {
      const tree = await openEditInspection('advisory');
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.editInspection')]);
      const form = formIn(tree);
      expect(field(form, t('registrationClient.vehicle')).props.defaultValue).toBe('vehicle-2');
      expect(field(form, t('registrationClient.type')).props.defaultValue).toBe('both');
      expect(field(form, t('registrationClient.result')).props.defaultValue).toBe('advisory');
      expect(field(form, t('registrationClient.station')).props.defaultValue).toBe('Main St Garage');
      expect(field(form, t('registrationClient.inspected')).props.defaultValue).toBe('2026-09-20');
      expect(field(form, t('registrationClient.stickerExpires')).props.defaultValue).toBe('2026-10-25');
      expect(field(form, t('registrationClient.notes')).props.defaultValue).toBe('Rear tyres soon');
    });

    it('CONTROL-089E035C066E the Delete button on an inspection deletes that inspection, and shows the reason when the delete is refused', async () => {
      await click(byName(card(screen(), 'advisory'), t('registrationClient.delete'), 'button'));
      expect(asked).toEqual([{ title: 'Delete this inspection?', body: t('confirm.cannotBeUndone'), confirmLabel: t('registrationClient.delete') }]);
      expect(actions.deleteInspectionAction.mock.calls).toEqual([['insp-2']]);
      expect(actions.deleteRegistrationAction).not.toHaveBeenCalled();
      expect(alerts(screen())).toEqual([]);

      actions.deleteInspectionAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
      await click(byName(card(screen(), 'emissions'), t('registrationClient.delete'), 'button'));
      expect(actions.deleteInspectionAction.mock.calls).toEqual([['insp-2'], ['insp-1']]);
      expect(alerts(screen())).toEqual(['Could not delete that record.']);
    });

    it('the Delete button on an inspection asks first, and deletes nothing when the answer is no', async () => {
      h.confirmAnswer = false;
      await click(byName(card(screen(), 'advisory'), t('registrationClient.delete'), 'button'));
      expect(asked.map((request) => request.title)).toEqual(['Delete this inspection?']);
      expect(actions.deleteInspectionAction).not.toHaveBeenCalled();
      expect(alerts(screen())).toEqual([]);
    });
  });

  describe('the registration dialog', () => {
    it('CONTROL-10BB23FB2EAC the dialog is titled for adding or editing and its own close dismisses it without saving', async () => {
      const adding = await openAddRegistration();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addRegistration')]);
      (dialog(adding).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const editing = await openEditRegistration('ABC123');
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editRegistration')]);
      (dialog(editing).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveRegistrationAction).not.toHaveBeenCalled();
    });

    it('CONTROL-CA47E5021730 submitting the form saves the registration and closes the dialog, and a refused save keeps it open with the reason', async () => {
      const tree = await openAddRegistration();
      const form = formIn(tree);
      await post(form, new Map([[field(form, t('registrationClient.plate')), 'NEW111']]));
      expect(actions.saveRegistrationAction).toHaveBeenCalledTimes(1);
      expect(actions.saveInspectionAction).not.toHaveBeenCalled();
      expect(posted(actions.saveRegistrationAction)).toEqual({ vehicle_id: '', plate: 'NEW111', state: '', registered_on: '', expires_on: '', fee: '', notes: '' });
      expect(dialogs(screen())).toHaveLength(0);
      expect(alerts(screen())).toEqual([]);

      actions.saveRegistrationAction.mockRejectedValueOnce(new Error('Could not save that registration.'));
      const again = await openAddRegistration();
      await post(formIn(again));
      const refused = screen();
      expect(dialogTitles(refused)).toEqual([t('dialogTitle.addRegistration')]);
      expect(alerts(refused)).toContain('Could not save that registration.');
    });

    it('a refused registration save says why inside the dialog, once, and Cancel takes the message away with it', async () => {
      actions.saveRegistrationAction.mockRejectedValueOnce(new Error('Could not save that registration.'));
      await post(formIn(await openAddRegistration()));
      const refused = screen();
      // The page is behind the dialog's scrim: the reason is in the dialog.
      expect(alerts(refused)).toEqual(['Could not save that registration.']);
      expect(inside(dialog(refused)).filter((node) => node.props.role === 'alert').map((node) => text(node))).toEqual(['Could not save that registration.']);

      await click(byName(formIn(refused), t('registrationClient.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(alerts(screen())).toEqual([]);
    });

    it('the registration dialog does not open showing an earlier refused delete', async () => {
      actions.deleteRegistrationAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
      await click(byName(card(screen(), 'XYZ789'), t('registrationClient.delete'), 'button'));
      expect(alerts(screen())).toEqual(['Could not delete that record.']);

      const tree = await openAddRegistration();
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addRegistration')]);
      expect(alerts(tree)).toEqual([]);
    });

    it('CONTROL-E1871EC78906 the hidden id sends the registration being edited, and is absent when adding', async () => {
      const tree = await openEditRegistration('XYZ789');
      const form = formIn(tree);
      const ids = inside(form).filter((node) => node.type === 'input' && node.props.name === 'id');
      expect(ids.map((node) => [node.props.type, node.props.value])).toEqual([['hidden', 'reg-2']]);
      await post(form);
      expect(posted(actions.saveRegistrationAction)).toEqual({
        id: 'reg-2', vehicle_id: 'vehicle-2', plate: 'XYZ789', state: 'NY', registered_on: '2024-10-01', expires_on: '2026-10-01', fee: '75.5', notes: 'Mailed renewal',
      });

      actions.saveRegistrationAction.mockClear();
      const adding = await openAddRegistration();
      await post(formIn(adding));
      expect(posted(actions.saveRegistrationAction)).not.toHaveProperty('id');
    });

    it('CONTROL-1C7927E75F04 the Vehicle select offers every vehicle by its label and sends the one picked', async () => {
      const tree = await openEditRegistration('ABC123');
      const form = formIn(tree);
      const select = field(form, t('registrationClient.vehicle'));
      expect(select.type).toBe('select');
      expect(select.props.name).toBe('vehicle_id');
      expect(select.props.defaultValue).toBe('vehicle-1');
      expect(options(select)).toEqual([['', '—'], ['vehicle-1', 'Blue van'], ['vehicle-2', '2020 Honda Civic']]);
      await post(form, new Map([[select, 'vehicle-2']]));
      expect(posted(actions.saveRegistrationAction)).toMatchObject({ id: 'reg-1', vehicle_id: 'vehicle-2' });
    });

    it('CONTROL-E87B6CC8C433 the Plate input sends the plate typed', async () => {
      const form = formIn(await openEditRegistration('ABC123'));
      const input = field(form, t('registrationClient.plate'));
      expect([input.type, input.props.name, input.props.defaultValue]).toEqual(['input', 'plate', 'ABC123']);
      await post(form, new Map([[input, '8QRS456']]));
      expect(posted(actions.saveRegistrationAction)).toMatchObject({ id: 'reg-1', plate: '8QRS456' });
    });

    it('CONTROL-267C9ED42826 the State input takes two letters and sends them', async () => {
      const form = formIn(await openEditRegistration('ABC123'));
      const input = field(form, t('registrationClient.state'));
      expect([input.type, input.props.name, input.props.defaultValue, input.props.maxLength]).toEqual(['input', 'state', 'CA', 2]);
      await post(form, new Map([[input, 'WA']]));
      expect(posted(actions.saveRegistrationAction)).toMatchObject({ id: 'reg-1', state: 'WA' });
    });

    it('CONTROL-E8F8F474D217 the Registered date input sends the day picked', async () => {
      const form = formIn(await openEditRegistration('ABC123'));
      const input = field(form, t('registrationClient.registered'));
      expect([input.props.type, input.props.name, input.props.defaultValue]).toEqual(['date', 'registered_on', '2025-10-30']);
      await post(form, new Map([[input, '2026-10-09']]));
      expect(posted(actions.saveRegistrationAction)).toMatchObject({ id: 'reg-1', registered_on: '2026-10-09', expires_on: '2026-10-30' });
    });

    it('CONTROL-246DDF4FB0B9 the Expires date input sends the day picked', async () => {
      const form = formIn(await openEditRegistration('ABC123'));
      const input = field(form, t('registrationClient.expires'));
      expect([input.props.type, input.props.name, input.props.defaultValue]).toEqual(['date', 'expires_on', '2026-10-30']);
      await post(form, new Map([[input, '2027-10-31']]));
      expect(posted(actions.saveRegistrationAction)).toMatchObject({ id: 'reg-1', expires_on: '2027-10-31', registered_on: '2025-10-30' });
    });

    it('CONTROL-14ADCD00AE63 the Fee number input sends the amount typed', async () => {
      const form = formIn(await openEditRegistration('ABC123'));
      const input = field(form, 'Fee');
      expect([input.props.type, input.props.name, input.props.defaultValue]).toEqual(['number', 'fee', 120]);
      await post(form, new Map([[input, '164.25']]));
      expect(posted(actions.saveRegistrationAction)).toMatchObject({ id: 'reg-1', fee: '164.25' });
    });

    it('CONTROL-E4CE165D62E9 the Notes box sends the note typed', async () => {
      const form = formIn(await openEditRegistration('ABC123'));
      const box = field(form, t('registrationClient.notes'));
      expect([box.type, box.props.name, box.props.defaultValue]).toEqual(['textarea', 'notes', 'Smog check first']);
      await post(form, new Map([[box, 'Renewed online']]));
      expect(posted(actions.saveRegistrationAction)).toMatchObject({ id: 'reg-1', notes: 'Renewed online' });
    });

    it('CONTROL-05FC450C08E3 the Cancel button closes the dialog and saves nothing', async () => {
      const tree = await openEditRegistration('ABC123');
      const cancel = byName(formIn(tree), t('registrationClient.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveRegistrationAction).not.toHaveBeenCalled();
    });

    it('CONTROL-732DB81C5889 the Save button is the form submit and is busy and disabled while the save is in flight', async () => {
      const tree = await openEditRegistration('ABC123');
      const form = formIn(tree);
      const save = byName(form, t('registrationClient.save'), 'button');
      expect(save.props.type).toBe('submit');
      expect([save.props.disabled, save.props['data-loading']]).toEqual([false, false]);
      expect(inside(form).filter((node) => node.props.type === 'submit')).toEqual([save]);

      let finish: () => void = () => { throw new Error('the save never started'); };
      actions.saveRegistrationAction.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
      const saving = post(form);
      await settle();
      const busy = byName(formIn(screen()), t('registrationClient.save'), 'button');
      expect([busy.props.disabled, busy.props['data-loading']]).toEqual([true, true]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editRegistration')]);

      finish();
      await saving;
      expect(actions.saveRegistrationAction).toHaveBeenCalledTimes(1);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });

  describe('the inspection dialog', () => {
    it('CONTROL-6FF3169C07E4 the dialog is titled for adding or editing and its own close dismisses it without saving', async () => {
      const adding = await openAddInspection();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addInspection')]);
      (dialog(adding).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const editing = await openEditInspection('emissions');
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editInspection')]);
      (dialog(editing).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveInspectionAction).not.toHaveBeenCalled();
    });

    it('CONTROL-283180E772E5 submitting the form saves the inspection and closes the dialog, and a refused save keeps it open with the reason', async () => {
      const tree = await openAddInspection();
      const form = formIn(tree);
      await post(form, new Map([[field(form, t('registrationClient.station')), 'Quick Lane']]));
      expect(actions.saveInspectionAction).toHaveBeenCalledTimes(1);
      expect(actions.saveRegistrationAction).not.toHaveBeenCalled();
      expect(posted(actions.saveInspectionAction)).toEqual({ vehicle_id: '', inspection_type: 'safety', result: '', station: 'Quick Lane', inspected_on: '', expires_on: '', notes: '' });
      expect(dialogs(screen())).toHaveLength(0);
      expect(alerts(screen())).toEqual([]);

      actions.saveInspectionAction.mockRejectedValueOnce(new Error('Could not save that inspection.'));
      const again = await openAddInspection();
      await post(formIn(again));
      const refused = screen();
      expect(dialogTitles(refused)).toEqual([t('dialogTitle.addInspection')]);
      expect(alerts(refused)).toContain('Could not save that inspection.');
    });

    it('a refused inspection save says why inside the dialog, once, and Cancel takes the message away with it', async () => {
      actions.saveInspectionAction.mockRejectedValueOnce(new Error('Could not save that inspection.'));
      await post(formIn(await openAddInspection()));
      const refused = screen();
      // The page is behind the dialog's scrim: the reason is in the dialog.
      expect(alerts(refused)).toEqual(['Could not save that inspection.']);
      expect(inside(dialog(refused)).filter((node) => node.props.role === 'alert').map((node) => text(node))).toEqual(['Could not save that inspection.']);

      await click(byName(formIn(refused), t('registrationClient.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(alerts(screen())).toEqual([]);
    });

    it('the inspection dialog does not open showing an earlier refused delete', async () => {
      actions.deleteInspectionAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
      await click(byName(card(screen(), 'advisory'), t('registrationClient.delete'), 'button'));
      expect(alerts(screen())).toEqual(['Could not delete that record.']);

      const tree = await openAddInspection();
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addInspection')]);
      expect(alerts(tree)).toEqual([]);
    });

    it('CONTROL-EDB815212F08 the hidden id sends the inspection being edited, and is absent when adding', async () => {
      const tree = await openEditInspection('advisory');
      const form = formIn(tree);
      const ids = inside(form).filter((node) => node.type === 'input' && node.props.name === 'id');
      expect(ids.map((node) => [node.props.type, node.props.value])).toEqual([['hidden', 'insp-2']]);
      await post(form);
      expect(posted(actions.saveInspectionAction)).toEqual({
        id: 'insp-2', vehicle_id: 'vehicle-2', inspection_type: 'both', result: 'advisory', station: 'Main St Garage', inspected_on: '2026-09-20', expires_on: '2026-10-25', notes: 'Rear tyres soon',
      });

      actions.saveInspectionAction.mockClear();
      const adding = await openAddInspection();
      await post(formIn(adding));
      expect(posted(actions.saveInspectionAction)).not.toHaveProperty('id');
    });

    it('CONTROL-B2F98FE997BB the Vehicle select offers every vehicle by its label and sends the one picked', async () => {
      const form = formIn(await openEditInspection('emissions'));
      const select = field(form, t('registrationClient.vehicle'));
      expect([select.type, select.props.name, select.props.defaultValue]).toEqual(['select', 'vehicle_id', 'vehicle-1']);
      expect(options(select)).toEqual([['', '—'], ['vehicle-1', 'Blue van'], ['vehicle-2', '2020 Honda Civic']]);
      await post(form, new Map([[select, 'vehicle-2']]));
      expect(posted(actions.saveInspectionAction)).toMatchObject({ id: 'insp-1', vehicle_id: 'vehicle-2' });
    });

    it('CONTROL-A5D3885FEB3F the Type select offers safety, emissions or both and sends the one picked', async () => {
      const form = formIn(await openEditInspection('emissions'));
      const select = field(form, t('registrationClient.type'));
      expect([select.type, select.props.name, select.props.defaultValue]).toEqual(['select', 'inspection_type', 'emissions']);
      expect(options(select).map(([value]) => value)).toEqual(['safety', 'emissions', 'both']);
      await post(form, new Map([[select, 'both']]));
      expect(posted(actions.saveInspectionAction)).toMatchObject({ id: 'insp-1', inspection_type: 'both' });
    });

    it('CONTROL-7598637064F0 the Result select offers pass, fail or advisory and sends the one picked', async () => {
      const form = formIn(await openEditInspection('emissions'));
      const select = field(form, t('registrationClient.result'));
      expect([select.type, select.props.name, select.props.defaultValue]).toEqual(['select', 'result', 'pass']);
      expect(options(select)).toEqual([
        ['', '—'], ['pass', t('registrationClient.pass')], ['fail', t('registrationClient.fail')], ['advisory', t('registrationClient.advisory')],
      ]);
      await post(form, new Map([[select, 'fail']]));
      expect(posted(actions.saveInspectionAction)).toMatchObject({ id: 'insp-1', result: 'fail' });
    });

    it('CONTROL-66CE6EB5E73F the Station input sends the station typed', async () => {
      const form = formIn(await openEditInspection('emissions'));
      const input = field(form, t('registrationClient.station'));
      expect([input.type, input.props.name, input.props.defaultValue]).toEqual(['input', 'station', 'Smog Stop']);
      await post(form, new Map([[input, 'Northside Emissions']]));
      expect(posted(actions.saveInspectionAction)).toMatchObject({ id: 'insp-1', station: 'Northside Emissions' });
    });

    it('CONTROL-F674F7C1AA53 the Inspected date input sends the day picked', async () => {
      const form = formIn(await openEditInspection('emissions'));
      const input = field(form, t('registrationClient.inspected'));
      expect([input.props.type, input.props.name, input.props.defaultValue]).toEqual(['date', 'inspected_on', '2026-01-05']);
      await post(form, new Map([[input, '2026-10-08']]));
      expect(posted(actions.saveInspectionAction)).toMatchObject({ id: 'insp-1', inspected_on: '2026-10-08', expires_on: '2027-01-05' });
    });

    it('CONTROL-F9F1A00D4765 the Sticker expires date input sends the day picked', async () => {
      const form = formIn(await openEditInspection('emissions'));
      const input = field(form, t('registrationClient.stickerExpires'));
      expect([input.props.type, input.props.name, input.props.defaultValue]).toEqual(['date', 'expires_on', '2027-01-05']);
      await post(form, new Map([[input, '2028-02-29']]));
      expect(posted(actions.saveInspectionAction)).toMatchObject({ id: 'insp-1', expires_on: '2028-02-29', inspected_on: '2026-01-05' });
    });

    it('CONTROL-42D7DB95036D the Notes box sends the note typed', async () => {
      const form = formIn(await openEditInspection('emissions'));
      const box = field(form, t('registrationClient.notes'));
      expect([box.type, box.props.name, box.props.defaultValue]).toEqual(['textarea', 'notes', 'New filter']);
      await post(form, new Map([[box, 'Passed second try']]));
      expect(posted(actions.saveInspectionAction)).toMatchObject({ id: 'insp-1', notes: 'Passed second try' });
    });

    it('CONTROL-8F3C0E4F497A the Cancel button closes the dialog and saves nothing', async () => {
      const tree = await openEditInspection('emissions');
      const cancel = byName(formIn(tree), t('registrationClient.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveInspectionAction).not.toHaveBeenCalled();
    });

    it('CONTROL-7ADBE8BB5AA7 the Save button is the form submit and is busy and disabled while the save is in flight', async () => {
      const tree = await openEditInspection('emissions');
      const form = formIn(tree);
      const save = byName(form, t('registrationClient.save'), 'button');
      expect(save.props.type).toBe('submit');
      expect([save.props.disabled, save.props['data-loading']]).toEqual([false, false]);
      expect(inside(form).filter((node) => node.props.type === 'submit')).toEqual([save]);

      let finish: () => void = () => { throw new Error('the save never started'); };
      actions.saveInspectionAction.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
      const saving = post(form);
      await settle();
      const busy = byName(formIn(screen()), t('registrationClient.save'), 'button');
      expect([busy.props.disabled, busy.props['data-loading']]).toEqual([true, true]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editInspection')]);

      finish();
      await saving;
      expect(actions.saveInspectionAction).toHaveBeenCalledTimes(1);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
