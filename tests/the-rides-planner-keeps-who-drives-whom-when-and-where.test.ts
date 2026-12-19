// components/modules/rides-module.tsx — Rides & Carpool. A family keeps its
// pickups and drop-offs (rides), grouped by day, with who drives and who rides;
// a parent or adult adds, edits, marks completed and deletes them. Every
// control on the screen and in its dialog is driven here the way a user would:
// click, type, pick, submit; and the outcome is read back from the database,
// the screen and the toasts.
//
// The REAL RidesModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, app context, toast, confirm, the locale provider and the
// UI primitives (plain host elements; the avatar, a decoration, renders
// nothing so a name is read once).
//
// `rides` is not in the realtime publication (lib/realtime/published-tables.ts),
// so the harness's rule is production's: the list on screen changes only when
// the module re-reads it.
//
// The dialog's fields are controlled and carry no `name`: each is found by the
// label the user reads, typed into through its own onChange, and read back from
// the row the form then writes.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { isRealtimePublished } from '@/lib/realtime/published-tables';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title?: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness's confirm, keeping what was asked so the question can be read.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title?: string; body?: string }) => { asked.push(question); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', () => ({ Avatar: () => null }));
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);

const { RidesModule } = await import('@/components/modules/rides-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

let db: ReturnType<typeof createInMemorySupabase>;

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };
const CAL = { id: 'member-3', display_name: 'Cal', role: 'child', is_active: true, color: null, birthday: null };

// Today is 2026-10-10 for the family (UTC), whatever zone the machine is in.
const PAST = { id: 'ride-past', title: 'Dentist run', ride_date: '2026-10-01', pickup_time: '09:00:00', dropoff_time: '09:30:00', driver_id: 'member-1' };
const SOCCER = {
  id: 'ride-soccer', title: 'Soccer practice', ride_date: '2026-10-10', pickup_time: '16:00:00', dropoff_time: '17:05:00',
  pickup_location: 'School gate', dropoff_location: 'North field', driver_id: 'member-1', rider_ids: ['member-2', 'member-3'],
  status: 'confirmed', notes: 'Bring shin pads',
};
const PIANO = { id: 'ride-piano', title: 'Piano lesson', ride_date: '2026-10-12', status: 'planned' };
const AIRPORT = { id: 'ride-airport', title: 'Airport run', ride_date: '2026-10-11', pickup_time: '06:00:00', dropoff_time: '07:00:00', driver_id: 'member-1', status: 'completed' };
const SWIM = { id: 'ride-swim', title: 'Swim meet', ride_date: '2026-10-13', pickup_time: '08:00:00', dropoff_time: '09:00:00', driver_id: 'member-1', status: 'cancelled' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({
    defaults: { rides: { family_id: FAMILY, created_by: 'user-1', pickup_time: null, dropoff_time: null, pickup_location: null, dropoff_location: null, driver_id: null, rider_ids: [], status: 'planned', notes: null } },
  });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  asked.length = 0;
  h.app.members = [ADA, BEN, CAL];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); h.fault = null; });

