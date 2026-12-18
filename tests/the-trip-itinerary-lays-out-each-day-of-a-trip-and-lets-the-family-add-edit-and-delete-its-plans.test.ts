// components/vacations/trip-itinerary.tsx — a trip's daily itinerary. One card
// per day (vacation_itinerary_days), four columns per card (morning, afternoon,
// evening, all day), and the plans in each (vacation_itinerary_items). A button
// builds the days from the trip's dates; each column has an add button; each
// plan has edit and delete; one dialog with one form adds and edits a plan.
// Every control is driven here the way a user would: click, type, pick, tick,
// submit; and the outcome is read back from the database, the screen and the
// toasts.
//
// The REAL TripItinerary, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, app context, toast, the confirm prompt, the locale provider and the
// UI primitives (plain host elements).
//
// The form's fields are controlled and carry no `name`: each is found by the
// label the user reads and typed into through its own onChange, with a render
// between keystrokes, as the browser would.
import { createElement, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
// Every question the confirm prompt was asked, in order.
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the
// user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    LoadingBlock: () => null,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { TripItinerary } = await import('@/components/vacations/trip-itinerary');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

const TRIP = 'trip-1';
const DAYS = 'vacation_itinerary_days';
const ITEMS = 'vacation_itinerary_items';
const DEFAULTS = {
  vacations: { family_id: FAMILY, name: 'Spring break', start_date: null, end_date: null },
  [DAYS]: { family_id: FAMILY, vacation_id: TRIP, created_by: 'user-1' },
  [ITEMS]: {
    family_id: FAMILY, vacation_id: TRIP, created_by: 'user-1', kind: 'activity', day_part: 'morning', sort_order: 0,
    location: null, start_time: null, end_time: null, cost_cents: null, booked: false, notes: null,
  },
};
// Seeded out of order: the screen sorts days by date.
const DAY_2 = { id: 'day-2', day_date: '2027-03-11' };
const DAY_1 = { id: 'day-1', day_date: '2027-03-10' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  asked.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(TripItinerary, { vacationId: TRIP }));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const headings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h3').map((node) => text(node));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);

/** Type into (or pick from) the field with that label, and return the screen after it. */
function type(label: string, value: string): ReactNode {
  change(field(form(screen()), label), value);
  return screen();
}

/** The form's own submit button. */
function submitButton(tree: ReactNode): Node {
  const buttons = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

/** The "Booked" label and the checkbox inside it. */
function bookedLabel(tree: ReactNode): { label: Node; box: Node } {
  const label = nodes(form(tree)).find((node) => node.type === 'label' && text(node).trim() === t('tripItinerary.booked'));
  if (!label) throw new Error('no Booked label');
  const box = nodes(label.props.children as ReactNode).find((node) => node.type === 'input');
  if (!box) throw new Error('the Booked label holds no checkbox');
  return { label, box };
}

/** The plan's row on the screen: its `li`. */
function planRow(tree: ReactNode, title: string): Node {
  const row = nodes(tree).find((node) => node.type === 'li' && String(node.props.className).includes('group') && text(node).includes(title));
  if (!row) throw new Error(`no plan called ${title} on the screen`);
  return row;
}

/**
 * Which of the screen's columns hold that plan. Columns run day by day in date
 * order, four a day: morning, afternoon, evening, all day.
 */
function columnsHolding(tree: ReactNode, title: string): number[] {
  // A column is the box whose own children are its heading row and its list.
  const columns = nodes(tree).filter((node) => node.type === 'div' && Array.isArray(node.props.children)
    && node.props.children.some((child: unknown) => isValidElement(child) && child.type === 'ul'));
  expect(columns.length).toBeGreaterThan(0);
  expect(columns.length % 4).toBe(0);
  return columns.flatMap((column, index) => (text(column).includes(title) ? [index] : []));
}

/** Two days, and the add dialog opened from day 2's EVENING column. */
async function openAddOnDayTwoEvening(): Promise<ReactNode> {
  db.seed(DAYS, [DAY_2, DAY_1]);
  const adds = allByName(screen(), t('a11y.add'), 'button');
  // Four columns a day, in the order morning, afternoon, evening, all day.
  expect(adds).toHaveLength(8);
  await click(adds[6]);
  return screen();
}

/** Open the add dialog, give the plan a title, and return the screen. */
async function addDialogWithTitle(title = 'Harbour walk'): Promise<ReactNode> {
  await openAddOnDayTwoEvening();
  return type(t('tripItinerary.title'), title);
}

const onlyItem = () => {
  expect(db.table(ITEMS)).toHaveLength(1);
  return db.table(ITEMS)[0];
};

describe('the trip itinerary', () => {
  it('CONTROL-686298302EA6 a failed read shows the error with a retry that re-reads the trip, its days and its plans', async () => {
    db.seed('vacations', [{ id: TRIP }]);
    db.seed(DAYS, [DAY_1]);
    db.seed(ITEMS, [{ id: 'item-1', day_id: 'day-1', title: 'Aquarium' }]);
    h.readErrors = { [ITEMS]: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('tripItinerary.couldNotLoadThisItinerary'));
    expect(has(broken, 'Aquarium')).toBe(false);
    expect(headings(broken)).toEqual([]);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['vacations', DAYS, ITEMS]);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Aquarium')).toBe(true);
  });

  it('shows the days in date order with the same calendar date in every zone, and an empty state before any day exists', () => {
    const empty = screen();
    expect(has(empty, t('tripItinerary.noDaysPlannedYet'))).toBe(true);
    expect(headings(empty)).toEqual([]);

    db.seed(DAYS, [DAY_2, DAY_1]);
    h.rows = {};
    const tree = screen();
    expect(has(tree, t('tripItinerary.noDaysPlannedYet'))).toBe(false);
    const [first, second] = headings(tree);
    expect(headings(tree)).toHaveLength(2);
    expect(first).toContain('Wed, Mar 10');
    expect(second).toContain('Thu, Mar 11');
  });

  describe('Build days from dates', () => {
    const build = (tree: ReactNode) => byName(tree, new RegExp(t('tripItinerary.buildDaysFromDates')), 'button');

    it('CONTROL-C29EE00B3D12 adds a day for every date of the trip that has none yet, and shows them in order', async () => {
      db.seed('vacations', [{ id: TRIP, start_date: '2027-03-10', end_date: '2027-03-12' }]);
      db.seed(DAYS, [DAY_2]);
      const before = screen();
      expect(headings(before)).toHaveLength(1);

      await click(build(before));

      expect(db.table(DAYS).map((row) => row.day_date).sort()).toEqual(['2027-03-10', '2027-03-11', '2027-03-12']);
      const added = db.table(DAYS).filter((row) => row.id !== 'day-2');
      expect(added).toHaveLength(2);
      expect(added[0]).toMatchObject({ family_id: FAMILY, vacation_id: TRIP, created_by: 'user-1' });
      expect(added[1]).toMatchObject({ family_id: FAMILY, vacation_id: TRIP, created_by: 'user-1' });
      expect(h.toasts.success).toEqual([t('trips.addedDays', { count: 2 })]);
      expect(h.toasts.error).toEqual([]);
      // The screen re-reads: three day cards, in date order.
      const after = screen();
      const shown = headings(after);
      expect(shown).toHaveLength(3);
      expect(shown[0]).toContain('Wed, Mar 10');
      expect(shown[1]).toContain('Thu, Mar 11');
      expect(shown[2]).toContain('Fri, Mar 12');
      expect(build(after).props.disabled).toBe(false);
    });

    it('CONTROL-C29EE00B3D12 is busy while the days are being written', async () => {
      db.seed('vacations', [{ id: TRIP, start_date: '2027-03-10', end_date: '2027-03-11' }]);
      const running = click(build(screen()));
      expect(build(screen()).props).toMatchObject({ disabled: true, 'data-loading': true });
      await running;
      expect(build(screen()).props).toMatchObject({ disabled: false, 'data-loading': false });
      expect(db.table(DAYS)).toHaveLength(2);
    });

    it('CONTROL-C29EE00B3D12 says so and writes nothing when the trip has no dates, or every day already exists', async () => {
      db.seed('vacations', [{ id: TRIP, start_date: '2027-03-10', end_date: null }]);
      await click(build(screen()));
      expect(h.toasts.error).toEqual([t('tripItinerary.setTripStartAndEnd')]);
      expect(writes(DAYS)).toHaveLength(0);

      db.table('vacations')[0].end_date = '2027-03-11';
      db.seed(DAYS, [DAY_1, DAY_2]);
      h.rows = {};
      await click(build(screen()));
      expect(h.toasts.error).toEqual([t('tripItinerary.setTripStartAndEnd'), t('tripItinerary.allDaysAlreadyExist')]);
      expect(writes(DAYS)).toHaveLength(0);
      expect(h.toasts.success).toEqual([]);
      expect(build(screen()).props.disabled).toBe(false);
    });

    it('CONTROL-C29EE00B3D12 reports a failed write, adds no day and is ready to be pressed again', async () => {
      db.seed('vacations', [{ id: TRIP, start_date: '2027-03-10', end_date: '2027-03-11' }]);
      faultOn = (table, calls) => (table === DAYS && calls.some((c) => c.method === 'insert') ? fail : null);
      await click(build(screen()));
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(db.table(DAYS)).toEqual([]);
      const after = screen();
      expect(headings(after)).toEqual([]);
      expect(build(after).props.disabled).toBe(false);
    });
  });

  describe('Add day', () => {
    const addDay = (tree: ReactNode) => byName(tree, new RegExp(t('tripItinerary.addDay')), 'button');
    const dateBox = () => field(form(screen()), t('tripItinerary.date'));

    it('opens a dialog on the day after the last one, and adds that one day to the itinerary', async () => {
      db.seed('vacations', [{ id: TRIP, start_date: '2027-03-10', end_date: '2027-03-11' }]);
      db.seed(DAYS, [DAY_2, DAY_1]);
      await click(addDay(screen()));
      expect(dialogTitles(screen())).toEqual([t('tripItinerary.addDay')]);
      expect(dateBox().props.type).toBe('date');
      expect(dateBox().props.value).toBe('2027-03-12');
      change(dateBox(), '2027-03-14');

      await submit(form(screen()));

      expect(db.table(DAYS).map((row) => row.day_date).sort()).toEqual(['2027-03-10', '2027-03-11', '2027-03-14']);
      expect(db.table(DAYS).find((row) => row.day_date === '2027-03-14')).toMatchObject({ family_id: FAMILY, vacation_id: TRIP, created_by: 'user-1' });
      expect(h.toasts).toEqual({ success: [t('tripItinerary.dayAdded')], error: [] });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(headings(after)).toHaveLength(3);
      expect(headings(after)[2]).toContain('Sun, Mar 14');
    });

    it('starts on the trip\'s first day when the itinerary has no days yet', async () => {
      db.seed('vacations', [{ id: TRIP, start_date: '2027-03-10', end_date: null }]);
      await click(addDay(screen()));
      expect(dateBox().props.value).toBe('2027-03-10');
      await submit(form(screen()));
      expect(db.table(DAYS).map((row) => row.day_date)).toEqual(['2027-03-10']);
    });

    it('says so and writes nothing for a day already on the itinerary', async () => {
      db.seed(DAYS, [DAY_1]);
      await click(addDay(screen()));
      change(dateBox(), '2027-03-10');
      await submit(form(screen()));
      expect(writes(DAYS)).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [t('tripItinerary.dayAlreadyOnItinerary')] });
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('reports a failed write, adds no day and keeps the dialog open', async () => {
      db.seed(DAYS, [DAY_1]);
      faultOn = (table, calls) => (table === DAYS && calls.some((c) => c.method === 'insert') ? fail : null);
      await click(addDay(screen()));
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table(DAYS)).toHaveLength(1);
      expect(dialogs(screen())).toHaveLength(1);
    });
  });

  describe('a day column', () => {
    it('CONTROL-39CE4D80E315 the add button opens the add dialog for that day and that time of day', async () => {
      const dialog = await openAddOnDayTwoEvening();
      expect(dialogTitles(dialog)).toEqual([t('dialogTitle.addItineraryItem')]);
      expect(field(dialog, t('tripItinerary.timeOfDay')).props.value).toBe('evening');
      expect(field(dialog, t('tripItinerary.title')).props.value).toBe('');

      type(t('tripItinerary.title'), 'Night market');
      await submit(form(screen()));

      // Saved on day 2 (the later date), in the evening column.
      expect(onlyItem()).toMatchObject({ title: 'Night market', day_id: 'day-2', day_part: 'evening', family_id: FAMILY, vacation_id: TRIP, created_by: 'user-1' });
      const after = screen();
      expect(columnsHolding(after, 'Night market')).toEqual([6]);
      expect(dialogs(after)).toHaveLength(0);
    });
  });

  describe('a plan on a day', () => {
    const seedPlans = () => {
      db.seed(DAYS, [DAY_1, DAY_2]);
      db.seed(ITEMS, [
        { id: 'item-1', day_id: 'day-1', day_part: 'morning', title: 'Aquarium', start_time: '08:00:00' },
        { id: 'item-2', day_id: 'day-1', day_part: 'morning', kind: 'meal', title: 'Brunch at Odette', start_time: '09:15:00', end_time: '10:30:00', location: 'Odette', cost_cents: 1999, booked: true, notes: 'Window table' },
      ]);
    };

    it('shows each plan with its time, place and cost under its day', () => {
      seedPlans();
      const row = planRow(screen(), 'Brunch at Odette');
      expect(text(row)).toContain('09:15 · Odette · $20');
    });

    it('CONTROL-B319385D409C the edit button opens that plan in the edit dialog, and saving changes that plan only', async () => {
      seedPlans();
      const edits = allByName(screen(), t('a11y.edit'), 'button');
      expect(edits).toHaveLength(2);
      // Sorted by start time: Aquarium (08:00), then Brunch (09:15).
      await click(edits[1]);
      const editing = screen();
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editItem')]);
      expect(field(editing, t('tripItinerary.title')).props.value).toBe('Brunch at Odette');
      expect(field(editing, t('tripItinerary.type')).props.value).toBe('meal');
      expect(field(editing, t('tripItinerary.timeOfDay')).props.value).toBe('morning');
      expect(field(editing, t('tripItinerary.startTime')).props.value).toBe('09:15');
      expect(field(editing, t('tripItinerary.endTime')).props.value).toBe('10:30');
      expect(field(editing, t('tripItinerary.location')).props.value).toBe('Odette');
      expect(field(editing, t('tripItinerary.cost')).props.value).toBe('19.99');
      expect(bookedLabel(editing).box.props.checked).toBe(true);
      expect(field(editing, t('tripItinerary.notes')).props.value).toBe('Window table');

      type(t('tripItinerary.title'), 'Brunch at Flora');
      await submit(form(type(t('tripItinerary.timeOfDay'), 'afternoon')));

      expect(db.table(ITEMS)).toHaveLength(2);
      expect(db.table(ITEMS).find((row) => row.id === 'item-2')).toMatchObject({
        title: 'Brunch at Flora', day_part: 'afternoon', day_id: 'day-1', kind: 'meal', start_time: '09:15', end_time: '10:30',
        location: 'Odette', cost_cents: 1999, booked: true, notes: 'Window table',
      });
      expect(db.table(ITEMS).find((row) => row.id === 'item-1')).toMatchObject({ title: 'Aquarium', day_part: 'morning' });
      expect(h.toasts.success).toHaveLength(1);
      expect(h.toasts.error).toEqual([]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Brunch at Flora')).toBe(true);
      expect(has(after, 'Brunch at Odette')).toBe(false);
    });

    it('CONTROL-B319385D409C an edit the database refuses or fails is reported, and the dialog stays open with what was typed', async () => {
      seedPlans();
      await click(allByName(screen(), t('a11y.edit'), 'button')[1]);
      type(t('tripItinerary.title'), 'Brunch at Flora');

      faultOn = (table, calls) => (table === ITEMS && calls.some((c) => c.method === 'update') ? fail : null);
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([failed]);
      faultOn = null;

      // A write that matched no row (RLS, or the row is gone) is not "saved".
      db.replace(ITEMS, []);
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.editItem')]);
      expect(field(after, t('tripItinerary.title')).props.value).toBe('Brunch at Flora');
      expect(submitButton(after).props.disabled).toBe(false);
    });
  });

  describe('deleting a plan', () => {
    const seedPlans = () => {
      db.seed(DAYS, [DAY_1]);
      db.seed(ITEMS, [
        { id: 'item-1', day_id: 'day-1', day_part: 'morning', title: 'Aquarium', start_time: '08:00:00' },
        { id: 'item-2', day_id: 'day-1', day_part: 'morning', title: 'Brunch at Odette', start_time: '09:15:00' },
      ]);
    };
    const deleteSecond = async () => {
      const deletes = allByName(screen(), t('a11y.delete'), 'button');
      expect(deletes).toHaveLength(2);
      await click(deletes[1]);
    };

    it('CONTROL-B319385D409C CONTROL-EA7B0418D304 edit and delete are on the plan without a hover, so a touch screen and a keyboard reach them', () => {
      seedPlans();
      const row = planRow(screen(), 'Brunch at Odette');
      const holder = nodes(row).find((node) => node.type === 'span' && Array.isArray(node.props.children)
        && node.props.children.some((child: unknown) => isValidElement(child) && child.type === 'button'));
      expect(holder).toBeDefined();
      const classes = String(holder!.props.className).split(/\s+/);
      // `hidden` is display:none: nothing to tap, nothing to tab to.
      expect(classes).not.toContain('hidden');
      expect(classes.filter((name) => name.includes('group-hover:'))).toEqual([]);
      expect(allByName(holder, t('a11y.edit'), 'button')).toHaveLength(1);
      expect(allByName(holder, t('a11y.delete'), 'button')).toHaveLength(1);
    });

    it('CONTROL-EA7B0418D304 the delete button asks first, naming the plan, and a decline deletes nothing', async () => {
      seedPlans();
      h.confirmAnswer = false;
      await deleteSecond();
      expect(asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Brunch at Odette' }), body: t('confirm.cannotBeUndone') }]);
      expect(asked[0].title).toBe('Delete “Brunch at Odette”?');
      expect(writes(ITEMS)).toHaveLength(0);
      expect(db.table(ITEMS)).toHaveLength(2);
      expect(has(screen(), 'Brunch at Odette')).toBe(true);
    });

    it('CONTROL-EA7B0418D304 the delete button, once confirmed, deletes that plan only and takes it off the screen', async () => {
      seedPlans();
      await deleteSecond();
      expect(asked).toHaveLength(1);
      expect(db.table(ITEMS).map((row) => row.id)).toEqual(['item-1']);
      expect(h.toasts.error).toEqual([]);
      const after = screen();
      expect(has(after, 'Brunch at Odette')).toBe(false);
      expect(has(after, 'Aquarium')).toBe(true);
      expect(allByName(after, t('a11y.delete'), 'button')).toHaveLength(1);
    });

    it('CONTROL-EA7B0418D304 a delete the database fails or refuses is reported, and the plan stays on the screen', async () => {
      seedPlans();
      faultOn = (table, calls) => (table === ITEMS && calls.some((c) => c.method === 'delete') ? fail : null);
      await deleteSecond();
      expect(h.toasts.error).toEqual([failed]);
      expect(db.table(ITEMS)).toHaveLength(2);
      expect(has(screen(), 'Brunch at Odette')).toBe(true);
      faultOn = null;

      // A delete that matched no row (RLS, or someone else removed it) did not delete anything.
      db.replace(ITEMS, [db.table(ITEMS)[0]]);
      await deleteSecond();
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(db.table(ITEMS)).toHaveLength(1);
    });
  });

  describe('the add and edit dialog', () => {
    it('CONTROL-7EB0C4CB1890 the dialog closes through its own close, and nothing is saved', async () => {
      const dialog = await addDialogWithTitle('Abandoned');
      expect(dialogs(dialog)).toHaveLength(1);

      (dialogs(dialog)[0].props.onClose as () => void)();

      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(writes(ITEMS)).toHaveLength(0);
      // Reopening starts blank: the abandoned title is gone.
      await click(allByName(after, t('a11y.add'), 'button')[0]);
      expect(field(screen(), t('tripItinerary.title')).props.value).toBe('');
    });

    it('CONTROL-B41BB91540F2 the form saves a new plan with everything typed, files it under its day and closes', async () => {
      await addDialogWithTitle('  Dinner at Luigi  ');
      type(t('tripItinerary.type'), 'reservation');
      type(t('tripItinerary.startTime'), '18:30');
      type(t('tripItinerary.endTime'), '20:00');
      type(t('tripItinerary.location'), '  Luigi, Via Roma  ');
      type(t('tripItinerary.cost'), '42.5');
      (bookedLabel(screen()).box.props.onChange as (event: unknown) => void)({ target: { checked: true } });
      type(t('tripItinerary.notes'), '  Ask for the terrace  ');

      await submit(form(screen()));

      expect(onlyItem()).toMatchObject({
        family_id: FAMILY, vacation_id: TRIP, created_by: 'user-1', day_id: 'day-2', day_part: 'evening', kind: 'reservation',
        title: 'Dinner at Luigi', start_time: '18:30', end_time: '20:00', location: 'Luigi, Via Roma', cost_cents: 4250,
        booked: true, notes: 'Ask for the terrace',
      });
      expect(writes(ITEMS)).toHaveLength(1);
      expect(h.toasts.success).toHaveLength(1);
      expect(h.toasts.error).toEqual([]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(text(planRow(after, 'Dinner at Luigi'))).toContain('18:30 · Luigi, Via Roma · $43');
    });

    it('CONTROL-B41BB91540F2 a plan with only a title saves its optional fields as empty, not as blanks or zero', async () => {
      await addDialogWithTitle('Free afternoon');
      type(t('tripItinerary.location'), '   ');
      type(t('tripItinerary.notes'), '   ');
      await submit(form(screen()));
      expect(onlyItem()).toMatchObject({ title: 'Free afternoon', kind: 'activity', location: null, start_time: null, end_time: null, cost_cents: null, booked: false, notes: null });
    });

    it('CONTROL-B41BB91540F2 a failed or refused save is reported, nothing is added and the dialog stays open', async () => {
      await addDialogWithTitle('Museum');
      faultOn = (table, calls) => (table === ITEMS && calls.some((c) => c.method === 'insert') ? fail : null);
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(db.table(ITEMS)).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.addItineraryItem')]);
      expect(field(after, t('tripItinerary.title')).props.value).toBe('Museum');
      expect(has(after, t('tripItinerary.noDaysPlannedYet'))).toBe(false);
      expect(submitButton(after).props.disabled).toBe(false);
    });

    it('CONTROL-93D3F8E40777 the Title field is required, takes what is typed, and a blank title is refused', async () => {
      const dialog = await openAddOnDayTwoEvening();
      const title = field(dialog, t('tripItinerary.title'));
      expect(title.type).toBe('input');
      expect(title.props.required).toBe(true);

      // Spaces pass the browser's `required`; the handler refuses them.
      await submit(form(type(t('tripItinerary.title'), '   ')));
      expect(h.toasts.error).toEqual([t('tripItinerary.titleRequired')]);
      expect(writes(ITEMS)).toHaveLength(0);
      expect(dialogs(screen())).toHaveLength(1);
      expect(submitButton(screen()).props.disabled).toBe(false);

      const typed = type(t('tripItinerary.title'), 'Lighthouse hike');
      expect(field(typed, t('tripItinerary.title')).props.value).toBe('Lighthouse hike');
      await submit(form(typed));
      expect(onlyItem()).toMatchObject({ title: 'Lighthouse hike' });
      expect(has(screen(), 'Lighthouse hike')).toBe(true);
    });

    it('CONTROL-6898910B64DC the Type select offers every kind of plan and saves the one picked', async () => {
      const dialog = await addDialogWithTitle();
      const kind = field(dialog, t('tripItinerary.type'));
      expect(kind.type).toBe('select');
      expect(kind.props.value).toBe('activity');
      expect(optionValues(kind)).toEqual(['activity', 'reservation', 'meal', 'travel', 'reminder', 'note', 'free_time']);

      const picked = type(t('tripItinerary.type'), 'travel');
      expect(field(picked, t('tripItinerary.type')).props.value).toBe('travel');
      await submit(form(picked));
      expect(onlyItem()).toMatchObject({ kind: 'travel' });
      // The plan is drawn with its kind's mark.
      expect(text(planRow(screen(), 'Harbour walk'))).toContain('🚕');
    });

    it('CONTROL-BC7C9DEA20F7 the Time of day select moves the plan to another column of the same day', async () => {
      const dialog = await addDialogWithTitle();
      const part = field(dialog, t('tripItinerary.timeOfDay'));
      expect(part.type).toBe('select');
      expect(part.props.value).toBe('evening');
      expect(optionValues(part)).toEqual(['morning', 'afternoon', 'evening', 'all_day']);

      const picked = type(t('tripItinerary.timeOfDay'), 'all_day');
      expect(field(picked, t('tripItinerary.timeOfDay')).props.value).toBe('all_day');
      await submit(form(picked));
      expect(onlyItem()).toMatchObject({ day_part: 'all_day', day_id: 'day-2' });
      // On the screen it left the evening column (6) for day 2's "All day" column (7).
      expect(columnsHolding(screen(), 'Harbour walk')).toEqual([7]);
    });

    it('CONTROL-0694EB152155 the Start time field is a time input whose value is saved and shown on the plan', async () => {
      const dialog = await addDialogWithTitle();
      const start = field(dialog, t('tripItinerary.startTime'));
      expect(start.props).toMatchObject({ type: 'time', value: '' });

      const typed = type(t('tripItinerary.startTime'), '07:45');
      expect(field(typed, t('tripItinerary.startTime')).props.value).toBe('07:45');
      await submit(form(typed));
      expect(onlyItem()).toMatchObject({ start_time: '07:45', end_time: null });
      expect(text(planRow(screen(), 'Harbour walk'))).toContain('07:45');
    });

    it('CONTROL-AABD2C4513B4 the End time field is a time input whose value is saved', async () => {
      const dialog = await addDialogWithTitle();
      const end = field(dialog, t('tripItinerary.endTime'));
      expect(end.props).toMatchObject({ type: 'time', value: '' });

      const typed = type(t('tripItinerary.endTime'), '21:10');
      expect(field(typed, t('tripItinerary.endTime')).props.value).toBe('21:10');
      await submit(form(typed));
      expect(onlyItem()).toMatchObject({ end_time: '21:10', start_time: null });
    });

    it('CONTROL-1E5F3F304A91 the Location field is saved trimmed and shown on the plan', async () => {
      const dialog = await addDialogWithTitle();
      const location = field(dialog, t('tripItinerary.location'));
      expect(location.type).toBe('input');
      expect(location.props.value).toBe('');

      const typed = type(t('tripItinerary.location'), ' Pier 39 ');
      expect(field(typed, t('tripItinerary.location')).props.value).toBe(' Pier 39 ');
      await submit(form(typed));
      expect(onlyItem()).toMatchObject({ location: 'Pier 39' });
      expect(text(planRow(screen(), 'Harbour walk'))).toContain('Pier 39');
    });

    it('CONTROL-B47FF69CA049 the Cost field takes dollars and cents, saves cents, and shows the cost on the plan', async () => {
      const dialog = await addDialogWithTitle();
      const cost = field(dialog, t('tripItinerary.cost'));
      expect(cost.props).toMatchObject({ type: 'number', step: '0.01', inputMode: 'decimal', value: '' });

      const typed = type(t('tripItinerary.cost'), '129.99');
      expect(field(typed, t('tripItinerary.cost')).props.value).toBe('129.99');
      await submit(form(typed));
      expect(onlyItem()).toMatchObject({ cost_cents: 12999 });
      expect(text(planRow(screen(), 'Harbour walk'))).toContain('$130');
    });

    it('CONTROL-6F7C8F66EF6C the Booked label names the checkbox it wraps', async () => {
      const { label, box } = bookedLabel(await addDialogWithTitle());
      // The checkbox is inside the label, so the label's text is its name and a tap on the text ticks it.
      expect(text(label).trim()).toBe(t('tripItinerary.booked'));
      expect(box.props.type).toBe('checkbox');
      expect(nodes(label.props.children as ReactNode).filter((node) => node.type === 'input')).toHaveLength(1);
    });

    it('CONTROL-C01DC527846C the Booked checkbox starts unticked, and ticking it saves the plan as booked', async () => {
      const { box } = bookedLabel(await addDialogWithTitle());
      expect(box.props).toMatchObject({ type: 'checkbox', checked: false });

      (box.props.onChange as (event: unknown) => void)({ target: { checked: true } });
      const ticked = screen();
      expect(bookedLabel(ticked).box.props.checked).toBe(true);
      await submit(form(ticked));
      expect(onlyItem()).toMatchObject({ booked: true });
    });

    it('CONTROL-EEE98F328600 the Notes box is saved trimmed', async () => {
      const dialog = await addDialogWithTitle();
      const notes = field(dialog, t('tripItinerary.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.value).toBe('');

      const typed = type(t('tripItinerary.notes'), ' Bring the stroller\nand snacks ');
      expect(field(typed, t('tripItinerary.notes')).props.value).toBe(' Bring the stroller\nand snacks ');
      await submit(form(typed));
      expect(onlyItem()).toMatchObject({ notes: 'Bring the stroller\nand snacks' });
    });

    it('CONTROL-6AA383D90ADC Cancel closes the dialog without saving', async () => {
      const dialog = await addDialogWithTitle('Never mind');
      const cancel = byName(dialog, t('tripItinerary.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(writes(ITEMS)).toHaveLength(0);
      expect(has(after, 'Never mind')).toBe(false);
    });

    it('CONTROL-FA84D75F910A the submit button is the form\u2019s submit, is busy while a save runs, and a second submit meanwhile adds nothing', async () => {
      const dialog = await addDialogWithTitle('Sunset cruise');
      const idle = submitButton(dialog);
      expect(idle.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });
      expect(text(idle).trim()).not.toBe('');

      const first = submit(form(dialog));
      const busy = screen();
      expect(submitButton(busy).props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      // The Enter key submits without touching the disabled button.
      const second = submit(form(busy));
      await first;
      await second;
      await settle();

      expect(onlyItem()).toMatchObject({ title: 'Sunset cruise' });
      expect(writes(ITEMS)).toHaveLength(1);
      expect(h.toasts.success).toHaveLength(1);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Sunset cruise')).toBe(true);
    });
  });
});
