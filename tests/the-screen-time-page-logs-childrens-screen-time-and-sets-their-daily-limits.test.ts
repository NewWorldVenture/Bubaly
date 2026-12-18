// components/modules/screen-time-module.tsx — the Screen Time page. Anyone in
// the family logs a stretch of screen time against a member (child, day,
// minutes, category, device, note); each member's card adds up today, the week,
// the balance and the top categories; a manager sets a daily limit per member
// and deletes a logged entry. Every control on the page and in its two dialogs
// is driven here the way a user would: click, type, pick, submit; and the
// outcome is read back from the database, the screen and the toasts.
//
// The REAL ScreenTimeModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider,
// the browser's confirm() and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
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
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the
// user sees it (as tests/contacts-current-read-state.test.ts does).
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { ScreenTimeModule } = await import('@/components/modules/screen-time-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TODAY = '2026-10-10';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let asked: string[];
let confirmAnswer: boolean;

const ADA = { id: 'ada', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const KIT = { id: 'kit', display_name: 'Kit', role: 'child', is_active: true, color: null, birthday: null };
const LEO = { id: 'leo', display_name: 'Leo', role: 'child', is_active: true, color: null, birthday: null };

const ENTRY = { family_id: FAMILY, logged_by: 'user-1', device: null, note: null };
const KIT_GAMING = { ...ENTRY, id: 'entry-kit', member_id: 'kit', entry_date: TODAY, minutes: 160, category: 'gaming', device: 'Switch', note: 'Rainy afternoon' };
const LEO_READING = { ...ENTRY, id: 'entry-leo', member_id: 'leo', entry_date: '2026-10-09', minutes: 45, category: 'educational' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, KIT, LEO];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  asked = [];
  confirmAnswer = true;
  // The module asks through the browser's own confirm().
  vi.stubGlobal('confirm', (message: string) => { asked.push(message); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(ScreenTimeModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'upsert' || c === 'delete'));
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

/** A member's card, or a logged entry's row: both are keyed by their id. */
function keyed(tree: ReactNode, id: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div' && node.key === id);
  if (!found) throw new Error(`nothing on the screen for ${id}`);
  return found;
}
/** The gear on a member's card. Its accessible name is its title. */
const limitButtons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && node.props.title === t('screenTime.setDailyLimit'));
function limitButton(tree: ReactNode, memberId: string): Node {
  const found = limitButtons(keyed(tree, memberId));
  expect(found).toHaveLength(1);
  return found[0];
}

async function openLog(): Promise<ReactNode> {
  await click(byName(screen(), t('screenTime.logTime'), 'button'));
  return screen();
}
async function openLimit(memberId: string): Promise<ReactNode> {
  await click(limitButton(screen(), memberId));
  return screen();
}
/** Type into (or pick in) a labelled field of the open dialog, and re-render. */
function fill(label: string, value: string): ReactNode {
  change(field(dialogs(screen())[0], label), value);
  return screen();
}
/** The one row the log form wrote. */
function logged() {
  const rows = db.table('screen_time_entries');
  expect(rows).toHaveLength(1);
  return rows[0];
}

describe('the screen time page', () => {
  it('CONTROL-58D478B29193 a failed read shows the error with a retry that re-reads the entries and the limits', async () => {
    db.seed('screen_time_entries', [KIT_GAMING]);
    h.readErrors = { screen_time_limits: 'network down' };
    const broken = screen();
    expect(nodes(broken).find((node) => node.props.role === 'alert')).toBeTruthy();
    expect(has(broken, t('screenTimeModule.couldNotLoadScreenTime'))).toBe(true);
    expect(has(broken, 'Kit')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['screen_time_entries', 'screen_time_limits']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(keyed(healed, 'entry-kit'), 'Rainy afternoon')).toBe(true);
  });

  it('each member\'s card adds up today, the week, the limit and the categories, and the list shows each entry', () => {
    db.seed('screen_time_entries', [KIT_GAMING, LEO_READING]);
    db.seed('screen_time_limits', [{ id: 'limit-kit', family_id: FAMILY, member_id: 'kit', daily_minutes: 120 }]);
    const tree = screen();
    expect(text(nodes(tree).find((node) => node.type === 'h1'))).toContain(t('screenTime.screenTimeBalance'));
    const kit = keyed(tree, 'kit');
    expect(has(kit, '2h 40m')).toBe(true);
    expect(has(kit, '/ 2h')).toBe(true);
    expect(has(kit, t('screenTime.overBy', { time: '40m' }))).toBe(true);
    expect(nodes(kit).find((node) => node.props.role === 'progressbar')?.props['aria-label']).toBe(t('screenTime.usedTodayPct', { pct: 100 }));
    const leo = keyed(tree, 'leo');
    expect(has(leo, `45m ${t('screenTime.thisWeek')}`)).toBe(true);
    expect(nodes(leo).find((node) => node.props.role === 'progressbar')).toBeUndefined();
    expect(text(keyed(tree, 'entry-kit'))).toContain('2h 40m · Gaming · Kit · Switch');
    expect(text(keyed(tree, 'entry-leo'))).toContain('45m · Educational · Leo');
  });

  it('with nothing logged it says so', () => {
    const tree = screen();
    expect(has(tree, t('screenTime.noScreenTimeLogged'))).toBe(true);
    expect(has(tree, t('screenTimeModule.logTimeByCategoryTo'))).toBe(true);
  });

  describe('logging time', () => {
    it('CONTROL-EEE3B56E17B5 "Log time" opens the log dialog on the family\'s own today with the defaults filled in', async () => {
      // 04:00 on the 11th in Auckland; still the 10th at Greenwich.
      h.timeZone = 'Pacific/Auckland';
      expect(dialogs(screen())).toHaveLength(0);
      const tree = await openLog();
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.logScreenTime')]);
      expect(field(tree, t('screenTime.date')).props.value).toBe('2026-10-11');
      expect(field(tree, t('screenTime.child')).props.value).toBe('');
      expect(field(tree, t('screenTime.minutes')).props.value).toBe('30');
      expect(field(tree, t('screenTime.category')).props.value).toBe('entertainment');
      expect(field(tree, t('screenTime.deviceOptional')).props.value).toBe('');
      expect(field(tree, t('screenTime.noteOptional')).props.value).toBe('');
    });

    it('CONTROL-01C9BCE2F140 the log dialog closes through the Modal\'s own onClose without writing', async () => {
      const tree = await openLog();
      const dialog = dialogs(tree)[0];
      expect(dialog.props['aria-label']).toBe(t('dialogTitle.logScreenTime'));
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('screen_time_entries')).toHaveLength(0);
    });

    it('CONTROL-D265E2D90A4B submitting the log form saves the entry for this family, stamped with who logged it, and closes the dialog', async () => {
      await openLog();
      fill(t('screenTime.child'), 'kit');
      fill(t('screenTime.date'), '2026-10-08');
      fill(t('screenTime.minutes'), '75');
      fill(t('screenTime.category'), 'gaming');
      fill(t('screenTime.deviceOptional'), '  Switch ');
      const tree = fill(t('screenTime.noteOptional'), ' After homework ');
      await submit(form(tree));

      expect(logged()).toMatchObject({
        family_id: FAMILY, logged_by: 'user-1', member_id: 'kit', entry_date: '2026-10-08',
        minutes: 75, category: 'gaming', device: 'Switch', note: 'After homework',
      });
      expect(h.toasts).toEqual({ success: ['Logged'], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('a save the database refuses is reported and the dialog stays open with what was typed', async () => {
      await openLog();
      fill(t('screenTime.child'), 'leo');
      const tree = fill(t('screenTime.noteOptional'), 'Film night');
      h.fault = failing('screen_time_entries', 'insert');
      await submit(form(tree));

      expect(db.table('screen_time_entries')).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.logScreenTime')]);
      expect(field(after, t('screenTime.noteOptional')).props.value).toBe('Film night');
    });

    it('CONTROL-6E7A808C6EE4 the Child select offers every member and saves the one picked', async () => {
      const tree = await openLog();
      const select = field(tree, t('screenTime.child'));
      expect(select.type).toBe('select');
      expect(optionValues(select)).toEqual(['', 'ada', 'kit', 'leo']);
      expect(text(select)).toBe(`${t('screenTime.select')}AdaKitLeo`);

      const picked = fill(t('screenTime.child'), 'leo');
      expect(field(picked, t('screenTime.child')).props.value).toBe('leo');
      await submit(form(picked));
      expect(logged().member_id).toBe('leo');
    });

    it('CONTROL-6722760CB037 the Date input saves the day picked', async () => {
      const tree = await openLog();
      const input = field(tree, t('screenTime.date'));
      expect(input.props.type).toBe('date');
      expect(input.props.value).toBe(TODAY);

      fill(t('screenTime.child'), 'kit');
      const picked = fill(t('screenTime.date'), '2026-10-03');
      expect(field(picked, t('screenTime.date')).props.value).toBe('2026-10-03');
      await submit(form(picked));
      expect(logged().entry_date).toBe('2026-10-03');
    });

    it('CONTROL-6FC5151F5F52 the Minutes input saves the number typed, held to a day\'s 1,440 minutes', async () => {
      const tree = await openLog();
      const input = field(tree, t('screenTime.minutes'));
      expect(input.props).toMatchObject({ type: 'number', min: '0', max: '1440' });

      fill(t('screenTime.child'), 'kit');
      const typed = fill(t('screenTime.minutes'), '95');
      expect(field(typed, t('screenTime.minutes')).props.value).toBe('95');
      await submit(form(typed));
      expect(logged().minutes).toBe(95);

      db.replace('screen_time_entries', []);
      await openLog();
      fill(t('screenTime.child'), 'kit');
      await submit(form(fill(t('screenTime.minutes'), '5000')));
      expect(logged().minutes).toBe(1440);
    });

    it('CONTROL-DD1B26460648 the Category select offers the seven categories and saves the one picked', async () => {
      const tree = await openLog();
      const select = field(tree, t('screenTime.category'));
      expect(select.type).toBe('select');
      expect(optionValues(select)).toEqual(['educational', 'creative', 'communication', 'social', 'entertainment', 'gaming', 'other']);

      fill(t('screenTime.child'), 'kit');
      const picked = fill(t('screenTime.category'), 'creative');
      expect(field(picked, t('screenTime.category')).props.value).toBe('creative');
      await submit(form(picked));
      expect(logged().category).toBe('creative');
    });

    it('CONTROL-6E13D5FA69DD the Device input saves what was typed, trimmed, and nothing when left blank', async () => {
      const tree = await openLog();
      const input = field(tree, t('screenTime.deviceOptional'));
      expect(input.type).toBe('input');
      expect(input.props.placeholder).toBe(t('screenTime.ipadSwitchTv'));

      fill(t('screenTime.child'), 'kit');
      const typed = fill(t('screenTime.deviceOptional'), ' Living room TV ');
      expect(field(typed, t('screenTime.deviceOptional')).props.value).toBe(' Living room TV ');
      await submit(form(typed));
      expect(logged().device).toBe('Living room TV');

      db.replace('screen_time_entries', []);
      await openLog();
      fill(t('screenTime.child'), 'kit');
      await submit(form(fill(t('screenTime.deviceOptional'), '   ')));
      expect(logged().device).toBeNull();
    });

    it('CONTROL-161DEC9B2B2A the Note textarea saves what was typed, trimmed, and nothing when left blank', async () => {
      const tree = await openLog();
      expect(field(tree, t('screenTime.noteOptional')).type).toBe('textarea');

      fill(t('screenTime.child'), 'kit');
      const typed = fill(t('screenTime.noteOptional'), ' Video call with Grandma ');
      expect(field(typed, t('screenTime.noteOptional')).props.value).toBe(' Video call with Grandma ');
      await submit(form(typed));
      expect(logged().note).toBe('Video call with Grandma');

      db.replace('screen_time_entries', []);
      await openLog();
      fill(t('screenTime.child'), 'kit');
      await submit(form(fill(t('screenTime.noteOptional'), '  ')));
      expect(logged().note).toBeNull();
    });

    it('CONTROL-D9B2EC599A9C Cancel closes the log dialog and saves nothing', async () => {
      await openLog();
      const tree = fill(t('screenTime.noteOptional'), 'Never mind');
      const cancel = byName(dialogs(tree)[0], t('screenTime.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('screen_time_entries')).toHaveLength(0);
      // A fresh dialog starts blank: the abandoned note is not carried over.
      expect(field(await openLog(), t('screenTime.noteOptional')).props.value).toBe('');
    });

    it('CONTROL-67B9135DF687 "Log it" is the form\'s submit, goes pending while the save runs, and a second submit does not log twice', async () => {
      await openLog();
      const tree = fill(t('screenTime.child'), 'kit');
      const open = form(tree);
      const button = byName(open, 'Log it', 'button');
      expect(button.props.type).toBe('submit');
      expect(button.props.disabled).toBe(false);

      const running = (open.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
      const during = form(screen());
      expect(byName(during, 'Log it', 'button').props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      // ENTER while the first save is still on its way.
      await submit(during);
      await running;
      await settle();

      expect(db.table('screen_time_entries')).toHaveLength(1);
      expect(h.toasts.success).toEqual(['Logged']);
      // The next dialog's button is ready again.
      expect(byName(form(await openLog()), 'Log it', 'button').props.disabled).toBe(false);
    });
  });

  describe('a logged entry', () => {
    it('CONTROL-2FA13722D792 Delete asks first, then removes that entry only; declining, a failure and a refusal each leave it and say so', async () => {
      db.seed('screen_time_entries', [KIT_GAMING, LEO_READING]);
      const tree = screen();
      expect(allByName(tree, t('screenTime.delete'), 'button')).toHaveLength(2);
      const remove = () => byName(keyed(screen(), 'entry-leo'), t('screenTime.delete'), 'button');

      confirmAnswer = false;
      await click(remove());
      expect(asked).toEqual([t('screenTimeModule.deleteThisEntry')]);
      expect(writes('screen_time_entries')).toHaveLength(0);
      expect(db.table('screen_time_entries')).toHaveLength(2);

      confirmAnswer = true;
      h.fault = failing('screen_time_entries', 'delete');
      await click(remove());
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table('screen_time_entries')).toHaveLength(2);
      h.fault = null;

      await click(remove());
      expect(db.table('screen_time_entries').map((row) => row.id)).toEqual(['entry-kit']);
      expect(h.toasts.success).toEqual([t('screenTimeModule.deleted')]);
      expect(asked).toHaveLength(3);
    });

    it('a delete that removed no row (refused, or already gone) is not reported as deleted', async () => {
      db.seed('screen_time_entries', [KIT_GAMING]);
      const tree = screen();
      db.replace('screen_time_entries', []);
      await click(byName(keyed(tree, 'entry-kit'), t('screenTime.delete'), 'button'));
      expect(h.toasts).toEqual({ success: [], error: [t('errors.thatChangeWasNotSaved')] });
    });

    it('a child is offered neither Delete nor the limit control, but can still log time', async () => {
      Object.assign(h.app, { role: 'child' });
      h.app.selfMember = KIT;
      db.seed('screen_time_entries', [KIT_GAMING]);
      const tree = screen();
      expect(has(keyed(tree, 'entry-kit'), 'Rainy afternoon')).toBe(true);
      expect(allByName(tree, t('screenTime.delete'))).toHaveLength(0);
      expect(limitButtons(tree)).toHaveLength(0);
      expect(dialogTitles(await openLog())).toEqual([t('dialogTitle.logScreenTime')]);
    });
  });

  describe('a daily limit', () => {
    const KIT_LIMIT = { id: 'limit-kit', family_id: FAMILY, member_id: 'kit', daily_minutes: 90, created_by: 'user-9' };

    it('CONTROL-BF774EF349F1 the gear on a member\'s card opens that member\'s limit, starting from the current one or two hours', async () => {
      db.seed('screen_time_limits', [KIT_LIMIT]);
      const tree = screen();
      expect(limitButtons(tree)).toHaveLength(3);
      expect(limitButton(tree, 'kit').props.title).toBe(t('screenTime.setDailyLimit'));

      const kit = await openLimit('kit');
      expect(dialogTitles(kit)).toEqual([t('screenTime.dailyScreenTimeLimit')]);
      expect(field(kit, t('screenTime.dailyLimitMinutes')).props.value).toBe('90');
      await click(byName(dialogs(kit)[0], t('screenTime.cancel'), 'button'));

      // Leo has no limit yet: the dialog proposes two hours, and saves it on Leo.
      const leo = await openLimit('leo');
      expect(field(leo, t('screenTime.dailyLimitMinutes')).props.value).toBe('120');
      await submit(form(leo));
      expect(db.table('screen_time_limits').map((row) => [row.member_id, row.daily_minutes])).toEqual([['kit', 90], ['leo', 120]]);
    });

    it('CONTROL-A3CB1939A018 the limit dialog closes through the Modal\'s own onClose without writing', async () => {
      const tree = await openLimit('kit');
      const dialog = dialogs(tree)[0];
      expect(dialog.props['aria-label']).toBe(t('screenTime.dailyScreenTimeLimit'));
      expect(has(dialog, t('screenTime.set0ToRemoveTheLimit'))).toBe(true);
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('screen_time_limits')).toHaveLength(0);
    });

    it('CONTROL-E992731DAA06 submitting the limit form saves that member\'s limit, replacing the old one, and reports a failure', async () => {
      db.seed('screen_time_limits', [KIT_LIMIT]);
      await openLimit('kit');
      await submit(form(fill(t('screenTime.dailyLimitMinutes'), '45')));

      expect(db.table('screen_time_limits')).toHaveLength(1);
      expect(db.table('screen_time_limits')[0]).toMatchObject({ id: 'limit-kit', family_id: FAMILY, member_id: 'kit', daily_minutes: 45, created_by: 'user-1' });
      expect(h.toasts).toEqual({ success: [t('screenTimeModule.dailyLimitSaved')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);

      await openLimit('kit');
      const typed = fill(t('screenTime.dailyLimitMinutes'), '200');
      h.fault = failing('screen_time_limits', 'upsert');
      await submit(form(typed));
      expect(db.table('screen_time_limits')[0].daily_minutes).toBe(45);
      expect(h.toasts.error).toEqual([failed]);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('screenTime.dailyScreenTimeLimit')]);
      expect(field(after, t('screenTime.dailyLimitMinutes')).props.value).toBe('200');
    });

    it('CONTROL-F6B871C78719 the limit input saves the minutes typed, held to 1,440, and 0 to remove the limit', async () => {
      const tree = await openLimit('leo');
      const input = field(tree, t('screenTime.dailyLimitMinutes'));
      expect(input.props).toMatchObject({ type: 'number', min: '0', max: '1440' });

      const typed = fill(t('screenTime.dailyLimitMinutes'), '75');
      expect(field(typed, t('screenTime.dailyLimitMinutes')).props.value).toBe('75');
      await submit(form(typed));
      const saved = () => db.table('screen_time_limits').map((row) => [row.member_id, row.daily_minutes]);
      expect(saved()).toEqual([['leo', 75]]);

      await openLimit('leo');
      await submit(form(fill(t('screenTime.dailyLimitMinutes'), '9999')));
      expect(saved()).toEqual([['leo', 1440]]);

      await openLimit('leo');
      await submit(form(fill(t('screenTime.dailyLimitMinutes'), '0')));
      expect(saved()).toEqual([['leo', 0]]);
    });

    it('CONTROL-6D7095E476C5 Cancel closes the limit dialog and saves nothing', async () => {
      db.seed('screen_time_limits', [KIT_LIMIT]);
      await openLimit('kit');
      const tree = fill(t('screenTime.dailyLimitMinutes'), '300');
      const cancel = byName(dialogs(tree)[0], t('screenTime.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('screen_time_limits')).toHaveLength(0);
      expect(db.table('screen_time_limits')[0].daily_minutes).toBe(90);
      // Reopened, it starts from the saved limit, not the abandoned 300.
      expect(field(await openLimit('kit'), t('screenTime.dailyLimitMinutes')).props.value).toBe('90');
    });

    it('CONTROL-4BDD1C919D98 "Save limit" is the form\'s submit, goes pending while the save runs, and a second submit does not save twice', async () => {
      await openLimit('kit');
      const open = form(fill(t('screenTime.dailyLimitMinutes'), '60'));
      const button = byName(open, t('screenTime.saveLimit'), 'button');
      expect(button.props.type).toBe('submit');
      expect(button.props.disabled).toBe(false);

      const running = (open.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
      const during = form(screen());
      expect(byName(during, t('screenTime.saveLimit'), 'button').props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      await submit(during);
      await running;
      await settle();

      expect(writes('screen_time_limits')).toHaveLength(1);
      expect(db.table('screen_time_limits').map((row) => [row.member_id, row.daily_minutes])).toEqual([['kit', 60]]);
      expect(h.toasts.success).toEqual([t('screenTimeModule.dailyLimitSaved')]);
    });
  });
  // Neither table is in the realtime publication (lib/realtime/published-tables.ts),
  // so nothing but the page's own re-read can put a write on the screen.
  describe('what the screen shows after a write', () => {
    it('a logged entry is on the list and in the member\'s total at once', async () => {
      db.seed('screen_time_entries', [LEO_READING]);
      expect(has(keyed(screen(), 'kit'), '1h 15m')).toBe(false);
      await openLog();
      fill(t('screenTime.child'), 'kit');
      fill(t('screenTime.minutes'), '75');
      await submit(form(fill(t('screenTime.noteOptional'), 'After homework')));

      const tree = screen();
      const row = keyed(tree, String(db.table('screen_time_entries').find((entry) => entry.member_id === 'kit')!.id));
      expect(text(row)).toContain('1h 15m · Entertainment · Kit');
      expect(has(row, 'After homework')).toBe(true);
      expect(has(keyed(tree, 'kit'), '1h 15m')).toBe(true);
      expect(has(tree, t('screenTime.noScreenTimeLogged'))).toBe(false);
    });

    it('a deleted entry leaves the list and the member\'s total at once', async () => {
      db.seed('screen_time_entries', [KIT_GAMING, LEO_READING]);
      await click(byName(keyed(screen(), 'entry-kit'), t('screenTime.delete'), 'button'));

      const tree = screen();
      expect(nodes(tree).filter((node) => node.key === 'entry-kit')).toHaveLength(0);
      expect(has(tree, 'Rainy afternoon')).toBe(false);
      expect(has(keyed(tree, 'kit'), '2h 40m')).toBe(false);
      expect(has(keyed(tree, 'entry-leo'), '45m')).toBe(true);
    });

    it('a saved limit is on the member\'s card at once, and 0 takes it off again', async () => {
      db.seed('screen_time_entries', [KIT_GAMING]);
      expect(nodes(keyed(screen(), 'kit')).filter((node) => node.props.role === 'progressbar')).toHaveLength(0);
      await openLimit('kit');
      await submit(form(fill(t('screenTime.dailyLimitMinutes'), '180')));

      const limited = keyed(screen(), 'kit');
      expect(has(limited, '/ 3h')).toBe(true);
      expect(has(limited, t('screenTime.timeLeft', { time: '20m' }))).toBe(true);
      expect(nodes(limited).filter((node) => node.props.role === 'progressbar')).toHaveLength(1);

      const reopened = await openLimit('kit');
      expect(field(reopened, t('screenTime.dailyLimitMinutes')).props.value).toBe('180');
      await submit(form(fill(t('screenTime.dailyLimitMinutes'), '0')));
      const lifted = keyed(screen(), 'kit');
      expect(has(lifted, '/ 3h')).toBe(false);
      expect(nodes(lifted).filter((node) => node.props.role === 'progressbar')).toHaveLength(0);
    });
  });

  it('time cannot be logged for no one: the Child select is required, and a blank one is refused with the reason', async () => {
    const tree = await openLog();
    expect(field(tree, t('screenTime.child')).props.required).toBe(true);
    await submit(form(fill(t('screenTime.noteOptional'), 'Whose was this?')));

    expect(writes('screen_time_entries')).toHaveLength(0);
    expect(db.table('screen_time_entries')).toHaveLength(0);
    expect(h.toasts).toEqual({ success: [], error: ['Choose who this screen time is for.'] });
    const after = screen();
    expect(dialogTitles(after)).toEqual([t('dialogTitle.logScreenTime')]);
    expect(field(after, t('screenTime.noteOptional')).props.value).toBe('Whose was this?');
    // The button is ready again, and the same form saves once a child is picked.
    expect(byName(form(after), 'Log it', 'button').props.disabled).toBe(false);
    await submit(form(fill(t('screenTime.child'), 'leo')));
    expect(logged()).toMatchObject({ member_id: 'leo', note: 'Whose was this?' });
  });
});
