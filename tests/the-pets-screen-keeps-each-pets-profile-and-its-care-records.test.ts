// components/modules/pets-module.tsx — the Pets screen. A family keeps a profile
// per animal (pets) and a dated care ledger for each (pet_care_records). Every
// control on the screen and in its three dialogs (add a pet, a pet's detail,
// add care) is driven here the way a user would: click, type, pick, submit; and
// the outcome is read back from the database, the dialogs and the toasts.
//
// The REAL PetsModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, app context, toast, confirm, the locale provider and the
// UI primitives (plain host elements).
//
// Neither table is in the realtime publication (lib/realtime/published-tables.ts),
// so nothing here calls `deliver`: the list on screen changes only when the
// module itself updates it after a write it saw confirmed.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRawMessages, SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { CARE_KINDS, PET_SPECIES } from '@/lib/pets/care';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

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
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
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

const { PetsModule } = await import('@/components/modules/pets-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

const PET_DEFAULTS = {
  family_id: FAMILY, species: 'dog', breed: null, birthday: null, adoption_date: null, weight_kg: null, color: null,
  microchip_id: null, photo_path: null, vet_name: null, vet_phone: null, notes: null, is_active: true, created_by: 'user-1',
};
const CARE_DEFAULTS = { family_id: FAMILY, kind: 'vet_visit', next_due: null, dose: null, weight_kg: null, notes: null, created_by: 'user-1' };

const REX = {
  id: 'rex', name: 'Rex', species: 'dog', breed: 'Labrador', birthday: '2023-10-10', weight_kg: 28.5, color: 'Black',
  microchip_id: '985-112', vet_name: 'Dr. Okafor', vet_phone: '555-0142', notes: 'Allergic to chicken', created_at: '2026-01-01T00:00:00Z',
};
const MISO = { id: 'miso', name: 'Miso', species: 'cat', breed: 'Siamese', created_at: '2026-02-01T00:00:00Z' };
const REX_BOOSTER = { id: 'care-rex-1', pet_id: 'rex', kind: 'vaccination', title: 'Rabies shot', record_date: '2026-09-01', next_due: '2027-09-01', dose: '1 ml' };
const REX_GROOM = { id: 'care-rex-2', pet_id: 'rex', kind: 'grooming', title: 'Nail trim', record_date: '2026-08-15' };
const MISO_VISIT = { id: 'care-miso-1', pet_id: 'miso', kind: 'vet_visit', title: 'Dental check', record_date: '2026-09-20' };

let db: ReturnType<typeof createInMemorySupabase>;
let confirmAnswer: boolean;
let confirmPrompts: string[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { pets: PET_DEFAULTS, pet_care_records: CARE_DEFAULTS } });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'UTC' };
  confirmAnswer = true;
  confirmPrompts = [];
  vi.stubGlobal('confirm', (message: string) => { confirmPrompts.push(message); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(PetsModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writesTo = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const failing = (table: string, method: string) => (on: string, calls: string[]) => (on === table && calls.includes(method) ? fail : null);

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const submitButton = (tree: ReactNode) => {
  const buttons = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
};

function seedHousehold() {
  db.seed('pets', [REX, MISO]);
  db.seed('pet_care_records', [REX_BOOSTER, REX_GROOM, MISO_VISIT]);
}

/** Click a control, and return the screen as it then stands. */
async function press(tree: ReactNode, name: string | RegExp, type = 'button'): Promise<ReactNode> {
  await click(byName(tree, name, type));
  return screen();
}
const openAddPet = () => press(screen(), t('pets.addPet'));
const openDetail = (name: RegExp) => press(screen(), name);
const openAddCare = async (name: RegExp) => press(await openDetail(name), t('pets.addCare'));

/**
 * Type into one field of the open form — located by its label, and checked to
 * carry the name the handler reads — and submit the form.
 */
async function typeAndSubmit(tree: ReactNode, label: string, name: string, value: string, also: Record<string, string> = {}) {
  const control = field(form(tree).props.children as ReactNode, label);
  expect(control.props.name).toBe(name);
  await submit(form(tree), { ...also, [name]: value });
  return control;
}
const savedPet = (name: string) => db.table('pets').find((row) => row.name === name);
const savedCare = (title: string) => db.table('pet_care_records').find((row) => row.title === title);

describe('the pets screen', () => {
  it('CONTROL-60995AFCEEF4 a failed read shows the error with a retry that re-reads the pets and their care records', async () => {
    seedHousehold();
    h.readErrors = { pet_care_records: 'network down' };
    const broken = screen();
    expect(nodes(broken).find((node) => node.props.role === 'alert')).toBeTruthy();
    expect(has(broken, t('petsModule.couldNotLoadPetCare'))).toBe(true);
    expect(has(broken, 'Rex')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['pets', 'pet_care_records']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Rex')).toBe(true);
    expect(has(healed, 'Miso')).toBe(true);
  });

  it('CONTROL-E01262F87412 the header Add pet button opens the add-a-pet dialog', async () => {
    const before = screen();
    expect(dialogs(before)).toHaveLength(0);
    expect(has(before, t('pets.noPetsYet'))).toBe(true);

    const after = await press(before, t('pets.addPet'));

    expect(dialogTitles(after)).toEqual([t('pets.addAPet')]);
    expect(writesTo('pets')).toHaveLength(0);
  });

  it('CONTROL-8E9E636D932B each pet card opens that pet\'s own detail', async () => {
    seedHousehold();
    const tree = screen();
    const rexCard = byName(tree, /Rex/, 'button');
    const misoCard = byName(tree, /Miso/, 'button');
    expect(text(rexCard)).toContain('Dog · Labrador · 3 yr');
    expect(text(misoCard)).toContain('Cat · Siamese');

    await click(misoCard);
    const miso = screen();
    expect(dialogTitles(miso)).toEqual(['Miso']);
    expect(has(dialogs(miso)[0], 'Dental check')).toBe(true);

    await click(rexCard);
    const rex = screen();
    expect(dialogTitles(rex)).toEqual(['Rex']);
    expect(has(dialogs(rex)[0], 'Rabies shot')).toBe(true);
  });

  describe('the add-a-pet dialog', () => {
    it('CONTROL-3C57DD3A7EDB is titled Add a pet and its own close dismisses it without saving', async () => {
      const tree = await openAddPet();
      const [dialog] = dialogs(tree);
      expect(dialog.props['aria-label']).toBe(t('pets.addAPet'));

      (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('pets')).toHaveLength(0);
    });

    it('CONTROL-17EFB35F0764 CONTROL-F68F1D8F4FAB submitting the form saves the pet for this family, says so and closes; a failed save is reported and keeps the form open', async () => {
      const tree = await openAddPet();
      await typeAndSubmit(tree, t('pets.name'), 'name', 'Biscuit');

      expect(db.table('pets')).toHaveLength(1);
      expect(savedPet('Biscuit')).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', name: 'Biscuit', species: 'dog', breed: null, birthday: null,
        weight_kg: null, color: null, microchip_id: null, vet_name: null, vet_phone: null, notes: null,
      });
      expect(h.toasts).toEqual({ success: [t('petsModule.petAdded')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);

      // The database refuses the next one: nothing is added, the error is shown, the form stays.
      h.toasts = { success: [], error: [] };
      const again = await openAddPet();
      h.fault = failing('pets', 'insert');
      await typeAndSubmit(again, t('pets.name'), 'name', 'Waffles');

      expect(savedPet('Waffles')).toBeUndefined();
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('pets.addAPet')]);
      expect(submitButton(after).props.disabled).toBe(false);
    });

    it('CONTROL-8CB576594922 the Name field is required: a blank name is refused, a typed one is saved trimmed', async () => {
      const tree = await openAddPet();
      const control = await typeAndSubmit(tree, t('pets.name'), 'name', '   ');
      expect(control.type).toBe('input');
      expect(db.table('pets')).toHaveLength(0);
      expect(writesTo('pets')).toHaveLength(0);
      expect(h.toasts.error).toEqual([t('petsModule.nameIsRequired')]);
      expect(dialogTitles(screen())).toEqual([t('pets.addAPet')]);

      await typeAndSubmit(screen(), t('pets.name'), 'name', '  Pickle  ');
      expect(db.table('pets').map((row) => row.name)).toEqual(['Pickle']);
    });

    it('CONTROL-FEF68D05EDFC the Species select offers every species, starts on dog and saves the one picked', async () => {
      const tree = await openAddPet();
      const select = field(tree, t('pets.species'));
      expect(select.type).toBe('select');
      expect(select.props.defaultValue).toBe('dog');
      expect(optionValues(select)).toEqual(PET_SPECIES.map((s) => s.value));
      expect(optionValues(select)).toContain('reptile');

      await typeAndSubmit(tree, t('pets.species'), 'species', 'reptile', { name: 'Spike' });
      expect(savedPet('Spike')).toMatchObject({ species: 'reptile' });
    });

    it('CONTROL-117B242FC638 the Breed field is saved trimmed', async () => {
      const tree = await openAddPet();
      await typeAndSubmit(tree, t('pets.breed'), 'breed', ' Beagle ', { name: 'Scout' });
      expect(savedPet('Scout')).toMatchObject({ breed: 'Beagle' });
    });

    it('CONTROL-D39F8BD3FB57 the Birthday field is a date and is saved as that calendar day', async () => {
      const tree = await openAddPet();
      const control = await typeAndSubmit(tree, t('pets.birthday'), 'birthday', '2024-02-29', { name: 'Leap' });
      expect(control.props.type).toBe('date');
      expect(savedPet('Leap')).toMatchObject({ birthday: '2024-02-29' });
    });

    it('CONTROL-6A2808CF128D the Weight field is a non-negative number and is saved as a number', async () => {
      const tree = await openAddPet();
      const control = await typeAndSubmit(tree, t('pets.weightKg'), 'weight_kg', '7.4', { name: 'Feather' });
      expect(control.props).toMatchObject({ type: 'number', min: '0', step: '0.1' });
      expect(savedPet('Feather')!.weight_kg).toBe(7.4);
    });

    it('CONTROL-9D9C7D28AF15 the Color field is saved trimmed', async () => {
      const tree = await openAddPet();
      await typeAndSubmit(tree, t('pets.color'), 'color', ' Brindle ', { name: 'Tiger' });
      expect(savedPet('Tiger')).toMatchObject({ color: 'Brindle' });
    });

    it('CONTROL-8AC73BDFC3AA the Microchip ID field is saved trimmed', async () => {
      const tree = await openAddPet();
      await typeAndSubmit(tree, t('pets.microchipId'), 'microchip_id', ' 900-ABC-77 ', { name: 'Chip' });
      expect(savedPet('Chip')).toMatchObject({ microchip_id: '900-ABC-77' });
    });

    it('CONTROL-8526BAB3467A the Vet name field is saved trimmed', async () => {
      const tree = await openAddPet();
      await typeAndSubmit(tree, t('pets.vetName'), 'vet_name', ' Dr. Lindqvist ', { name: 'Patient' });
      expect(savedPet('Patient')).toMatchObject({ vet_name: 'Dr. Lindqvist' });
    });

    it('CONTROL-27EF30A15808 the Vet phone field is a telephone input and is saved trimmed', async () => {
      const tree = await openAddPet();
      const control = await typeAndSubmit(tree, t('pets.vetPhone'), 'vet_phone', ' (555) 867-5309 ', { name: 'Caller' });
      expect(control.props.type).toBe('tel');
      expect(savedPet('Caller')).toMatchObject({ vet_phone: '(555) 867-5309' });
    });

    it('CONTROL-B5FB52629500 the Notes box is saved trimmed', async () => {
      const tree = await openAddPet();
      const control = await typeAndSubmit(tree, t('pets.notes'), 'notes', ' Hides during thunderstorms ', { name: 'Shy' });
      expect(control.type).toBe('textarea');
      expect(savedPet('Shy')).toMatchObject({ notes: 'Hides during thunderstorms' });
    });

    it('CONTROL-030FA736D2EC Cancel closes the dialog and saves nothing', async () => {
      const tree = await openAddPet();
      const cancel = byName(form(tree).props.children as ReactNode, t('pets.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writesTo('pets')).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-957C46108932 the Add pet button is the form\'s submit, and is disabled while the pet is being saved', async () => {
      const tree = await openAddPet();
      const button = submitButton(tree);
      expect(text(button).trim()).toBe(t('pets.addPet'));
      expect(button.props.disabled).toBe(false);

      const whileSaving: Node[] = [];
      h.fault = (table) => { if (table === 'pets') whileSaving.push(submitButton(screen())); return null; };
      await typeAndSubmit(tree, t('pets.name'), 'name', 'Slowpoke');

      expect(whileSaving).toHaveLength(1);
      expect(whileSaving[0].props).toMatchObject({ disabled: true, 'data-loading': true });
      expect(savedPet('Slowpoke')).toBeTruthy();
    });
  });

  describe('a pet\'s detail dialog', () => {
    it('CONTROL-8820E1E84CBD shows the chosen pet\'s profile and only its own care history, newest first', async () => {
      seedHousehold();
      const [dialog] = dialogs(await openDetail(/Rex/));
      const shown = text(dialog);

      expect(shown).toContain('Dog · Labrador');
      expect(shown).toContain('3 yr old');
      expect(shown).toContain('Black');
      expect(shown).toContain('28.5 kg');
      expect(shown).toContain(`${t('pets.chip')} 985-112`);
      expect(shown).toContain('Dr. Okafor');
      expect(shown).toContain('Allergic to chicken');
      expect(shown).toContain('Sep 1, 2026 · 1 ml');
      expect(shown).toContain(`${t('pets.next')} Sep 1, 2027`);
      expect(at(shown, 'Rabies shot')).toBeGreaterThan(-1);
      expect(at(shown, 'Nail trim')).toBeGreaterThan(at(shown, 'Rabies shot'));
      expect(shown).not.toContain('Dental check');
      expect(allByName(dialog, t('pets.deleteRecord'), 'button')).toHaveLength(2);
    });

    it('CONTROL-05940263575B is titled with the pet\'s name and its own close dismisses it', async () => {
      seedHousehold();
      const [dialog] = dialogs(await openDetail(/Miso/));
      expect(dialog.props['aria-label']).toBe('Miso');
      expect(has(dialog, t('pets.careHistory'))).toBe(true);

      (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-A6FA4F926E9D the vet\'s phone number is a link that dials it', async () => {
      seedHousehold();
      const [dialog] = dialogs(await openDetail(/Rex/));
      const link = byName(dialog, '555-0142', 'a');
      expect(link.props.href).toBe('tel:555-0142');

      // A pet with no vet on file offers no number to dial.
      const [other] = dialogs(await openDetail(/Miso/));
      expect(nodes(other).filter((node) => node.type === 'a')).toHaveLength(0);
    });

    it('CONTROL-D68D372046FE Add care swaps the detail for the add-care dialog of that same pet', async () => {
      seedHousehold();
      const detail = await openDetail(/Miso/);

      const after = await press(dialogs(detail)[0], t('pets.addCare'));

      expect(dialogTitles(after)).toEqual([t('pets.addCareTitle', { name: 'Miso' })]);
      await typeAndSubmit(after, t('pets.title'), 'title', 'Flea drops');
      expect(savedCare('Flea drops')).toMatchObject({ pet_id: 'miso' });
    });

    it('CONTROL-948C3DE476FC the Delete record button asks first, then deletes that one record; a failed or refused delete is reported', async () => {
      seedHousehold();
      const detail = await openDetail(/Rex/);
      // Newest first: the first button belongs to the rabies shot, the second to the nail trim.
      const [, nailTrim] = allByName(dialogs(detail)[0], t('pets.deleteRecord'), 'button');
      expect(nailTrim.props['aria-label']).toBe('Delete record');

      h.confirmAnswer = false;
      await click(nailTrim);
      expect(db.table('pet_care_records')).toHaveLength(3);
      expect(writesTo('pet_care_records')).toHaveLength(0);

      h.confirmAnswer = true;
      h.fault = failing('pet_care_records', 'delete');
      await click(nailTrim);
      expect(db.table('pet_care_records')).toHaveLength(3);
      expect(h.toasts.error).toEqual([failed]);

      h.fault = null;
      await click(nailTrim);
      expect(db.table('pet_care_records').map((row) => row.id)).toEqual(['care-rex-1', 'care-miso-1']);
      expect(h.toasts.error).toEqual([failed]);

      // The row is already gone, as it is when the database refuses the delete: zero rows, no error.
      await click(nailTrim);
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(db.table('pet_care_records')).toHaveLength(2);
    });

    it('CONTROL-C79292DA31C2 Remove pet asks first, then retires the pet, says so and closes the detail; a failed or refused removal is reported and leaves it open', async () => {
      seedHousehold();
      const detail = await openDetail(/Rex/);
      const remove = byName(dialogs(detail)[0], t('pets.removePet'), 'button');

      confirmAnswer = false;
      await click(remove);
      expect(confirmPrompts).toEqual([t('petsModule.removeThisPetItsCareRecords')]);
      expect(writesTo('pets')).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual(['Rex']);

      confirmAnswer = true;
      h.fault = failing('pets', 'update');
      await click(remove);
      expect(db.table('pets').find((row) => row.id === 'rex')).toMatchObject({ is_active: true });
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(dialogTitles(screen())).toEqual(['Rex']);

      h.fault = null;
      await click(remove);
      expect(db.table('pets').find((row) => row.id === 'rex')).toMatchObject({ is_active: false });
      expect(db.table('pets').find((row) => row.id === 'miso')).toMatchObject({ is_active: true });
      // Retired, not deleted: the care ledger is kept.
      expect(db.table('pet_care_records')).toHaveLength(3);
      expect(h.toasts).toEqual({ success: [t('petsModule.petRemoved')], error: [failed] });
      expect(dialogs(screen())).toHaveLength(0);

      // A pet the database no longer lets this member change: zero rows, no error.
      const other = await openDetail(/Miso/);
      db.table('pets').splice(0);
      await click(byName(dialogs(other)[0], t('pets.removePet'), 'button'));
      expect(h.toasts).toEqual({ success: [t('petsModule.petRemoved')], error: [failed, t('errors.thatChangeWasNotSaved')] });
      expect(dialogTitles(screen())).toEqual(['Miso']);
    });

    it('CONTROL-072E1E123281 Close dismisses the detail and changes nothing', async () => {
      seedHousehold();
      const detail = await openDetail(/Rex/);

      const after = await press(dialogs(detail)[0], t('pets.close'));

      expect(dialogs(after)).toHaveLength(0);
      expect(h.calls).toHaveLength(0);
      expect(has(after, 'Rex')).toBe(true);
    });
  });

  describe('the screen shows its own writes without a reload', () => {
    it('a pet just added is on the screen, with the pets that were already there', async () => {
      seedHousehold();
      await typeAndSubmit(await openAddPet(), t('pets.name'), 'name', 'Biscuit', { species: 'bird', breed: 'Cockatiel' });

      const after = screen();
      expect(h.toasts).toEqual({ success: [t('petsModule.petAdded')], error: [] });
      expect(text(byName(after, /Biscuit/, 'button'))).toContain('Bird · Cockatiel');
      expect(has(after, '3 pets')).toBe(true);
      expect(has(after, 'Rex')).toBe(true);
      expect(has(after, 'Miso')).toBe(true);
      // And the card opens the new pet's own, empty, detail.
      const [dialog] = dialogs(await press(after, /Biscuit/));
      expect(dialog.props['aria-label']).toBe('Biscuit');
      expect(has(dialog, t('pets.noCareRecordsYet'))).toBe(true);
    });

    it('a pet whose save the database refused is not put on the screen', async () => {
      const tree = await openAddPet();
      h.fault = failing('pets', 'insert');
      await typeAndSubmit(tree, t('pets.name'), 'name', 'Waffles');

      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(nodes(screen()).filter((node) => node.type === 'button' && /Waffles/.test(text(node)))).toHaveLength(0);
    });

    it('a care record just added shows in Upcoming care, on the pet\'s card and in its history', async () => {
      seedHousehold();
      const before = screen();
      expect(has(before, 'Miso: Flea drops')).toBe(false);

      await typeAndSubmit(await openAddCare(/Miso/), t('pets.title'), 'title', 'Flea drops', { kind: 'medication', next_due: '2026-10-20' });

      const after = screen();
      expect(h.toasts).toEqual({ success: [t('petsModule.careRecordAdded')], error: [] });
      expect(has(after, 'Miso: Flea drops')).toBe(true);
      expect(text(byName(after, /Miso/, 'button'))).toContain('Due Oct 20, 2026');
      const [dialog] = dialogs(await press(after, /Miso/));
      const shown = text(dialog);
      expect(shown).toContain('Flea drops');
      expect(shown).toContain(`${t('pets.next')} Oct 20, 2026`);
      // Newest first, above the visit that was already on file.
      expect(at(shown, 'Flea drops')).toBeLessThan(at(shown, 'Dental check'));
      expect(allByName(dialog, t('pets.deleteRecord'), 'button')).toHaveLength(2);
    });

    it('a deleted care record leaves the open detail, and the delete says so', async () => {
      seedHousehold();
      const detail = await openDetail(/Rex/);
      const [, nailTrim] = allByName(dialogs(detail)[0], t('pets.deleteRecord'), 'button');

      // Refused at the confirm, then by the database: the record stays listed and nothing claims success.
      h.confirmAnswer = false;
      await click(nailTrim);
      h.confirmAnswer = true;
      h.fault = failing('pet_care_records', 'delete');
      await click(nailTrim);
      expect(has(dialogs(screen())[0], 'Nail trim')).toBe(true);
      expect(h.toasts).toEqual({ success: [], error: [failed] });

      h.fault = null;
      await click(nailTrim);

      const [dialog] = dialogs(screen());
      expect(dialog.props['aria-label']).toBe('Rex');
      expect(has(dialog, 'Nail trim')).toBe(false);
      expect(has(dialog, 'Rabies shot')).toBe(true);
      expect(allByName(dialog, t('pets.deleteRecord'), 'button')).toHaveLength(1);
      expect(h.toasts).toEqual({ success: [t('petsModule.careRecordDeleted')], error: [failed] });
      expect(t('petsModule.careRecordDeleted')).toBe('Care record deleted');
    });

    it('a removed pet leaves the grid and takes its upcoming care off the screen; a refused removal leaves it there', async () => {
      seedHousehold();
      const before = screen();
      expect(has(before, 'Rex: Rabies shot')).toBe(true);
      expect(has(before, '2 pets')).toBe(true);
      const remove = byName(dialogs(await openDetail(/Rex/))[0], t('pets.removePet'), 'button');

      h.fault = failing('pets', 'update');
      await click(remove);
      expect(text(byName(screen(), /Labrador/, 'button'))).toContain('Rex');

      h.fault = null;
      await click(remove);

      const after = screen();
      expect(h.toasts.success).toEqual([t('petsModule.petRemoved')]);
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Rex')).toBe(false);
      expect(has(after, 'Rabies shot')).toBe(false);
      expect(has(after, '1 pet ')).toBe(true);
      expect(text(byName(after, /Miso/, 'button'))).toContain('Cat · Siamese');
    });
  });

  describe('what the detail and the remove confirmation say', () => {
    it('a pet weighing 0 shows "0 kg", not a stray 0, and a pet with no weight shows none', async () => {
      db.seed('pets', [
        { id: 'zero', name: 'Zero', species: 'fish', weight_kg: 0, created_at: '2026-03-01T00:00:00Z' },
        { id: 'none', name: 'Nobody', species: 'fish', created_at: '2026-03-02T00:00:00Z' },
      ]);

      const zero = text(dialogs(await openDetail(/Zero/))[0]);
      expect(zero).toContain('0 kg');
      expect(zero.replace('0 kg', '')).not.toMatch(/\d/);

      const none = text(dialogs(await openDetail(/Nobody/))[0]);
      expect(none).not.toContain('kg');
      expect(none).not.toMatch(/\d/);
    });

    it('the remove confirmation says the care records are kept, which is what happens, in every translated language', async () => {
      seedHousehold();
      const remove = byName(dialogs(await openDetail(/Rex/))[0], t('pets.removePet'), 'button');
      await click(remove);

      expect(confirmPrompts).toEqual(['Remove this pet? Its care records are kept, not deleted.']);
      expect(db.table('pets').find((row) => row.id === 'rex')).toMatchObject({ is_active: false });
      expect(db.table('pet_care_records').filter((row) => row.pet_id === 'rex')).toHaveLength(2);

      const translated = (['de-DE', 'en-US', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'] as const)
        .map((locale) => [locale, getRawMessages(locale) as Record<string, string>] as const);
      const prompts = translated.map(([, catalogue]) => catalogue['petsModule.removeThisPetItsCareRecords']);
      for (const prompt of prompts) expect(prompt).toMatch(/\?/);
      expect(new Set(prompts).size).toBe(7);
      // The sentence that promised the records were removed is gone from every catalogue.
      for (const [, catalogue] of translated) expect(catalogue).not.toHaveProperty(['petsModule.removeThisPetAndAll']);
    });
  });

  describe('the add-care dialog', () => {
    it('CONTROL-C4F87345C97A is titled for the pet and its own close dismisses it without saving', async () => {
      seedHousehold();
      const tree = await openAddCare(/Rex/);
      const [dialog] = dialogs(tree);
      expect(dialog.props['aria-label']).toBe('Add care · Rex');

      (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('pet_care_records')).toHaveLength(3);
    });

    it('CONTROL-E78E1908F7C1 CONTROL-F01487B24763 submitting the form files the record under that pet and this family, says so and closes; a failed save is reported and keeps the form open', async () => {
      seedHousehold();
      const tree = await openAddCare(/Miso/);
      await typeAndSubmit(tree, t('pets.title'), 'title', 'Annual checkup');

      expect(db.table('pet_care_records')).toHaveLength(4);
      expect(savedCare('Annual checkup')).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', pet_id: 'miso', kind: 'vet_visit', title: 'Annual checkup',
        record_date: '2026-10-10', next_due: null, dose: null, weight_kg: null, notes: null,
      });
      expect(h.toasts).toEqual({ success: [t('petsModule.careRecordAdded')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);

      h.toasts = { success: [], error: [] };
      const again = await openAddCare(/Rex/);
      h.fault = failing('pet_care_records', 'insert');
      await typeAndSubmit(again, t('pets.title'), 'title', 'Lost record');

      expect(savedCare('Lost record')).toBeUndefined();
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('pets.addCareTitle', { name: 'Rex' })]);
      expect(submitButton(after).props.disabled).toBe(false);
    });

    it('CONTROL-58EDF1EFCE36 the Type select offers every kind of care, starts on vet visit and saves the one picked', async () => {
      seedHousehold();
      const tree = await openAddCare(/Rex/);
      const select = field(tree, t('pets.type'));
      expect(select.type).toBe('select');
      expect(select.props.defaultValue).toBe('vet_visit');
      expect(optionValues(select)).toEqual(CARE_KINDS.map((k) => k.value));
      expect(optionValues(select)).toContain('medication');

      await typeAndSubmit(tree, t('pets.type'), 'kind', 'medication', { title: 'Heartworm pill' });
      expect(savedCare('Heartworm pill')).toMatchObject({ kind: 'medication' });
    });

    it('CONTROL-666E110A7AE6 the Date field starts on the family\'s today, saves the day picked, and falls back to the family\'s today when cleared', async () => {
      seedHousehold();
      // 10:30 at Greenwich on the 12th is already the 13th on Kiritimati, and the 12th in every zone the suite runs in.
      vi.setSystemTime(new Date('2026-10-12T10:30:00Z'));
      h.timeZone = 'Pacific/Kiritimati';
      h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'Pacific/Kiritimati' };
      const tree = await openAddCare(/Rex/);
      const control = field(tree, t('pets.date'));
      expect(control.props).toMatchObject({ name: 'record_date', type: 'date', defaultValue: '2026-10-13' });

      await typeAndSubmit(tree, t('pets.date'), 'record_date', '2026-07-04', { title: 'Summer bath' });
      expect(savedCare('Summer bath')).toMatchObject({ record_date: '2026-07-04' });

      await typeAndSubmit(await openAddCare(/Rex/), t('pets.date'), 'record_date', '', { title: 'Undated bath' });
      expect(savedCare('Undated bath')).toMatchObject({ record_date: '2026-10-13' });
    });

    it('CONTROL-C120125650A6 the Title field is required: a blank title is refused, a typed one is saved trimmed', async () => {
      seedHousehold();
      const tree = await openAddCare(/Rex/);
      const control = await typeAndSubmit(tree, t('pets.title'), 'title', '   ');
      expect(control.type).toBe('input');
      expect(db.table('pet_care_records')).toHaveLength(3);
      expect(writesTo('pet_care_records')).toHaveLength(0);
      expect(h.toasts.error).toEqual([t('petsModule.titleIsRequired')]);
      expect(dialogTitles(screen())).toEqual([t('pets.addCareTitle', { name: 'Rex' })]);

      await typeAndSubmit(screen(), t('pets.title'), 'title', '  Ear cleaning  ');
      expect(savedCare('Ear cleaning')).toMatchObject({ pet_id: 'rex' });
    });

    it('CONTROL-7174BC613627 the Next due field is a date and is saved as that calendar day', async () => {
      seedHousehold();
      const tree = await openAddCare(/Rex/);
      const control = await typeAndSubmit(tree, t('pets.nextDue'), 'next_due', '2027-03-15', { title: 'Bordetella' });
      expect(control.props.type).toBe('date');
      expect(savedCare('Bordetella')).toMatchObject({ next_due: '2027-03-15' });
    });

    it('CONTROL-6DE310AF7217 the Dose field is saved trimmed', async () => {
      seedHousehold();
      const tree = await openAddCare(/Rex/);
      await typeAndSubmit(tree, t('pets.doseAmount'), 'dose', ' 2 tablets ', { title: 'Dewormer' });
      expect(savedCare('Dewormer')).toMatchObject({ dose: '2 tablets' });
    });

    it('CONTROL-D61C9F7D9CA0 the Weight field is a non-negative number and is saved as a number', async () => {
      seedHousehold();
      const tree = await openAddCare(/Rex/);
      const control = await typeAndSubmit(tree, t('pets.weightKg'), 'weight_kg', '29.3', { title: 'Weigh-in' });
      expect(control.props).toMatchObject({ type: 'number', min: '0', step: '0.1' });
      expect(savedCare('Weigh-in')!.weight_kg).toBe(29.3);
    });

    it('CONTROL-741E8E2809BF the Notes box is saved trimmed', async () => {
      seedHousehold();
      const tree = await openAddCare(/Rex/);
      const control = await typeAndSubmit(tree, t('pets.notes'), 'notes', ' Mild swelling afterwards ', { title: 'Booster' });
      expect(control.type).toBe('textarea');
      expect(savedCare('Booster')).toMatchObject({ notes: 'Mild swelling afterwards' });
    });

    it('CONTROL-356B03B78015 Cancel closes the dialog and saves nothing', async () => {
      seedHousehold();
      const tree = await openAddCare(/Rex/);
      const cancel = byName(form(tree).props.children as ReactNode, t('pets.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(h.calls).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-FD43BEF85A00 the Save record button is the form\'s submit, and is disabled while the record is being saved', async () => {
      seedHousehold();
      const tree = await openAddCare(/Rex/);
      const button = submitButton(tree);
      expect(text(button).trim()).toBe(t('pets.saveRecord'));
      expect(button.props.disabled).toBe(false);

      const whileSaving: Node[] = [];
      h.fault = (table) => { if (table === 'pet_care_records') whileSaving.push(submitButton(screen())); return null; };
      await typeAndSubmit(tree, t('pets.title'), 'title', 'Slow record');

      expect(whileSaving).toHaveLength(1);
      expect(whileSaving[0].props).toMatchObject({ disabled: true, 'data-loading': true });
      expect(savedCare('Slow record')).toBeTruthy();
    });
  });
});
