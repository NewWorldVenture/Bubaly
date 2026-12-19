// The care log records check-ins, visits and well-being for a family member.
//
// Driven through the REAL CareModule (components/modules/care-module.tsx)
// against an in-memory database (tests/helpers/module-harness.tsx). What is
// mocked is only the boundary: the Supabase client, the realtime hook (whose
// list is the SCREEN and changes only when the component re-reads), the app
// context, the toast, the locale provider, the browser's `confirm`, and the UI
// primitives as plain host elements.
//
// The family's zone is New York, never the device's (the suite runs in UTC,
// Los Angeles and Tokyo), so a "When" reading is checked on the family clock.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);

const { CareModule } = await import('@/components/modules/care-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'grandparent', is_active: true, color: null, birthday: null };

let db: InMemorySupabase;
let confirmAnswer = true;
let confirmQuestions: string[] = [];

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  h.timeZone = 'America/New_York';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  (h.app as Record<string, unknown>).role = 'parent';
  confirmAnswer = true;
  confirmQuestions = [];
  vi.stubGlobal('confirm', (question: string) => { confirmQuestions.push(question); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db.seed('care_log', [
    {
      id: 'entry-ada', family_id: FAMILY, member_id: ADA.id, log_type: 'visit',
      occurred_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
      wellbeing: 4, note: 'Brought soup', logged_by: ADA.id, created_by: 'user-1',
    },
  ]);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(CareModule));
const rows = () => db.table('care_log');
const row = (id: string) => rows().find((r) => r.id === id);
const dialog = (tree: ReactNode = screen()) => nodes(tree).find((n) => n.props.role === 'dialog');

/** The control a <Field label=…> wraps, found by its visible label. */
function field(tree: ReactNode, label: string, type: 'select' | 'input' | 'textarea'): Node {
  const wrapper = nodes(form(tree)).find((n) => n.type === 'label' && text(n).startsWith(label));
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((n) => n.type === type);
  if (!control) throw new Error(`no ${type} under ${label}`);
  return control;
}

/** A recipient chip by the member's name (the chip shows an avatar and the name). */
function recipientChip(tree: ReactNode, name: string): Node {
  const chip = nodes(tree).find((n) => n.type === 'button' && text(n).endsWith(name) && text(n).length === name.length * 2);
  if (!chip) throw new Error(`no recipient chip for ${name}`);
  return chip;
}

const submitButton = (tree: ReactNode = screen()) => nodes(form(tree)).find((n) => n.type === 'button' && n.props.type === 'submit')!;

async function submitForm(tree: ReactNode = screen()) {
  await (form(tree).props.onSubmit as (event: unknown) => unknown)({ preventDefault() {}, currentTarget: {} });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** The header's "Log care" button (the empty state may carry another). */
function headerLogCare(tree: ReactNode): Node {
  const header = nodes(tree).find((n) => n.type === 'header')!;
  return byName(header, t('care.logCare'), 'button');
}

describe('the care log records check-ins, visits and well-being for a family member', () => {
  it('CONTROL-404044249A1B the header "Log care" button opens a new entry for the selected member', async () => {
    const tree = screen();
    expect(dialog(tree)).toBeUndefined();

    await click(headerLogCare(tree));

    const open = screen();
    expect(dialog(open)?.props['aria-label']).toBe(t('care.logCareFor', { name: 'Ada' }));
    expect(field(open, t('care.type'), 'select').props.value).toBe('check_in');
    // The "When" box is filled with now, on the family's clock.
    expect(field(open, t('care.when'), 'input').props.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(field(open, t('care.notes'), 'textarea').props.value).toBe('');
  });

  it('CONTROL-5D81438C7A36 a recipient chip switches whose care the log shows', async () => {
    db.seed('care_log', [{
      id: 'entry-ben', family_id: FAMILY, member_id: BEN.id, log_type: 'meal',
      occurred_at: new Date(Date.now() - 3600_000).toISOString(),
      wellbeing: null, note: 'Lunch together', logged_by: ADA.id, created_by: 'user-1',
    }]);
    const before = screen();
    expect(has(before, 'Brought soup')).toBe(true);
    expect(has(before, 'Lunch together')).toBe(false);

    await click(recipientChip(before, 'Ben'));

    const after = screen();
    expect(has(after, 'Lunch together')).toBe(true);
    expect(has(after, 'Brought soup')).toBe(false);
    // The new entry form is now for Ben.
    await click(headerLogCare(after));
    expect(dialog()?.props['aria-label']).toBe(t('care.logCareFor', { name: 'Ben' }));
  });

  it('CONTROL-7CED5432EE73 a quick-log button records that kind of care for the selected member now', async () => {
    const before = Date.now();
    await click(byName(screen(), t('careModule.logTypeCall'), 'button'));

    const logged = rows().filter((r) => r.log_type === 'call');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ family_id: FAMILY, member_id: ADA.id, logged_by: ADA.id, created_by: 'user-1' });
    expect(Date.parse(logged[0].occurred_at as string)).toBeGreaterThanOrEqual(before - 1000);
    expect(h.toasts.success).toEqual([t('careModule.typeLogged', { type: t('careModule.logTypeCall') })]);
    // The screen shows it: a second entry (with its own Edit) joins the timeline.
    expect(allByName(screen(), t('care.edit'), 'button')).toHaveLength(2);
  });

  it('CONTROL-7CED5432EE73 a quick-log the database refuses says so and records nothing', async () => {
    h.fault = (table, calls) => (table === 'care_log' && calls.includes('insert') ? { message: 'permission denied for table care_log', code: '42501' } : null);
    await click(byName(screen(), t('careModule.logTypeMedication'), 'button'));

    expect(rows().filter((r) => r.log_type === 'medication')).toHaveLength(0);
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);
  });

  it('CONTROL-111C7536044B the empty log\'s "Log care" button opens a new entry for that member', async () => {
    const tree = screen();
    await click(recipientChip(tree, 'Ben'));
    const empty = screen();
    expect(has(empty, t('careModule.noCareLoggedFor', { name: 'Ben' }))).toBe(true);
    const header = headerLogCare(empty);
    const inEmptyState = allByName(empty, t('care.logCare'), 'button').filter((b) => b !== header);
    expect(inEmptyState).toHaveLength(1);

    await click(inEmptyState[0]);

    expect(dialog()?.props['aria-label']).toBe(t('care.logCareFor', { name: 'Ben' }));
  });

  it('CONTROL-3D22034ABA27 the edit button opens the entry with its own values and saves the change', async () => {
    await click(byName(screen(), t('care.edit'), 'button'));

    const open = screen();
    expect(dialog(open)?.props['aria-label']).toBe(t('care.editCareEntry'));
    expect(field(open, t('care.type'), 'select').props.value).toBe('visit');
    expect(field(open, t('care.wellBeing15'), 'select').props.value).toBe('4');
    expect(field(open, t('care.notes'), 'textarea').props.value).toBe('Brought soup');

    change(field(open, t('care.notes'), 'textarea'), 'Brought soup and bread');
    await submitForm();

    expect(row('entry-ada')).toMatchObject({ note: 'Brought soup and bread', log_type: 'visit', wellbeing: 4 });
    expect(h.toasts.success).toEqual([t('careModule.entryUpdated')]);
    expect(dialog()).toBeUndefined();
    // The timeline shows the saved note, not the one it replaced.
    const after = screen();
    expect(has(after, 'Brought soup and bread')).toBe(true);
  });

  it('CONTROL-64940AFCCEA1 the delete button asks first, keeps the entry on a decline and deletes it on a yes', async () => {
    const del = byName(screen(), t('care.delete'), 'button');

    confirmAnswer = false;
    await click(del);
    expect(confirmQuestions).toEqual([t('careModule.deleteThisCareEntry')]);
    expect(row('entry-ada')).toBeDefined();
    expect(h.toasts.success).toEqual([]);

    confirmAnswer = true;
    await click(byName(screen(), t('care.delete'), 'button'));
    expect(row('entry-ada')).toBeUndefined();
    expect(h.toasts.success).toEqual([t('careModule.entryDeleted')]);
    // The deleted entry leaves the screen: the log is empty for Ada again.
    const after = screen();
    expect(has(after, 'Brought soup')).toBe(false);
    expect(has(after, t('careModule.noCareLoggedFor', { name: 'Ada' }))).toBe(true);
  });

  it('CONTROL-3A1DE723488B closing the entry dialog dismisses it without saving', async () => {
    await click(headerLogCare(screen()));
    const open = dialog();
    expect(open).toBeDefined();

    (open!.props.onClose as () => void)();

    expect(dialog()).toBeUndefined();
    expect(rows()).toHaveLength(1);
  });

  it('CONTROL-548FEBCE19B6 submitting the entry form saves a new entry for the selected member and closes', async () => {
    await click(headerLogCare(screen()));
    await submitForm();

    const added = rows().filter((r) => r.id !== 'entry-ada');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ family_id: FAMILY, member_id: ADA.id, log_type: 'check_in', wellbeing: null, note: null, logged_by: ADA.id, created_by: 'user-1' });
    expect(h.toasts.success).toEqual([t('careModule.careLogged')]);
    expect(dialog()).toBeUndefined();
    // The screen shows the new entry beside the old one.
    expect(allByName(screen(), t('care.edit'), 'button')).toHaveLength(2);
  });

  it('CONTROL-548FEBCE19B6 a save the database refuses shows the error and keeps the dialog open', async () => {
    h.fault = (table, calls) => (table === 'care_log' && calls.includes('insert') ? { message: 'permission denied for table care_log', code: '42501' } : null);
    await click(headerLogCare(screen()));
    change(field(screen(), t('care.notes'), 'textarea'), 'Will not land');
    await submitForm();

    expect(rows()).toHaveLength(1);
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.success).toEqual([]);
    expect(dialog()).toBeDefined();
    expect(field(screen(), t('care.notes'), 'textarea').props.value).toBe('Will not land');
  });

  it('CONTROL-2B543F08637F the Type select sets what kind of care is saved', async () => {
    await click(headerLogCare(screen()));
    const type = field(screen(), t('care.type'), 'select');
    const options = nodes(type.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => n.props.value);
    expect(options).toContain('appointment');

    change(type, 'appointment');
    expect(field(screen(), t('care.type'), 'select').props.value).toBe('appointment');
    await submitForm();

    expect(rows().filter((r) => r.log_type === 'appointment')).toHaveLength(1);
  });

  it('CONTROL-FD792E86C7BE the When box saves the reading on the family\'s clock', async () => {
    await click(headerLogCare(screen()));
    const when = field(screen(), t('care.when'), 'input');
    expect(when.props.type).toBe('datetime-local');

    change(when, '2026-10-13T15:00');
    await submitForm();

    // 15:00 in New York (EDT) is 19:00 UTC, whatever the device's zone.
    const added = rows().find((r) => r.id !== 'entry-ada')!;
    expect(new Date(added.occurred_at as string).toISOString()).toBe('2026-10-13T19:00:00.000Z');
  });

  it('CONTROL-62F36BEE4074 the Well-being select saves the rating as a number', async () => {
    await click(headerLogCare(screen()));
    const wellbeing = field(screen(), t('care.wellBeing15'), 'select');
    expect(wellbeing.props.value).toBe('');

    change(wellbeing, '2');
    await submitForm();

    expect(rows().find((r) => r.id !== 'entry-ada')!.wellbeing).toBe(2);
  });

  it('CONTROL-D4943DDD0ADF the Notes box saves the note, trimmed', async () => {
    await click(headerLogCare(screen()));
    change(field(screen(), t('care.notes'), 'textarea'), '  Took evening pills  ');
    await submitForm();

    expect(rows().find((r) => r.id !== 'entry-ada')!.note).toBe('Took evening pills');
  });

  it('CONTROL-9759D24B3BA2 Cancel closes the dialog and saves nothing', async () => {
    await click(headerLogCare(screen()));
    change(field(screen(), t('care.notes'), 'textarea'), 'Never mind');
    const cancel = byName(form(screen()), t('care.cancel'), 'button');
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialog()).toBeUndefined();
    expect(rows()).toHaveLength(1);
  });

  it('CONTROL-EE77C37AD9AD the submit button is the form\'s submit and is disabled while the entry saves', async () => {
    await click(headerLogCare(screen()));
    const button = submitButton();
    expect(button.props.type).toBe('submit');
    expect(button.props.disabled).toBe(false);
    expect(text(button)).toBe('Log care');

    const saving = (form(screen()).props.onSubmit as (event: unknown) => Promise<unknown>)({ preventDefault() {}, currentTarget: {} });
    expect(submitButton().props.disabled).toBe(true);
    await saving;

    expect(rows()).toHaveLength(2);
    expect(dialog()).toBeUndefined();

    await click(byName(screen(), t('care.edit'), 'button'));
    expect(text(submitButton())).toBe('Save changes');
  });
});
