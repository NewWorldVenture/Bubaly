// components/family/driving-safety-view.tsx — the Driving Safety page. A family
// logs a trip by hand (driver, when, distance, top speed, hard brakes, rapid
// accelerations, seconds on the phone), the page scores it 0–100 and lists the
// trips a reader may see with an average; a parent or adult may delete one.
//
// The REAL DrivingSafetyView, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, confirm, the locale
// provider and the UI primitives (plain host elements). `driving_trips` is not in the
// realtime publication (lib/realtime/published-tables.ts), so the harness's
// screen changes only when the page itself re-reads, as in the browser.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { REALTIME_TABLES } from '@/lib/realtime/published-tables';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const ask = vi.hoisted(() => ({ asked: [] as { title: string; body?: string }[], answer: true }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The app's confirm dialog: what it was asked, and the answer the test gives.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { ask.asked.push(request); return ask.answer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as
// the user sees it (the harness's own stub draws the message only).
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { DrivingSafetyView } = await import('@/components/family/driving-safety-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const TEO = { id: 'member-2', display_name: 'Teo', role: 'teen', is_active: true, color: null, birthday: null };
const TRIP_DEFAULTS = {
  family_id: FAMILY, member_id: null, label: null, ended_at: null, distance_miles: 0, max_mph: 0, hard_brakes: 0,
  rapid_accels: 0, phone_use_seconds: 0, score: 100, notes: null, created_by: 'user-1',
};
// Teo's is the newer and the worse: 100 − 2·4 − 1·3 − (60/30)·2 − (81−75)·1.5 = 76.
const TEOS_TRIP = { id: 'trip-teo', member_id: 'member-2', label: 'Late practice', started_at: '2026-10-09T21:30:00Z', distance_miles: 12.5, max_mph: 81, hard_brakes: 2, rapid_accels: 1, phone_use_seconds: 60, score: 76 };
const ADAS_TRIP = { id: 'trip-ada', member_id: 'member-1', label: null, started_at: '2026-10-08T07:15:00Z', distance_miles: 3.5, max_mph: 40, score: 100 };

function as(role: 'parent' | 'teen') {
  Object.assign(h.app, { role });
  h.app.selfMember = role === 'parent' ? ADA : TEO;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { driving_trips: TRIP_DEFAULTS } });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.app.members = [ADA, TEO];
  as('parent');
  ask.asked = []; ask.answer = true;
  // The browser's own dialog is not how this page asks.
  vi.stubGlobal('confirm', () => { throw new Error('window.confirm was used'); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(DrivingSafetyView));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const inserts = () => h.calls.filter((call) => call.table === 'driving_trips' && call.calls.includes('insert'));
const deletes = () => h.calls.filter((call) => call.table === 'driving_trips' && call.calls.includes('delete'));
const saved = () => db.table('driving_trips');

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
/** The score the dialog shows before saving, read from the box that names it. */
function preview(tree: ReactNode): string {
  const box = nodes(dialogs(tree)[0]).find((node) => node.type === 'div' && text(node).startsWith(t('drivingSafety.safetyScore')));
  if (!box) throw new Error('no safety score preview');
  return text(box).slice(t('drivingSafety.safetyScore').length);
}

/** Open the Log a Trip dialog from the page header. */
async function openDialog(): Promise<ReactNode> {
  await click(byName(screen(), t('drivingSafety.logTrip'), 'button'));
  const tree = screen();
  expect(dialogTitles(tree)).toEqual(['Log a Trip']);
  return tree;
}
/** Type into the field labelled `label`, and return the screen that results. */
function type(tree: ReactNode, label: string, value: string): ReactNode {
  change(field(tree, label), value);
  return screen();
}

describe('the driving safety page', () => {
  it('is not kept live by the database, so what the screen shows after a write is the page\'s own doing', () => {
    expect(REALTIME_TABLES.has('driving_trips')).toBe(false);
  });

  it('lists each trip a parent may read with its driver, figures and score, under the average', () => {
    db.seed('driving_trips', [TEOS_TRIP, ADAS_TRIP]);
    const tree = screen();
    const stats = nodes(tree).filter((node) => node.type === 'div' && typeof node.props.className === 'string' && node.props.className.startsWith('rounded-2xl')).map((node) => text(node));
    expect(stats).toEqual(['Avg score88', 'Trips2', 'Miles16']);
    const rows = nodes(tree).filter((node) => node.type === 'div' && typeof node.props.className === 'string' && node.props.className.startsWith('group ')).map((node) => text(node));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Late practice');
    expect(rows[0]).toContain('76');
    // 21:30 UTC, read on the family's (UTC) clock whatever this process's zone.
    expect(rows[0]).toContain('Fri, Oct 9, 9:30 PM');
    expect(rows[1]).toContain('Thu, Oct 8, 7:15 AM');
    expect(rows[1]).toContain('100');
    expect(has(tree, t('drivingSafetyView.onlyYourOwnTrips'))).toBe(false);
  });

  it('prints a trip\'s time on the family\'s clock, the one the When box is typed on, not the device\'s', () => {
    h.timeZone = 'America/New_York';
    db.seed('driving_trips', [TEOS_TRIP]);
    // 21:30 UTC is 5:30 PM in New York; a device in UTC, Los Angeles or Tokyo
    // would each have printed a different hour (and Tokyo a different day).
    expect(text(screen())).toContain('Fri, Oct 9, 5:30 PM');
  });

  it('shows a teen only their own trips, says so, and offers them no delete', () => {
    db.seed('driving_trips', [TEOS_TRIP, ADAS_TRIP]);
    as('teen');
    const tree = screen();
    expect(has(tree, 'Late practice')).toBe(true);
    expect(text(tree)).toContain('Trips1');
    expect(has(tree, t('drivingSafetyView.onlyYourOwnTrips'))).toBe(true);
    expect(allByName(tree, t('drivingSafetyView.delete'), 'button')).toEqual([]);
  });

  it('CONTROL-DDE736C56022 the header\'s Log trip button opens the Log a Trip dialog', async () => {
    db.seed('driving_trips', [TEOS_TRIP]);
    const tree = screen();
    expect(dialogTitles(tree)).toEqual([]);
    const buttons = allByName(tree, 'Log trip', 'button');
    expect(buttons).toHaveLength(1);

    await click(buttons[0]);

    expect(dialogTitles(screen())).toEqual(['Log a Trip']);
    expect(inserts()).toEqual([]);
  });

  it('CONTROL-EBC8401E9456 a failed read shows the error with a retry that re-reads the trips', async () => {
    db.seed('driving_trips', [TEOS_TRIP]);
    h.readErrors = { driving_trips: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain('Could not load driving trips. Refresh and try again.');
    expect(has(broken, t('drivingSafety.noTripsLogged'))).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['driving_trips']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Late practice')).toBe(true);
  });

  it('CONTROL-D9B6E844A92A with no trips, the empty state\'s own Log trip button opens the dialog', async () => {
    const tree = screen();
    expect(has(tree, 'No trips logged')).toBe(true);
    expect(has(tree, 'Log a trip to start tracking driving safety scores.')).toBe(true);
    // The header's, then the empty state's.
    const buttons = allByName(tree, 'Log trip', 'button');
    expect(buttons).toHaveLength(2);

    await click(buttons[1]);

    expect(dialogTitles(screen())).toEqual(['Log a Trip']);
  });

  describe('a trip\'s delete button', () => {
    it('CONTROL-5B50BEA2E98C asks first, deletes that trip for a parent, and reports a delete that failed or removed nothing', async () => {
      db.seed('driving_trips', [TEOS_TRIP, ADAS_TRIP]);
      const tree = screen();
      const bins = allByName(tree, 'Delete', 'button');
      expect(bins).toHaveLength(2);

      // Declined: nothing is sent.
      ask.answer = false;
      await click(bins[0]);
      expect(ask.asked).toEqual([{ title: 'Delete this trip?', body: 'This can’t be undone.' }]);
      expect(deletes()).toEqual([]);
      expect(saved().map((row) => row.id)).toEqual(['trip-teo', 'trip-ada']);

      // The database refuses: the error is shown and the trip is still there.
      ask.answer = true;
      faultOn = (table, calls) => (table === 'driving_trips' && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(bins[0]);
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(saved().map((row) => row.id)).toEqual(['trip-teo', 'trip-ada']);
      expect(has(screen(), 'Late practice')).toBe(true);

      // Accepted: the first row's trip goes, and only that one.
      faultOn = null;
      await click(bins[0]);
      expect(saved().map((row) => row.id)).toEqual(['trip-ada']);
      expect(h.toasts.success).toEqual(['Deleted']);
      // …and it leaves the screen: the list, the count, the miles, the average.
      const after = screen();
      expect(has(after, 'Late practice')).toBe(false);
      expect(text(after)).toContain('Avg score100');
      expect(text(after)).toContain('Trips1');
      expect(text(after)).toContain('Miles4');
      expect(allByName(after, 'Delete', 'button')).toHaveLength(1);

      // A delete that removed nothing (the row is already gone, or the policy
      // filtered it) is not reported as "Deleted".
      await click(bins[0]);
      expect(h.toasts.success).toEqual(['Deleted']);
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(saved().map((row) => row.id)).toEqual(['trip-ada']);
      expect(text(screen())).toContain('Trips1');
    });

    it('CONTROL-5B50BEA2E98C a trip someone else already removed leaves the screen when its delete finds nothing', async () => {
      db.seed('driving_trips', [TEOS_TRIP, ADAS_TRIP]);
      const tree = screen();
      // Gone from the database behind this screen's back.
      await db.from('driving_trips').delete().eq('id', 'trip-teo');
      expect(has(screen(), 'Late practice')).toBe(true);

      await click(allByName(tree, 'Delete', 'button')[0]);

      expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
      expect(has(screen(), 'Late practice')).toBe(false);
      expect(text(screen())).toContain('Trips1');
    });
  });

  describe('the Log a Trip dialog', () => {
    it('CONTROL-24162064B701 opens with an empty trip, timed now on the family\'s clock, scoring 100', async () => {
      h.timeZone = 'Asia/Tokyo';
      const tree = await openDialog();
      expect(field(tree, 'Driver').props.value).toBe('');
      // 15:00 UTC on the 10th is midnight on the 11th in Tokyo.
      expect(field(tree, 'When').props.value).toBe('2026-10-11T00:00');
      expect(field(tree, 'Label').props.value).toBe('');
      expect(field(tree, 'Distance (mi)').props.value).toBe('');
      expect(field(tree, 'Max speed (mph)').props.value).toBe('');
      expect(field(tree, 'Hard brakes').props.value).toBe('0');
      expect(field(tree, 'Rapid accels').props.value).toBe('0');
      expect(field(tree, 'Phone (sec)').props.value).toBe('0');
      expect(preview(tree)).toBe('100');
    });

    it('CONTROL-96D4BFDCF495 the dialog\'s own close dismisses it and saves nothing', async () => {
      const tree = await openDialog();
      const dialog = dialogs(tree)[0];
      expect(dialog.props['aria-label']).toBe('Log a Trip');

      (dialog.props.onClose as () => void)();

      expect(dialogTitles(screen())).toEqual([]);
      expect(inserts()).toEqual([]);
    });

    it('CONTROL-108EDB22405B Cancel is a plain button that closes the dialog without saving what was typed', async () => {
      let tree: ReactNode = await openDialog();
      tree = type(tree, 'Label', 'Never saved');
      const cancel = byName(dialogs(tree)[0], 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogTitles(screen())).toEqual([]);
      expect(inserts()).toEqual([]);
      expect(saved()).toEqual([]);
    });

    it('CONTROL-656BAE652879 submitting the form saves the whole trip for this family, by this user, and closes the dialog', async () => {
      h.timeZone = 'America/New_York';
      let tree: ReactNode = await openDialog();
      tree = type(tree, 'Driver', 'member-2');
      tree = type(tree, 'When', '2026-10-09T17:30');
      tree = type(tree, 'Label', 'Late practice');
      tree = type(tree, 'Distance (mi)', '12.5');
      tree = type(tree, 'Max speed (mph)', '81');
      tree = type(tree, 'Hard brakes', '2');
      tree = type(tree, 'Rapid accels', '1');
      tree = type(tree, 'Phone (sec)', '60');
      expect(preview(tree)).toBe('76');

      await submit(form(tree));

      expect(inserts()).toHaveLength(1);
      expect(saved()).toHaveLength(1);
      const row = saved()[0];
      expect(row).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', member_id: 'member-2', label: 'Late practice',
        distance_miles: 12.5, max_mph: 81, hard_brakes: 2, rapid_accels: 1, phone_use_seconds: 60, score: 76,
      });
      // 17:30 on the family's New York clock, whatever zone this process runs in.
      expect(new Date(row.started_at as string).toISOString()).toBe('2026-10-09T21:30:00.000Z');
      expect(h.toasts).toEqual({ success: ['Trip logged'], error: [] });
      const after = screen();
      expect(dialogTitles(after)).toEqual([]);
      // The trip is on the page it was logged from: in the list, at the hour
      // typed, and in the summary.
      expect(has(after, 'No trips logged')).toBe(false);
      expect(text(after)).toContain('Late practice');
      expect(text(after)).toContain('Fri, Oct 9, 5:30 PM · 12.5 mi · max 81 mph');
      expect(text(after)).toContain('Avg score76');
      expect(text(after)).toContain('Trips1');
    });

    it('CONTROL-656BAE652879 the form is still busy while the list is re-read, so the trip is on screen before the toast says so', async () => {
      const tree = type(await openDialog(), 'Label', 'Airport run');
      const order: string[] = [];
      const push = h.toasts.success.push.bind(h.toasts.success);
      h.toasts.success.push = (...messages: string[]) => { order.push(`toast, ${h.rows.driving_trips.length} on screen`); return push(...messages); };

      await submit(form(tree));

      expect(order).toEqual(['toast, 1 on screen']);
      expect(h.refreshes).toEqual(['driving_trips']);
    });

    it('CONTROL-A30AA804C330 Log trip is the form\'s submit button, busy while the save is in flight, and a failed save keeps the dialog and what was typed', async () => {
      let tree: ReactNode = await openDialog();
      tree = type(tree, 'Label', 'Airport run');
      const theForm = form(tree);
      const button = byName(theForm, 'Log trip', 'button');
      expect(button.props.type).toBe('submit');
      expect(button.props.disabled).toBe(false);

      faultOn = (table, calls) => (table === 'driving_trips' && calls.some((c) => c.method === 'insert') ? fail : null);
      const saving = submit(theForm);
      const busy = byName(form(screen()), 'Log trip', 'button');
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);
      await saving;

      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(saved()).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual(['Log a Trip']);
      expect(field(after, 'Label').props.value).toBe('Airport run');
      expect(byName(form(after), 'Log trip', 'button').props.disabled).toBe(false);

      // The same button then saves it.
      faultOn = null;
      await submit(form(after));
      expect(saved().map((row) => row.label)).toEqual(['Airport run']);
      expect(dialogTitles(screen())).toEqual([]);
    });

    it('CONTROL-F6615A1EB7E2 the Driver select offers nobody or each member, and the one picked is saved as the trip\'s driver', async () => {
      let tree: ReactNode = await openDialog();
      const select = field(tree, 'Driver');
      expect(select.type).toBe('select');
      expect(options(select)).toEqual([['', '—'], ['member-1', 'Ada'], ['member-2', 'Teo']]);

      tree = type(tree, 'Driver', 'member-2');
      expect(field(tree, 'Driver').props.value).toBe('member-2');
      await submit(form(tree));

      expect(saved().map((row) => row.member_id)).toEqual(['member-2']);
    });

    it('CONTROL-F6615A1EB7E2 a teen, who reads only their own trips, logs one as themselves and then sees it', async () => {
      as('teen');
      let tree: ReactNode = await openDialog();
      const select = field(tree, 'Driver');
      // Not "nobody" and not a sibling: either would save a trip the teen's own list can never show.
      expect(options(select)).toEqual([['member-2', 'Teo']]);
      expect(select.props.value).toBe('member-2');
      tree = type(tree, 'Label', 'Drive to work');

      await submit(form(tree));

      expect(saved().map((row) => [row.member_id, row.label])).toEqual([['member-2', 'Drive to work']]);
      const after = screen();
      expect(has(after, 'Drive to work')).toBe(true);
      expect(text(after)).toContain('Trips1');
    });

    it('CONTROL-D03F8399D21E the When box takes a date and time on the family\'s clock and saves that instant', async () => {
      h.timeZone = 'Asia/Tokyo';
      let tree: ReactNode = await openDialog();
      const box = field(tree, 'When');
      expect(box.props.type).toBe('datetime-local');

      tree = type(tree, 'When', '2026-10-08T07:45');
      expect(field(tree, 'When').props.value).toBe('2026-10-08T07:45');
      await submit(form(tree));

      // 07:45 in Tokyo is 22:45 the evening before in UTC.
      expect(saved().map((row) => new Date(row.started_at as string).toISOString())).toEqual(['2026-10-07T22:45:00.000Z']);
    });

    it('CONTROL-D03F8399D21E an emptied When box is required, and submitting it anyway says so instead of throwing', async () => {
      let tree: ReactNode = await openDialog();
      expect(field(tree, 'When').props.required).toBe(true);
      tree = type(tree, 'When', '');
      expect(field(tree, 'When').props.value).toBe('');

      await submit(form(tree));

      expect(h.toasts).toEqual({ success: [], error: ['Pick when the trip started.'] });
      expect(inserts()).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual(['Log a Trip']);
      expect(byName(form(after), 'Log trip', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-60E6362B3B51 the optional Label box names the trip, trimmed, and a blank one saves no label', async () => {
      let tree: ReactNode = await openDialog();
      const box = field(tree, 'Label');
      expect(box.props.placeholder).toBe('School run');

      tree = type(tree, 'Label', '  Airport run  ');
      expect(field(tree, 'Label').props.value).toBe('  Airport run  ');
      await submit(form(tree));
      expect(saved().map((row) => row.label)).toEqual(['Airport run']);

      // The dialog's state is kept by the harness: blank it and save again.
      await click(byName(screen(), 'Log trip', 'button'));
      tree = type(screen(), 'Label', '   ');
      await submit(form(tree));
      expect(saved().map((row) => row.label)).toEqual(['Airport run', null]);
    });

    it('CONTROL-AF08DC67D699 the Distance box takes miles to a tenth and saves them', async () => {
      let tree: ReactNode = await openDialog();
      const box = field(tree, 'Distance (mi)');
      expect(box.props).toMatchObject({ type: 'number', inputMode: 'decimal', step: '0.1' });

      tree = type(tree, 'Distance (mi)', '12.6');
      expect(field(tree, 'Distance (mi)').props.value).toBe('12.6');
      await submit(form(tree));

      expect(saved().map((row) => row.distance_miles)).toEqual([12.6]);
    });

    it('CONTROL-AF08DC67D699 no figure may be below zero: the boxes refuse it, and one typed anyway is not saved as a negative', async () => {
      let tree: ReactNode = await openDialog();
      const boxes = ['Distance (mi)', 'Max speed (mph)', 'Hard brakes', 'Rapid accels', 'Phone (sec)'];
      expect(boxes.map((label) => field(tree, label).props.min)).toEqual(['0', '0', '0', '0', '0']);
      tree = type(tree, 'Distance (mi)', '-4.5');
      tree = type(tree, 'Max speed (mph)', '-30');
      tree = type(tree, 'Hard brakes', '-2');
      tree = type(tree, 'Rapid accels', '-3');
      tree = type(tree, 'Phone (sec)', '-60');
      expect(field(tree, 'Distance (mi)').props.value).toBe('-4.5');

      await submit(form(tree));

      expect(saved().map((row) => [row.distance_miles, row.max_mph, row.hard_brakes, row.rapid_accels, row.phone_use_seconds, row.score])).toEqual([[0, 0, 0, 0, 0, 100]]);
      expect(text(screen())).toContain('Miles0');
    });

    it('CONTROL-E118478BCFDE the Max speed box saves the top speed, and every mph over 75 costs a point and a half', async () => {
      let tree: ReactNode = await openDialog();
      expect(field(tree, 'Max speed (mph)').props.type).toBe('number');

      tree = type(tree, 'Max speed (mph)', '85');
      expect(field(tree, 'Max speed (mph)').props.value).toBe('85');
      expect(preview(tree)).toBe('85');
      await submit(form(tree));

      expect(saved().map((row) => [row.max_mph, row.score])).toEqual([[85, 85]]);
    });

    it('CONTROL-DC5382867AA4 the Hard brakes box saves the count, and each costs four points', async () => {
      let tree: ReactNode = await openDialog();
      expect(field(tree, 'Hard brakes').props.type).toBe('number');

      tree = type(tree, 'Hard brakes', '3');
      expect(field(tree, 'Hard brakes').props.value).toBe('3');
      expect(preview(tree)).toBe('88');
      await submit(form(tree));

      expect(saved().map((row) => [row.hard_brakes, row.rapid_accels, row.score])).toEqual([[3, 0, 88]]);
    });

    it('CONTROL-876BC98A1C59 the Rapid accels box saves the count, and each costs three points', async () => {
      let tree: ReactNode = await openDialog();
      expect(field(tree, 'Rapid accels').props.type).toBe('number');

      tree = type(tree, 'Rapid accels', '5');
      expect(field(tree, 'Rapid accels').props.value).toBe('5');
      expect(preview(tree)).toBe('85');
      await submit(form(tree));

      expect(saved().map((row) => [row.hard_brakes, row.rapid_accels, row.score])).toEqual([[0, 5, 85]]);
    });

    it('CONTROL-1D1338537652 the Phone box saves the seconds of phone use, and every thirty cost two points', async () => {
      let tree: ReactNode = await openDialog();
      expect(field(tree, 'Phone (sec)').props.type).toBe('number');

      tree = type(tree, 'Phone (sec)', '90');
      expect(field(tree, 'Phone (sec)').props.value).toBe('90');
      expect(preview(tree)).toBe('94');
      await submit(form(tree));

      expect(saved().map((row) => [row.phone_use_seconds, row.score])).toEqual([[90, 94]]);
    });
  });
});
