// components/modules/declutter-module.tsx — the Declutter page. It lists the
// family's zones (with a clutter score and per-zone actions), the missions
// planned against them (Done / Skip / Edit / Delete / Reopen), and the recent
// timed sessions, and it opens four forms: a zone, a mission, finishing a
// mission, and logging a session.
//
// The REAL DeclutterModule and its four forms, rendered with
// tests/helpers/module-harness.tsx against an in-memory database. Its boundary
// is the browser Supabase client and the realtime list hook; both are the
// harness's. The real ErrorState is used so its retry button can be pressed.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { missionPoints, missionsForZone, zoneKindMeta } from '@/lib/declutter/missions';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, change, click, deliver, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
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
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await import('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);

const { DeclutterModule } = await import('@/components/modules/declutter-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TODAY = '2026-10-10';
const DENIED = { code: '42501', message: 'permission denied for table' };
let db: ReturnType<typeof createInMemorySupabase>;

const view = (): ReactNode => render(h.hooks, createElement(DeclutterModule));
const dialog = (tree: ReactNode, title: string): Node => {
  const found = nodes(tree).filter((node) => node.props.role === 'dialog' && node.props['aria-label'] === title);
  expect(found).toHaveLength(1);
  return found[0];
};
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const field = (scope: ReactNode, name: string): Node => {
  const found = nodes(scope).filter((node) => node.props.name === name);
  expect(found).toHaveLength(1);
  return found[0];
};
const row = (table: string, id: string) => db.table(table).find((r) => r.id === id);

function seedHousehold() {
  db.seed('declutter_zones', [
    { id: 'zone-1', name: 'Kitchen counter', room: 'Kitchen', kind: 'surface', clutter_score: 4, target_state: 'Only the fruit bowl' },
    { id: 'zone-2', name: 'Old shed', kind: 'garage', clutter_score: 2, is_active: false },
  ]);
  db.seed('declutter_missions', [
    { id: 'm-1', title: 'Clear the counter', zone_id: 'zone-1', minutes: 15, points: 5, assignee_id: 'member-2', scheduled_for: TODAY, status: 'planned' },
    { id: 'm-2', title: 'Sort the mail pile', zone_id: 'zone-1', minutes: 10, points: 5, status: 'done', completed_at: '2026-10-09T18:00:00Z', items_removed: 3 },
  ]);
  db.seed('declutter_sessions', [
    { id: 's-1', zone_id: 'zone-1', member_id: 'member-1', minutes: 20, items_removed: 2, started_at: '2026-10-09T17:00:00Z' },
  ]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  const ada = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
  const bo = { id: 'member-2', display_name: 'Bo', role: 'teen', is_active: true, color: null, birthday: null };
  h.app = { ...h.app, familyId: FAMILY, userId: 'user-1', members: [ada, bo], selfMember: ada };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the declutter page', () => {
  it('CONTROL-5906DC1417A4 a failed read shows the error with a Try again that re-reads all three lists', async () => {
    seedHousehold();
    h.readErrors.declutter_missions = 'boom';
    const failed = view();
    expect(has(failed, t('declutterModule.couldNotLoadYourDeclutter'))).toBe(true);
    expect(allByName(failed, t('declutter.planThisWeek'))).toHaveLength(0);

    await click(byName(failed, t('states.tryAgain'), 'button'));

    expect([...h.refreshes].sort()).toEqual(['declutter_missions', 'declutter_sessions', 'declutter_zones']);
    const loaded = view();
    expect(has(loaded, t('declutterModule.couldNotLoadYourDeclutter'))).toBe(false);
    expect(has(loaded, 'Clear the counter')).toBe(true);
  });

  it('CONTROL-4D7F65324E8E CONTROL-E273AB32BBDE CONTROL-98DF5AFD9BE2 CONTROL-62796A88661F CONTROL-1E9C8100202A CONTROL-8E21F3170547 CONTROL-277FF84428E0 CONTROL-B7E9EF45A024 Done opens the finish form, which marks the mission done, logs its session and toasts the points', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.done'), 'button'));

    let tree = view();
    const modal = dialog(tree, t('declutter.missionDone'));
    expect(field(modal, 'minutes').props.defaultValue).toBe(15);
    change(field(modal, 'items_removed'), '6');
    tree = view();
    const points = missionPoints({ points: 5, items_removed: 6 });
    expect(has(dialog(tree, t('declutter.missionDone')), `${points} points`)).toBe(true);
    expect(field(tree, 'items_removed').props.value).toBe(6);
    const finish = byName(tree, t('declutter.finishMission'), 'button');
    expect(finish.props.type).toBe('submit');

    await submit(form(tree), { minutes: '22', notes: '  Two bags to donation  ' });

    expect(row('declutter_missions', 'm-1')).toMatchObject({ status: 'done', items_removed: 6, notes: 'Two bags to donation' });
    expect(row('declutter_missions', 'm-1')?.completed_at).toBe('2026-10-10T15:00:00.000Z');
    const sessions = db.table('declutter_sessions').filter((s) => s.id !== 's-1');
    expect(sessions).toHaveLength(1);
    // The assignee is credited, not whoever pressed Done.
    expect(sessions[0]).toMatchObject({ family_id: FAMILY, zone_id: 'zone-1', member_id: 'member-2', minutes: 22, missions_done: 1, items_removed: 6, created_by: 'user-1' });
    expect(h.toasts.success).toEqual([t('modules.missionDonePoints', { points })]);
    expect(h.toasts.error).toEqual([]);
    expect(dialogs(view())).toHaveLength(0);
  });

  it('CONTROL-62796A88661F CONTROL-B7E9EF45A024 a refused finish says why, logs no session, and keeps the form open and usable', async () => {
    seedHousehold();
    h.fault = (table, calls) => (table === 'declutter_missions' && calls.includes('update') ? DENIED : null);
    await click(byName(view(), t('declutter.done'), 'button'));
    await submit(form(view()));

    expect(h.toasts.error).toEqual([describeDbError(DENIED)]);
    expect(h.toasts.success).toEqual([]);
    expect(row('declutter_missions', 'm-1')?.status).toBe('planned');
    expect(db.table('declutter_sessions')).toHaveLength(1);
    const tree = view();
    dialog(tree, t('declutter.missionDone'));
    expect(byName(tree, t('declutter.finishMission'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-62796A88661F a finish that matched no row is reported as not saved and logs no session', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.done'), 'button'));
    db.replace('declutter_missions', db.table('declutter_missions').filter((m) => m.id !== 'm-1'));
    await submit(form(view()));

    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('declutter_sessions')).toHaveLength(1);
    dialog(view(), t('declutter.missionDone'));
  });

  it('CONTROL-8CC25C084A64 Cancel on the finish form closes it without writing', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.done'), 'button'));
    const tree = view();
    dialog(tree, t('declutter.missionDone'));
    await click(byName(tree, t('declutter.cancel'), 'button'));

    expect(dialogs(view())).toHaveLength(0);
    expect(row('declutter_missions', 'm-1')?.status).toBe('planned');
    expect(h.calls.filter((c) => c.calls.includes('update') || c.calls.includes('insert'))).toEqual([]);
  });

  it('CONTROL-F08ED53E3789 Skip, named for its mission, marks it skipped; a refused skip is reported, not called done', async () => {
    seedHousehold();
    const skip = byName(view(), t('itemAction.skip', { name: 'Clear the counter' }), 'button');
    await click(skip);
    expect(row('declutter_missions', 'm-1')?.status).toBe('skipped');
    expect(h.toasts.success).toEqual([t('declutterModule.missionSkipped')]);
    deliver(h, 'declutter_missions');
    const after = view();
    expect(allByName(after, t('itemAction.skip', { name: 'Clear the counter' }))).toHaveLength(0);

    h.toasts = { success: [], error: [] };
    db.table('declutter_missions').push({ ...row('declutter_missions', 'm-1')!, id: 'm-3', title: 'Wipe the shelf', status: 'planned' });
    deliver(h, 'declutter_missions');
    const tree = view();
    db.replace('declutter_missions', db.table('declutter_missions').filter((m) => m.id !== 'm-3'));
    await click(byName(tree, t('itemAction.skip', { name: 'Wipe the shelf' }), 'button'));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-5EE73F7CC308 CONTROL-D573AA1F7EBF Edit, named for its mission, opens the mission form filled in and saves the change to that mission', async () => {
    seedHousehold();
    await click(byName(view(), t('itemAction.edit', { name: 'Clear the counter' }), 'button'));
    const tree = view();
    const modal = dialog(tree, t('dialogTitle.editMission'));
    expect(field(modal, 'title').props.defaultValue).toBe('Clear the counter');
    expect(field(modal, 'zone_id').props.value).toBe('zone-1');
    expect(field(modal, 'assignee_id').props.defaultValue).toBe('member-2');
    expect(field(modal, 'scheduled_for').props.defaultValue).toBe(TODAY);

    await submit(form(tree), { title: 'Clear and wipe the counter', points: '8' });

    expect(row('declutter_missions', 'm-1')).toMatchObject({ title: 'Clear and wipe the counter', points: 8, zone_id: 'zone-1', assignee_id: 'member-2', status: 'planned' });
    expect(db.table('declutter_missions')).toHaveLength(2);
    expect(h.toasts.success).toEqual([t('declutterModule.missionSaved')]);
    expect(dialogs(view())).toHaveLength(0);
  });

  it('CONTROL-5B17D6741BE3 Delete, named for its mission, removes it after a confirm and drops it from the list; a declined confirm keeps it', async () => {
    seedHousehold();
    h.confirmAnswer = false;
    await click(byName(view(), t('itemAction.delete', { name: 'Clear the counter' }), 'button'));
    expect(row('declutter_missions', 'm-1')).toBeDefined();
    expect(h.toasts.success).toEqual([]);

    h.confirmAnswer = true;
    await click(byName(view(), t('itemAction.delete', { name: 'Clear the counter' }), 'button'));
    expect(row('declutter_missions', 'm-1')).toBeUndefined();
    expect(h.toasts.success).toEqual([t('declutterModule.missionDeleted')]);
    // No realtime DELETE reaches the list; the page drops the row itself.
    expect(has(view(), 'Clear the counter')).toBe(false);
  });

  it('CONTROL-5DC4D48D6FBC Reopen on a finished mission puts it back on the list as planned', async () => {
    seedHousehold();
    const tree = view();
    expect(has(tree, t('declutter.recentlyFinished'))).toBe(true);
    await click(byName(tree, t('declutter.reopen'), 'button'));

    expect(row('declutter_missions', 'm-2')).toMatchObject({ status: 'planned', completed_at: null });
    expect(h.toasts.success).toEqual([t('declutterModule.missionBackOnTheList')]);
    deliver(h, 'declutter_missions');
    expect(allByName(view(), t('itemAction.skip', { name: 'Sort the mail pile' }))).toHaveLength(1);
  });

  it('CONTROL-EC3C5184D344 CONTROL-8D39319835C3 CONTROL-4F426BEDCEF8 CONTROL-27B55EFB1CB8 CONTROL-BC934243447D CONTROL-6D5493D75FF9 CONTROL-C48B930491A1 CONTROL-6E65B3C84075 CONTROL-A2F8C371DD6C CONTROL-17B91DDDC468 Log a session opens the session form, whose fields become one logged session', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.logASession'), 'button'));
    const tree = view();
    const modal = dialog(tree, t('declutter.logASession'));
    expect(field(modal, 'minutes').props.defaultValue).toBe(15);
    expect(field(modal, 'items_removed').props.defaultValue).toBe(0);
    expect(field(modal, 'member_id').props.defaultValue).toBe('member-1');
    expect(field(modal, 'zone_id').props.defaultValue).toBe('');
    // Only active zones can be picked; the archived shed is not offered.
    const zoneOptions = nodes(field(modal, 'zone_id')).filter((node) => node.type === 'option').map((o) => o.props.value);
    expect(zoneOptions).toEqual(['', 'zone-1']);
    expect(byName(modal, t('declutter.saveSession'), 'button').props.type).toBe('submit');

    await submit(form(tree), { minutes: '25', items_removed: '4', zone_id: 'zone-1', member_id: 'member-2', notes: ' Under the sink ' });

    const added = db.table('declutter_sessions').filter((s) => s.id !== 's-1');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ family_id: FAMILY, zone_id: 'zone-1', member_id: 'member-2', minutes: 25, items_removed: 4, missions_done: 0, notes: 'Under the sink', created_by: 'user-1' });
    expect(h.toasts.success).toEqual([t('declutterModule.sessionLogged')]);
    expect(dialogs(view())).toHaveLength(0);
  });

  it('CONTROL-27B55EFB1CB8 CONTROL-17B91DDDC468 a refused session is reported and the form stays open', async () => {
    seedHousehold();
    h.fault = (table, calls) => (table === 'declutter_sessions' && calls.includes('insert') ? DENIED : null);
    await click(byName(view(), t('declutter.logASession'), 'button'));
    await submit(form(view()), { zone_id: '', member_id: '' });

    expect(h.toasts.error).toEqual([describeDbError(DENIED)]);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('declutter_sessions')).toHaveLength(1);
    const tree = view();
    dialog(tree, t('declutter.logASession'));
    expect(byName(tree, t('declutter.saveSession'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-B20DC72728A1 Cancel on the session form closes it without logging', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.logASession'), 'button'));
    const tree = view();
    await click(byName(dialog(tree, t('declutter.logASession')), t('declutter.cancel'), 'button'));
    expect(dialogs(view())).toHaveLength(0);
    expect(db.table('declutter_sessions')).toHaveLength(1);
  });

  it('CONTROL-F14F4DB7D823 CONTROL-F196E58957F3 CONTROL-09185A0E0037 CONTROL-1BFD5F4C7FF3 CONTROL-8EC8B01419AD CONTROL-6E30225C241E CONTROL-A5A3B9B4BCB4 CONTROL-274B54BED6F1 CONTROL-F7C1E0E0FD40 CONTROL-9A824F5D2938 CONTROL-9F6521A3FCE5 + Zone opens the add-zone form; its fields and the picked clutter score become a new active zone', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.zone'), 'button'));
    let tree = view();
    const modal = dialog(tree, t('dialogTitle.addAZone'));
    expect(field(modal, 'name').props.defaultValue).toBe('');
    expect(field(modal, 'kind').props.defaultValue).toBe('surface');
    const radios = () => nodes(view()).filter((node) => node.props.role === 'radio');
    expect(radios().map((r) => r.props['aria-checked'])).toEqual([false, false, true, false, false]);
    const group = nodes(modal).filter((node) => node.props.role === 'radiogroup');
    expect(group.map((g) => g.props['aria-label'])).toEqual([t('declutter.clutterScore')]);

    await click(radios()[4]);
    expect(radios().map((r) => r.props['aria-checked'])).toEqual([false, false, false, false, true]);
    tree = view();
    expect(byName(tree, t('declutter.saveZone'), 'button').props.type).toBe('submit');

    await submit(form(tree), { name: '  Garage floor ', room: 'Garage', kind: 'garage', target_state: 'Car fits', notes: 'Start left' });

    const added = db.table('declutter_zones').filter((z) => z.id !== 'zone-1' && z.id !== 'zone-2');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ family_id: FAMILY, created_by: 'user-1', is_active: true, name: 'Garage floor', room: 'Garage', kind: 'garage', clutter_score: 5, target_state: 'Car fits', notes: 'Start left' });
    expect(h.toasts.success).toEqual([t('declutterModule.zoneSaved')]);
    expect(dialogs(view())).toHaveLength(0);
  });

  it('CONTROL-1BFD5F4C7FF3 CONTROL-8EC8B01419AD a zone with a blank name is refused with a prompt and nothing is written', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.zone'), 'button'));
    await submit(form(view()), { name: '   ' });
    expect(h.toasts.error).toEqual([t('declutterModule.giveTheZoneAName')]);
    expect(db.table('declutter_zones')).toHaveLength(2);
    dialog(view(), t('dialogTitle.addAZone'));
  });

  it('CONTROL-B9E0DA16338E Cancel on the zone form closes it without writing', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.zone'), 'button'));
    await click(byName(dialog(view(), t('dialogTitle.addAZone')), t('declutter.cancel'), 'button'));
    expect(dialogs(view())).toHaveLength(0);
    expect(db.table('declutter_zones')).toHaveLength(2);
  });

  it('CONTROL-0F1DE6210615 Plan this week inserts one planned mission per zone that needs one, shows them, and toasts', async () => {
    db.seed('declutter_zones', [
      { id: 'zone-1', name: 'Kitchen counter', clutter_score: 4 },
      { id: 'zone-3', name: 'Garage floor', kind: 'garage', clutter_score: 5 },
    ]);
    const plan = byName(view(), /^Plan this week \(2\)$/, 'button');
    expect(plan.props.disabled).toBe(false);

    await click(plan);

    const planned = db.table('declutter_missions');
    expect(planned).toHaveLength(2);
    expect(new Set(planned.map((m) => m.zone_id))).toEqual(new Set(['zone-1', 'zone-3']));
    for (const m of planned) expect(m).toMatchObject({ family_id: FAMILY, status: 'planned', created_by: 'user-1' });
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.error).toEqual([]);
    expect(h.rows.declutter_missions).toHaveLength(2);
    expect(allByName(view(), /^Skip /, 'button')).toHaveLength(2);
  });

  it('CONTROL-0F1DE6210615 CONTROL-34C8F3CF0D02 with no zones, Plan this week is disabled and Add a zone opens the zone form', async () => {
    const empty = view();
    expect(has(empty, t('declutter.noZonesYet'))).toBe(true);
    expect(byName(empty, t('declutter.planThisWeek'), 'button').props.disabled).toBe(true);

    await click(byName(empty, t('declutter.addAZone'), 'button'));
    dialog(view(), t('dialogTitle.addAZone'));
  });

  it('CONTROL-43C5A3AB1026 CONTROL-AB8ECA7F473E the archived toggle shows the archived zone, whose Restore makes it active again', async () => {
    seedHousehold();
    const first = view();
    expect(has(first, 'Old shed')).toBe(false);
    await click(byName(first, /archived$/, 'button'));

    const shown = view();
    expect(has(shown, 'Old shed')).toBe(true);
    // An archived zone offers Restore, not the active zone's actions.
    expect(allByName(shown, t('itemAction.archive', { name: 'Old shed' }))).toHaveLength(0);
    await click(byName(shown, t('declutter.restore'), 'button'));

    expect(row('declutter_zones', 'zone-2')?.is_active).toBe(true);
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.success[0]).toContain('Old shed');

    await click(byName(view(), /archived$/, 'button'));
    expect(has(view(), 'Old shed')).toBe(false);
  });

  it('CONTROL-5EE1F1A3B879 CONTROL-3A435347FBD4 Less and More cluttered move the zone score by one, and never past 5', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.moreCluttered'), 'button'));
    expect(row('declutter_zones', 'zone-1')?.clutter_score).toBe(5);
    deliver(h, 'declutter_zones');
    const tree = view();
    expect(nodes(tree).some((n) => n.props['aria-label'] === t('declutter.clutterScoreOfFive', { score: 5 }))).toBe(true);

    const writes = h.calls.length;
    await click(byName(tree, t('declutter.moreCluttered'), 'button'));
    expect(h.calls.length).toBe(writes);
    expect(row('declutter_zones', 'zone-1')?.clutter_score).toBe(5);

    await click(byName(view(), t('declutter.lessCluttered'), 'button'));
    expect(row('declutter_zones', 'zone-1')?.clutter_score).toBe(4);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-C49E24E0DE74 a zone template chip opens a new mission for that zone with the template filled in', async () => {
    seedHousehold();
    const [template] = missionsForZone({ ...row('declutter_zones', 'zone-1')!, kind: 'surface' } as never);
    const index = zoneKindMeta('surface').templates.findIndex((tpl) => tpl.title === template.title);
    const title = t(`declutterModule.template.surface.t${index}`);
    await click(byName(view(), `+ ${title} · ${template.minutes}m`, 'button'));

    const tree = view();
    const modal = dialog(tree, t('dialogTitle.newMission'));
    expect(field(modal, 'zone_id').props.value).toBe('zone-1');
    expect(field(modal, 'title').props.defaultValue).toBe(title);
    expect(field(modal, 'minutes').props.defaultValue).toBe(template.minutes);
    expect(field(modal, 'points').props.defaultValue).toBe(template.points);

    await submit(form(tree));
    const added = db.table('declutter_missions').filter((m) => m.id !== 'm-1' && m.id !== 'm-2');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ title, zone_id: 'zone-1', minutes: template.minutes, points: template.points, status: 'planned', scheduled_for: TODAY, assignee_id: 'member-1' });
  });

  it('CONTROL-178A7B9DF091 Mark reset, named for its zone, sets the score to tidy and stamps the reset', async () => {
    seedHousehold();
    const reset = byName(view(), t('itemAction.markReset', { name: 'Kitchen counter' }), 'button');
    expect(reset.props.title).toBe(t('declutter.markResetTidy'));
    await click(reset);
    expect(row('declutter_zones', 'zone-1')).toMatchObject({ clutter_score: 1, last_reset_at: '2026-10-10T15:00:00.000Z' });
    expect(h.toasts.success).toEqual([t('modules.zoneResetToTidy', { name: 'Kitchen counter' })]);
  });

  it('CONTROL-7DC568B0D334 Edit, named for its zone, opens the zone form filled in and updates that zone', async () => {
    seedHousehold();
    await click(byName(view(), t('itemAction.edit', { name: 'Kitchen counter' }), 'button'));
    const tree = view();
    const modal = dialog(tree, t('dialogTitle.editZone'));
    expect(field(modal, 'name').props.defaultValue).toBe('Kitchen counter');
    expect(field(modal, 'room').props.defaultValue).toBe('Kitchen');
    expect(field(modal, 'target_state').props.defaultValue).toBe('Only the fruit bowl');
    expect(nodes(modal).filter((n) => n.props.role === 'radio').map((r) => r.props['aria-checked'])).toEqual([false, false, false, true, false]);

    await submit(form(tree), { name: 'Kitchen island' });
    expect(row('declutter_zones', 'zone-1')).toMatchObject({ name: 'Kitchen island', room: 'Kitchen', clutter_score: 4, is_active: true });
    expect(db.table('declutter_zones')).toHaveLength(2);
    expect(h.toasts.success).toEqual([t('declutterModule.zoneSaved')]);
  });

  it('CONTROL-37BAE2BA725C Archive, named for its zone, deactivates it and says so', async () => {
    seedHousehold();
    await click(byName(view(), t('itemAction.archive', { name: 'Kitchen counter' }), 'button'));
    expect(row('declutter_zones', 'zone-1')?.is_active).toBe(false);
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.success[0]).toContain('Kitchen counter');
    deliver(h, 'declutter_zones');
    expect(allByName(view(), t('itemAction.archive', { name: 'Kitchen counter' }))).toHaveLength(0);
  });

  it('CONTROL-59A73ADFEF44 CONTROL-26FB9E7F3EC1 CONTROL-4B0CFFD4E184 CONTROL-1547F7CA4E95 CONTROL-728AFA154F83 CONTROL-0E8C6C6ED391 CONTROL-2EF46683C217 CONTROL-6D1145974258 CONTROL-510BBB00D77B CONTROL-693C3940452D CONTROL-70DB1454BFA0 + Mission opens a new-mission form whose fields become one planned mission, with minutes held to 60', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.mission'), 'button'));
    let tree = view();
    const modal = dialog(tree, t('dialogTitle.newMission'));
    expect(field(modal, 'zone_id').props.value).toBe('zone-1');
    expect(field(modal, 'scheduled_for').props.defaultValue).toBe(TODAY);
    expect(field(modal, 'assignee_id').props.defaultValue).toBe('member-1');
    expect(field(modal, 'minutes').props.defaultValue).toBe(15);
    expect(field(modal, 'points').props.defaultValue).toBe(5);

    change(field(modal, 'zone_id'), '');
    tree = view();
    expect(field(tree, 'zone_id').props.value).toBe('');
    expect(byName(tree, t('declutter.saveMission'), 'button').props.type).toBe('submit');

    await submit(form(tree), { title: ' Empty the junk drawer ', minutes: '90', points: '12', scheduled_for: '2026-10-14', assignee_id: 'member-2', notes: ' bring a bag ' });

    const added = db.table('declutter_missions').filter((m) => m.id !== 'm-1' && m.id !== 'm-2');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ family_id: FAMILY, created_by: 'user-1', status: 'planned', title: 'Empty the junk drawer', zone_id: null, minutes: 60, points: 12, scheduled_for: '2026-10-14', assignee_id: 'member-2', notes: 'bring a bag' });
    expect(h.toasts.success).toEqual([t('declutterModule.missionSaved')]);
    expect(dialogs(view())).toHaveLength(0);
  });

  it('CONTROL-4B0CFFD4E184 CONTROL-728AFA154F83 a mission with no title is refused with a prompt; a refused save is reported and the form stays', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.mission'), 'button'));
    await submit(form(view()), { title: '  ' });
    expect(h.toasts.error).toEqual([t('declutterModule.giveTheMissionATitle')]);
    expect(db.table('declutter_missions')).toHaveLength(2);

    h.fault = (table, calls) => (table === 'declutter_missions' && calls.includes('insert') ? DENIED : null);
    await submit(form(view()), { title: 'Sort the shoes' });
    expect(h.toasts.error).toEqual([t('declutterModule.giveTheMissionATitle'), describeDbError(DENIED)]);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('declutter_missions')).toHaveLength(2);
    const tree = view();
    dialog(tree, t('dialogTitle.newMission'));
    expect(byName(tree, t('declutter.saveMission'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-6B90FF596BAE Cancel on the mission form closes it without writing', async () => {
    seedHousehold();
    await click(byName(view(), t('declutter.mission'), 'button'));
    await click(byName(dialog(view(), t('dialogTitle.newMission')), t('declutter.cancel'), 'button'));
    expect(dialogs(view())).toHaveLength(0);
    expect(db.table('declutter_missions')).toHaveLength(2);
    expect(text(view())).toContain('Clear the counter');
  });
});