const screen = () => render(h.hooks, createElement(RidesModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = () => h.calls.filter((call) => call.table === 'rides' && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const stored = (id: string) => db.table('rides').find((row) => row.id === id);
const header = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'header')!;
const days = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node).trim());
const cards = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div' && typeof node.props.className === 'string' && node.props.className.startsWith('rounded-2xl border p-4'));
/** One ride's card, by the title only it carries. */
function card(tree: ReactNode, title: string): Node {
  const found = cards(tree).filter((node) => text(node).includes(title));
  expect(found).toHaveLength(1);
  return found[0];
}
const lit = (button: Node) => String(button.props.className).includes('bg-brand ');

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrappers = nodes(tree).filter((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  expect(wrappers.map((node) => (node.props.children as unknown[])[0])).toEqual([label]);
  const controls = nodes(wrappers[0].props.children as ReactNode).filter((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  expect(controls).toHaveLength(1);
  return controls[0];
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option')
  .map((node) => [node.props.value, text(node)]);
/** The open form's one submit button. */
function submitButton(tree: ReactNode): Node {
  const found = nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
}
/** The rider buttons in the open form: one per family member, by name. */
const rider = (tree: ReactNode, name: string) => byName(form(tree), name, 'button');

/** Open the Add dialog from the header. */
async function openAdd(): Promise<ReactNode> {
  await click(byName(header(screen()), t('rides.addRide'), 'button'));
  return screen();
}
/** Open a ride's Edit dialog from its card. */
async function openEdit(title: string): Promise<ReactNode> {
  await click(byName(card(screen(), title), t('rides.edit'), 'button'));
  return screen();
}
/** Type into (or pick in) the field with that label, and show the result. */
function fill(tree: ReactNode, label: string, value: string): ReactNode {
  change(field(tree, label), value);
  return screen();
}
const titled = (tree: ReactNode, title: string) => fill(tree, t('rides.whatsTheRideFor'), title);
/** The one row the Add dialog wrote. */
function added() {
  expect(db.table('rides')).toHaveLength(1);
  return db.table('rides')[0];
}

describe('the rides planner', () => {
  it('rides is a table the database does not stream, so the list is only as fresh as the module\'s own reads', () => {
    expect(isRealtimePublished('rides')).toBe(false);
  });

  describe('the header and the empty state', () => {
    it('CONTROL-84E66CDBE051 the header Add ride button opens a blank Add ride dialog dated the family\'s today, for a parent or adult only', async () => {
      db.seed('rides', [SOCCER]);
      const tree = screen();
      const add = byName(header(tree), t('rides.addRide'), 'button');
      expect(dialogs(tree)).toHaveLength(0);

      await click(add);

      const open = screen();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.addRide')]);
      expect(field(open, t('rides.whatsTheRideFor')).props.value).toBe('');
      expect(field(open, t('rides.date')).props.value).toBe('2026-10-10');
      expect(field(open, t('rides.status')).props.value).toBe('planned');
      expect(field(open, t('rides.pickupTime')).props.value).toBe('');
      expect(field(open, t('rides.dropOffTime')).props.value).toBe('');
      expect(field(open, t('rides.pickupLocation')).props.value).toBe('');
      expect(field(open, t('rides.dropOffLocation')).props.value).toBe('');
      expect(field(open, t('rides.driver')).props.value).toBe('');
      expect(field(open, t('rides.notes')).props.value).toBe('');
      expect(['Ada', 'Ben', 'Cal'].map((name) => lit(rider(open, name)))).toEqual([false, false, false]);

      // After an edit was open, Add starts blank again rather than with that ride.
      (dialogs(open)[0].props.onClose as () => void)();
      (dialogs(await openEdit('Soccer practice'))[0].props.onClose as () => void)();
      const again = await openAdd();
      expect(dialogTitles(again)).toEqual([t('dialogTitle.addRide')]);
      expect(field(again, t('rides.whatsTheRideFor')).props.value).toBe('');
      expect(field(again, t('rides.driver')).props.value).toBe('');
      expect(lit(rider(again, 'Ben'))).toBe(false);
      (dialogs(again)[0].props.onClose as () => void)();

      // It is already tomorrow for a family on Kiritimati (UTC+14).
      h.timeZone = 'Pacific/Kiritimati';
      expect(field(await openAdd(), t('rides.date')).props.value).toBe('2026-10-11');
      (dialogs(screen())[0].props.onClose as () => void)();
      h.timeZone = 'UTC';

      Object.assign(h.app, { role: 'adult' });
      expect(allByName(header(screen()), t('rides.addRide'), 'button')).toHaveLength(1);
      Object.assign(h.app, { role: 'teen' });
      const teens = screen();
      expect(allByName(teens, t('rides.addRide'), 'button')).toHaveLength(0);
      expect(has(teens, 'Soccer practice')).toBe(true);
    });

    it('CONTROL-18478E1C4FD0 with no rides the empty state offers Add ride, which opens the blank dialog; a teen is told none are scheduled', async () => {
      const empty = screen();
      expect(has(empty, t('dialogTitle.noUpcomingRides'))).toBe(true);
      expect(has(empty, t('uiText.addARideToCoordinatePickupsDrop'))).toBe(true);
      const buttons = allByName(empty, t('rides.addRide'), 'button');
      expect(buttons).toHaveLength(2);
      const inEmptyState = buttons.filter((button) => !nodes(header(empty)).includes(button));
      expect(inEmptyState).toHaveLength(1);

      await click(inEmptyState[0]);

      const open = screen();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.addRide')]);
      expect(field(open, t('rides.whatsTheRideFor')).props.value).toBe('');
      expect(field(open, t('rides.date')).props.value).toBe('2026-10-10');

      (dialogs(open)[0].props.onClose as () => void)();
      Object.assign(h.app, { role: 'teen' });
      const teens = screen();
      expect(has(teens, t('uiText.noRidesAreScheduled'))).toBe(true);
      expect(has(teens, t('uiText.addARideToCoordinatePickupsDrop'))).toBe(false);
      expect(allByName(teens, t('rides.addRide'), 'button')).toHaveLength(0);
    });
  });

  describe('the list', () => {
    it('shows the upcoming rides by day with time, place, driver, riders and notes, and warns about a missing driver', () => {
      db.seed('rides', [PAST, SOCCER, PIANO, AIRPORT, SWIM]);
      const tree = screen();
      expect(days(tree)).toEqual(['Saturday, Oct 10', 'Monday, Oct 12']);
      expect(cards(tree)).toHaveLength(2);
      const soccer = text(card(tree, 'Soccer practice'));
      expect(soccer).toContain('Confirmed');
      expect(soccer).toContain('16:00–17:05');
      expect(soccer).toContain('School gate → North field');
      expect(soccer).toContain('Driver:Ada');
      expect(soccer).toContain('Ben, Cal');
      expect(soccer).toContain('Bring shin pads');
      const piano = text(card(tree, 'Piano lesson'));
      expect(piano).toContain('Planned');
      expect(piano).toContain(t('rides.unassigned'));
      expect(has(tree, `1 ride needs ${t('rides.aDriver')}`)).toBe(true);
      expect(has(tree, t('rides.aDriverDoubleBooked'))).toBe(false);
      expect(dialogs(tree)).toHaveLength(0);
    });

    it('flags two overlapping rides with the same driver as a conflict', () => {
      db.seed('rides', [SOCCER, { id: 'ride-clash', title: 'Vet visit', ride_date: '2026-10-10', pickup_time: '16:30:00', dropoff_time: '17:30:00', driver_id: 'member-1' }]);
      const tree = screen();
      expect(has(tree, `2 rides have ${t('rides.aDriverDoubleBooked')}`)).toBe(true);
      expect(text(card(tree, 'Soccer practice'))).toContain(t('rides.conflict'));
      expect(text(card(tree, 'Vet visit'))).toContain(t('rides.conflict'));
    });

    it('a read that failed shows the error instead of the list', () => {
      db.seed('rides', [SOCCER]);
      h.readErrors = { rides: 'network down' };
      const tree = screen();
      expect(text(nodes(tree).find((node) => node.props.role === 'alert'))).toBe('network down');
      expect(has(tree, 'Soccer practice')).toBe(false);
    });

    it('CONTROL-D1E80A0715B8 the All rides button adds the past, completed and cancelled rides to the list and becomes the lit one', async () => {
      db.seed('rides', [PAST, SOCCER, PIANO, AIRPORT, SWIM]);
      const upcoming = screen();
      const all = allByName(upcoming, t('rides.allRides'), 'button');
      expect(all).toHaveLength(1);
      expect(lit(all[0])).toBe(false);
      expect(lit(byName(upcoming, t('rides.upcoming'), 'button'))).toBe(true);
      expect(cards(upcoming)).toHaveLength(2);

      await click(all[0]);

      const everything = screen();
      expect(days(everything)).toEqual(['Thursday, Oct 1', 'Saturday, Oct 10', 'Sunday, Oct 11', 'Monday, Oct 12', 'Tuesday, Oct 13']);
      expect(cards(everything)).toHaveLength(5);
      expect(text(card(everything, 'Airport run'))).toContain('Completed');
      expect(text(card(everything, 'Swim meet'))).toContain('Cancelled');
      expect(lit(byName(everything, t('rides.allRides'), 'button'))).toBe(true);
      expect(lit(byName(everything, t('rides.upcoming'), 'button'))).toBe(false);
    });

    it('CONTROL-295C84B725B2 the Upcoming button goes back to today-and-later rides that are still on, and says so when there are none', async () => {
      db.seed('rides', [PAST, SOCCER, AIRPORT]);
      await click(byName(screen(), t('rides.allRides'), 'button'));
      const everything = screen();
      expect(cards(everything)).toHaveLength(3);
      const upcoming = allByName(everything, t('rides.upcoming'), 'button');
      expect(upcoming).toHaveLength(1);

      await click(upcoming[0]);

      const back = screen();
      expect(days(back)).toEqual(['Saturday, Oct 10']);
      expect(has(back, 'Dentist run')).toBe(false);
      expect(has(back, 'Airport run')).toBe(false);
      expect(lit(byName(back, t('rides.upcoming'), 'button'))).toBe(true);
      expect(lit(byName(back, t('rides.allRides'), 'button'))).toBe(false);

      // The two empty states are worded for the view they are in.
      db.replace('rides', []);
      db.seed('rides', [PAST]);
      resetHookSlots(h.hooks); h.rows = {};
      const none = screen();
      expect(has(none, t('dialogTitle.noUpcomingRides'))).toBe(true);
      await click(byName(none, t('rides.allRides'), 'button'));
      expect(has(screen(), 'Dentist run')).toBe(true);
      await click(byName(screen(), t('rides.upcoming'), 'button'));
      expect(has(screen(), t('dialogTitle.noUpcomingRides'))).toBe(true);
      expect(has(screen(), 'Dentist run')).toBe(false);
    });

    it('CONTROL-BBFE22447AFC the Mark completed button sets that ride to completed, is not offered on a finished ride, and reports a failed or refused change', async () => {
      db.seed('rides', [SOCCER, PIANO, AIRPORT, SWIM]);
      await click(byName(screen(), t('rides.allRides'), 'button'));
      const tree = screen();
      // One per ride still on; the completed and the cancelled ride have none.
      expect(allByName(tree, t('rides.markCompleted'), 'button')).toHaveLength(2);
      expect(allByName(card(tree, 'Airport run'), t('rides.markCompleted'))).toHaveLength(0);
      expect(allByName(card(tree, 'Swim meet'), t('rides.markCompleted'))).toHaveLength(0);
      const soccer = byName(card(tree, 'Soccer practice'), t('rides.markCompleted'), 'button');
      const piano = byName(card(tree, 'Piano lesson'), t('rides.markCompleted'), 'button');

      await click(soccer);
      expect(stored('ride-soccer')).toMatchObject({ status: 'completed', title: 'Soccer practice', ride_date: '2026-10-10', driver_id: 'member-1', rider_ids: ['member-2', 'member-3'] });
      expect(stored('ride-piano')).toMatchObject({ status: 'planned' });
      expect(writes().map((call) => call.calls[0])).toEqual(['update']);
      expect(h.toasts.error).toEqual([]);

      h.fault = (table, calls) => (table === 'rides' && calls.includes('update') ? fail : null);
      await click(piano);
      expect(stored('ride-piano')).toMatchObject({ status: 'planned' });
      expect(h.toasts.error).toEqual([failed]);
      h.fault = null;

      // A change that matched no row (refused by RLS, or deleted elsewhere) is not silent.
      db.replace('rides', []);
      await click(piano);
      expect(h.toasts.error).toEqual([failed, notSaved]);

      Object.assign(h.app, { role: 'teen' });
      expect(allByName(screen(), t('rides.markCompleted'))).toHaveLength(0);
    });

    it('CONTROL-F5B6D9C41D3C the Edit button opens that ride in the Edit ride dialog with its saved values', async () => {
      db.seed('rides', [SOCCER, PIANO]);
      expect(allByName(screen(), t('rides.edit'), 'button')).toHaveLength(2);

      const soccer = await openEdit('Soccer practice');
      expect(dialogTitles(soccer)).toEqual([t('dialogTitle.editRide')]);
      expect(field(soccer, t('rides.whatsTheRideFor')).props.value).toBe('Soccer practice');
      expect(field(soccer, t('rides.date')).props.value).toBe('2026-10-10');
      expect(field(soccer, t('rides.status')).props.value).toBe('confirmed');
      expect(field(soccer, t('rides.pickupTime')).props.value).toBe('16:00');
      expect(field(soccer, t('rides.dropOffTime')).props.value).toBe('17:05');
      expect(field(soccer, t('rides.pickupLocation')).props.value).toBe('School gate');
      expect(field(soccer, t('rides.dropOffLocation')).props.value).toBe('North field');
      expect(field(soccer, t('rides.driver')).props.value).toBe('member-1');
      expect(field(soccer, t('rides.notes')).props.value).toBe('Bring shin pads');
      expect(['Ada', 'Ben', 'Cal'].map((name) => lit(rider(soccer, name)))).toEqual([false, true, true]);
      expect(text(submitButton(soccer))).toBe('Save changes');

      // The other row's button opens the other ride.
      (dialogs(soccer)[0].props.onClose as () => void)();
      const piano = await openEdit('Piano lesson');
      expect(field(piano, t('rides.whatsTheRideFor')).props.value).toBe('Piano lesson');
      expect(field(piano, t('rides.date')).props.value).toBe('2026-10-12');
      expect(field(piano, t('rides.status')).props.value).toBe('planned');
      expect(field(piano, t('rides.pickupTime')).props.value).toBe('');
      expect(field(piano, t('rides.driver')).props.value).toBe('');
      expect(['Ada', 'Ben', 'Cal'].map((name) => lit(rider(piano, name)))).toEqual([false, false, false]);

      Object.assign(h.app, { role: 'teen' });
      expect(allByName(screen(), t('rides.edit'))).toHaveLength(0);
    });

    it('CONTROL-8BC9B1C20806 the Delete button asks by name first, keeps the ride on a decline, deletes it on a yes, and reports a failed or refused delete', async () => {
      db.seed('rides', [SOCCER, PIANO]);
      const tree = screen();
      expect(allByName(tree, t('rides.delete'), 'button')).toHaveLength(2);
      const remove = byName(card(tree, 'Soccer practice'), t('rides.delete'), 'button');

      h.confirmAnswer = false;
      await click(remove);
      expect(asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Soccer practice' }), body: t('confirm.cannotBeUndone') }]);
      expect(db.table('rides')).toHaveLength(2);
      expect(writes()).toHaveLength(0);

      h.confirmAnswer = true;
      h.fault = (table, calls) => (table === 'rides' && calls.includes('delete') ? fail : null);
      await click(remove);
      expect(db.table('rides')).toHaveLength(2);
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      h.fault = null;

      await click(remove);
      expect(db.table('rides').map((row) => row.id)).toEqual(['ride-piano']);
      expect(h.toasts.success).toEqual([t('ridesModule.rideDeleted')]);

      // Already gone: the delete matched nothing and says so rather than "deleted".
      await click(remove);
      expect(h.toasts).toEqual({ success: [t('ridesModule.rideDeleted')], error: [failed, notSaved] });

      Object.assign(h.app, { role: 'teen' });
      expect(allByName(screen(), t('rides.delete'))).toHaveLength(0);
    });
  });

  describe('the add and edit dialog', () => {
    it('CONTROL-995102A73125 the dialog is titled Add ride or Edit ride, and closing it puts it away without saving', async () => {
      db.seed('rides', [SOCCER]);
      const adding = titled(await openAdd(), 'Half typed');
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addRide')]);
      (dialogs(adding)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const editing = await openEdit('Soccer practice');
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editRide')]);
      (dialogs(editing)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(db.table('rides')).toHaveLength(1);
      expect(stored('ride-soccer')).toMatchObject({ title: 'Soccer practice' });
    });

    it('CONTROL-94CAD53AE386 submitting the form adds a ride for this family with the defaults, and saves an edit to that ride only', async () => {
      const adding = titled(await openAdd(), '  Ski bus  ');
      await submit(form(adding));
      expect(added()).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', title: 'Ski bus', ride_date: '2026-10-10', pickup_time: null, dropoff_time: null,
        pickup_location: null, dropoff_location: null, driver_id: null, rider_ids: [], status: 'planned', notes: null,
      });
      expect(writes().map((call) => call.calls[0])).toEqual(['insert']);
      expect(h.toasts).toEqual({ success: ['Ride added'], error: [] });
      expect(dialogs(screen())).toHaveLength(0);

      db.replace('rides', []);
      db.seed('rides', [SOCCER, PIANO]);
      resetHookSlots(h.hooks); h.rows = {}; h.calls = [];
      const editing = titled(await openEdit('Soccer practice'), 'Soccer practice (away)');
      await submit(form(editing));
      expect(stored('ride-soccer')).toMatchObject({
        title: 'Soccer practice (away)', ride_date: '2026-10-10', pickup_time: '16:00', dropoff_time: '17:05',
        pickup_location: 'School gate', dropoff_location: 'North field', driver_id: 'member-1', rider_ids: ['member-2', 'member-3'],
        status: 'confirmed', notes: 'Bring shin pads', family_id: FAMILY,
      });
      expect(stored('ride-piano')).toMatchObject({ title: 'Piano lesson', status: 'planned', driver_id: null });
      expect(db.table('rides')).toHaveLength(2);
      expect(writes().map((call) => call.calls[0])).toEqual(['update']);
      expect(h.toasts.success).toEqual(['Ride added', 'Ride updated']);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('a save the database refuses or that matches no row is reported, and the dialog stays open with what was typed', async () => {
      db.seed('rides', [SOCCER]);
      const editing = titled(await openEdit('Soccer practice'), 'Renamed');

      h.fault = (table, calls) => (table === 'rides' && calls.includes('update') ? fail : null);
      await submit(form(editing));
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(stored('ride-soccer')).toMatchObject({ title: 'Soccer practice' });
      h.fault = null;

      db.replace('rides', []);
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [failed, notSaved] });
      const still = screen();
      expect(dialogTitles(still)).toEqual([t('dialogTitle.editRide')]);
      expect(field(still, t('rides.whatsTheRideFor')).props.value).toBe('Renamed');
      expect(submitButton(still).props.disabled).toBe(false);

      // A refused insert, the same.
      (dialogs(still)[0].props.onClose as () => void)();
      h.fault = (table, calls) => (table === 'rides' && calls.includes('insert') ? fail : null);
      await submit(form(titled(await openAdd(), 'Never lands')));
      expect(db.table('rides')).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [failed, notSaved, failed] });
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addRide')]);
      expect(field(screen(), t('rides.whatsTheRideFor')).props.value).toBe('Never lands');
    });

    it('CONTROL-9DC77C1E161D the What\'s the ride for? field is the title: it is required, and what is typed is saved trimmed', async () => {
      const open = await openAdd();
      const title = field(open, t('rides.whatsTheRideFor'));
      expect(title.type).toBe('input');
      expect(title.props.value).toBe('');
      expect(title.props.placeholder).toBe(t('rides.eGSoccerPracticeDropOff'));

      // Blank, and blank once trimmed, are both refused before anything is written.
      await submit(form(open));
      await submit(form(titled(open, '   ')));
      expect(h.toasts).toEqual({ success: [], error: [t('ridesModule.titleIsRequired'), t('ridesModule.titleIsRequired')] });
      expect(writes()).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addRide')]);

      change(field(screen(), t('rides.whatsTheRideFor')), '  Choir pickup ');
      const typed = screen();
      expect(field(typed, t('rides.whatsTheRideFor')).props.value).toBe('  Choir pickup ');
      await submit(form(typed));
      expect(added()).toMatchObject({ title: 'Choir pickup' });
    });

    it('CONTROL-3C780B06D7F2 the Date field is a date picker, and the day picked is the day the ride is saved on', async () => {
      const open = titled(await openAdd(), 'Choir pickup');
      const date = field(open, t('rides.date'));
      expect(date.type).toBe('input');
      expect(date.props.type).toBe('date');
      expect(date.props.value).toBe('2026-10-10');

      const picked = fill(open, t('rides.date'), '2026-11-23');
      expect(field(picked, t('rides.date')).props.value).toBe('2026-11-23');
      await submit(form(picked));
      expect(added()).toMatchObject({ title: 'Choir pickup', ride_date: '2026-11-23' });
    });

    it('CONTROL-8EEC29ACA9F2 the Status select offers the four statuses, and the one picked is saved', async () => {
      const open = titled(await openAdd(), 'Choir pickup');
      const status = field(open, t('rides.status'));
      expect(status.type).toBe('select');
      expect(status.props.value).toBe('planned');
      expect(options(status)).toEqual([['planned', 'Planned'], ['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled']]);

      const picked = fill(open, t('rides.status'), 'cancelled');
      expect(field(picked, t('rides.status')).props.value).toBe('cancelled');
      await submit(form(picked));
      expect(added()).toMatchObject({ title: 'Choir pickup', status: 'cancelled' });
    });

    it('CONTROL-15166C4CE874 the Pickup time field is a time picker, saved as typed, and cleared on an edit it is saved as no time', async () => {
      const open = titled(await openAdd(), 'Choir pickup');
      const pickup = field(open, t('rides.pickupTime'));
      expect(pickup.type).toBe('input');
      expect(pickup.props.type).toBe('time');
      expect(pickup.props.value).toBe('');

      const typed = fill(open, t('rides.pickupTime'), '07:45');
      expect(field(typed, t('rides.pickupTime')).props.value).toBe('07:45');
      expect(field(typed, t('rides.dropOffTime')).props.value).toBe('');
      await submit(form(typed));
      expect(added()).toMatchObject({ pickup_time: '07:45', dropoff_time: null });

      db.replace('rides', []);
      db.seed('rides', [SOCCER]);
      resetHookSlots(h.hooks); h.rows = {};
      await submit(form(fill(await openEdit('Soccer practice'), t('rides.pickupTime'), '')));
      expect(stored('ride-soccer')).toMatchObject({ pickup_time: null, dropoff_time: '17:05' });
    });

    it('CONTROL-07383B3EED66 the Drop-off time field is a time picker, saved as typed, and cleared on an edit it is saved as no time', async () => {
      const open = titled(await openAdd(), 'Choir pickup');
      const dropoff = field(open, t('rides.dropOffTime'));
      expect(dropoff.type).toBe('input');
      expect(dropoff.props.type).toBe('time');
      expect(dropoff.props.value).toBe('');

      const typed = fill(open, t('rides.dropOffTime'), '18:20');
      expect(field(typed, t('rides.dropOffTime')).props.value).toBe('18:20');
      expect(field(typed, t('rides.pickupTime')).props.value).toBe('');
      await submit(form(typed));
      expect(added()).toMatchObject({ pickup_time: null, dropoff_time: '18:20' });

      db.replace('rides', []);
      db.seed('rides', [SOCCER]);
      resetHookSlots(h.hooks); h.rows = {};
      await submit(form(fill(await openEdit('Soccer practice'), t('rides.dropOffTime'), '')));
      expect(stored('ride-soccer')).toMatchObject({ pickup_time: '16:00', dropoff_time: null });
    });

    it('CONTROL-8679766B9F0E the Pickup location field is saved trimmed, and left blank it is saved as none', async () => {
      const open = titled(await openAdd(), 'Choir pickup');
      const pickup = field(open, t('rides.pickupLocation'));
      expect(pickup.type).toBe('input');
      expect(pickup.props.value).toBe('');
      expect(pickup.props.placeholder).toBe(t('rides.home'));

      const typed = fill(open, t('rides.pickupLocation'), '  Library steps ');
      expect(field(typed, t('rides.pickupLocation')).props.value).toBe('  Library steps ');
      await submit(form(typed));
      expect(added()).toMatchObject({ pickup_location: 'Library steps', dropoff_location: null });

      db.replace('rides', []);
      db.seed('rides', [SOCCER]);
      resetHookSlots(h.hooks); h.rows = {};
      await submit(form(fill(await openEdit('Soccer practice'), t('rides.pickupLocation'), '   ')));
      expect(stored('ride-soccer')).toMatchObject({ pickup_location: null, dropoff_location: 'North field' });
    });

    it('CONTROL-90540B5F32D4 the Drop-off location field is saved trimmed, and left blank it is saved as none', async () => {
      const open = titled(await openAdd(), 'Choir pickup');
      const dropoff = field(open, t('rides.dropOffLocation'));
      expect(dropoff.type).toBe('input');
      expect(dropoff.props.value).toBe('');
      expect(dropoff.props.placeholder).toBe(t('rides.field3'));

      const typed = fill(open, t('rides.dropOffLocation'), ' Church hall  ');
      expect(field(typed, t('rides.dropOffLocation')).props.value).toBe(' Church hall  ');
      await submit(form(typed));
      expect(added()).toMatchObject({ pickup_location: null, dropoff_location: 'Church hall' });

      db.replace('rides', []);
      db.seed('rides', [SOCCER]);
      resetHookSlots(h.hooks); h.rows = {};
      await submit(form(fill(await openEdit('Soccer practice'), t('rides.dropOffLocation'), '   ')));
      expect(stored('ride-soccer')).toMatchObject({ pickup_location: 'School gate', dropoff_location: null });
    });

    it('CONTROL-596748D704C0 the Driver select lists Needs a driver and each family member, saves the one picked, and saves no driver when put back', async () => {
      const open = titled(await openAdd(), 'Choir pickup');
      const driver = field(open, t('rides.driver'));
      expect(driver.type).toBe('select');
      expect(driver.props.value).toBe('');
      expect(options(driver)).toEqual([['', t('rides.needsADriver')], ['member-1', 'Ada'], ['member-2', 'Ben'], ['member-3', 'Cal']]);

      const picked = fill(open, t('rides.driver'), 'member-3');
      expect(field(picked, t('rides.driver')).props.value).toBe('member-3');
      await submit(form(picked));
      expect(added()).toMatchObject({ title: 'Choir pickup', driver_id: 'member-3' });

      db.replace('rides', []);
      db.seed('rides', [SOCCER]);
      resetHookSlots(h.hooks); h.rows = {};
      await submit(form(fill(await openEdit('Soccer practice'), t('rides.driver'), '')));
      expect(stored('ride-soccer')).toMatchObject({ driver_id: null, rider_ids: ['member-2', 'member-3'] });
    });

    it('CONTROL-9FC86606748B each rider button puts that member on the ride and lights up, a second press takes them off, and the riders chosen are saved', async () => {
      const open = titled(await openAdd(), 'Choir pickup');
      expect(text(form(open))).toContain(t('rides.riders'));
      expect(['Ada', 'Ben', 'Cal'].map((name) => allByName(form(open), name, 'button').length)).toEqual([1, 1, 1]);
      expect(rider(open, 'Cal').props.type).toBe('button');

      await click(rider(open, 'Cal'));
      await click(rider(screen(), 'Ada'));
      const two = screen();
      expect(['Ada', 'Ben', 'Cal'].map((name) => lit(rider(two, name)))).toEqual([true, false, true]);
      // Choosing riders does not submit the form.
      expect(writes()).toHaveLength(0);

      await click(rider(two, 'Ada'));
      const one = screen();
      expect(['Ada', 'Ben', 'Cal'].map((name) => lit(rider(one, name)))).toEqual([false, false, true]);
      await submit(form(one));
      expect(added()).toMatchObject({ title: 'Choir pickup', rider_ids: ['member-3'], driver_id: null });

      // On an edit the saved riders start lit; taking one off and adding one saves both changes.
      db.replace('rides', []);
      db.seed('rides', [SOCCER]);
      resetHookSlots(h.hooks); h.rows = {};
      const editing = await openEdit('Soccer practice');
      await click(rider(editing, 'Ben'));
      await click(rider(screen(), 'Ada'));
      await submit(form(screen()));
      expect(stored('ride-soccer')).toMatchObject({ rider_ids: ['member-3', 'member-1'], driver_id: 'member-1' });
    });

    it('CONTROL-838326A8EE07 the Notes box is saved trimmed, and emptied on an edit it is saved as no notes', async () => {
      const open = titled(await openAdd(), 'Choir pickup');
      const notes = field(open, t('rides.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.value).toBe('');
      expect(notes.props.placeholder).toBe(t('rides.carSeatNeededBringCleats'));

      const typed = fill(open, t('rides.notes'), '  Booster seat in the boot\n');
      expect(field(typed, t('rides.notes')).props.value).toBe('  Booster seat in the boot\n');
      await submit(form(typed));
      expect(added()).toMatchObject({ notes: 'Booster seat in the boot' });

      db.replace('rides', []);
      db.seed('rides', [SOCCER]);
      resetHookSlots(h.hooks); h.rows = {};
      await submit(form(fill(await openEdit('Soccer practice'), t('rides.notes'), '  ')));
      expect(stored('ride-soccer')).toMatchObject({ notes: null, title: 'Soccer practice' });
    });

    it('CONTROL-2691DD1DD2E5 the Cancel button closes the dialog without saving what was typed, and the next Add starts blank', async () => {
      db.seed('rides', [SOCCER]);
      const editing = titled(await openEdit('Soccer practice'), 'Thrown away');
      const cancel = allByName(form(editing), t('rides.cancel'), 'button');
      expect(cancel).toHaveLength(1);
      // It is a plain button, so pressing it does not submit the form.
      expect(cancel[0].props.type).toBe('button');

      await click(cancel[0]);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(stored('ride-soccer')).toMatchObject({ title: 'Soccer practice' });
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(field(await openAdd(), t('rides.whatsTheRideFor')).props.value).toBe('');
    });

    it('CONTROL-ED344D4FD8A6 the submit button reads Add ride or Save changes, and is disabled and reads Saving… while the save is in flight', async () => {
      db.seed('rides', [SOCCER]);
      const adding = titled(await openAdd(), 'Choir pickup');
      const add = submitButton(adding);
      expect(add.props.type).toBe('submit');
      expect(add.props.disabled).toBe(false);
      expect(text(add)).toBe('Add ride');
      // The form it sits in is the one whose submit saves the ride.
      expect(nodes(form(adding)).includes(add)).toBe(true);

      const saving = (form(adding).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
      const busy = submitButton(screen());
      expect(busy.props.disabled).toBe(true);
      expect(text(busy)).toBe('Saving…');
      await saving;
      await settle();
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('rides').map((row) => row.title).sort()).toEqual(['Choir pickup', 'Soccer practice']);

      const editing = await openEdit('Soccer practice');
      const save = submitButton(editing);
      expect(save.props.type).toBe('submit');
      expect(save.props.disabled).toBe(false);
      expect(text(save)).toBe('Save changes');
    });
  });

  describe('the list after a write', () => {
    it('a ride that was just added is on the list at once, without a reload', async () => {
      db.seed('rides', [SOCCER]);
      const adding = fill(titled(await openAdd(), 'Choir pickup'), t('rides.date'), '2026-10-14');
      await submit(form(adding));

      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(days(after)).toEqual(['Saturday, Oct 10', 'Wednesday, Oct 14']);
      expect(text(card(after, 'Choir pickup'))).toContain(t('rides.unassigned'));
      expect(has(after, `1 ride needs ${t('rides.aDriver')}`)).toBe(true);
      expect(h.toasts).toEqual({ success: ['Ride added'], error: [] });
    });

    it('an edited ride shows its new details at once', async () => {
      db.seed('rides', [SOCCER, PIANO]);
      const editing = fill(titled(await openEdit('Piano lesson'), 'Piano recital'), t('rides.driver'), 'member-2');
      await submit(form(editing));

      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Piano lesson')).toBe(false);
      expect(text(card(after, 'Piano recital'))).toContain('Driver:Ben');
      expect(has(after, t('rides.aDriver'))).toBe(false);
      expect(cards(after)).toHaveLength(2);
    });

    it('the submit button stays disabled until the saved ride is on the list', async () => {
      const adding = titled(await openAdd(), 'Choir pickup');
      const saving = (form(adding).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
      // Let the insert answer; the re-read of the list is still to come.
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      expect(db.table('rides')).toHaveLength(1);
      expect(h.refreshes).toEqual(['rides']);
      expect(has(screen(), 'Choir pickupPlanned')).toBe(false);
      expect(submitButton(screen()).props.disabled).toBe(true);
      await saving;
      await settle();
      expect(dialogs(screen())).toHaveLength(0);
      expect(cards(screen())).toHaveLength(1);
    });

    it('a ride marked completed leaves Upcoming at once, and is shown as completed under All rides', async () => {
      db.seed('rides', [SOCCER, PIANO]);
      await click(byName(card(screen(), 'Soccer practice'), t('rides.markCompleted'), 'button'));

      const upcoming = screen();
      expect(has(upcoming, 'Soccer practice')).toBe(false);
      expect(cards(upcoming)).toHaveLength(1);
      await click(byName(upcoming, t('rides.allRides'), 'button'));
      const done = card(screen(), 'Soccer practice');
      expect(text(done)).toContain('Completed');
      expect(allByName(done, t('rides.markCompleted'))).toHaveLength(0);
    });

    it('a deleted ride is gone from the list at once, and a ride whose delete was declined or refused stays', async () => {
      db.seed('rides', [SOCCER, PIANO]);
      h.confirmAnswer = false;
      await click(byName(card(screen(), 'Soccer practice'), t('rides.delete'), 'button'));
      expect(cards(screen())).toHaveLength(2);

      h.confirmAnswer = true;
      h.fault = (table, calls) => (table === 'rides' && calls.includes('delete') ? fail : null);
      await click(byName(card(screen(), 'Soccer practice'), t('rides.delete'), 'button'));
      expect(cards(screen())).toHaveLength(2);
      h.fault = null;

      await click(byName(card(screen(), 'Soccer practice'), t('rides.delete'), 'button'));
      const after = screen();
      expect(has(after, 'Soccer practice')).toBe(false);
      expect(days(after)).toEqual(['Monday, Oct 12']);
      expect(h.toasts.success).toEqual([t('ridesModule.rideDeleted')]);
    });

    it('a ride with its date emptied is not sent: the form says a date is required and stays open', async () => {
      db.seed('rides', [SOCCER]);
      const adding = fill(titled(await openAdd(), 'Choir pickup'), t('rides.date'), '');
      expect(field(adding, t('rides.date')).props.value).toBe('');
      await submit(form(adding));
      expect(h.toasts).toEqual({ success: [], error: ['Date is required'] });
      expect(t('ridesModule.dateIsRequired')).toBe('Date is required');
      expect(writes()).toHaveLength(0);
      expect(db.table('rides')).toHaveLength(1);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addRide')]);
      expect(field(screen(), t('rides.whatsTheRideFor')).props.value).toBe('Choir pickup');
      (dialogs(screen())[0].props.onClose as () => void)();

      // The same on an edit: the saved day is kept, not blanked.
      await submit(form(fill(await openEdit('Soccer practice'), t('rides.date'), '')));
      expect(h.toasts.error).toEqual(['Date is required', 'Date is required']);
      expect(stored('ride-soccer')).toMatchObject({ ride_date: '2026-10-10' });
      expect(writes()).toHaveLength(0);
    });
  });
});
