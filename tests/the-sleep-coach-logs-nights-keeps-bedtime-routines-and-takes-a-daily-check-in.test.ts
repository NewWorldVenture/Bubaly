// components/modules/sleep-module.tsx — the Sleep Coach. A family member logs a
// night (sleep_logs, one per member per morning), keeps a bedtime routine
// (bedtime_routines) and answers a two-minute check-in (sleep_checkins, one per
// member per day). Every control on the page and in its three dialogs is driven
// here the way a user would: click, type, pick, submit; and the outcome is read
// back from the database, the screen and the toasts.
//
// The REAL SleepModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase, for a New York family (the file runs under TZ=UTC,
// America/Los_Angeles and Asia/Tokyo; the family is in none of them). Only
// module boundaries are replaced: the realtime hook, the Supabase client, app
// context, toast, confirm, the locale provider and the UI primitives.
//
// All three tables are in the realtime publication (lib/realtime/
// published-tables.ts), so an INSERT or UPDATE does reach the page: `heard()`
// is that event, a re-read with the component's OWN fetcher. A DELETE is not
// heard, and nothing here helps the screen past one.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { routineStepIdeas } from '@/lib/sleep/coach';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Asked = { title: string; body?: string; destructive?: boolean };
const h = await vi.hoisted(async () => ({
  ...(await import('./helpers/module-state')).createModuleState(),
  role: 'parent',
  asked: [] as { title: string; body?: string; destructive?: boolean }[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
// The harness's hook, plus a handle on each list's re-read so a test can stand
// in for the realtime event the real hook answers with exactly that re-read.
vi.mock('@/lib/hooks/use-realtime-query', async () => {
  const model = (await import('./helpers/module-harness')).realtimeQueryModule(h);
  return {
    useRealtimeQuery: (options: Parameters<typeof model.useRealtimeQuery>[0]) => {
      const query = model.useRealtimeQuery(options);
      h.realtime[options.table] = query.refresh;
      return query;
    },
  };
});
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', () => ({ useApp: () => ({ ...h.app, role: h.role }) }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The confirm dialog, answering as the test says and keeping what it was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: Asked) => { h.asked.push(question); return h.confirmAnswer; },
}));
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

const { SleepModule } = await import('@/components/modules/sleep-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const TABLES = ['sleep_logs', 'bedtime_routines', 'sleep_checkins'] as const;
type Table = typeof TABLES[number];

const PAT = { id: 'member-pat', display_name: 'Pat', user_id: 'user-parent', birthday: '1985-01-01', is_active: true };
const KID = { id: 'member-kid', display_name: 'Kid', user_id: null, birthday: '2016-03-01', is_active: true };
const SAM = { id: 'member-sam', display_name: 'Sam', user_id: null, birthday: null, is_active: true };
// The family's today is Wednesday 14 October 2026 (09:00 in New York).
const TODAY = '2026-10-14';

const night = (id: string, memberId: string, day: string, minutes: number, extra: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, member_id: memberId, sleep_date: day,
  bedtime: new Date(Date.parse(`${day}T11:00:00.000Z`) - minutes * 60_000).toISOString(), wake_time: `${day}T11:00:00.000Z`,
  duration_min: minutes, quality: null, awakenings: 0, source: 'manual', notes: null, created_by: 'user-parent', ...extra,
});
const ROUTINE = {
  id: 'routine-1', family_id: FAMILY, member_id: PAT.id, name: 'Work nights', target_bedtime: '22:30:00', target_wake: '06:30:00',
  wind_down_min: 45, steps: ['Tea', 'Read'], days_of_week: [1, 2], is_active: true, created_by: 'user-parent',
};
const CHECKIN = {
  id: 'checkin-1', family_id: FAMILY, member_id: PAT.id, checkin_date: TODAY, energy: 5, mood: 2,
  caffeine_after_2pm: true, screens_in_bed: false, exercised: true, notes: 'Long run', created_by: 'user-parent',
};

let db: ReturnType<typeof createInMemorySupabase>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-14T13:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  Object.assign(h.app, { familyId: FAMILY, userId: 'user-parent', members: [PAT, KID, SAM], selfMember: PAT });
  h.role = 'parent';
  h.asked = [];
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null; h.realtime = {}; h.confirmAnswer = true;
  h.timeZone = 'America/New_York';
  h.toasts = { success: [], error: [] };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(SleepModule));

/** A realtime INSERT/UPDATE on these tables: the hook re-reads with the page's own query. */
async function heard(...tables: Table[]): Promise<ReactNode> {
  for (const table of tables) await h.realtime[table]();
  return screen();
}
/** Open the page: each list holds what the page's own query answered. */
async function mount(): Promise<ReactNode> {
  screen();
  const tree = await heard(...TABLES);
  h.refreshes = [];
  return tree;
}
/** Leave the page and come back: no component state survives. */
function reload(): Promise<ReactNode> {
  resetHookSlots(h.hooks);
  h.rows = {};
  return mount();
}
/** Open a dialog from a control, and return the screen with it open. */
async function open(tree: ReactNode, name: string | RegExp): Promise<ReactNode> {
  await click(byName(tree, name));
  return screen();
}

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const tabs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'tab');
const selectedTab = (tree: ReactNode) => tabs(tree).filter((node) => node.props['aria-selected'] === true).map((node) => text(node));
const bars = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li' && typeof node.props.title === 'string').map((node) => node.props.title);
const rowsOf = (table: Table, memberId: string = PAT.id) => db.table(table).filter((row) => row.member_id === memberId);
const wrote = (table: Table, verb: string) => h.calls.filter((call) => call.table === table && call.calls.includes(verb)).length;

