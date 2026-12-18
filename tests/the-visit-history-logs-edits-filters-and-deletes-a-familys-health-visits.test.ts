// components/modules/health-visits-module.tsx — the visit history on
// /dashboard/medical ("Visit history", every kind) and /dashboard/dental
// (dental only, with the Type picker locked). A parent or adult logs a visit,
// edits it, deletes it and filters the list by member; anyone else reads their
// own. Every control on the screen and in its dialog is driven here the way a
// user would: click, type, pick, submit; and the outcome is read back from the
// database, the screen and the toasts.
//
// The REAL HealthVisitsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider
// and the UI primitives (plain host elements). The form's fields are
// controlled and carry no `name`, so each is found by the label the user reads
// and typed into through its own onChange.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { VISIT_KINDS, type VisitKind } from '@/lib/health/visits';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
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
// The shared ErrorState with its retry button, so the retry is reachable as
// the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { HealthVisitsModule } = await import('@/components/modules/health-visits-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let confirmAnswer: boolean;
let asked: string[];

const ADA = { id: 'member-ada', display_name: 'Ada', role: 'parent', user_id: 'user-ada', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-ben', display_name: 'Ben', role: 'teen', user_id: 'user-ben', is_active: true, color: null, birthday: null };
const CAL = { id: 'member-cal', display_name: 'Cal', role: 'child', user_id: 'user-cal', is_active: true, color: null, birthday: null };

function viewAs(self: typeof ADA) {
  h.app.members = [ADA, BEN, CAL];
  h.app.selfMember = self;
  h.app.userId = self.user_id;
  Object.assign(h.app, { role: self.role });
}

const visit = (row: { id: string; title: string } & Record<string, unknown>) => ({
  family_id: FAMILY, member_id: null, kind: 'medical', provider_name: null, location: null, visit_date: '2026-09-01',
  reason: null, outcome: null, follow_up_date: null, cost_cents: null, created_by: ADA.user_id, ...row,
});
const CHECKUP = visit({ id: 'v-checkup', title: 'Annual checkup', member_id: ADA.id, visit_date: '2026-09-20', provider_name: 'Dr. Okafor', location: 'Elm Street Clinic', reason: 'Yearly physical', outcome: 'All clear', cost_cents: 4250 });
const CLEANING = visit({ id: 'v-cleaning', title: 'Teeth cleaning', member_id: BEN.id, kind: 'dental', visit_date: '2026-08-11' });
const EYES = visit({ id: 'v-eyes', title: 'Eye test', member_id: CAL.id, kind: 'vision', visit_date: '2026-07-04', created_by: ADA.user_id });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 11:00Z is 10 October in UTC, Los Angeles and Tokyo alike, and already the
  // 11th in Pacific/Kiritimati, the zone the family-day cases use.
  vi.setSystemTime(new Date('2026-10-10T11:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'UTC' };
  viewAs(ADA);
  confirmAnswer = true;
  asked = [];
  vi.stubGlobal('confirm', (question: string) => { asked.push(question); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

type ModuleProps = { defaultKind?: VisitKind; title?: string; lockKind?: boolean };
const screen = (props: ModuleProps = {}) => render(h.hooks, createElement(HealthVisitsModule, props));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = () => h.calls.filter((call) => call.table === 'health_visits' && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));

/** The visit cards on screen, top to bottom. */
const cards = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li' && String(node.props.className).includes('rounded-2xl'));
const titles = (tree: ReactNode) => cards(tree).map((card) => text(nodes(card).find((node) => node.type === 'p')));
function card(tree: ReactNode, title: string): Node {
  const found = cards(tree).find((node) => has(node, title));
  if (!found) throw new Error(`no visit titled ${title} on screen`);
  return found;
}

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const fieldLabels = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'label').map((node) => (node.props.children as unknown[])[0]);
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const submitButton = (tree: ReactNode) => {
  const button = nodes(form(tree).props.children as ReactNode).find((node) => node.type === 'button' && node.props.type === 'submit');
  if (!button) throw new Error('the form has no submit button');
  return button;
};

const ADD = t('healthVisits.addVisit');
const TITLE = t('healthVisits.title');

/** Open the Add visit dialog and return the screen with it open. */
async function openAdd(props: ModuleProps = {}): Promise<ReactNode> {
  await click(byName(screen(props), ADD, 'button'));
  return screen(props);
}

/** Type into one field of the open form, as a keystroke re-renders it. */
function type(label: string, value: string, props: ModuleProps = {}): ReactNode {
  change(field(screen(props), label), value);
  const tree = screen(props);
  expect(field(tree, label).props.value).toBe(value);
  return tree;
}

/** Add a visit titled "Flu shot" with one more field filled in, and return the saved row. */
async function addWith(label: string, value: string) {
  await openAdd();
  type(TITLE, 'Flu shot');
  await submit(form(type(label, value)));
  expect(h.toasts.error).toEqual([]);
  expect(db.table('health_visits')).toHaveLength(1);
  return db.table('health_visits')[0];
}

describe('the visit history', () => {
  describe('the list', () => {
    it('shows each visit newest first with its kind, provider, member, reason, outcome, place and cost', () => {
      db.seed('health_visits', [CLEANING, CHECKUP, EYES]);

      const tree = screen({ title: 'Visit history' });

      expect(has(tree, 'Visit history')).toBe(true);
      expect(titles(tree)).toEqual(['Annual checkup', 'Teeth cleaning', 'Eye test']);
      const checkup = card(tree, 'Annual checkup');
      for (const shown of ['Medical', 'Dr. Okafor', 'Ada', 'Yearly physical', 'All clear', 'Elm Street Clinic', '42.50']) expect(has(checkup, shown), shown).toBe(true);
      expect(has(card(tree, 'Teeth cleaning'), 'Dental')).toBe(true);
    });

    it('a household with no visits is invited to add one', () => {
      const tree = screen();

      expect(cards(tree)).toHaveLength(0);
      expect(has(tree, t('healthVisits.noVisitsLogged'))).toBe(true);
      expect(has(tree, t('healthVisitsModule.addADoctorDentistOr'))).toBe(true);
    });

    it('a follow-up that is coming up is listed above the history, and one a year away is not', () => {
      db.seed('health_visits', [
        visit({ id: 'v-soon', title: 'Blood panel', follow_up_date: '2026-10-15' }),
        visit({ id: 'v-far', title: 'Knee scan', follow_up_date: '2027-10-15' }),
      ]);

      const tree = screen();

      expect(has(tree, t('healthVisits.upcomingFollowUps'))).toBe(true);
      const banner = nodes(tree).filter((node) => node.type === 'li' && !String(node.props.className).includes('rounded-2xl'));
      expect(banner.map((node) => text(nodes(node).find((inner) => inner.type === 'span')))).toEqual(['Blood panel']);
      expect(text(banner[0])).toMatch(/\b5d\b/);
    });

    it('on the dental page only dental visits are listed', () => {
      db.seed('health_visits', [CLEANING, CHECKUP, EYES]);

      expect(titles(screen({ defaultKind: 'dental', lockKind: true }))).toEqual(['Teeth cleaning']);
    });
  });

  describe('the member filter', () => {
    it('CONTROL-2E3E9E393AA9 the member filter narrows the list to one member and Everyone brings the rest back', () => {
      db.seed('health_visits', [CLEANING, CHECKUP, EYES]);
      const filter = byName(screen(), t('healthVisits.familyMember'), 'select');
      expect(filter.props.value).toBe('all');
      expect(optionValues(filter)).toEqual(['all', ADA.id, BEN.id, CAL.id]);
      expect(text(nodes(filter).find((node) => node.type === 'option'))).toBe(t('healthVisits.everyone'));

      change(filter, BEN.id);
      const narrowed = screen();
      expect(byName(narrowed, t('healthVisits.familyMember'), 'select').props.value).toBe(BEN.id);
      expect(titles(narrowed)).toEqual(['Teeth cleaning']);

      change(byName(narrowed, t('healthVisits.familyMember'), 'select'), CAL.id);
      expect(titles(screen())).toEqual(['Eye test']);

      change(byName(screen(), t('healthVisits.familyMember'), 'select'), 'all');
      expect(titles(screen())).toEqual(['Annual checkup', 'Teeth cleaning', 'Eye test']);
    });

    it('a teen is offered only themselves in the filter, sees only their own visits, and gets no add, edit or delete', () => {
      viewAs(BEN);
      db.seed('health_visits', [CLEANING, CHECKUP, EYES]);

      const tree = screen();

      expect(optionValues(byName(tree, t('healthVisits.familyMember'), 'select'))).toEqual(['all', BEN.id]);
      expect(titles(tree)).toEqual(['Teeth cleaning']);
      expect(has(tree, t('healthVisitsModule.onlyYourOwn'))).toBe(true);
      expect(allByName(tree, ADD, 'button')).toHaveLength(0);
      expect(allByName(tree, t('a11y.edit'))).toHaveLength(0);
      expect(allByName(tree, t('a11y.delete'))).toHaveLength(0);
    });
  });

  describe('a failed read', () => {
    it('CONTROL-B996B1C54A80 a failed read shows the error with a retry that re-reads the visits', async () => {
      db.seed('health_visits', [CHECKUP]);
      h.rows = { health_visits: [] };
      h.readErrors = { health_visits: 'network down' };

      const broken = screen();
      const alert = nodes(broken).find((node) => node.props.role === 'alert');
      expect(text(alert)).toContain(t('healthVisitsModule.couldNotLoadHealthVisits'));
      expect(cards(broken)).toHaveLength(0);
      expect(has(broken, t('healthVisits.noVisitsLogged'))).toBe(false);

      await click(byName(alert, 'Try again'));

      expect(h.refreshes).toEqual(['health_visits']);
      const recovered = screen();
      expect(nodes(recovered).filter((node) => node.props.role === 'alert')).toHaveLength(0);
      expect(titles(recovered)).toEqual(['Annual checkup']);
    });
  });

  describe('adding a visit', () => {
    it('CONTROL-BFE18889811A the Add visit button opens an empty form dated today in the family\'s zone', async () => {
      h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'Pacific/Kiritimati' };
      h.timeZone = 'Pacific/Kiritimati';
      expect(dialogs(screen())).toHaveLength(0);

      const tree = await openAdd();

      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addVisit')]);
      expect(field(tree, TITLE).props.value).toBe('');
      expect(field(tree, t('healthVisits.type')).props.value).toBe('medical');
      expect(field(tree, t('healthVisits.familyMember')).props.value).toBe('');
      // The family's 11 October, while every zone the suite runs in still reads the 10th.
      expect(field(tree, t('healthVisits.date')).props.value).toBe('2026-10-11');
      for (const label of ['followUpDate', 'provider', 'location', 'reasonVisitFor', 'outcomeNotes', 'cost']) {
        expect(field(tree, t(`healthVisits.${label}`)).props.value, label).toBe('');
      }
    });

    it('CONTROL-F657C9C0687E closing the dialog dismisses the form without writing, and reopening starts blank', async () => {
      await openAdd();
      const typed = type(TITLE, 'Half typed');

      (dialogs(typed)[0].props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(field(await openAdd(), TITLE).props.value).toBe('');
    });

    it('CONTROL-F6B901E56013 Cancel closes the dialog without saving what was typed', async () => {
      await openAdd();
      const typed = type(TITLE, 'Not for keeping');
      const cancel = byName(form(typed), t('healthVisits.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(db.table('health_visits')).toEqual([]);
    });

    it('CONTROL-7570C3E085B5 submitting the form saves the visit to this family under the signed-in user, says so and closes the dialog', async () => {
      await openAdd();
      const typed = type(TITLE, '  Flu shot  ');
      let prevented = 0;

      await (form(typed).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() { prevented += 1; } });
      await settle();

      expect(prevented).toBe(1);
      expect(db.table('health_visits')).toHaveLength(1);
      expect(db.table('health_visits')[0]).toMatchObject({
        family_id: FAMILY, created_by: ADA.user_id, title: 'Flu shot', kind: 'medical', visit_date: '2026-10-10',
        member_id: null, provider_name: null, location: null, reason: null, outcome: null, follow_up_date: null, cost_cents: null,
      });
      expect(h.toasts).toEqual({ success: [t('healthVisitsModule.visitAdded')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('a title of only spaces is not saved', async () => {
      await openAdd();

      await submit(form(type(TITLE, '   ')));

      expect(writes()).toHaveLength(0);
      expect(h.toasts.success).toEqual([]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addVisit')]);
    });

    it('a save the database refuses shows the error, keeps the dialog and what was typed, and frees the button', async () => {
      faultOn = (table, calls) => (table === 'health_visits' && calls.some((call) => call.method === 'insert') ? fail : null);
      await openAdd();

      await submit(form(type(TITLE, 'Flu shot')));

      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table('health_visits')).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.addVisit')]);
      expect(field(after, TITLE).props.value).toBe('Flu shot');
      expect(submitButton(after).props.disabled).toBe(false);
    });

    it('CONTROL-64E2B2C81C6F the submit button is the form\'s submit, shows it is saving, and a second submit while it saves adds nothing', async () => {
      await openAdd();
      const typed = type(TITLE, 'Flu shot');
      const button = submitButton(typed);
      expect(button.props.type).toBe('submit');
      expect(button.props.disabled).toBe(false);
      expect(text(button).trim()).not.toBe('');

      const first = (form(typed).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
      const during = screen();
      expect(submitButton(during).props.disabled).toBe(true);
      expect(submitButton(during).props['data-loading']).toBe(true);
      await (form(during).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
      await first;
      await settle();

      expect(db.table('health_visits')).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('healthVisitsModule.visitAdded')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-081C4FC7EB7D the Type picker offers every kind and the one picked is saved', async () => {
      const picker = field(await openAdd(), t('healthVisits.type'));
      expect(picker.type).toBe('select');
      expect(optionValues(picker)).toEqual(VISIT_KINDS.map((kind) => kind.id));

      expect(await addWith(t('healthVisits.type'), 'urgent_care')).toMatchObject({ title: 'Flu shot', kind: 'urgent_care' });
    });

    it('on the dental page the Type picker is not offered and the visit is saved as dental', async () => {
      const dental: ModuleProps = { defaultKind: 'dental', lockKind: true };
      const tree = await openAdd(dental);
      expect(fieldLabels(tree)).not.toContain(t('healthVisits.type'));
      expect(fieldLabels(tree)).toContain(t('healthVisits.familyMember'));
      change(field(tree, TITLE), 'Filling');

      await submit(form(screen(dental)));

      expect(db.table('health_visits')).toHaveLength(1);
      expect(db.table('health_visits')[0]).toMatchObject({ title: 'Filling', kind: 'dental' });
    });

    it('CONTROL-D7E562DB666B the Family member picker lists the household and saves the member picked', async () => {
      const picker = field(await openAdd(), t('healthVisits.familyMember'));
      expect(picker.type).toBe('select');
      expect(optionValues(picker)).toEqual(['', ADA.id, BEN.id, CAL.id]);

      expect(await addWith(t('healthVisits.familyMember'), CAL.id)).toMatchObject({ title: 'Flu shot', member_id: CAL.id });
    });

    it('CONTROL-C99FD5C8F10B the Title field is required and what is typed is the saved title', async () => {
      const input = field(await openAdd(), TITLE);
      expect(input.type).toBe('input');
      expect(input.props.required).toBe(true);
      expect(input.props.placeholder).toBe(t('healthVisits.eGAnnualCheckupCleaningFlu'));

      await submit(form(type(TITLE, 'Allergy panel')));

      expect(db.table('health_visits')).toHaveLength(1);
      expect(db.table('health_visits')[0]).toMatchObject({ title: 'Allergy panel' });
    });

    it('CONTROL-6BAA7374A89B the Date field is a date input and the day picked is the saved visit date', async () => {
      const input = field(await openAdd(), t('healthVisits.date'));
      expect(input.props.type).toBe('date');
      expect(input.props.value).toBe('2026-10-10');

      expect(await addWith(t('healthVisits.date'), '2026-03-14')).toMatchObject({ visit_date: '2026-03-14', follow_up_date: null });
    });

    it('CONTROL-F2360A8BDF0C the Follow-up date field is a date input and the day picked is the saved follow-up', async () => {
      expect(field(await openAdd(), t('healthVisits.followUpDate')).props.type).toBe('date');

      expect(await addWith(t('healthVisits.followUpDate'), '2026-11-02')).toMatchObject({ follow_up_date: '2026-11-02', visit_date: '2026-10-10' });
    });

    it('CONTROL-E8F493D32846 the Provider field saves the provider typed, trimmed', async () => {
      expect(field(await openAdd(), t('healthVisits.provider')).props.placeholder).toBe(t('healthVisits.drClinic'));

      expect(await addWith(t('healthVisits.provider'), ' Dr. Nakamura ')).toMatchObject({ provider_name: 'Dr. Nakamura', location: null });
    });

    it('CONTROL-2894C54F92E5 the Location field saves the place typed, trimmed', async () => {
      expect(field(await openAdd(), t('healthVisits.location')).type).toBe('input');

      expect(await addWith(t('healthVisits.location'), ' Harbor Pharmacy ')).toMatchObject({ location: 'Harbor Pharmacy', provider_name: null });
    });

    it('CONTROL-042006D29614 the Reason field saves the reason typed, trimmed', async () => {
      expect(field(await openAdd(), t('healthVisits.reasonVisitFor')).type).toBe('input');

      expect(await addWith(t('healthVisits.reasonVisitFor'), ' Seasonal jab ')).toMatchObject({ reason: 'Seasonal jab', outcome: null });
    });

    it('CONTROL-3E2C50D4BEE3 the Outcome / notes box saves the notes typed, trimmed', async () => {
      expect(field(await openAdd(), t('healthVisits.outcomeNotes')).type).toBe('textarea');

      expect(await addWith(t('healthVisits.outcomeNotes'), ' Sore arm for a day ')).toMatchObject({ outcome: 'Sore arm for a day', reason: null });
    });

    it('CONTROL-B1E7DE54945C the Cost field takes a non-negative amount to the cent and saves it in cents', async () => {
      const input = field(await openAdd(), t('healthVisits.cost'));
      expect(input.props).toMatchObject({ type: 'number', min: '0', step: '0.01', inputMode: 'decimal' });

      expect(await addWith(t('healthVisits.cost'), '19.99')).toMatchObject({ cost_cents: 1999 });
    });
  });

  describe('editing a visit', () => {
    it('CONTROL-0911064291D5 the edit button opens that visit\'s details, and saving writes the change to that visit only', async () => {
      db.seed('health_visits', [CLEANING, CHECKUP]);
      const list = screen();
      const pencil = byName(card(list, 'Annual checkup'), t('a11y.edit'), 'button');

      await click(pencil);

      const editing = screen();
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editVisit')]);
      const shown = Object.fromEntries(['type', 'familyMember', 'title', 'date', 'followUpDate', 'provider', 'location', 'reasonVisitFor', 'outcomeNotes', 'cost']
        .map((label) => [label, field(editing, t(`healthVisits.${label}`)).props.value]));
      expect(shown).toEqual({
        type: 'medical', familyMember: ADA.id, title: 'Annual checkup', date: '2026-09-20', followUpDate: '', provider: 'Dr. Okafor',
        location: 'Elm Street Clinic', reasonVisitFor: 'Yearly physical', outcomeNotes: 'All clear', cost: '42.5',
      });

      type(t('healthVisits.outcomeNotes'), 'Referred to a specialist');
      await submit(form(type(t('healthVisits.followUpDate'), '2026-12-01')));

      expect(db.table('health_visits')).toHaveLength(2);
      expect(db.table('health_visits').find((row) => row.id === 'v-checkup')).toMatchObject({ ...CHECKUP, outcome: 'Referred to a specialist', follow_up_date: '2026-12-01' });
      expect(db.table('health_visits').find((row) => row.id === 'v-cleaning')).toMatchObject(CLEANING);
      expect(h.toasts).toEqual({ success: [t('healthVisitsModule.visitUpdated')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('an edit the database does not apply is reported as not saved, and the dialog stays open', async () => {
      // On screen, and gone (or out of reach) in the database: the update matches no row.
      h.rows = { health_visits: [CHECKUP] };
      await click(byName(card(screen(), 'Annual checkup'), t('a11y.edit'), 'button'));

      await submit(form(type(TITLE, 'Renamed')));

      expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editVisit')]);
    });
  });

  describe('deleting a visit', () => {
    it('CONTROL-5E60B618DC16 the delete button asks first, leaves the visit on a decline and deletes only that visit on a yes', async () => {
      db.seed('health_visits', [CLEANING, CHECKUP]);
      const bin = () => byName(card(screen(), 'Annual checkup'), t('a11y.delete'), 'button');

      confirmAnswer = false;
      await click(bin());
      expect(asked).toEqual([t('healthVisitsModule.deleteThisVisitRecord')]);
      expect(writes()).toHaveLength(0);
      expect(db.table('health_visits')).toHaveLength(2);
      expect(h.toasts).toEqual({ success: [], error: [] });

      confirmAnswer = true;
      await click(bin());
      expect(asked).toHaveLength(2);
      expect(db.table('health_visits').map((row) => row.id)).toEqual(['v-cleaning']);
      expect(db.table('health_visits')[0]).toMatchObject(CLEANING);
      expect(h.toasts).toEqual({ success: [t('healthVisitsModule.visitDeleted')], error: [] });
    });

    it('a delete the database refuses shows the error and keeps the visit', async () => {
      db.seed('health_visits', [CHECKUP]);
      faultOn = (table, calls) => (table === 'health_visits' && calls.some((call) => call.method === 'delete') ? fail : null);

      await click(byName(card(screen(), 'Annual checkup'), t('a11y.delete'), 'button'));

      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table('health_visits').map((row) => row.id)).toEqual(['v-checkup']);
      expect(titles(screen())).toEqual(['Annual checkup']);
    });

    it('a delete that removes nothing is reported as not saved rather than as deleted', async () => {
      h.rows = { health_visits: [CHECKUP] };

      await click(byName(card(screen(), 'Annual checkup'), t('a11y.delete'), 'button'));

      expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
    });
  });

  // health_visits is not a realtime table (lib/realtime/published-tables.ts):
  // nothing re-reads the list unless the module does, so each write has to.
  describe('the screen after a write', () => {
    it('a visit just added is on the list, with what was typed, before the toast says so', async () => {
      db.seed('health_visits', [CLEANING]);
      await openAdd();
      type(TITLE, 'Flu shot');
      type(t('healthVisits.provider'), 'Dr. Nakamura');
      const toastsBefore: string[][] = [];
      const push = h.toasts.success.push.bind(h.toasts.success);
      h.toasts.success.push = (...messages: string[]) => { toastsBefore.push(titles(screen())); return push(...messages); };

      await submit(form(type(t('healthVisits.cost'), '19.99')));

      const after = screen();
      expect(titles(after)).toEqual(['Flu shot', 'Teeth cleaning']);
      for (const shown of ['Dr. Nakamura', '19.99']) expect(has(card(after, 'Flu shot'), shown), shown).toBe(true);
      expect(toastsBefore).toEqual([['Flu shot', 'Teeth cleaning']]);
    });

    it('an edited visit shows its new details on the list', async () => {
      db.seed('health_visits', [CLEANING, CHECKUP]);
      await click(byName(card(screen(), 'Annual checkup'), t('a11y.edit'), 'button'));
      type(TITLE, 'Annual physical');

      await submit(form(type(t('healthVisits.outcomeNotes'), 'Referred to a specialist')));

      const after = screen();
      expect(titles(after)).toEqual(['Annual physical', 'Teeth cleaning']);
      expect(has(card(after, 'Annual physical'), 'Referred to a specialist')).toBe(true);
      expect(has(after, 'All clear')).toBe(false);
    });

    it('a deleted visit leaves the list, and the others stay', async () => {
      db.seed('health_visits', [CLEANING, CHECKUP]);

      await click(byName(card(screen(), 'Annual checkup'), t('a11y.delete'), 'button'));

      expect(h.toasts.success).toEqual([t('healthVisitsModule.visitDeleted')]);
      expect(titles(screen())).toEqual(['Teeth cleaning']);
    });

    it('a follow-up 90 days out by the family\'s calendar is listed even where the device is a day behind', () => {
      // Kiritimati reads 11 October; UTC, Los Angeles and Tokyo all read the
      // 10th, from where 9 January is 91 days off and outside the window.
      h.app.family = { id: FAMILY, name: 'Fixture family', timezone: 'Pacific/Kiritimati' };
      h.timeZone = 'Pacific/Kiritimati';
      db.seed('health_visits', [visit({ id: 'v-edge', title: 'Brace check', follow_up_date: '2027-01-09' })]);

      const tree = screen();

      expect(has(tree, t('healthVisits.upcomingFollowUps'))).toBe(true);
      const banner = nodes(tree).filter((node) => node.type === 'li' && !String(node.props.className).includes('rounded-2xl'));
      expect(banner).toHaveLength(1);
      expect(text(banner[0])).toMatch(/Brace check.*\b90d\b/);
    });
  });
});
