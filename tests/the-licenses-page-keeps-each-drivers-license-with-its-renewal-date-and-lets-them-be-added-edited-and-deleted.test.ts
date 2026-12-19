// components/auto/licenses-client.tsx — Auto › Licenses. A card for each
// driver's licence with its renewal badge, Edit and Delete on it, an Add
// license button (and a second one in the empty state), and one dialog with
// one form that posts to the auto server actions. Every control is driven here
// the way a user would: click, type, pick, submit; and the outcome is read
// from the server action's arguments and from the screen.
//
// The REAL LicensesClient, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, the locale
// provider, the confirm prompt and the UI primitives (plain host elements).
// `useTransition` is the one hook given a pending flag, so the submit button's
// busy state can be read while a save is in flight.
//
// The list is a server-rendered prop: a save or a delete revalidates the route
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
const actions = vi.hoisted(() => ({ saveLicenseAction: vi.fn(), deleteLicenseAction: vi.fn() }));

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

const { LicensesClient } = await import('@/components/auto/licenses-client');

const t = (key: string) => translate(SOURCE_MESSAGES, key);

type License = Tables<'driver_licenses'>;
type Member = { id: string; display_name: string | null };

const PAT = {
  id: 'license-1', member_id: 'member-1', holder_name: 'Pat Rivera', license_number: 'D1234567', state: 'CA', license_class: 'C',
  endorsements: 'M1', restrictions: 'Corrective lenses', issued_on: '2021-10-30', expires_on: '2026-10-30', status: 'active',
  notes: 'Renew online',
} as License;
const SAM = {
  id: 'license-2', member_id: null, holder_name: 'Sam Okafor', license_number: null, state: null, license_class: null,
  endorsements: null, restrictions: null, issued_on: null, expires_on: null, status: 'active', notes: null,
} as License;
const MEMBERS: Member[] = [
  { id: 'member-1', display_name: 'Ada' },
  { id: 'member-2', display_name: 'Ben' },
  { id: 'member-3', display_name: null },
];

let props: { licenses: License[]; members: Member[] };

beforeEach(() => {
  // The family's day is 12 October 2026: Pat's licence has 18 days left.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-12T12:00:00Z'));
  resetHookSlots(h.hooks);
  tx.pending = false;
  h.timeZone = 'UTC';
  h.confirmAnswer = true;
  asked.length = 0;
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue(undefined);
  props = { licenses: [PAT, SAM], members: MEMBERS };
});
afterEach(async () => { await settle(); vi.useRealTimers(); });

const screen = () => render(h.hooks, createElement(LicensesClient, props));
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
const posted = (call = 0) => Object.fromEntries((actions.saveLicenseAction.mock.calls[call][0] as FormData).entries());