/** The control a Field wraps in the open form, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(form(tree)).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
/** A control of the open form by its `name`, for a field whose label cannot be trusted. */
function named(tree: ReactNode, name: string): Node {
  const found = nodes(form(tree)).filter((node) => node.props.name === name);
  expect(found).toHaveLength(1);
  return found[0];
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
/** Type `value` into a control that is really in the open form, and submit. */
async function typeAndSave(tree: ReactNode, control: Node, value: string): Promise<void> {
  expect(nodes(form(tree))).toContain(control);
  expect(control.props.disabled).toBeFalsy();
  await submit(form(tree), { [control.props.name as string]: value });
}
/** A button of the open form by name. */
const formButton = (tree: ReactNode, name: string) => byName(form(tree), name, 'button');
/** The open form's submit button as it stood while `table`'s write was in flight. */
async function whileSaving(table: Table, verb: string, name: string, act: () => Promise<void>): Promise<Node> {
  const seen: Node[] = [];
  h.fault = (target, calls) => {
    if (target === table && calls.includes(verb)) seen.push(formButton(screen(), name));
    return null;
  };
  await act();
  h.fault = null;
  expect(seen).toHaveLength(1);
  return seen[0];
}
const failing = (table: Table, verb: string) => { h.fault = (target, calls) => (target === table && calls.includes(verb) ? fail : null); };

const radios = (tree: ReactNode, label: string) => {
  const group = nodes(tree).filter((node) => node.props.role === 'radiogroup' && node.props['aria-label'] === label);
  expect(group).toHaveLength(1);
  return nodes(group[0].props.children as ReactNode).filter((node) => node.props.role === 'radio');
};
const checked = (tree: ReactNode, label: string) => radios(tree, label).filter((node) => node.props['aria-checked'] === true).map((node) => text(node));
const pick = (tree: ReactNode, label: string, value: number) => {
  const radio = radios(tree, label).filter((node) => text(node) === String(value));
  expect(radio).toHaveLength(1);
  return click(radio[0]);
};

describe('the sleep coach page', () => {
  it('CONTROL-8ED5E1207444 a failed read shows the error with a retry that re-reads nights, routines and check-ins', async () => {
    db.seed('sleep_logs', [night('pat-1', PAT.id, TODAY, 480)]);
    h.readErrors = { sleep_logs: 'network down' };
    const broken = screen();
    expect(nodes(broken).filter((node) => node.props.role === 'alert').map((node) => text(node))).toEqual([`${t('sleepModule.couldNotLoadSleepData')}Try again`]);
    expect(has(broken, t('sleep.sleepCoach'))).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['sleep_logs', 'bedtime_routines', 'sleep_checkins']);
    const healed = screen();
    expect(nodes(healed).filter((node) => node.props.role === 'alert')).toEqual([]);
    expect(has(healed, t('sleep.sleepCoach'))).toBe(true);
    expect(has(healed, '8h 00m')).toBe(true);
  });

  it('CONTROL-D17FB8D3D014 the check-in button opens the two-minute check-in, and reads "Edit check-in" once today has one', async () => {
    const tree = await mount();
    expect(allByName(tree, 'Edit check-in', 'button')).toEqual([]);
    const opened = await open(tree, '2-min check-in');
    expect(dialogTitles(opened)).toEqual([t('sleep.twoMinuteCheckIn')]);
    expect(checked(opened, t('sleep.energyToday'))).toEqual(['3']);

    db.seed('sleep_checkins', [CHECKIN]);
    const later = await reload();
    expect(allByName(later, '2-min check-in', 'button')).toEqual([]);
    const editing = await open(later, 'Edit check-in');
    expect(dialogTitles(editing)).toEqual([t('sleep.twoMinuteCheckIn')]);
    expect(checked(editing, t('sleep.energyToday'))).toEqual(['5']);
  });

  it('CONTROL-83B28B14A428 the header\'s "Log last night" opens the night form for the selected member', async () => {
    db.seed('sleep_logs', [night('pat-1', PAT.id, '2026-10-13', 480)]);
    const tree = await mount();
    // With a night on the chart the header's is the only one.
    expect(allByName(tree, t('sleep.logLastNight'), 'button')).toHaveLength(1);
    expect(dialogs(tree)).toEqual([]);
    const opened = await open(tree, t('sleep.logLastNight'));
    expect(dialogTitles(opened)).toEqual([t('sleep.logANight')]);
    await submit(form(opened));
    expect(rowsOf('sleep_logs').map((row) => row.sleep_date).sort()).toEqual(['2026-10-13', TODAY]);
    expect(rowsOf('sleep_logs', KID.id)).toEqual([]);
  });

  it('CONTROL-B7B276BE78EF a member tab switches whose nights, target and routine the page shows', async () => {
    db.seed('sleep_logs', [night('pat-1', PAT.id, TODAY, 480), night('kid-1', KID.id, TODAY, 600)]);
    db.seed('bedtime_routines', [{ ...ROUTINE, id: 'routine-kid', member_id: KID.id, name: 'Kid wind-down' }]);
    const tree = await mount();
    // Named for the member, with the age band where a birthday gives one.
    expect(tabs(tree).map((node) => text(node))).toEqual(['Pat· 7–9h', 'Kid· 9–12h', 'Sam']);
    expect(tabs(tree).map((node) => node.type)).toEqual(['button', 'button', 'button']);
    expect(selectedTab(tree)).toEqual(['Pat· 7–9h']);
    expect(has(tree, '8h 00m')).toBe(true);
    expect(has(tree, '10h 00m')).toBe(false);
    expect(has(tree, 'Kid wind-down')).toBe(false);

    await click(tabs(tree)[1]);
    const kids = screen();
    expect(selectedTab(kids)).toEqual(['Kid· 9–12h']);
    expect(has(kids, '10h 00m')).toBe(true);
    expect(has(kids, '8h 00m')).toBe(false);
    expect(has(kids, 'Kid wind-down')).toBe(true);
    expect(has(kids, `${t('sleep.thisWeeksProgramFor')} Kid`)).toBe(true);

    await click(tabs(kids)[2]);
    const sams = screen();
    expect(selectedTab(sams)).toEqual(['Sam']);
    expect(bars(sams)).toEqual([]);
    expect(has(sams, `${t('sleep.noRoutineYetFor')} Sam.`)).toBe(true);

    // What is logged next is filed under the member on the tab.
    await submit(form(await open(sams, t('sleep.logLastNight'))));
    expect(rowsOf('sleep_logs', SAM.id)).toHaveLength(1);
    expect(rowsOf('sleep_logs')).toHaveLength(1);
  });

  it('CONTROL-8FAB5CBF27A6 with no nights on the chart, its own "Log last night" opens the night form', async () => {
    const tree = await mount();
    expect(has(tree, t('sleep.noNightsLogged'))).toBe(true);
    const both = allByName(tree, t('sleep.logLastNight'), 'button');
    expect(both).toHaveLength(2);
    await click(both[1]);
    const opened = screen();
    expect(dialogTitles(opened)).toEqual([t('sleep.logANight')]);

    await submit(form(opened));
    const logged = await heard('sleep_logs');
    expect(dialogs(logged)).toEqual([]);
    expect(has(logged, t('sleep.noNightsLogged'))).toBe(false);
    expect(bars(logged)).toEqual([`${TODAY}: 9h 30m`]);
    expect(allByName(logged, t('sleep.logLastNight'), 'button')).toHaveLength(1);
  });

  it('CONTROL-C91DB5C6AA50 the bar\'s delete button is named for its night and reachable without a mouse', async () => {
    db.seed('sleep_logs', [night('pat-13', PAT.id, '2026-10-13', 480), night('pat-14', PAT.id, TODAY, 420)]);
    const tree = await mount();
    const buttons = allByName(tree, /^Delete night /, 'button');
    expect(buttons.map((button) => button.props['aria-label'])).toEqual(['Delete night 2026-10-13', `Delete night ${TODAY}`]);
    for (const button of buttons) {
      const classes = String(button.props.className).split(/\s+/);
      // Never display:none, which takes it out of the tab order and off a touch screen.
      expect(classes).not.toContain('hidden');
      // Shown by default (phones), faded only where there is room AND a hover to bring it back...
      expect(classes).toContain('opacity-100');
      expect(classes.filter((name) => name.endsWith('opacity-0'))).toEqual(['sm:opacity-0']);
      expect(classes).toContain('sm:group-hover:opacity-100');
      // ...and brought back by keyboard focus and on any touch screen.
      expect(classes).toContain('focus-visible:opacity-100');
      expect(classes).toContain('coarse:opacity-100');
      expect(button.props.type).toBe('button');
    }
  });

  it('the bedtime label is a whole, capitalised label in every language, and the routine card keeps its own fragment', async () => {
    const { readFileSync } = await import('node:fs');
    for (const locale of ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT']) {
      const catalogue = JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
      expect(catalogue['sleep.lightsOutLabel'], locale).toMatch(/^\p{Lu}\p{L}/u);
      expect(catalogue['sleep.lightsOut'], locale).toMatch(/^· /);
    }
    db.seed('bedtime_routines', [ROUTINE]);
    expect(has(await mount(), `Work nights ${t('sleep.lightsOut')} 22:30`)).toBe(true);
  });

  it('CONTROL-C91DB5C6AA50 the bar\'s delete button asks first, then removes that night from the database and the chart', async () => {
    db.seed('sleep_logs', [night('pat-13', PAT.id, '2026-10-13', 480), night('pat-14', PAT.id, TODAY, 420)]);
    const tree = await mount();
    expect(bars(tree)).toEqual(['2026-10-13: 8h 00m', `${TODAY}: 7h 00m`]);
    const remove = () => byName(screen(), t('sleep.deleteNight', { date: '2026-10-13' }), 'button');

    // Declined: nothing happens.
    h.confirmAnswer = false;
    await click(remove());
    expect(h.asked).toHaveLength(1);
    expect(h.asked[0].title).toBe(t('sleep.deleteNightQ', { date: 'Oct 13, 2026' }));
    expect(h.asked[0].body).toBe(t('confirm.cannotBeUndone'));
    expect(wrote('sleep_logs', 'delete')).toBe(0);
    expect(bars(screen())).toHaveLength(2);

    // A database error is shown, and the night stays.
    h.confirmAnswer = true;
    failing('sleep_logs', 'delete');
    await click(remove());
    expect(h.toasts.error).toEqual([failed]);
    expect(bars(screen())).toHaveLength(2);
    h.fault = null;

    // Confirmed: that night, and only that night, goes — from the screen too, with no event to help.
    await click(remove());
    expect(rowsOf('sleep_logs').map((row) => row.id)).toEqual(['pat-14']);
    expect(bars(screen())).toEqual([`${TODAY}: 7h 00m`]);
    expect(h.toasts.success).toEqual([t('sleepModule.nightRemoved')]);

    // A delete that removed no row (refused by RLS, or already gone) is not reported as done.
    db.replace('sleep_logs', []);
    await click(byName(screen(), t('sleep.deleteNight', { date: TODAY }), 'button'));
    expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toHaveLength(1);
    expect(bars(screen())).toEqual([`${TODAY}: 7h 00m`]);
  });

  it('CONTROL-A4E08CD101E2 the routine card\'s pencil is "Create routine" with none and "Edit routine" with one, and opens the routine form', async () => {
    const tree = await mount();
    expect(allByName(tree, t('dialogTitle.editRoutine'), 'button')).toEqual([]);
    const creating = await open(tree, t('uiText.createRoutine'));
    expect(dialogTitles(creating)).toEqual([t('dialogTitle.setUpABedtimeRoutine')]);

    db.seed('bedtime_routines', [ROUTINE]);
    const withRoutine = await reload();
    expect(allByName(withRoutine, t('uiText.createRoutine'), 'button')).toEqual([]);
    const editing = await open(withRoutine, t('dialogTitle.editRoutine'));
    expect(dialogTitles(editing)).toEqual([t('dialogTitle.editBedtimeRoutine')]);
    expect(field(editing, t('sleep.name')).props.defaultValue).toBe('Work nights');
    expect(named(editing, 'target_bedtime').props.defaultValue).toBe('22:30');
  });

  it('CONTROL-86697C2A474D the retire button asks first, then retires the routine and the card goes back to "no routine"', async () => {
    db.seed('bedtime_routines', [ROUTINE]);
    const tree = await mount();
    expect(has(tree, 'Work nights')).toBe(true);
    expect(has(tree, '45 min wind-down · Mon, Tue')).toBe(true);
    const retire = () => byName(screen(), t('sleep.retireRoutine'), 'button');

    h.confirmAnswer = false;
    await click(retire());
    expect(h.asked).toEqual([{ title: t('sleep.retireQ', { name: 'Work nights' }), body: t('sleep.retireBody'), destructive: false }]);
    expect(wrote('bedtime_routines', 'update')).toBe(0);

    h.confirmAnswer = true;
    failing('bedtime_routines', 'update');
    await click(retire());
    expect(h.toasts.error).toEqual([failed]);
    expect(db.table('bedtime_routines')[0].is_active).toBe(true);
    h.fault = null;

    await click(retire());
    expect(db.table('bedtime_routines')).toHaveLength(1);
    expect(db.table('bedtime_routines')[0]).toMatchObject({ id: 'routine-1', is_active: false, name: 'Work nights' });
    expect(h.toasts.success).toEqual([t('sleepModule.routineRetired')]);
    const retired = await heard('bedtime_routines');
    expect(has(retired, 'Work nights')).toBe(false);
    expect(has(retired, `${t('sleep.noRoutineYetFor')} Pat.`)).toBe(true);
    expect(allByName(retired, t('sleep.retireRoutine'), 'button')).toEqual([]);
  });

  it('CONTROL-86697C2A474D a retire that changed no row is not reported as done', async () => {
    db.seed('bedtime_routines', [ROUTINE]);
    const tree = await mount();
    db.replace('bedtime_routines', []);
    await click(byName(tree, t('sleep.retireRoutine'), 'button'));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-5E019A4B18E6 "Set one up" on an empty routine card opens the routine form for that member', async () => {
    const tree = await mount();
    expect(has(tree, `${t('sleep.ideasForA')} adult: ${routineStepIdeas(41).join(' → ')}`)).toBe(true);
    const opened = await open(tree, t('sleep.setOneUp'));
    expect(dialogTitles(opened)).toEqual([t('dialogTitle.setUpABedtimeRoutine')]);
    await submit(form(opened));
    expect(rowsOf('bedtime_routines')).toHaveLength(1);
    const saved = await heard('bedtime_routines');
    expect(allByName(saved, t('sleep.setOneUp'), 'button')).toEqual([]);
  });
});

