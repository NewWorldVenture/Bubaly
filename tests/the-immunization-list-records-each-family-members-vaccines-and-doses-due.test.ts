// components/modules/immunizations-module.tsx — the immunization list on the
// medical page. A parent or adult records each family member's vaccines (which
// one, which dose, when, by whom, the lot, the next dose due), filters the list
// by member, edits and deletes a record; anyone else reads their own. Every
// control on the screen and in its dialog is driven here the way a user would:
// click, type, pick, submit; and the outcome is read back from the database,
// the screen and the toasts.
//
// The REAL ImmunizationsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider,
// the browser's own confirm() and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { COMMON_VACCINES } from '@/lib/health/immunizations';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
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
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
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

const { ImmunizationsModule } = await import('@/components/modules/immunizations-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
/** What the browser's confirm() was asked, and what it answers. */
let asked: string[];
let answer: boolean;

const ADA = { id: 'member-1', user_id: 'user-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', user_id: 'user-2', display_name: 'Ben', role: 'teen', is_active: true, color: null, birthday: null };

const BLANK = { family_id: FAMILY, created_by: 'user-1', member_id: null, dose_label: null, date_given: null, next_due_date: null, provider_name: null, lot_number: null, notes: null };
const ADA_FLU = { ...BLANK, id: 'shot-1', member_id: 'member-1', vaccine: 'Influenza (Flu)', dose_label: 'Annual', date_given: '2026-09-20', next_due_date: '2026-10-25', provider_name: 'Dr. Okafor', lot_number: 'FL-77', notes: 'Left arm' };
const BEN_TDAP = { ...BLANK, id: 'shot-2', member_id: 'member-2', vaccine: 'Tdap', dose_label: 'Booster', date_given: '2026-03-02', provider_name: 'City Clinic' };
const BEN_TYPHOID = { ...BLANK, id: 'shot-3', member_id: 'member-2', vaccine: 'Typhoid', date_given: '2025-06-01', next_due_date: '2026-10-01' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T16:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { immunizations: BLANK } });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent', userId: 'user-1' });
  asked = []; answer = true;
  vi.stubGlobal('confirm', (question: string) => { asked.push(question); return answer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(ImmunizationsModule, { title: 'Immunizations & vaccines' }));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
type Shot = Record<string, unknown>;
// Copies: the in-memory database updates the rows it is handed, and the fixtures are shared.
const seed = (...shots: Shot[]) => db.seed('immunizations', shots.map((shot) => ({ ...shot })));
const replace = (...shots: Shot[]) => db.replace('immunizations', shots.map((shot) => ({ ...shot })));
const rows = () => db.table('immunizations');
const row = (id: string) => rows().find((r) => r.id === id);
const writes = () => h.calls.filter((call) => call.table === 'immunizations' && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
/** The vaccine names of the records listed, top to bottom. */
const listed = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && String(node.props.className).includes('font-semibold') && String(node.props.className).includes('truncate'))
  .map((node) => text(node));
const card = (tree: ReactNode, vaccine: string): Node => {
  const found = nodes(tree).find((node) => node.type === 'li' && String(node.props.className).includes('rounded-2xl') && text(node).includes(vaccine));
  if (!found) throw new Error(`no record for ${vaccine}`);
  return found;
};

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const hasField = (tree: ReactNode, label: string) => nodes(tree).some((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
/** The member filter above the list (the form has a select of the same name). */
const memberFilter = (tree: ReactNode) => allByName(tree, t('immunizations.familyMember'), 'select')[0];

/** The Add dialog, open, on a vaccine that can be saved. */
async function addDialog(vaccine = 'Tdap'): Promise<ReactNode> {
  await click(byName(screen(), /Add$/, 'button'));
  change(field(screen(), t('immunizations.vaccine')), vaccine);
  return screen();
}
/** Type into (or pick from) the field under a label, and return the screen after it. */
function fill(tree: ReactNode, label: string, value: string): ReactNode {
  change(field(tree, label), value);
  return screen();
}

describe('the immunization list', () => {
  describe('the list', () => {
    it('CONTROL-FA8CFBEE1C5A the member filter narrows the list and the doses due to one family member', async () => {
      seed(ADA_FLU, BEN_TDAP, BEN_TYPHOID);
      const tree = screen();
      const filter = memberFilter(tree);
      expect(filter.props['aria-label']).toBe('Family member');
      expect(filter.props.value).toBe('all');
      expect(options(filter)).toEqual([['all', 'Everyone'], ['member-1', 'Ada'], ['member-2', 'Ben']]);
      // Newest dose first, everyone's.
      expect(listed(tree)).toEqual(['Influenza (Flu)· Annual', 'Tdap· Booster', 'Typhoid']);
      expect(text(card(tree, 'Influenza (Flu)'))).toContain(' · Ada · Dr. Okafor');
      expect(text(card(tree, 'Tdap'))).toContain(' · Ben · City Clinic');
      expect(text(card(tree, 'Influenza (Flu)'))).toContain('Lot FL-77 · Left arm');
      expect(text(card(tree, 'Influenza (Flu)'))).toContain('Due soon');
      expect(text(card(tree, 'Typhoid'))).toContain('Overdue');
      expect(has(tree, t('immunizations.dosesComingDue'))).toBe(true);
      expect(has(tree, 'Typhoid9d overdue · ')).toBe(true);
      expect(has(tree, 'Influenza (Flu)in 15d · ')).toBe(true);

      change(filter, 'member-1');
      const adas = screen();
      expect(memberFilter(adas).props.value).toBe('member-1');
      expect(listed(adas)).toEqual(['Influenza (Flu)· Annual']);
      expect(has(adas, 'Influenza (Flu)in 15d · ')).toBe(true);
      expect(has(adas, '9d overdue')).toBe(false);

      change(memberFilter(adas), 'member-2');
      const bens = screen();
      expect(listed(bens)).toEqual(['Tdap· Booster', 'Typhoid']);
      expect(has(bens, 'Typhoid9d overdue · ')).toBe(true);
      expect(has(bens, 'in 15d')).toBe(false);

      change(memberFilter(bens), 'all');
      expect(listed(screen())).toHaveLength(3);
    });

    it('CONTROL-FA8CFBEE1C5A a teen is offered only themselves in the filter, reads only their own records, and is told so', async () => {
      seed(ADA_FLU, BEN_TDAP, BEN_TYPHOID);
      h.app.selfMember = BEN;
      Object.assign(h.app, { role: 'teen', userId: 'user-2' });
      const tree = screen();
      expect(options(memberFilter(tree))).toEqual([['all', 'Everyone'], ['member-2', 'Ben']]);
      expect(listed(tree)).toEqual(['Tdap· Booster', 'Typhoid']);
      expect(has(tree, 'Left arm')).toBe(false);
      expect(has(tree, t('immunizationsModule.onlyYourOwn'))).toBe(true);
      // No write controls: the database refuses a non-manager write on this table.
      expect(allByName(tree, /Add$/, 'button')).toEqual([]);
      expect(allByName(tree, t('a11y.edit'), 'button')).toEqual([]);
      expect(allByName(tree, t('a11y.delete'), 'button')).toEqual([]);

      replace(ADA_FLU);
      h.rows = {};
      const none = screen();
      expect(listed(none)).toEqual([]);
      expect(has(none, t('immunizationsModule.noneOfYours'))).toBe(true);
      expect(has(none, t('immunizations.noImmunizationsRecorded'))).toBe(false);
    });

    it('CONTROL-97A2211921B3 the Add button opens an empty "Add immunization" dialog', async () => {
      const tree = screen();
      expect(has(tree, t('immunizations.noImmunizationsRecorded'))).toBe(true);
      expect(dialogTitles(tree)).toEqual([]);
      const add = byName(tree, /Add$/, 'button');

      await click(add);

      const open = screen();
      expect(dialogTitles(open)).toEqual(['Add immunization']);
      // An empty record: the vaccine is still to be named, nobody is chosen.
      expect(field(open, t('immunizations.vaccine')).props.value).toBe('Other');
      expect(field(open, t('immunizations.vaccineName')).props.value).toBe('');
      expect(field(open, t('immunizations.familyMember')).props.value).toBe('');
      expect(field(open, t('immunizations.dose')).props.value).toBe('');
      expect(field(open, t('immunizations.provider')).props.value).toBe('');
      expect(field(open, t('immunizations.dateGiven')).props.value).toBe('');
      expect(field(open, t('immunizations.nextDoseDue')).props.value).toBe('');
      expect(field(open, t('immunizations.lotNumber')).props.value).toBe('');
      expect(field(open, t('immunizations.notes')).props.value).toBe('');
      expect(writes()).toEqual([]);
    });

    it('CONTROL-78389D00FE84 a failed read shows the error with a retry that re-reads the records', async () => {
      seed(ADA_FLU);
      h.readErrors = { immunizations: 'network down' };
      const broken = screen();
      expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('immunizationsModule.couldNotLoadImmunizationRecords'));
      expect(listed(broken)).toEqual([]);

      await click(byName(broken, 'Try again', 'button'));

      expect(h.refreshes).toEqual(['immunizations']);
      const healed = screen();
      expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
      expect(listed(healed)).toEqual(['Influenza (Flu)· Annual']);
    });

    it('CONTROL-637991115969 the pencil on a record opens "Edit immunization" filled with that record', async () => {
      seed(ADA_FLU, BEN_TYPHOID);
      const tree = screen();
      const pencils = allByName(tree, 'Edit', 'button');
      expect(pencils).toHaveLength(2);

      // The pencil inside the flu record's own card.
      await click(byName(card(tree, 'Influenza (Flu)'), 'Edit', 'button'));
      const flu = screen();
      expect(dialogTitles(flu)).toEqual(['Edit immunization']);
      expect(field(flu, t('immunizations.vaccine')).props.value).toBe('Influenza (Flu)');
      expect(hasField(flu, t('immunizations.vaccineName'))).toBe(false);
      expect(field(flu, t('immunizations.familyMember')).props.value).toBe('member-1');
      expect(field(flu, t('immunizations.dose')).props.value).toBe('Annual');
      expect(field(flu, t('immunizations.provider')).props.value).toBe('Dr. Okafor');
      expect(field(flu, t('immunizations.dateGiven')).props.value).toBe('2026-09-20');
      expect(field(flu, t('immunizations.nextDoseDue')).props.value).toBe('2026-10-25');
      expect(field(flu, t('immunizations.lotNumber')).props.value).toBe('FL-77');
      expect(field(flu, t('immunizations.notes')).props.value).toBe('Left arm');
      expect(byName(form(flu), 'Save', 'button').props.type).toBe('submit');

      // The other record's pencil opens the other record: a vaccine off the common list, by name.
      await click(byName(card(flu, 'Typhoid'), 'Edit', 'button'));
      const typhoid = screen();
      expect(field(typhoid, t('immunizations.vaccine')).props.value).toBe('Other');
      expect(field(typhoid, t('immunizations.vaccineName')).props.value).toBe('Typhoid');
      expect(field(typhoid, t('immunizations.familyMember')).props.value).toBe('member-2');
      expect(field(typhoid, t('immunizations.dose')).props.value).toBe('');
      expect(field(typhoid, t('immunizations.nextDoseDue')).props.value).toBe('2026-10-01');
      expect(writes()).toEqual([]);
    });

    it('CONTROL-D6C2CB8C985E the bin on a record asks first, deletes only that record, and reports a refused or failed delete', async () => {
      seed(ADA_FLU, BEN_TDAP, { ...BEN_TYPHOID, id: 'shot-9', family_id: 'another-family' });
      const tree = screen();
      const bin = byName(card(tree, 'Influenza (Flu)'), 'Delete', 'button');

      // Declined: nothing is asked of the database.
      answer = false;
      await click(bin);
      expect(asked).toEqual([t('immunizationsModule.deleteThisImmunizationRecord')]);
      expect(writes()).toEqual([]);
      expect(rows()).toHaveLength(3);

      // A delete the database fails is reported, and the record is kept.
      answer = true;
      faultOn = (table, calls) => (table === 'immunizations' && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(bin);
      expect(h.toasts.error).toEqual([failed]);
      expect(row('shot-1')).toBeTruthy();
      faultOn = null;

      // Accepted: that record goes, by id and within this family.
      await click(bin);
      expect(asked).toHaveLength(3);
      expect(row('shot-1')).toBeUndefined();
      expect(rows().map((r) => r.id)).toEqual(['shot-2', 'shot-9']);
      expect(h.toasts.success).toEqual([t('immunizationsModule.deleted')]);
      expect(writes().at(-1)!.calls).toEqual(['delete', 'eq', 'eq', 'select']);

      // A delete that matched no row (RLS filtered it, or it is already gone) is not "Deleted".
      await click(bin);
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toHaveLength(1);
    });
  });

  describe('the dialog', () => {
    it('CONTROL-AEBC546B201C the dialog is titled for adding or editing, and its own close dismisses it without saving', async () => {
      seed(ADA_FLU);
      await click(byName(screen(), /Add$/, 'button'));
      const adding = fill(screen(), t('immunizations.vaccineName'), 'Rabies');
      expect(dialogTitles(adding)).toEqual(['Add immunization']);
      (dialogs(adding)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toEqual([]);
      expect(rows()).toHaveLength(1);

      await click(byName(screen(), 'Edit', 'button'));
      const editing = screen();
      expect(dialogTitles(editing)).toEqual(['Edit immunization']);
      fill(editing, t('immunizations.notes'), 'Changed my mind');
      (dialogs(screen())[0].props.onClose as () => void)();
      expect(dialogs(screen())).toEqual([]);
      expect(row('shot-1')).toMatchObject({ notes: 'Left arm' });
      expect(writes()).toEqual([]);

      // A draft is not kept: reopening Add starts empty again.
      await click(byName(screen(), /Add$/, 'button'));
      expect(field(screen(), t('immunizations.vaccineName')).props.value).toBe('');
    });

    it('CONTROL-E1887E20BE75 submitting the form adds a record for this family, or updates the one being edited, and keeps the dialog open when the write fails', async () => {
      // Add: every field typed, trimmed on the way in.
      let tree: ReactNode = await addDialog('Hepatitis A');
      tree = fill(tree, t('immunizations.familyMember'), 'member-2');
      tree = fill(tree, t('immunizations.dose'), '  Dose 2 ');
      tree = fill(tree, t('immunizations.provider'), ' Travel Clinic ');
      tree = fill(tree, t('immunizations.dateGiven'), '2026-10-05');
      tree = fill(tree, t('immunizations.nextDoseDue'), '2027-04-05');
      tree = fill(tree, t('immunizations.lotNumber'), ' HA-123 ');
      tree = fill(tree, t('immunizations.notes'), ' No reaction ');

      // A failed insert is reported; the dialog and what was typed stay.
      faultOn = (table, calls) => (table === 'immunizations' && calls.some((c) => c.method === 'insert') ? fail : null);
      await submit(form(tree));
      expect(h.toasts.error).toEqual([failed]);
      expect(rows()).toEqual([]);
      expect(dialogTitles(screen())).toEqual(['Add immunization']);
      expect(field(screen(), t('immunizations.lotNumber')).props.value).toBe(' HA-123 ');
      expect(byName(form(screen()), 'Add', 'button').props.disabled).toBe(false);
      faultOn = null;

      await submit(form(screen()));
      expect(rows()).toHaveLength(1);
      expect(rows()[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', member_id: 'member-2', vaccine: 'Hepatitis A', dose_label: 'Dose 2',
        provider_name: 'Travel Clinic', date_given: '2026-10-05', next_due_date: '2027-04-05', lot_number: 'HA-123', notes: 'No reaction',
      });
      expect(h.toasts.success).toEqual([t('immunizationsModule.immunizationAdded')]);
      expect(dialogs(screen())).toEqual([]);

      // Edit: the same row is updated, by id and within this family; nothing is inserted.
      replace(ADA_FLU, { ...ADA_FLU, id: 'shot-8', family_id: 'another-family' });
      h.rows = {};
      await click(byName(screen(), 'Edit', 'button'));
      fill(screen(), t('immunizations.dose'), '');
      fill(screen(), t('immunizations.notes'), 'Right arm');
      await submit(form(screen()));
      expect(row('shot-1')).toMatchObject({ vaccine: 'Influenza (Flu)', dose_label: null, notes: 'Right arm', member_id: 'member-1', lot_number: 'FL-77' });
      expect(row('shot-8')).toMatchObject({ dose_label: 'Annual', notes: 'Left arm' });
      expect(rows()).toHaveLength(2);
      expect(writes().at(-1)!.calls).toEqual(['update', 'eq', 'eq', 'select']);
      expect(h.toasts.success).toEqual([t('immunizationsModule.immunizationAdded'), t('immunizationsModule.recordUpdated')]);
      expect(dialogs(screen())).toEqual([]);

      // An edit that matched no row (RLS filtered it, or the row is gone) is not "Record updated".
      await click(byName(screen(), 'Edit', 'button'));
      fill(screen(), t('immunizations.notes'), 'Never lands');
      replace();
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toHaveLength(2);
      expect(dialogTitles(screen())).toEqual(['Edit immunization']);
    });

    it('CONTROL-E1887E20BE75 a second submit while the first is still saving does not add the record twice', async () => {
      const tree = await addDialog('MMR');
      let second: Promise<void> | null = null;
      faultOn = (table, calls) => {
        // The Enter key again, while the insert is in flight.
        if (table === 'immunizations' && calls.some((c) => c.method === 'insert') && !second) second = submit(form(screen()));
        return null;
      };
      await submit(form(tree));
      expect(second).not.toBeNull();
      await second;
      expect(rows()).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('immunizationsModule.immunizationAdded')]);
    });

    it('CONTROL-3060A6208D4F the vaccine picker saves a listed vaccine, and "Other" asks for the name instead', async () => {
      await click(byName(screen(), /Add$/, 'button'));
      const open = screen();
      const picker = field(open, t('immunizations.vaccine'));
      expect(picker.type).toBe('select');
      expect(options(picker)).toEqual(COMMON_VACCINES.map((v) => [v, v]));
      expect(hasField(open, t('immunizations.vaccineName'))).toBe(true);

      const picked = fill(open, t('immunizations.vaccine'), 'Shingles (Zoster)');
      expect(field(picked, t('immunizations.vaccine')).props.value).toBe('Shingles (Zoster)');
      expect(hasField(picked, t('immunizations.vaccineName'))).toBe(false);

      // Back to "Other": the listed name is dropped and the name field returns, empty.
      const other = fill(picked, t('immunizations.vaccine'), 'Other');
      expect(field(other, t('immunizations.vaccine')).props.value).toBe('Other');
      expect(field(other, t('immunizations.vaccineName')).props.value).toBe('');

      const again = fill(other, t('immunizations.vaccine'), 'HPV');
      await submit(form(again));
      expect(rows()).toHaveLength(1);
      expect(rows()[0]).toMatchObject({ vaccine: 'HPV', member_id: null });
    });

    it('CONTROL-D112904E4CF9 the family member picker files the record under the member chosen, or nobody', async () => {
      const tree = await addDialog();
      const picker = field(tree, t('immunizations.familyMember'));
      expect(picker.type).toBe('select');
      expect(options(picker)).toEqual([['', '— Select —'], ['member-1', 'Ada'], ['member-2', 'Ben']]);

      const picked = fill(tree, t('immunizations.familyMember'), 'member-2');
      expect(field(picked, t('immunizations.familyMember')).props.value).toBe('member-2');
      await submit(form(picked));
      expect(rows()[0]).toMatchObject({ vaccine: 'Tdap', member_id: 'member-2' });

      // Cleared on an edit, the record belongs to nobody.
      h.rows = {};
      await click(byName(screen(), 'Edit', 'button'));
      const cleared = fill(screen(), t('immunizations.familyMember'), '');
      expect(field(cleared, t('immunizations.familyMember')).props.value).toBe('');
      await submit(form(cleared));
      expect(rows()[0]).toMatchObject({ vaccine: 'Tdap', member_id: null });
    });

    it('CONTROL-5FE1E271DF75 the vaccine name field names a vaccine that is not on the list', async () => {
      await click(byName(screen(), /Add$/, 'button'));
      const name = field(screen(), t('immunizations.vaccineName'));
      expect(name.type).toBe('input');
      expect(name.props).toMatchObject({ required: true, placeholder: 'e.g. Typhoid', value: '' });

      const typed = fill(screen(), t('immunizations.vaccineName'), '  Yellow fever ');
      expect(field(typed, t('immunizations.vaccineName')).props.value).toBe('  Yellow fever ');
      // Still "Other" in the picker: the name is the user's own.
      expect(field(typed, t('immunizations.vaccine')).props.value).toBe('Other');
      await submit(form(typed));
      expect(rows()).toHaveLength(1);
      expect(rows()[0]).toMatchObject({ vaccine: 'Yellow fever' });
      expect(dialogs(screen())).toEqual([]);
    });

    it('CONTROL-D7B6B3D8B8CF the dose field saves which dose this was', async () => {
      const tree = await addDialog();
      const dose = field(tree, t('immunizations.dose'));
      expect(dose.type).toBe('input');
      expect(dose.props).toMatchObject({ placeholder: 'Dose 1 / Booster', value: '' });
      const typed = fill(tree, t('immunizations.dose'), 'Dose 3 of 5');
      expect(field(typed, t('immunizations.dose')).props.value).toBe('Dose 3 of 5');
      await submit(form(typed));
      expect(rows()[0]).toMatchObject({ dose_label: 'Dose 3 of 5', provider_name: null, lot_number: null, notes: null });
    });

    it('CONTROL-FFC692CC3E08 the provider field saves who gave the dose', async () => {
      const tree = await addDialog();
      expect(field(tree, t('immunizations.provider')).type).toBe('input');
      const typed = fill(tree, t('immunizations.provider'), 'Northside Pharmacy');
      expect(field(typed, t('immunizations.provider')).props.value).toBe('Northside Pharmacy');
      await submit(form(typed));
      expect(rows()[0]).toMatchObject({ provider_name: 'Northside Pharmacy', dose_label: null, lot_number: null, notes: null });
    });

    it('CONTROL-2AD055BCF9F6 the date given field saves the day of the dose', async () => {
      const tree = await addDialog();
      const given = field(tree, t('immunizations.dateGiven'));
      expect(given.props).toMatchObject({ type: 'date', value: '' });
      const typed = fill(tree, t('immunizations.dateGiven'), '2026-08-14');
      expect(field(typed, t('immunizations.dateGiven')).props.value).toBe('2026-08-14');
      await submit(form(typed));
      expect(rows()[0]).toMatchObject({ date_given: '2026-08-14', next_due_date: null });
    });

    it('CONTROL-82A6D3153A53 the next dose due field saves when the next dose is due', async () => {
      const tree = await addDialog();
      const next = field(tree, t('immunizations.nextDoseDue'));
      expect(next.props).toMatchObject({ type: 'date', value: '' });
      const typed = fill(tree, t('immunizations.nextDoseDue'), '2027-02-28');
      expect(field(typed, t('immunizations.nextDoseDue')).props.value).toBe('2027-02-28');
      await submit(form(typed));
      expect(rows()[0]).toMatchObject({ next_due_date: '2027-02-28', date_given: null });
    });

    it('CONTROL-29677CC1E381 the lot number field saves the lot', async () => {
      const tree = await addDialog();
      expect(field(tree, t('immunizations.lotNumber')).type).toBe('input');
      const typed = fill(tree, t('immunizations.lotNumber'), 'LOT-48213B');
      expect(field(typed, t('immunizations.lotNumber')).props.value).toBe('LOT-48213B');
      await submit(form(typed));
      expect(rows()[0]).toMatchObject({ lot_number: 'LOT-48213B', dose_label: null, provider_name: null, notes: null });
    });

    it('CONTROL-6C2073DA9C03 the notes box saves a note with the record', async () => {
      const tree = await addDialog();
      const notes = field(tree, t('immunizations.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.rows).toBe(2);
      const typed = fill(tree, t('immunizations.notes'), 'Mild fever the next day');
      expect(field(typed, t('immunizations.notes')).props.value).toBe('Mild fever the next day');
      await submit(form(typed));
      expect(rows()[0]).toMatchObject({ notes: 'Mild fever the next day', dose_label: null, provider_name: null, lot_number: null });
    });

    it('CONTROL-A11A0040B84B Cancel closes the dialog without saving what was typed', async () => {
      seed(ADA_FLU);
      await click(byName(screen(), 'Edit', 'button'));
      const typed = fill(screen(), t('immunizations.lotNumber'), 'WRONG-LOT');
      const cancel = byName(form(typed), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toEqual([]);
      expect(row('shot-1')).toMatchObject({ lot_number: 'FL-77' });
      expect(writes()).toEqual([]);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-69D4A4FFFFF3 the submit button reads Add or Save, and is busy while the record is being saved', async () => {
      seed(ADA_FLU);
      const adding = await addDialog('RSV');
      const add = byName(form(adding), 'Add', 'button');
      expect(add.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });
      expect(allByName(form(adding), 'Save', 'button')).toEqual([]);

      let during: ReactNode = null;
      faultOn = (table, calls) => {
        if (table === 'immunizations' && calls.some((c) => c.method === 'insert')) during = screen();
        return null;
      };
      await submit(form(adding));
      expect(byName(form(during), 'Add', 'button').props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      expect(rows().map((r) => r.vaccine)).toEqual(['Influenza (Flu)', 'RSV']);
      faultOn = null;

      // Editing, the same button says Save, and is free again after a failed save.
      await click(byName(screen(), 'Edit', 'button'));
      const editing = screen();
      const save = byName(form(editing), 'Save', 'button');
      expect(save.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });
      expect(allByName(form(editing), 'Add', 'button')).toEqual([]);
      faultOn = (table, calls) => {
        if (table === 'immunizations' && calls.some((c) => c.method === 'update')) { during = screen(); return fail; }
        return null;
      };
      await submit(form(editing));
      expect(byName(form(during), 'Save', 'button').props).toMatchObject({ disabled: true, 'data-loading': true });
      expect(byName(form(screen()), 'Save', 'button').props).toMatchObject({ disabled: false, 'data-loading': false });
      expect(h.toasts.error).toEqual([failed]);
    });
  });

  describe('what the screen shows', () => {
    it('a record just added is in the list without a reload', async () => {
      seed(ADA_FLU);
      expect(listed(screen())).toEqual(['Influenza (Flu)· Annual']);
      let tree: ReactNode = await addDialog('MMR');
      tree = fill(tree, t('immunizations.familyMember'), 'member-2');
      tree = fill(tree, t('immunizations.dose'), 'Dose 2');
      tree = fill(tree, t('immunizations.dateGiven'), '2026-10-09');
      await submit(form(tree));

      const after = screen();
      expect(dialogs(after)).toEqual([]);
      // immunizations is not published to realtime: only a re-read can show it.
      expect(listed(after)).toEqual(['MMR· Dose 2', 'Influenza (Flu)· Annual']);
      expect(text(card(after, 'MMR'))).toContain(' · Ben');
    });

    it('an edited record shows what was saved without a reload', async () => {
      seed(ADA_FLU);
      await click(byName(screen(), 'Edit', 'button'));
      fill(screen(), t('immunizations.notes'), 'Right arm');
      fill(screen(), t('immunizations.provider'), 'Northside Pharmacy');
      await submit(form(screen()));

      const after = screen();
      expect(text(card(after, 'Influenza (Flu)'))).toContain(' · Ada · Northside Pharmacy');
      expect(text(card(after, 'Influenza (Flu)'))).toContain('Lot FL-77 · Right arm');
      expect(has(after, 'Left arm')).toBe(false);
    });

    it('a deleted record leaves the list without a reload, and one whose delete failed stays', async () => {
      seed(ADA_FLU, BEN_TDAP);
      faultOn = (table, calls) => (table === 'immunizations' && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(byName(card(screen(), 'Tdap'), 'Delete', 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(listed(screen())).toEqual(['Influenza (Flu)· Annual', 'Tdap· Booster']);
      faultOn = null;

      await click(byName(card(screen(), 'Tdap'), 'Delete', 'button'));
      expect(h.toasts.success).toEqual([t('immunizationsModule.deleted')]);
      expect(listed(screen())).toEqual(['Influenza (Flu)· Annual']);
      expect(allByName(screen(), 'Delete', 'button')).toHaveLength(1);
    });

    it('a vaccination date says which year', async () => {
      seed(ADA_FLU, BEN_TYPHOID);
      const tree = screen();
      expect(text(card(tree, 'Influenza (Flu)'))).toContain('Given Sep 20, 2026 · Next Oct 25, 2026 · Ada · Dr. Okafor');
      expect(text(card(tree, 'Typhoid'))).toContain('Given Jun 1, 2025 · Next Oct 1, 2026 · Ben');
      // The doses due too: a dose due next January is not this January.
      expect(has(tree, 'Typhoid9d overdue · Oct 1, 2026')).toBe(true);
      expect(has(tree, 'Influenza (Flu)in 15d · Oct 25, 2026')).toBe(true);
    });

    it('the doses coming due are the ones within 90 days of the family\'s day, whatever day the device is on', async () => {
      const in90 = { ...BLANK, id: 'shot-90', vaccine: 'Hepatitis B', next_due_date: '2027-01-08' };
      const in91 = { ...BLANK, id: 'shot-91', vaccine: 'Polio (IPV)', next_due_date: '2027-01-09' };
      const banner = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li' && !String(node.props.className).includes('rounded-2xl')).map((node) => text(node));
      seed(in90, in91);

      // 16:00 UTC on the 10th: already the 11th on a device in Tokyo.
      expect(banner(screen())).toEqual(['Hepatitis Bin 90d · Jan 8, 2027']);

      // 03:00 UTC on the 10th: still the 9th on a device in Los Angeles.
      vi.setSystemTime(new Date('2026-10-10T03:00:00Z'));
      resetHookSlots(h.hooks);
      expect(banner(screen())).toEqual(['Hepatitis Bin 90d · Jan 8, 2027']);
    });

    it('a vaccine name of only spaces is refused with a message, not dropped in silence', async () => {
      await click(byName(screen(), /Add$/, 'button'));
      const typed = fill(screen(), t('immunizations.vaccineName'), '   ');
      await submit(form(typed));

      expect(h.toasts.error).toEqual([t('medicationsModule.nameIsRequired')]);
      expect(h.toasts.success).toEqual([]);
      expect(writes()).toEqual([]);
      expect(dialogTitles(screen())).toEqual(['Add immunization']);
      expect(byName(form(screen()), 'Add', 'button').props.disabled).toBe(false);
    });
  });
});
