// components/modules/trips-module.tsx — the Trip Planner. A family keeps its
// trips (name, destination, dates, status, travellers, notes); each trip holds
// a checklist in four sections (packing, to-dos, reservations, documents) that
// anyone in the family ticks and a manager adds to or removes from. Every
// control on the list, the trip page and the two dialogs is driven here the way
// a user would: click, type, pick, submit; and the outcome is read back from
// the database, the screen and the toasts.
//
// The REAL TripsModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, app context, toast, confirm, the locale provider and the
// UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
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
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The avatar is a decorative disc of initials beside a name that is already
// written out; without it a traveller chip reads as the name alone.
vi.mock('@/components/ui/avatar', () => ({ Avatar: () => null }));
// The shared ErrorState with its retry button, so the retry is reachable as the
// user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { TripsModule } = await import('@/components/modules/trips-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

let db: ReturnType<typeof createInMemorySupabase>;

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'adult', is_active: true, color: null, birthday: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-25T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({
    defaults: {
      trips: { status: 'planning', traveler_ids: [], notes: null, destination: null, start_date: null, end_date: null },
      trip_items: { is_done: false, details: null, assignee_id: null, sort_order: 0, due_at: null },
    },
  });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = (): ReactNode => render(h.hooks, createElement(TripsModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const failing = (table: string, method: string) => { h.fault = (name, calls) => (name === table && calls.includes(method) ? fail : null); };

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
/** The form's own submit button. */
function submitButton(tree: ReactNode): Node {
  const buttons = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
}
/** A trip's card on the list: the button that carries its name as a heading. */
function card(tree: ReactNode, name: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'button'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'h3' && text(child) === name));
  expect(found).toHaveLength(1);
  return found[0];
}
const cardNames = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h3' && node.props.className === 'font-semibold text-fg truncate').map(text);
const heading = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h1').map(text);
/** A checklist section on the trip page, by the heading the user reads. */
function section(tree: ReactNode, title: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div'
    && (node.props.className as string | undefined)?.startsWith('rounded-2xl bg-surface/50 border border-border p-5')
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'h3' && text(child).trim().startsWith(title)));
  expect(found).toHaveLength(1);
  return found[0];
}
const itemLabels = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li').map((li) => text(li));

const LAKE = { id: 'trip-1', family_id: FAMILY, name: 'Lake week', destination: 'Tahoe', start_date: '2026-11-07', end_date: '2026-11-14', status: 'planning', traveler_ids: ['member-1'], notes: 'Book the boat' };
const CAMP = { id: 'trip-2', family_id: FAMILY, name: 'Old camp', start_date: '2026-08-01', end_date: '2026-08-05', status: 'completed' };

function seedTrips(items: Record<string, unknown>[] = []) {
  db.seed('trips', [CAMP, LAKE]);
  db.seed('trip_items', items.map((item, i) => ({ family_id: FAMILY, trip_id: 'trip-1', kind: 'packing', sort_order: i, is_done: false, ...item })));
}
async function openTrip(name = 'Lake week'): Promise<ReactNode> {
  await click(card(screen(), name));
  return screen();
}
async function newTripDialog(): Promise<ReactNode> {
  await click(byName(nodes(screen()).find((node) => node.type === 'header'), new RegExp(`${t('trips.newTrip')}$`)));
  return screen();
}
async function addDialog(sectionTitle: string): Promise<ReactNode> {
  await click(byName(section(screen(), sectionTitle), 'Add'));
  return screen();
}