describe('the "Log a night" dialog', () => {
  const openLog = async () => open(await mount(), t('sleep.logLastNight'));

  it('CONTROL-193D8FF597EE opens on today\'s night when there is one, saves over it, closes and says "Night logged"', async () => {
    db.seed('sleep_logs', [night('pat-14', PAT.id, TODAY, 420, { quality: 4, awakenings: 2, source: 'wearable', notes: 'Restless' })]);
    const opened = await openLog();
    expect(dialogTitles(opened)).toEqual([t('sleep.logANight')]);
    expect(named(opened, 'bedtime').props.defaultValue).toBe('2026-10-14T00:00');
    expect(field(opened, t('sleep.wokeUp')).props.defaultValue).toBe('2026-10-14T07:00');
    expect(field(opened, t('sleep.quality')).props.defaultValue).toBe(4);
    expect(field(opened, t('sleep.wokeUpTimes')).props.defaultValue).toBe(2);
    expect(field(opened, t('sleep.source')).props.defaultValue).toBe('wearable');
    expect(field(opened, t('sleep.notes')).props.defaultValue).toBe('Restless');

    await submit(form(opened), { wake_time: '2026-10-14T08:00' });

    expect(rowsOf('sleep_logs')).toHaveLength(1);
    expect(rowsOf('sleep_logs')[0]).toMatchObject({ id: 'pat-14', duration_min: 480, quality: 4, awakenings: 2, source: 'wearable', notes: 'Restless' });
    expect(h.toasts).toEqual({ success: [t('sleepModule.nightLogged')], error: [] });
    const saved = await heard('sleep_logs');
    expect(dialogs(saved)).toEqual([]);
    expect(bars(saved)).toEqual([`${TODAY}: 8h 00m`]);
  });

  it('CONTROL-A67FC7C36FA3 the dialog is titled "Log a night" and its own close dismisses it without saving', async () => {
    const opened = await openLog();
    const [dialog] = dialogs(opened);
    expect(dialog.props['aria-label']).toBe(t('sleep.logANight'));
    (dialog.props.onClose as () => void)();
    expect(dialogs(screen())).toEqual([]);
    expect(wrote('sleep_logs', 'upsert')).toBe(0);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-AB4F66FAFA9F submitting files the night under the morning it ended, for this member, family and author', async () => {
    const opened = await openLog();
    await submit(form(opened));
    expect(rowsOf('sleep_logs')).toHaveLength(1);
    expect(rowsOf('sleep_logs')[0]).toMatchObject({
      family_id: FAMILY, member_id: PAT.id, created_by: 'user-parent', sleep_date: TODAY,
      bedtime: '2026-10-14T01:30:00.000Z', wake_time: '2026-10-14T11:00:00.000Z', duration_min: 570,
      quality: null, awakenings: 0, source: 'manual', notes: null,
    });
    const saved = await heard('sleep_logs');
    expect(has(saved, '9h 30m')).toBe(true);
    expect(has(saved, t('sleep.notLoggedYet'))).toBe(false);
  });

  it('CONTROL-AB4F66FAFA9F a missing time, a wake before bedtime or a database error is said, and the dialog stays open', async () => {
    const opened = await openLog();
    await submit(form(opened), { bedtime: '' });
    expect(h.toasts.error).toEqual([t('sleepModule.enterBothTimes')]);
    await submit(form(screen()), { wake_time: '' });
    expect(h.toasts.error).toEqual([t('sleepModule.enterBothTimes'), t('sleepModule.enterBothTimes')]);
    await submit(form(screen()), { bedtime: '2026-10-14T07:00', wake_time: '2026-10-13T21:30' });
    expect(h.toasts.error[2]).toBe(t('sleepModule.wakeTimeMustBeAfter'));
    expect(wrote('sleep_logs', 'upsert')).toBe(0);

    failing('sleep_logs', 'upsert');
    await submit(form(screen()));
    expect(h.toasts.error[3]).toBe(failed);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('sleep_logs')).toEqual([]);
    const still = screen();
    expect(dialogTitles(still)).toEqual([t('sleep.logANight')]);
    expect(formButton(still, t('sleep.saveNight')).props.disabled).toBe(false);
  });

  it('CONTROL-318FF66AC1FA the lights-out box takes the bedtime, on the family\'s clock', async () => {
    const opened = await openLog();
    const box = named(opened, 'bedtime');
    // Its label is a whole label, not the routine card's "· lights out" fragment.
    expect(t('sleep.lightsOutLabel')).toBe('Lights out');
    expect(field(opened, 'Lights out')).toBe(box);
    expect(box.props).toMatchObject({ type: 'datetime-local', defaultValue: '2026-10-13T21:30' });
    await typeAndSave(opened, box, '2026-10-13T22:45');
    expect(rowsOf('sleep_logs')[0]).toMatchObject({ bedtime: '2026-10-14T02:45:00.000Z', wake_time: '2026-10-14T11:00:00.000Z', duration_min: 495, sleep_date: TODAY });
    const saved = await heard('sleep_logs');
    expect(has(saved, '8h 15m')).toBe(true);
    expect(named(await open(saved, t('sleep.logLastNight')), 'bedtime').props.defaultValue).toBe('2026-10-13T22:45');
  });

  it('CONTROL-2EC6B6462028 the "Woke up" box takes the wake time, and the night is filed under that morning', async () => {
    const opened = await openLog();
    const box = field(opened, t('sleep.wokeUp'));
    expect(box.props).toMatchObject({ name: 'wake_time', type: 'datetime-local', defaultValue: '2026-10-14T07:00' });
    await typeAndSave(opened, box, '2026-10-13T23:45');
    expect(rowsOf('sleep_logs')).toHaveLength(1);
    expect(rowsOf('sleep_logs')[0]).toMatchObject({ wake_time: '2026-10-14T03:45:00.000Z', bedtime: '2026-10-14T01:30:00.000Z', duration_min: 135, sleep_date: '2026-10-13' });
    expect(bars(await heard('sleep_logs'))).toEqual(['2026-10-13: 2h 15m']);
  });

  it('CONTROL-E952E778326C the quality select offers Skip and 5 to 1, and the pick is saved and shown', async () => {
    const opened = await openLog();
    const select = field(opened, t('sleep.quality'));
    expect(select.props).toMatchObject({ name: 'quality', defaultValue: '' });
    expect(select.type).toBe('select');
    expect(optionValues(select)).toEqual(['', 5, 4, 3, 2, 1]);
    await typeAndSave(opened, select, '2');
    expect(rowsOf('sleep_logs')[0].quality).toBe(2);
    const saved = await heard('sleep_logs');
    expect(has(saved, 'quality 2/5')).toBe(true);
  });

  it('CONTROL-8FC75F8492EE the "Woke up (times)" box saves how often the sleeper woke, and the card shows it', async () => {
    const opened = await openLog();
    const box = field(opened, t('sleep.wokeUpTimes'));
    expect(box.props).toMatchObject({ name: 'awakenings', type: 'number', min: 0, max: 50, defaultValue: 0 });
    await typeAndSave(opened, box, '3');
    expect(rowsOf('sleep_logs')[0].awakenings).toBe(3);
    const saved = await heard('sleep_logs');
    expect(has(saved, 'woke 3×')).toBe(true);
  });

  it('CONTROL-E7C1E100D4C8 the source select offers by hand, wearable and estimate, and the pick is saved', async () => {
    const opened = await openLog();
    const select = field(opened, t('sleep.source'));
    expect(select.props).toMatchObject({ name: 'source', defaultValue: 'manual' });
    expect(select.type).toBe('select');
    expect(optionValues(select)).toEqual(['manual', 'wearable', 'estimate']);
    await typeAndSave(opened, select, 'estimate');
    expect(rowsOf('sleep_logs')[0].source).toBe('estimate');
    const reopened = await open(await heard('sleep_logs'), t('sleep.logLastNight'));
    expect(field(reopened, t('sleep.source')).props.defaultValue).toBe('estimate');
  });

  it('CONTROL-2BE101F55FAC the notes box saves the trimmed note, and it is there when the night is opened again', async () => {
    const opened = await openLog();
    const box = field(opened, t('sleep.notes'));
    expect(box.props).toMatchObject({ name: 'notes', defaultValue: '', placeholder: t('sleep.badDreamAt2amSleptIn') });
    expect(box.type).toBe('textarea');
    await typeAndSave(opened, box, '  Bad dream at 2am  ');
    expect(rowsOf('sleep_logs')[0].notes).toBe('Bad dream at 2am');
    const reopened = await open(await heard('sleep_logs'), t('sleep.logLastNight'));
    expect(field(reopened, t('sleep.notes')).props.defaultValue).toBe('Bad dream at 2am');
  });

  it('CONTROL-3069E9AD040F Cancel closes the dialog and saves nothing', async () => {
    const opened = await openLog();
    const cancel = formButton(opened, t('sleep.cancel'));
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toEqual([]);
    expect(db.table('sleep_logs')).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-F83B4BD245CB "Save night" is the form\'s submit, and is disabled while the night is being saved', async () => {
    const opened = await openLog();
    const save = formButton(opened, t('sleep.saveNight'));
    expect(save.props).toMatchObject({ type: 'submit', disabled: false });
    expect(save.props.onClick).toBeUndefined();
    const busy = await whileSaving('sleep_logs', 'upsert', t('sleep.saveNight'), () => submit(form(opened)));
    expect(busy.props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
    expect(rowsOf('sleep_logs')).toHaveLength(1);
    expect(dialogs(screen())).toEqual([]);
  });
});

describe('the bedtime routine dialog', () => {
  const openNew = async () => open(await mount(), t('sleep.setOneUp'));
  async function openExisting() {
    db.seed('bedtime_routines', [ROUTINE]);
    return open(await mount(), t('dialogTitle.editRoutine'));
  }

  it('CONTROL-BFF3D43AE042 opens for the member on the tab with that age\'s defaults, saves under them, closes and says "Routine saved"', async () => {
    const tree = await mount();
    await click(tabs(tree)[1]);
    const opened = await open(screen(), t('sleep.setOneUp'));
    expect(dialogTitles(opened)).toEqual([t('dialogTitle.setUpABedtimeRoutine')]);
    // A ten-year-old: an earlier bedtime and the school-age steps.
    expect(named(opened, 'target_bedtime').props.defaultValue).toBe('20:30');
    expect(field(opened, t('sleep.stepsOnePerLine')).props.defaultValue).toBe(routineStepIdeas(10).join('\n'));

    await submit(form(opened), { name: 'Kid nights' });

    expect(rowsOf('bedtime_routines')).toEqual([]);
    expect(rowsOf('bedtime_routines', KID.id)).toHaveLength(1);
    expect(rowsOf('bedtime_routines', KID.id)[0]).toMatchObject({ name: 'Kid nights', target_bedtime: '20:30', steps: routineStepIdeas(10) });
    expect(h.toasts).toEqual({ success: [t('sleepModule.routineSaved')], error: [] });
    const saved = await heard('bedtime_routines');
    expect(dialogs(saved)).toEqual([]);
    expect(has(saved, 'Kid nights')).toBe(true);
  });

  it('CONTROL-3D7A7F9B7F02 the dialog is titled for a new or an existing routine, and its own close dismisses it without saving', async () => {
    const opened = await openNew();
    const [dialog] = dialogs(opened);
    expect(dialog.props['aria-label']).toBe(t('dialogTitle.setUpABedtimeRoutine'));
    (dialog.props.onClose as () => void)();
    expect(dialogs(screen())).toEqual([]);
    expect(db.table('bedtime_routines')).toEqual([]);

    db.seed('bedtime_routines', [ROUTINE]);
    const editing = await open(await reload(), t('dialogTitle.editRoutine'));
    const [editDialog] = dialogs(editing);
    expect(editDialog.props['aria-label']).toBe(t('dialogTitle.editBedtimeRoutine'));
    (editDialog.props.onClose as () => void)();
    expect(dialogs(screen())).toEqual([]);
    expect(wrote('bedtime_routines', 'update')).toBe(0);
  });

  it('CONTROL-A9CAEC3B1A40 submitting a new routine inserts it for this member, family and author, and the card shows it', async () => {
    const opened = await openNew();
    await submit(form(opened));
    expect(db.table('bedtime_routines')).toHaveLength(1);
    expect(db.table('bedtime_routines')[0]).toMatchObject({
      family_id: FAMILY, member_id: PAT.id, created_by: 'user-parent', is_active: true,
      name: 'School-night routine', target_bedtime: '22:00', target_wake: '07:00', wind_down_min: 30,
      steps: routineStepIdeas(41), days_of_week: [0, 1, 2, 3, 4, 5, 6],
    });
    const saved = await heard('bedtime_routines');
    expect(has(saved, 'School-night routine')).toBe(true);
    expect(has(saved, '30 min wind-down · every night')).toBe(true);
    expect(has(saved, `${t('sleep.noRoutineYetFor')} Pat.`)).toBe(false);
  });

  it('CONTROL-A9CAEC3B1A40 submitting an existing routine updates that row, and no nights, a database error or an unchanged row is said', async () => {
    const opened = await openExisting();

    failing('bedtime_routines', 'update');
    await submit(form(opened), { name: 'Late shift' });
    expect(h.toasts.error).toEqual([failed]);
    expect(db.table('bedtime_routines')[0].name).toBe('Work nights');
    expect(dialogTitles(screen())).toEqual([t('dialogTitle.editBedtimeRoutine')]);
    expect(formButton(screen(), t('sleep.saveRoutine')).props.disabled).toBe(false);
    h.fault = null;

    await submit(form(screen()), { name: 'Late shift' });
    expect(db.table('bedtime_routines')).toHaveLength(1);
    expect(db.table('bedtime_routines')[0]).toMatchObject({ id: 'routine-1', member_id: PAT.id, name: 'Late shift', target_bedtime: '22:30', days_of_week: [1, 2], steps: ['Tea', 'Read'], is_active: true });
    expect(h.toasts.success).toEqual([t('sleepModule.routineSaved')]);
    const saved = await heard('bedtime_routines');
    expect(dialogs(saved)).toEqual([]);
    expect(has(saved, 'Late shift')).toBe(true);
    expect(has(saved, 'Work nights')).toBe(false);

    // The row went away underneath the form: nothing was saved, and the form says so.
    const again = await open(saved, t('dialogTitle.editRoutine'));
    db.replace('bedtime_routines', []);
    await submit(form(again), { name: 'Gone' });
    expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toHaveLength(1);
    expect(dialogTitles(screen())).toEqual([t('dialogTitle.editBedtimeRoutine')]);

    // With every night switched off there is nothing to save.
    await click(byName(screen(), 'Mon', 'button'));
    await click(byName(screen(), 'Tue', 'button'));
    const writes = wrote('bedtime_routines', 'update');
    await submit(form(screen()));
    expect(h.toasts.error[2]).toBe(t('sleepModule.pickAtLeastOneNight'));
    expect(wrote('bedtime_routines', 'update')).toBe(writes);
  });

  it('CONTROL-4613D7BA1EEE the Name box names the routine on the card', async () => {
    const opened = await openNew();
    const box = field(opened, t('sleep.name'));
    expect(box.props).toMatchObject({ name: 'name', defaultValue: 'School-night routine' });
    await typeAndSave(opened, box, '  Weekend wind-down ');
    expect(rowsOf('bedtime_routines')[0].name).toBe('Weekend wind-down');
    expect(has(await heard('bedtime_routines'), 'Weekend wind-down')).toBe(true);
  });

  it('CONTROL-A88EF7A32C47 the lights-out box sets the target bedtime shown on the card', async () => {
    const opened = await openNew();
    const box = named(opened, 'target_bedtime');
    expect(field(opened, 'Lights out')).toBe(box);
    expect(box.props).toMatchObject({ type: 'time', defaultValue: '22:00' });
    await typeAndSave(opened, box, '23:15');
    expect(rowsOf('bedtime_routines')[0]).toMatchObject({ target_bedtime: '23:15', target_wake: '07:00' });
    const saved = await heard('bedtime_routines');
    expect(has(saved, '23:15')).toBe(true);
    expect(has(saved, '22:00')).toBe(false);
  });

  it('CONTROL-F40D56C7306C the Wake box sets the target wake time shown on the card', async () => {
    const opened = await openNew();
    const box = field(opened, t('sleep.wake'));
    expect(box.props).toMatchObject({ name: 'target_wake', type: 'time', defaultValue: '07:00' });
    await typeAndSave(opened, box, '05:45');
    expect(rowsOf('bedtime_routines')[0]).toMatchObject({ target_wake: '05:45', target_bedtime: '22:00' });
    const saved = await heard('bedtime_routines');
    expect(has(saved, `${t('sleep.upAt')} 05:45`)).toBe(true);
  });

  it('CONTROL-498E14357881 the wind-down box sets the minutes shown on the card', async () => {
    const opened = await openNew();
    const box = field(opened, t('sleep.windDownMin'));
    expect(box.props).toMatchObject({ name: 'wind_down_min', type: 'number', min: 0, max: 240, defaultValue: 30 });
    await typeAndSave(opened, box, '55');
    expect(rowsOf('bedtime_routines')[0].wind_down_min).toBe(55);
    expect(has(await heard('bedtime_routines'), '55 min wind-down')).toBe(true);
  });

  it('CONTROL-A07C7614F5B7 each night button switches that night on or off, and the saved nights follow', async () => {
    const opened = await openExisting();
    const dayButtons = (tree: ReactNode) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => formButton(tree, day));
    const pressed = (tree: ReactNode) => dayButtons(tree).filter((node) => node.props['aria-pressed'] === true).map((node) => text(node));
    expect(dayButtons(opened).map((node) => node.props.type)).toEqual(Array(7).fill('button'));
    expect(pressed(opened)).toEqual(['Mon', 'Tue']);

    await click(formButton(opened, 'Sat'));
    expect(pressed(screen())).toEqual(['Mon', 'Tue', 'Sat']);
    await click(formButton(screen(), 'Sun'));
    expect(pressed(screen())).toEqual(['Sun', 'Mon', 'Tue', 'Sat']);
    await click(formButton(screen(), 'Tue'));
    expect(pressed(screen())).toEqual(['Sun', 'Mon', 'Sat']);
    // Switching nights saves nothing by itself.
    expect(wrote('bedtime_routines', 'update')).toBe(0);

    await submit(form(screen()));
    expect(db.table('bedtime_routines')[0].days_of_week).toEqual([0, 1, 6]);
    expect(has(await heard('bedtime_routines'), '45 min wind-down · Sun, Mon, Sat')).toBe(true);
  });

  it('CONTROL-CB7D959D5198 the steps box saves one step per non-empty line, in order, and the card lists them', async () => {
    const opened = await openNew();
    const box = field(opened, t('sleep.stepsOnePerLine'));
    expect(box.props).toMatchObject({ name: 'steps', rows: 4, defaultValue: routineStepIdeas(41).join('\n') });
    expect(box.type).toBe('textarea');
    await typeAndSave(opened, box, '  Chamomile tea \n\nCrossword\n  \nLamp off');
    expect(rowsOf('bedtime_routines')[0].steps).toEqual(['Chamomile tea', 'Crossword', 'Lamp off']);
    const saved = await heard('bedtime_routines');
    const listed = nodes(saved).filter((node) => node.type === 'ol').map((list) => nodes(list.props.children as ReactNode).filter((node) => node.type === 'li').map((node) => text(node)));
    expect(listed[0]).toEqual(['1Chamomile tea', '2Crossword', '3Lamp off']);
  });

  it('CONTROL-83C66FA3444D Cancel closes the dialog and saves nothing', async () => {
    const opened = await openNew();
    const cancel = formButton(opened, t('sleep.cancel'));
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toEqual([]);
    expect(db.table('bedtime_routines')).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-BBE434DCE90A "Save routine" is the form\'s submit, and is disabled while the routine is being saved', async () => {
    const opened = await openNew();
    const save = formButton(opened, t('sleep.saveRoutine'));
    expect(save.props).toMatchObject({ type: 'submit', disabled: false });
    expect(save.props.onClick).toBeUndefined();
    const busy = await whileSaving('bedtime_routines', 'insert', t('sleep.saveRoutine'), () => submit(form(opened)));
    expect(busy.props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
    expect(db.table('bedtime_routines')).toHaveLength(1);
    expect(dialogs(screen())).toEqual([]);
  });
});

describe('the two-minute check-in dialog', () => {
  const openCheckin = async () => open(await mount(), '2-min check-in');
  const toggle = (tree: ReactNode, key: string) => formButton(tree, t(key));
  const TOGGLES = ['sleep.caffeineAfter2pm', 'sleep.screensInBed', 'sleep.exercised'];
  const pressedToggles = (tree: ReactNode) => TOGGLES.filter((key) => toggle(tree, key).props['aria-pressed'] === true);
  const todays = () => rowsOf('sleep_checkins')[0];

  it('CONTROL-55814A88F8BE opens on today\'s check-in when there is one, saves over it, closes and says "Check-in saved"', async () => {
    db.seed('sleep_checkins', [CHECKIN, { ...CHECKIN, id: 'checkin-old', checkin_date: '2026-10-13', energy: 1, mood: 1, notes: 'Yesterday' }]);
    const opened = await open(await mount(), 'Edit check-in');
    expect(checked(opened, t('sleep.energyToday'))).toEqual(['5']);
    expect(checked(opened, t('sleep.moodToday'))).toEqual(['2']);
    expect(pressedToggles(opened)).toEqual(['sleep.caffeineAfter2pm', 'sleep.exercised']);
    expect(field(opened, t('sleep.notes')).props.defaultValue).toBe('Long run');

    await pick(opened, t('sleep.moodToday'), 4);
    await submit(form(screen()));

    expect(rowsOf('sleep_checkins')).toHaveLength(2);
    expect(todays()).toMatchObject({ id: 'checkin-1', checkin_date: TODAY, energy: 5, mood: 4, caffeine_after_2pm: true, screens_in_bed: false, exercised: true, notes: 'Long run' });
    expect(rowsOf('sleep_checkins')[1]).toMatchObject({ id: 'checkin-old', mood: 1 });
    expect(h.toasts).toEqual({ success: [t('sleepModule.checkInSaved')], error: [] });
    expect(dialogs(screen())).toEqual([]);
    expect(checked(await open(await reload(), 'Edit check-in'), t('sleep.moodToday'))).toEqual(['4']);
  });

  it('CONTROL-B37F15FA6D04 the dialog is titled "Two-minute check-in" and its own close dismisses it without saving', async () => {
    const opened = await openCheckin();
    const [dialog] = dialogs(opened);
    expect(dialog.props['aria-label']).toBe(t('sleep.twoMinuteCheckIn'));
    await pick(opened, t('sleep.energyToday'), 1);
    (dialog.props.onClose as () => void)();
    expect(dialogs(screen())).toEqual([]);
    expect(db.table('sleep_checkins')).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-BC7AC5A91A48 submitting saves today\'s check-in on the family\'s day, for this member, family and author', async () => {
    // 22:30 on the 14th in New York; already the 15th in Greenwich and Tokyo.
    vi.setSystemTime(new Date('2026-10-15T02:30:00Z'));
    const opened = await openCheckin();
    await submit(form(opened));
    expect(db.table('sleep_checkins')).toHaveLength(1);
    expect(db.table('sleep_checkins')[0]).toMatchObject({
      family_id: FAMILY, member_id: PAT.id, created_by: 'user-parent', checkin_date: TODAY,
      energy: 3, mood: 3, caffeine_after_2pm: false, screens_in_bed: false, exercised: false, notes: null,
    });
    // The page now offers to edit it, not to start another.
    const saved = await heard('sleep_checkins');
    expect(byName(saved, 'Edit check-in', 'button').props.disabled).toBe(false);
    expect(allByName(saved, '2-min check-in', 'button')).toEqual([]);
  });

  it('CONTROL-BC7AC5A91A48 a database error is said, nothing is saved and the dialog stays open', async () => {
    const opened = await openCheckin();
    failing('sleep_checkins', 'upsert');
    await submit(form(opened));
    expect(h.toasts).toEqual({ success: [], error: [failed] });
    expect(db.table('sleep_checkins')).toEqual([]);
    const still = screen();
    expect(dialogTitles(still)).toEqual([t('sleep.twoMinuteCheckIn')]);
    expect(formButton(still, t('sleep.saveCheckIn')).props.disabled).toBe(false);
  });

  it('CONTROL-BA87FF9CD7E5 a scale is a labelled radio group of 1 to 5, and picking a number checks that one alone', async () => {
    const opened = await openCheckin();
    const energy = radios(opened, t('sleep.energyToday'));
    expect(energy.map((node) => text(node))).toEqual(['1', '2', '3', '4', '5']);
    expect(energy.map((node) => node.props.type)).toEqual(Array(5).fill('button'));
    expect(checked(opened, t('sleep.energyToday'))).toEqual(['3']);

    await click(energy[3]);
    expect(checked(screen(), t('sleep.energyToday'))).toEqual(['4']);
    await click(radios(screen(), t('sleep.energyToday'))[0]);
    expect(checked(screen(), t('sleep.energyToday'))).toEqual(['1']);
    expect(radios(screen(), t('sleep.energyToday')).map((node) => node.props['aria-checked'])).toEqual([true, false, false, false, false]);
    expect(wrote('sleep_checkins', 'upsert')).toBe(0);
  });

  it('CONTROL-F90640FFC6FE the "Energy today" scale sets the energy that is saved, and leaves mood alone', async () => {
    const opened = await openCheckin();
    await pick(opened, t('sleep.energyToday'), 5);
    expect(checked(screen(), t('sleep.energyToday'))).toEqual(['5']);
    expect(checked(screen(), t('sleep.moodToday'))).toEqual(['3']);
    await submit(form(screen()));
    expect(todays()).toMatchObject({ energy: 5, mood: 3 });
    expect(checked(await open(await reload(), 'Edit check-in'), t('sleep.energyToday'))).toEqual(['5']);
  });

  it('CONTROL-C35CDFDA2F79 the "Mood today" scale sets the mood that is saved, and leaves energy alone', async () => {
    const opened = await openCheckin();
    await pick(opened, t('sleep.moodToday'), 1);
    expect(checked(screen(), t('sleep.moodToday'))).toEqual(['1']);
    expect(checked(screen(), t('sleep.energyToday'))).toEqual(['3']);
    await submit(form(screen()));
    expect(todays()).toMatchObject({ mood: 1, energy: 3 });
    expect(checked(await open(await reload(), 'Edit check-in'), t('sleep.moodToday'))).toEqual(['1']);
  });

  it('CONTROL-6A28AA4ED987 a habit toggle is a pressed/unpressed button that flips on each click', async () => {
    const opened = await openCheckin();
    expect(TOGGLES.map((key) => toggle(opened, key).props.type)).toEqual(['button', 'button', 'button']);
    expect(TOGGLES.map((key) => toggle(opened, key).props['aria-pressed'])).toEqual([false, false, false]);
    await click(toggle(opened, 'sleep.screensInBed'));
    expect(toggle(screen(), 'sleep.screensInBed').props['aria-pressed']).toBe(true);
    await click(toggle(screen(), 'sleep.screensInBed'));
    expect(toggle(screen(), 'sleep.screensInBed').props['aria-pressed']).toBe(false);
    expect(wrote('sleep_checkins', 'upsert')).toBe(0);
  });

  it('CONTROL-C2943026304E "Caffeine after 2pm" saves late caffeine, and only that habit', async () => {
    const opened = await openCheckin();
    await click(toggle(opened, 'sleep.caffeineAfter2pm'));
    expect(pressedToggles(screen())).toEqual(['sleep.caffeineAfter2pm']);
    await submit(form(screen()));
    expect(todays()).toMatchObject({ caffeine_after_2pm: true, screens_in_bed: false, exercised: false });
    expect(pressedToggles(await open(await reload(), 'Edit check-in'))).toEqual(['sleep.caffeineAfter2pm']);
  });

  it('CONTROL-670B5D97252B "Screens in bed" saves screens in bed, and only that habit', async () => {
    const opened = await openCheckin();
    await click(toggle(opened, 'sleep.screensInBed'));
    expect(pressedToggles(screen())).toEqual(['sleep.screensInBed']);
    await submit(form(screen()));
    expect(todays()).toMatchObject({ caffeine_after_2pm: false, screens_in_bed: true, exercised: false });
    expect(pressedToggles(await open(await reload(), 'Edit check-in'))).toEqual(['sleep.screensInBed']);
  });

  it('CONTROL-44FFD23F62FA "Exercised" saves the exercise, and only that habit', async () => {
    const opened = await openCheckin();
    await click(toggle(opened, 'sleep.exercised'));
    expect(pressedToggles(screen())).toEqual(['sleep.exercised']);
    await submit(form(screen()));
    expect(todays()).toMatchObject({ caffeine_after_2pm: false, screens_in_bed: false, exercised: true });
    expect(pressedToggles(await open(await reload(), 'Edit check-in'))).toEqual(['sleep.exercised']);
  });

  it('CONTROL-5A1E9E3C7F35 the notes box saves the trimmed note, and it is there when the check-in is opened again', async () => {
    const opened = await openCheckin();
    const box = field(opened, t('sleep.notes'));
    expect(box.props).toMatchObject({ name: 'notes', defaultValue: '', placeholder: t('sleep.napAfterSchoolLatePractice') });
    expect(box.type).toBe('textarea');
    await typeAndSave(opened, box, '  Nap after school ');
    expect(todays().notes).toBe('Nap after school');
    expect(field(await open(await reload(), 'Edit check-in'), t('sleep.notes')).props.defaultValue).toBe('Nap after school');
  });

  it('CONTROL-09FAA234601E Cancel closes the dialog and saves nothing', async () => {
    const opened = await openCheckin();
    await pick(opened, t('sleep.moodToday'), 5);
    const cancel = formButton(screen(), t('sleep.cancel'));
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toEqual([]);
    expect(db.table('sleep_checkins')).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-EE455F132F26 "Save check-in" is the form\'s submit, and is disabled while the check-in is being saved', async () => {
    const opened = await openCheckin();
    const save = formButton(opened, t('sleep.saveCheckIn'));
    expect(save.props).toMatchObject({ type: 'submit', disabled: false });
    expect(save.props.onClick).toBeUndefined();
    const busy = await whileSaving('sleep_checkins', 'upsert', t('sleep.saveCheckIn'), () => submit(form(opened)));
    expect(busy.props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
    expect(db.table('sleep_checkins')).toHaveLength(1);
    expect(dialogs(screen())).toEqual([]);
  });
});