/** A licence's card, by the holder's name only it carries. */
function card(tree: ReactNode, holder: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).includes('glass-card') && text(node).includes(holder));
  expect(cards).toHaveLength(1);
  return cards[0];
}
async function openFrom(control: Node): Promise<ReactNode> {
  await click(control);
  return screen();
}
function headerAdd(tree: ReactNode): Node {
  const found = allByName(tree, t('licensesClient.addLicense'), 'button');
  expect(found).toHaveLength(1);
  return found[0];
}
const openAdd = () => openFrom(headerAdd(screen()));
const openEdit = (holder: string) => openFrom(byName(card(screen(), holder), t('licensesClient.edit'), 'button'));
const submitButton = (formNode: Node) => {
  const found = inside(formNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
};

/** Open Pat's Edit dialog, type into one field, save, and read what was posted. */
async function typeAndSave(label: string, expected: [type: string, name: string, was: unknown], value: string) {
  const form = formIn(await openEdit('Pat Rivera'));
  const control = field(form, label);
  expect([control.type, control.props.name, control.props.defaultValue]).toEqual(expected);
  expect(String(expected[2])).not.toBe(value);
  await post(form, new Map([[control, value]]));
  expect(actions.saveLicenseAction).toHaveBeenCalledTimes(1);
  expect(dialogs(screen())).toHaveLength(0);
  return { control, posted: posted() };
}

describe('the licenses page', () => {
  it('shows each licence with its holder, state, class, number, expiry and renewal badge, and no dialog until one is asked for', () => {
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(alerts(tree)).toEqual([]);
    expect(text(tree)).toContain(t('licensesClient.driverAposSLicenses'));
    const pat = text(card(tree, 'Pat Rivera'));
    expect(pat).toContain('CA · Class C');
    expect(pat).toContain('#D1234567');
    // A licence runs for years: the expiry is shown with its year.
    expect(pat).toContain('Exp Oct 30, 2026');
    expect(pat).toContain('Renew in 18d');
    const sam = text(card(tree, 'Sam Okafor'));
    expect(sam).toContain('—');
    expect(sam).toContain('No date');
    expect(sam).not.toContain('#');
    expect(sam).not.toContain('Exp ');
    expect(text(tree)).not.toContain(t('licensesClient.noLicensesYet'));
  });

  it('CONTROL-0DDE2C70CBF1 the Add license button opens a blank Add license dialog, even after an edit was open', async () => {
    // Open an edit first and close it: Add must not inherit that licence.
    const editing = await openEdit('Pat Rivera');
    (dialog(editing).props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);

    const tree = await openAdd();
    expect(dialogTitles(tree)).toEqual([t('dialogTitle.addLicense')]);
    const form = formIn(tree);
    expect(inside(form).filter((node) => node.props.name === 'id')).toEqual([]);
    expect(field(form, t('licensesClient.holderName')).props.defaultValue).toBe('');
    expect(field(form, t('licensesClient.familyMember')).props.defaultValue).toBe('');
    expect(field(form, t('licensesClient.license')).props.defaultValue).toBe('');
    expect(field(form, t('licensesClient.state')).props.defaultValue).toBe('');
    expect(field(form, t('licensesClient.expires')).props.defaultValue).toBe('');
    expect(field(form, t('licensesClient.notes')).props.defaultValue).toBe('');
    expect(text(submitButton(form))).toBe('Add');
  });

  it('CONTROL-B9F21BEDE828 with no licences yet the empty state says so and its own Add license button opens the Add license dialog', async () => {
    props = { licenses: [], members: MEMBERS };
    const tree = screen();
    expect(text(tree)).toContain(t('licensesClient.noLicensesYet'));
    expect(text(tree)).toContain(t('licensesClient.storeEachDriverSLicense'));
    const found = allByName(tree, t('licensesClient.addLicense'), 'button');
    // The header's button, then the empty state's.
    expect(found).toHaveLength(2);
    const open = await openFrom(found[1]);
    expect(dialogTitles(open)).toEqual([t('dialogTitle.addLicense')]);
    const form = formIn(open);
    expect(inside(form).filter((node) => node.props.name === 'id')).toEqual([]);
    expect(field(form, t('licensesClient.holderName')).props.defaultValue).toBe('');
  });

  it('CONTROL-8D8187D70068 the Edit button on a licence opens the Edit license dialog filled with that licence', async () => {
    const tree = await openEdit('Pat Rivera');
    expect(dialogTitles(tree)).toEqual([t('dialogTitle.editLicense')]);
    const form = formIn(tree);
    expect(field(form, t('licensesClient.holderName')).props.defaultValue).toBe('Pat Rivera');
    expect(field(form, t('licensesClient.familyMember')).props.defaultValue).toBe('member-1');
    expect(field(form, t('licensesClient.license')).props.defaultValue).toBe('D1234567');
    expect(field(form, t('licensesClient.state')).props.defaultValue).toBe('CA');
    expect(field(form, t('licensesClient.class')).props.defaultValue).toBe('C');
    expect(field(form, t('licensesClient.issued')).props.defaultValue).toBe('2021-10-30');
    expect(field(form, t('licensesClient.expires')).props.defaultValue).toBe('2026-10-30');
    expect(field(form, t('licensesClient.endorsements')).props.defaultValue).toBe('M1');
    expect(field(form, t('licensesClient.restrictions')).props.defaultValue).toBe('Corrective lenses');
    expect(field(form, t('licensesClient.notes')).props.defaultValue).toBe('Renew online');
    expect(text(submitButton(form))).toBe('Save');

    // The other licence's Edit opens that licence, not the first one.
    (dialog(tree).props.onClose as () => void)();
    const other = formIn(await openEdit('Sam Okafor'));
    expect(field(other, t('licensesClient.holderName')).props.defaultValue).toBe('Sam Okafor');
    expect(field(other, t('licensesClient.familyMember')).props.defaultValue).toBe('');
    expect(field(other, t('licensesClient.license')).props.defaultValue).toBe('');
  });

  it('CONTROL-D615E45D4C8B the Delete button on a licence deletes that licence, and shows the reason when the delete is refused', async () => {
    await click(byName(card(screen(), 'Sam Okafor'), t('licensesClient.delete'), 'button'));
    expect(asked).toEqual([{ title: 'Delete “Sam Okafor”?', body: t('confirm.cannotBeUndone'), confirmLabel: t('licensesClient.delete') }]);
    expect(actions.deleteLicenseAction.mock.calls).toEqual([['license-2']]);
    expect(actions.saveLicenseAction).not.toHaveBeenCalled();
    expect(alerts(screen())).toEqual([]);

    actions.deleteLicenseAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
    await click(byName(card(screen(), 'Pat Rivera'), t('licensesClient.delete'), 'button'));
    expect(actions.deleteLicenseAction.mock.calls).toEqual([['license-2'], ['license-1']]);
    expect(alerts(screen())).toEqual(['Could not delete that record.']);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('the Delete button on a licence asks first, naming the holder, and deletes nothing when the answer is no', async () => {
    h.confirmAnswer = false;
    await click(byName(card(screen(), 'Pat Rivera'), t('licensesClient.delete'), 'button'));
    expect(asked.map((request) => request.title)).toEqual(['Delete “Pat Rivera”?']);
    expect(actions.deleteLicenseAction).not.toHaveBeenCalled();
    expect(alerts(screen())).toEqual([]);
  });

  describe('the licence dialog', () => {
    it('CONTROL-297487CE2EB3 the dialog is titled for what it does, and closing it takes it off the screen without saving', async () => {
      const adding = await openAdd();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addLicense')]);
      (dialog(adding).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const editing = await openEdit('Sam Okafor');
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editLicense')]);
      (dialog(editing).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveLicenseAction).not.toHaveBeenCalled();
    });

    it('CONTROL-75E55CCC40EE submitting the form saves a new licence once with everything typed and closes the dialog, and a refused save keeps it open and says why', async () => {
      const form = formIn(await openAdd());
      const typed = new Map<Node, string>([
        [field(form, t('licensesClient.holderName')), 'Ben Ortiz'],
        [field(form, t('licensesClient.familyMember')), 'member-2'],
        [field(form, t('licensesClient.state')), 'NV'],
        [field(form, t('licensesClient.expires')), '2030-05-01'],
      ]);
      await post(form, typed);
      expect(actions.saveLicenseAction).toHaveBeenCalledTimes(1);
      expect(posted()).toEqual({
        holder_name: 'Ben Ortiz', member_id: 'member-2', license_number: '', state: 'NV', license_class: '',
        issued_on: '', expires_on: '2030-05-01', endorsements: '', restrictions: '', notes: '',
      });
      expect(actions.deleteLicenseAction).not.toHaveBeenCalled();
      expect(dialogs(screen())).toHaveLength(0);
      expect(alerts(screen())).toEqual([]);

      actions.saveLicenseAction.mockRejectedValueOnce(new Error('Could not save that license.'));
      const again = formIn(await openAdd());
      await post(again, new Map([[field(again, t('licensesClient.holderName')), 'Cy Young']]));
      expect(actions.saveLicenseAction).toHaveBeenCalledTimes(2);
      const refused = screen();
      expect(dialogTitles(refused)).toEqual([t('dialogTitle.addLicense')]);
      expect(alerts(refused)).toEqual(['Could not save that license.']);
    });

    it('a refused save says why inside the dialog, once, and Cancel takes the message away with it', async () => {
      actions.saveLicenseAction.mockRejectedValueOnce(new Error('Could not save that license.'));
      const form = formIn(await openEdit('Pat Rivera'));
      await post(form, new Map([[field(form, t('licensesClient.state')), 'NV']]));
      const refused = screen();
      // One message on the whole screen, and it is in the dialog being looked at.
      expect(alerts(refused)).toEqual(['Could not save that license.']);
      expect(alerts(dialog(refused))).toEqual(['Could not save that license.']);

      await click(byName(formIn(refused), t('licensesClient.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(alerts(screen())).toEqual([]);
    });

    it('a refused delete is reported on the page, and is not carried into a dialog opened afterwards', async () => {
      actions.deleteLicenseAction.mockRejectedValueOnce(new Error('Could not delete that record.'));
      await click(byName(card(screen(), 'Pat Rivera'), t('licensesClient.delete'), 'button'));
      expect(alerts(screen())).toEqual(['Could not delete that record.']);

      const open = await openAdd();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.addLicense')]);
      expect(alerts(open)).toEqual([]);
    });

    it('CONTROL-4DF5B9FDABC7 an edit carries the id of the licence being edited so the save updates it, and a new licence carries none', async () => {
      const form = formIn(await openEdit('Sam Okafor'));
      const ids = inside(form).filter((node) => node.props.name === 'id');
      expect(ids.map((node) => [node.type, node.props.type, node.props.value])).toEqual([['input', 'hidden', 'license-2']]);
      await post(form);
      expect(posted()).toMatchObject({ id: 'license-2', holder_name: 'Sam Okafor' });

      const pat = formIn(await openEdit('Pat Rivera'));
      await post(pat);
      expect(posted(1)).toMatchObject({ id: 'license-1', holder_name: 'Pat Rivera' });

      const adding = formIn(await openAdd());
      await post(adding, new Map([[field(adding, t('licensesClient.holderName')), 'Ben Ortiz']]));
      expect(posted(2)).not.toHaveProperty('id');
    });

    it('CONTROL-8BC2A7AAA16A the Holder name box is required and sends the name typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('licensesClient.holderName'), ['input', 'holder_name', 'Pat Rivera'], 'Patricia Rivera');
      expect(control.props.required).toBe(true);
      expect(sent).toMatchObject({ id: 'license-1', holder_name: 'Patricia Rivera' });
    });

    it('CONTROL-CC0672346CF4 the Family member list offers no one or any family member and sends the member picked', async () => {
      const { control, posted: sent } = await typeAndSave(t('licensesClient.familyMember'), ['select', 'member_id', 'member-1'], 'member-2');
      expect(options(control)).toEqual([['', '—'], ['member-1', 'Ada'], ['member-2', 'Ben'], ['member-3', 'Member']]);
      expect(sent).toMatchObject({ id: 'license-1', member_id: 'member-2' });
    });

    it('CONTROL-A08547C85842 the License # box sends the number typed', async () => {
      const { posted: sent } = await typeAndSave(t('licensesClient.license'), ['input', 'license_number', 'D1234567'], 'F7654321');
      expect(sent).toMatchObject({ id: 'license-1', license_number: 'F7654321' });
    });

    it('CONTROL-519EEB14B54B the State box takes two letters and sends the state typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('licensesClient.state'), ['input', 'state', 'CA'], 'NV');
      expect(control.props.maxLength).toBe(2);
      expect(sent).toMatchObject({ id: 'license-1', state: 'NV' });
    });

    it('CONTROL-77F662B8CC02 the Class box sends the class typed', async () => {
      const { posted: sent } = await typeAndSave(t('licensesClient.class'), ['input', 'license_class', 'C'], 'M');
      expect(sent).toMatchObject({ id: 'license-1', license_class: 'M' });
    });

    it('CONTROL-96D74AAC0CC9 the Issued box is a date box and sends the date picked', async () => {
      const { control, posted: sent } = await typeAndSave(t('licensesClient.issued'), ['input', 'issued_on', '2021-10-30'], '2022-01-15');
      expect(control.props.type).toBe('date');
      expect(sent).toMatchObject({ id: 'license-1', issued_on: '2022-01-15' });
    });

    it('CONTROL-B873CE115697 the Expires box is a date box and sends the date picked', async () => {
      const { control, posted: sent } = await typeAndSave(t('licensesClient.expires'), ['input', 'expires_on', '2026-10-30'], '2031-10-30');
      expect(control.props.type).toBe('date');
      expect(sent).toMatchObject({ id: 'license-1', expires_on: '2031-10-30' });
    });

    it('CONTROL-856CE0279577 the Endorsements box sends the endorsements typed', async () => {
      const { posted: sent } = await typeAndSave(t('licensesClient.endorsements'), ['input', 'endorsements', 'M1'], 'M1, H');
      expect(sent).toMatchObject({ id: 'license-1', endorsements: 'M1, H' });
    });

    it('CONTROL-0AC454B6C36F the Restrictions box suggests corrective lenses and sends the restriction typed', async () => {
      const { control, posted: sent } = await typeAndSave(t('licensesClient.restrictions'), ['input', 'restrictions', 'Corrective lenses'], 'Daylight driving only');
      expect(control.props.placeholder).toBe(t('licensesClient.correctiveLenses'));
      expect(sent).toMatchObject({ id: 'license-1', restrictions: 'Daylight driving only' });
    });

    it('CONTROL-89B10668537F the Notes box sends the note typed', async () => {
      const { posted: sent } = await typeAndSave(t('licensesClient.notes'), ['textarea', 'notes', 'Renew online'], 'Needs a vision test');
      expect(sent).toMatchObject({ id: 'license-1', notes: 'Needs a vision test' });
    });

    it('CONTROL-7B063518B5B5 the Cancel button closes the dialog and saves nothing', async () => {
      const tree = await openEdit('Pat Rivera');
      const cancel = byName(formIn(tree), t('licensesClient.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.saveLicenseAction).not.toHaveBeenCalled();
    });

    it('CONTROL-71DD0BD86B8D the Add or Save button is the form submit and is busy and disabled while the save is in flight', async () => {
      const form = formIn(await openEdit('Pat Rivera'));
      const save = submitButton(form);
      expect(text(save)).toBe('Save');
      expect([save.props.disabled, save.props['data-loading']]).toEqual([false, false]);

      let finish: () => void = () => { throw new Error('the save never started'); };
      actions.saveLicenseAction.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
      const saving = post(form);
      await settle();
      const busy = submitButton(formIn(screen()));
      expect([busy.props.disabled, busy.props['data-loading']]).toEqual([true, true]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editLicense')]);

      finish();
      await saving;
      expect(actions.saveLicenseAction).toHaveBeenCalledTimes(1);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