describe('the trip planner', () => {
  describe('the list of trips', () => {
    it('CONTROL-E0584E397DEF a failed read shows the error with a retry that re-reads the trips and their checklists', async () => {
      seedTrips([{ id: 'item-1', label: 'Passports' }]);
      h.readErrors = { trip_items: 'network down' };
      const broken = screen();
      expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain('network down');
      expect(has(broken, 'Lake week')).toBe(false);

      await click(byName(broken, 'Try again', 'button'));

      expect(h.refreshes).toEqual(['trips', 'trip_items']);
      const healed = screen();
      expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
      expect(cardNames(healed)).toEqual(['Lake week']);
    });

    it('CONTROL-AF88A61A45C5 the Upcoming tab hides trips that are finished or over', async () => {
      seedTrips();
      await click(byName(screen(), t('trips.allTrips')));
      expect(cardNames(screen())).toEqual(['Old camp', 'Lake week']);

      await click(byName(screen(), t('trips.upcoming')));

      expect(cardNames(screen())).toEqual(['Lake week']);
    });

    it('CONTROL-535F1AFC3AC7 the All trips tab brings the finished trips back', async () => {
      seedTrips();
      expect(cardNames(screen())).toEqual(['Lake week']);

      await click(byName(screen(), t('trips.allTrips')));

      const all = screen();
      expect(cardNames(all)).toEqual(['Old camp', 'Lake week']);
      expect(has(card(all, 'Old camp'), t('tripStatus.completed'))).toBe(true);
    });

    it('CONTROL-695733238A81 a trip card shows the trip at a glance and opens that trip', async () => {
      seedTrips([{ id: 'item-1', label: 'Passports', is_done: true }, { id: 'item-2', label: 'Sunscreen' }]);
      await click(byName(screen(), t('trips.allTrips')));
      const list = screen();
      const lake = text(card(list, 'Lake week'));
      expect(lake).toContain('Tahoe');
      expect(lake).toContain('Nov 7 – Nov 14, 2026');
      expect(lake).toContain(`13 days ${t('trips.toGo')}`);
      expect(lake).toContain(`1/2 ${t('trips.checklistDone')}`);

      await click(card(list, 'Old camp'));
      expect(heading(screen())).toEqual(['Old camp']);

      await click(byName(screen(), t('trips.allTrips')));
      await click(card(screen(), 'Lake week'));
      const page = screen();
      expect(heading(page)).toEqual(['Lake week']);
      expect(has(page, 'Book the boat')).toBe(true);
      expect(has(page, '8 days')).toBe(true);
      expect(has(page, '1/2 done')).toBe(true);
    });

    it('CONTROL-695733238A81 a trip that is cancelled or completed does not count down to its start, on its card or its page', async () => {
      db.seed('trips', [
        { id: 'trip-3', family_id: FAMILY, name: 'Called off', start_date: '2026-11-07', end_date: '2026-11-14', status: 'cancelled' },
        { id: 'trip-4', family_id: FAMILY, name: 'Cut short', start_date: '2026-11-07', end_date: '2026-11-14', status: 'completed' },
        { id: 'trip-5', family_id: FAMILY, name: 'Off today', start_date: '2026-10-25', end_date: '2026-10-27', status: 'cancelled' },
        { ...LAKE, status: 'booked' },
      ]);
      await click(byName(screen(), t('trips.allTrips')));
      const list = screen();
      expect(text(card(list, 'Lake week'))).toContain(`13 days ${t('trips.toGo')}`);
      expect(text(card(list, 'Called off'))).not.toContain(t('trips.toGo'));
      expect(text(card(list, 'Cut short'))).not.toContain(t('trips.toGo'));

      await click(card(list, 'Called off'));
      expect(heading(screen())).toEqual(['Called off']);
      expect(has(screen(), t('trips.toGo'))).toBe(false);
      await click(byName(screen(), t('trips.allTrips')));

      await click(card(screen(), 'Cut short'));
      expect(heading(screen())).toEqual(['Cut short']);
      expect(has(screen(), t('trips.toGo'))).toBe(false);
      await click(byName(screen(), t('trips.allTrips')));

      await click(card(screen(), 'Off today'));
      expect(heading(screen())).toEqual(['Off today']);
      expect(has(screen(), t('trips.startsToday'))).toBe(false);
      await click(byName(screen(), t('trips.allTrips')));

      // A trip that is still on keeps its countdown.
      await click(card(screen(), 'Lake week'));
      expect(has(screen(), `13 days ${t('trips.toGo')}`)).toBe(true);
    });

    it('CONTROL-8D3A0E69DBC8 the header New trip button opens a blank New trip dialog, and only for a manager', async () => {
      seedTrips();
      const header = nodes(screen()).find((node) => node.type === 'header');
      await click(byName(header, new RegExp(`${t('trips.newTrip')}$`)));

      const open = screen();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.newTrip')]);
      expect(field(open, t('trips.tripName')).props.value).toBe('');
      expect(field(open, t('trips.status')).props.value).toBe('planning');

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'teen' });
      expect(allByName(screen(), new RegExp(`${t('trips.newTrip')}$`))).toHaveLength(0);
    });

    it('CONTROL-EB3E2A2C33EC the empty list offers a manager a New trip button that opens the dialog', async () => {
      const empty = screen();
      expect(has(empty, t('dialogTitle.noUpcomingTrips'))).toBe(true);
      const buttons = allByName(empty, new RegExp(`${t('trips.newTrip')}$`));
      // The header's, then the empty state's.
      expect(buttons).toHaveLength(2);

      await click(buttons[1]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.newTrip')]);

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'child' });
      const viewer = screen();
      expect(has(viewer, t('uiText.noTripsArePlannedYet'))).toBe(true);
      expect(allByName(viewer, new RegExp(`${t('trips.newTrip')}$`))).toHaveLength(0);
    });
  });

  describe('the trip dialog', () => {
    it('CONTROL-14920A21EAB7 closing the trip dialog dismisses it without saving', async () => {
      const open = await newTripDialog();
      change(field(open, t('trips.tripName')), 'Ski weekend');

      (dialogs(screen())[0].props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('trips')).toHaveLength(0);
    });

    it('CONTROL-4C705F944EAE the Cancel button closes the trip dialog without saving', async () => {
      const open = await newTripDialog();
      change(field(open, t('trips.tripName')), 'Ski weekend');
      const cancel = byName(form(screen()), t('trips.cancel'));
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('trips')).toEqual([]);
    });

    it('CONTROL-63210403BA0B submitting the trip form creates the trip for this family, and reports a write the database refuses', async () => {
      const open = await newTripDialog();
      change(field(open, t('trips.tripName')), 'Ski weekend');
      failing('trips', 'insert');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([failed]);
      expect(db.table('trips')).toEqual([]);
      // The dialog stays, with what was typed.
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.newTrip')]);
      expect(field(screen(), t('trips.tripName')).props.value).toBe('Ski weekend');

      h.fault = null;
      await submit(form(screen()));

      expect(db.table('trips')).toHaveLength(1);
      expect(db.table('trips')[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', name: 'Ski weekend', destination: null,
        start_date: null, end_date: null, status: 'planning', traveler_ids: [], notes: null,
      });
      expect(h.toasts.success).toEqual(['Trip created']);
      expect(dialogs(screen())).toHaveLength(0);
      expect(cardNames(screen())).toEqual(['Ski weekend']);
    });

    it('CONTROL-2CED7323974A the trip name is required, and is saved trimmed', async () => {
      const open = await newTripDialog();
      const name = field(open, t('trips.tripName'));
      expect(name.type).toBe('input');
      change(name, '   ');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('tripsModule.tripNameIsRequired')]);
      expect(writes('trips')).toHaveLength(0);

      change(field(screen(), t('trips.tripName')), '  Ski weekend ');
      expect(field(screen(), t('trips.tripName')).props.value).toBe('  Ski weekend ');
      await submit(form(screen()));

      expect(db.table('trips').map((row) => row.name)).toEqual(['Ski weekend']);
      expect(cardNames(screen())).toEqual(['Ski weekend']);
    });

    it('CONTROL-6B46054A19C1 the destination is saved and shown on the trip card', async () => {
      const open = await newTripDialog();
      change(field(open, t('trips.tripName')), 'Ski weekend');
      const destination = field(screen(), t('trips.destination'));
      expect(destination.type).toBe('input');
      change(destination, ' Zermatt ');
      await submit(form(screen()));

      expect(db.table('trips')[0].destination).toBe('Zermatt');
      expect(text(card(screen(), 'Ski weekend'))).toContain('Zermatt');
    });

    it('CONTROL-17E5940BCCC4 the start date is a date field, saved as written and shown on the card', async () => {
      const open = await newTripDialog();
      change(field(open, t('trips.tripName')), 'Ski weekend');
      const start = field(screen(), t('trips.startDate'));
      expect(start.props.type).toBe('date');
      change(start, '2026-12-05');
      expect(field(screen(), t('trips.startDate')).props.value).toBe('2026-12-05');
      await submit(form(screen()));

      expect(db.table('trips')[0]).toMatchObject({ start_date: '2026-12-05', end_date: null });
      const saved = text(card(screen(), 'Ski weekend'));
      expect(saved).toContain('Dec 5');
      expect(saved).toContain(`41 days ${t('trips.toGo')}`);
    });

    it('CONTROL-EA3DFD77D471 the end date is a date field, saved as written and shown as the end of the range', async () => {
      const open = await newTripDialog();
      change(field(open, t('trips.tripName')), 'Ski weekend');
      change(field(screen(), t('trips.startDate')), '2026-12-05');
      const end = field(screen(), t('trips.endDate'));
      expect(end.props.type).toBe('date');
      change(end, '2026-12-09');
      expect(field(screen(), t('trips.endDate')).props.value).toBe('2026-12-09');
      await submit(form(screen()));

      expect(db.table('trips')[0]).toMatchObject({ start_date: '2026-12-05', end_date: '2026-12-09' });
      expect(text(card(screen(), 'Ski weekend'))).toContain('Dec 5 – Dec 9, 2026');
    });

    it('CONTROL-EA3DFD77D471 an end date before the start date is refused, on a new trip and on an edit, and nothing is saved', async () => {
      const open = await newTripDialog();
      change(field(open, t('trips.tripName')), 'Ski weekend');
      change(field(screen(), t('trips.startDate')), '2026-12-09');
      change(field(screen(), t('trips.endDate')), '2026-12-05');
      await submit(form(screen()));

      expect(h.toasts.error).toEqual([t('tripsModule.endDateBeforeStart')]);
      expect(t('tripsModule.endDateBeforeStart')).toBe('The end date can’t be before the start date.');
      expect(writes('trips')).toHaveLength(0);
      expect(h.toasts.success).toEqual([]);
      // The dialog stays open with the dates as typed, to be put right.
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.newTrip')]);
      expect(field(screen(), t('trips.endDate')).props.value).toBe('2026-12-05');

      // A one-day trip (the same day twice) is a trip.
      change(field(screen(), t('trips.endDate')), '2026-12-09');
      await submit(form(screen()));
      expect(db.table('trips')[0]).toMatchObject({ start_date: '2026-12-09', end_date: '2026-12-09' });

      await click(card(screen(), 'Ski weekend'));
      await click(byName(screen(), t('trips.editTrip')));
      change(field(screen(), t('trips.startDate')), '2026-12-20');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('tripsModule.endDateBeforeStart'), t('tripsModule.endDateBeforeStart')]);
      expect(db.table('trips')[0]).toMatchObject({ start_date: '2026-12-09', end_date: '2026-12-09' });
    });

    it('CONTROL-0BC8B8B463CF the status select offers the five statuses and saves the one picked', async () => {
      const open = await newTripDialog();
      change(field(open, t('trips.tripName')), 'Ski weekend');
      const status = field(screen(), t('trips.status'));
      expect(status.type).toBe('select');
      expect(optionValues(status)).toEqual(['planning', 'booked', 'active', 'completed', 'cancelled']);
      expect(text(nodes(status.props.children as ReactNode).find((node) => node.props.value === 'booked'))).toBe(t('tripStatus.booked'));
      change(status, 'booked');
      expect(field(screen(), t('trips.status')).props.value).toBe('booked');
      await submit(form(screen()));

      expect(db.table('trips')[0].status).toBe('booked');
      expect(text(card(screen(), 'Ski weekend'))).toContain(t('tripStatus.booked'));
    });

    it('CONTROL-634F4337E20A a traveller chip adds that member to the trip, and a second tap takes them off', async () => {
      const open = await newTripDialog();
      change(field(open, t('trips.tripName')), 'Ski weekend');
      expect(byName(form(screen()), 'Ada').props.type).toBe('button');
      await click(byName(form(screen()), 'Ben'));
      await click(byName(form(screen()), 'Ada'));
      // Chosen chips are the filled ones.
      expect(byName(form(screen()), 'Ben').props.className).toContain('bg-brand text-white');
      await click(byName(form(screen()), 'Ada'));
      expect(byName(form(screen()), 'Ada').props.className).not.toContain('bg-brand text-white');
      await submit(form(screen()));

      expect(db.table('trips')[0].traveler_ids).toEqual(['member-2']);
      await click(card(screen(), 'Ski weekend'));
      const chips = nodes(screen()).filter((node) => node.type === 'span' && (node.props.className as string | undefined)?.includes('rounded-full px-2 py-0.5')).map(text);
      expect(chips).toEqual(['Ben']);
    });

    it('CONTROL-B0126AA85BCF the notes are saved trimmed and shown on the trip page', async () => {
      const open = await newTripDialog();
      change(field(open, t('trips.tripName')), 'Ski weekend');
      const notes = field(screen(), t('trips.notes'));
      expect(notes.type).toBe('textarea');
      change(notes, ' Rent skis on day one ');
      await submit(form(screen()));

      expect(db.table('trips')[0].notes).toBe('Rent skis on day one');
      await click(card(screen(), 'Ski weekend'));
      expect(nodes(screen()).filter((node) => node.type === 'p').map(text)).toContain('Rent skis on day one');
    });

    it('CONTROL-4984EB852E93 the submit button is the form\'s submit, names what it does, and is disabled while the trip saves', async () => {
      const open = await newTripDialog();
      const create = submitButton(open);
      expect(text(create)).toBe('Create trip');
      expect(create.props.disabled).toBe(false);
      change(field(open, t('trips.tripName')), 'Ski weekend');

      const during: { label: string; disabled: unknown }[] = [];
      h.fault = (table, calls) => {
        if (table === 'trips' && calls.includes('insert')) {
          const pending = submitButton(screen());
          during.push({ label: text(pending), disabled: pending.props.disabled });
        }
        return null;
      };
      await submit(form(screen()));

      expect(during).toEqual([{ label: 'Saving…', disabled: true }]);
      expect(db.table('trips').map((row) => row.name)).toEqual(['Ski weekend']);

      // On an existing trip the same button saves the changes.
      await click(card(screen(), 'Ski weekend'));
      await click(byName(screen(), t('trips.editTrip')));
      expect(text(submitButton(screen()))).toBe('Save changes');
    });
  });

  describe('a trip page', () => {
    it('CONTROL-16EC03487CEF the back button returns to the list of trips', async () => {
      seedTrips();
      const page = await openTrip();
      expect(heading(page)).toEqual(['Lake week']);
      expect(cardNames(page)).toEqual([]);

      await click(byName(page, t('trips.allTrips')));

      const list = screen();
      expect(heading(list)).toEqual([]);
      expect(cardNames(list)).toEqual(['Lake week']);
    });

    it('CONTROL-2E575CF4E003 the edit button opens the trip in the dialog, saves the changes and shows them', async () => {
      seedTrips();
      const page = await openTrip();
      const edit = byName(page, t('trips.editTrip'));
      expect(edit.type).toBe('button');
      await click(edit);

      const editing = screen();
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editTrip')]);
      expect(field(editing, t('trips.tripName')).props.value).toBe('Lake week');
      expect(field(editing, t('trips.destination')).props.value).toBe('Tahoe');
      expect(field(editing, t('trips.startDate')).props.value).toBe('2026-11-07');
      expect(field(editing, t('trips.endDate')).props.value).toBe('2026-11-14');
      expect(field(editing, t('trips.notes')).props.value).toBe('Book the boat');
      expect(byName(form(editing), 'Ada').props.className).toContain('bg-brand text-white');

      change(field(editing, t('trips.tripName')), 'Lake fortnight');
      change(field(screen(), t('trips.endDate')), '2026-11-21');
      await submit(form(screen()));

      expect(db.table('trips')).toHaveLength(2);
      expect(db.table('trips').find((row) => row.id === 'trip-1')).toMatchObject({ name: 'Lake fortnight', end_date: '2026-11-21', destination: 'Tahoe', traveler_ids: ['member-1'] });
      expect(h.toasts.success).toEqual(['Trip updated']);
      const saved = screen();
      expect(dialogs(saved)).toHaveLength(0);
      expect(heading(saved)).toEqual(['Lake fortnight']);
      expect(has(saved, 'Nov 7 – Nov 21, 2026')).toBe(true);

      // A save that matched no row (RLS, or the trip is gone) is not "updated".
      await click(byName(screen(), t('trips.editTrip')));
      db.replace('trips', []);
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([notSaved]);
      expect(h.toasts.success).toHaveLength(1);

      resetHookSlots(h.hooks);
      h.rows = {};
      db.replace('trips', [LAKE]);
      Object.assign(h.app, { role: 'teen' });
      expect(allByName(await openTrip(), t('trips.editTrip'))).toHaveLength(0);
    });

    it('CONTROL-D5E0E052DE6B the delete button removes the trip after a confirm, leaves it on a decline, and reports a failure', async () => {
      seedTrips();
      const page = await openTrip();

      h.confirmAnswer = false;
      await click(byName(page, t('trips.deleteTrip')));
      expect(writes('trips')).toHaveLength(0);
      expect(heading(screen())).toEqual(['Lake week']);

      h.confirmAnswer = true;
      failing('trips', 'delete');
      await click(byName(screen(), t('trips.deleteTrip')));
      expect(h.toasts.error).toEqual([failed]);
      expect(db.table('trips')).toHaveLength(2);
      expect(heading(screen())).toEqual(['Lake week']);

      h.fault = null;
      await click(byName(screen(), t('trips.deleteTrip')));
      expect(db.table('trips').map((row) => row.id)).toEqual(['trip-2']);
      expect(h.toasts.success).toEqual([t('tripsModule.tripDeleted')]);
      const list = screen();
      expect(heading(list)).toEqual([]);
      expect(has(list, 'Lake week')).toBe(false);

      resetHookSlots(h.hooks);
      h.rows = {};
      db.replace('trips', [LAKE]);
      Object.assign(h.app, { role: 'caregiver' });
      expect(allByName(await openTrip(), t('trips.deleteTrip'))).toHaveLength(0);
    });

    it('CONTROL-72B2864CD446 each section\'s Add button opens the dialog for that kind of item, and only a manager has it', async () => {
      seedTrips();
      await openTrip();

      expect(dialogTitles(await addDialog(t('tripItemKind.reservation')))).toEqual([t('tripItemKind.addReservation')]);
      change(field(screen(), t('trips.item')), 'Ferry tickets');
      await submit(form(screen()));
      expect(db.table('trip_items').map((row) => [row.label, row.kind])).toEqual([['Ferry tickets', 'reservation']]);

      expect(dialogTitles(await addDialog(t('tripItemKind.todo')))).toEqual([t('tripItemKind.addTodo')]);
      // A fresh dialog, not the last item's text.
      expect(field(screen(), t('trips.item')).props.value).toBe('');
      change(field(screen(), t('trips.item')), 'Stop the post');
      await submit(form(screen()));
      expect(db.table('trip_items').map((row) => [row.label, row.kind])).toEqual([['Ferry tickets', 'reservation'], ['Stop the post', 'todo']]);

      const page = screen();
      expect(itemLabels(section(page, t('tripItemKind.reservation')))).toEqual(['Ferry tickets']);
      expect(itemLabels(section(page, t('tripItemKind.todo')))).toEqual(['Stop the post']);
      expect(has(section(page, t('tripItemKind.packing')), t('trips.nothingHereYet'))).toBe(true);
      expect(allByName(page, 'Add')).toHaveLength(4);

      resetHookSlots(h.hooks);
      h.rows = {};
      Object.assign(h.app, { role: 'teen' });
      expect(allByName(await openTrip(), 'Add')).toHaveLength(0);
    });

    it('CONTROL-775140D39BD1 the tick box marks an item done and not done, for any member, and reports a tick that did not save', async () => {
      seedTrips([{ id: 'item-1', label: 'Passports' }, { id: 'item-2', label: 'Sunscreen' }]);
      Object.assign(h.app, { role: 'teen' });
      const page = await openTrip();
      expect(allByName(page, t('uiText.markDone'))).toHaveLength(2);

      await click(allByName(page, t('uiText.markDone'))[1]);
      expect(db.table('trip_items').map((row) => [row.id, row.is_done])).toEqual([['item-1', false], ['item-2', true]]);
      const ticked = screen();
      expect(has(ticked, '1/2 done')).toBe(true);
      expect(allByName(ticked, t('uiText.markDone'))).toHaveLength(1);

      await click(byName(ticked, t('uiText.markNotDone')));
      expect(db.table('trip_items').map((row) => row.is_done)).toEqual([false, false]);
      expect(has(screen(), '0/2 done')).toBe(true);
      expect(h.toasts.error).toEqual([]);

      failing('trip_items', 'update');
      await click(allByName(screen(), t('uiText.markDone'))[0]);
      expect(h.toasts.error).toEqual([failed]);
      expect(allByName(screen(), t('uiText.markNotDone'))).toHaveLength(0);

      h.fault = null;
      db.replace('trip_items', []);
      await click(allByName(screen(), t('uiText.markDone'))[0]);
      expect(h.toasts.error).toEqual([failed, notSaved]);
    });

    it('CONTROL-B8A863BE1F69 the remove button deletes that item after a confirm, leaves it on a decline, and is a manager\'s only', async () => {
      seedTrips([{ id: 'item-1', label: 'Passports' }, { id: 'item-2', label: 'Sunscreen' }]);
      const page = await openTrip();
      expect(allByName(page, t('trips.remove'))).toHaveLength(2);

      h.confirmAnswer = false;
      await click(allByName(page, t('trips.remove'))[1]);
      expect(writes('trip_items')).toHaveLength(0);

      h.confirmAnswer = true;
      failing('trip_items', 'delete');
      await click(allByName(screen(), t('trips.remove'))[1]);
      expect(h.toasts.error).toEqual([failed]);
      expect(db.table('trip_items')).toHaveLength(2);

      h.fault = null;
      await click(allByName(screen(), t('trips.remove'))[1]);
      expect(db.table('trip_items').map((row) => row.label)).toEqual(['Passports']);
      expect(itemLabels(screen())).toEqual(['Passports']);

      resetHookSlots(h.hooks);
      h.rows = {};
      Object.assign(h.app, { role: 'teen' });
      expect(allByName(await openTrip(), t('trips.remove'))).toHaveLength(0);
    });
  });

  describe('the checklist item dialog', () => {
    it('CONTROL-893EDE7E870F closing the item dialog dismisses it without saving', async () => {
      seedTrips();
      await openTrip();
      const open = await addDialog(t('tripItemKind.packing'));
      expect(dialogTitles(open)).toEqual([t('tripItemKind.addPacking')]);
      change(field(open, t('trips.item')), 'Sunscreen');

      (dialogs(screen())[0].props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('trip_items')).toHaveLength(0);
    });

    it('CONTROL-2B1AE2912CEC the Cancel button closes the item dialog without saving', async () => {
      seedTrips();
      await openTrip();
      const open = await addDialog(t('tripItemKind.packing'));
      change(field(open, t('trips.item')), 'Sunscreen');
      const cancel = byName(form(screen()), t('trips.cancel'));
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('trip_items')).toEqual([]);
    });

    it('CONTROL-E52B288717CA submitting the item form adds the item to this trip at the end of its checklist, and reports a refused write', async () => {
      seedTrips([{ id: 'item-1', label: 'Passports' }, { id: 'item-2', label: 'Tickets', kind: 'document' }]);
      await openTrip();
      const open = await addDialog(t('tripItemKind.document'));
      change(field(open, t('trips.item')), 'Insurance letter');
      failing('trip_items', 'insert');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([failed]);
      expect(db.table('trip_items')).toHaveLength(2);
      expect(dialogTitles(screen())).toEqual([t('tripItemKind.addDocument')]);
      expect(field(screen(), t('trips.item')).props.value).toBe('Insurance letter');

      h.fault = null;
      await submit(form(screen()));

      expect(db.table('trip_items')).toHaveLength(3);
      expect(db.table('trip_items')[2]).toMatchObject({
        family_id: FAMILY, trip_id: 'trip-1', kind: 'document', label: 'Insurance letter',
        details: null, assignee_id: null, sort_order: 2, created_by: 'user-1',
      });
      expect(h.toasts.success).toEqual([t('tripsModule.itemAdded')]);
      const saved = screen();
      expect(dialogs(saved)).toHaveLength(0);
      expect(itemLabels(section(saved, t('tripItemKind.document')))).toEqual(['Tickets', 'Insurance letter']);
    });

    it('CONTROL-4DA8FB6E54D4 the item label is required, and is saved trimmed', async () => {
      seedTrips();
      await openTrip();
      const open = await addDialog(t('tripItemKind.packing'));
      const label = field(open, t('trips.item'));
      expect(label.type).toBe('input');
      change(label, '  ');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('tripsModule.labelIsRequired')]);
      expect(writes('trip_items')).toHaveLength(0);

      change(field(screen(), t('trips.item')), ' Sunscreen  ');
      expect(field(screen(), t('trips.item')).props.value).toBe(' Sunscreen  ');
      await submit(form(screen()));

      expect(db.table('trip_items').map((row) => row.label)).toEqual(['Sunscreen']);
      expect(itemLabels(screen())).toEqual(['Sunscreen']);
    });

    it('CONTROL-14163C060570 the item details are saved trimmed and shown under the item', async () => {
      seedTrips();
      await openTrip();
      const open = await addDialog(t('tripItemKind.reservation'));
      change(field(open, t('trips.item')), 'Hotel');
      const details = field(screen(), t('trips.details'));
      expect(details.type).toBe('input');
      change(details, ' Conf #A1B2 ');
      await submit(form(screen()));

      expect(db.table('trip_items')[0].details).toBe('Conf #A1B2');
      expect(itemLabels(screen())).toEqual(['HotelConf #A1B2']);
    });

    it('CONTROL-A7561D0FC4E0 the Assign to select offers Anyone and each member, and the assignee is shown under the item', async () => {
      seedTrips();
      await openTrip();
      const open = await addDialog(t('tripItemKind.todo'));
      change(field(open, t('trips.item')), 'Stop the post');
      const assignee = field(screen(), t('trips.assignTo'));
      expect(assignee.type).toBe('select');
      expect(assignee.props.value).toBe('');
      expect(optionValues(assignee)).toEqual(['', 'member-1', 'member-2']);
      expect(nodes(assignee.props.children as ReactNode).filter((node) => node.type === 'option').map(text)).toEqual([t('trips.anyone'), 'Ada', 'Ben']);
      change(assignee, 'member-2');
      expect(field(screen(), t('trips.assignTo')).props.value).toBe('member-2');
      await submit(form(screen()));

      expect(db.table('trip_items')[0].assignee_id).toBe('member-2');
      expect(itemLabels(screen())).toEqual(['Stop the postBen']);
    });

    it('CONTROL-44E64DCCBB0D the Add item button is the form\'s submit and is disabled while the item saves', async () => {
      seedTrips();
      await openTrip();
      const open = await addDialog(t('tripItemKind.packing'));
      const add = submitButton(open);
      expect(text(add)).toBe('Add item');
      expect(add.props.disabled).toBe(false);
      change(field(open, t('trips.item')), 'Sunscreen');

      const during: { label: string; disabled: unknown }[] = [];
      h.fault = (table, calls) => {
        if (table === 'trip_items' && calls.includes('insert')) {
          const pending = submitButton(screen());
          during.push({ label: text(pending), disabled: pending.props.disabled });
        }
        return null;
      };
      await submit(form(screen()));

      expect(during).toEqual([{ label: 'Saving…', disabled: true }]);
      expect(db.table('trip_items').map((row) => row.label)).toEqual(['Sunscreen']);
      expect(itemLabels(screen())).toEqual(['Sunscreen']);
    });
  });
});
