// components/modules/school-module.tsx — the School page. A family follows
// assignments and exams (school_events), the weekly timetable (school_classes)
// and marks (grades), and acts on school mail from the School & Sports desk.
// Every control on the page and in its three dialogs is driven here the way a
// user would — click, type, pick, save — and the outcome is read back from the
// database, the screen and the toasts.
//
// The REAL SchoolModule (and the real AiInsight it embeds), rendered with
// tests/helpers/module-harness.tsx against an InMemorySupabase. Only module
// boundaries are replaced: the realtime hook, the Supabase client, the desk's
// server action, fetch, app context, toast, confirm, the locale provider and
// the UI primitives (plain host elements).
//
// The clock is 22:30 on Tuesday 13 October in New York — already Wednesday the
// 14th in Greenwich and Tokyo — so "today", a due date and a typed date-time
// are only right when they are read on the FAMILY's clock, whatever the
// machine's zone.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const propose = vi.hoisted(() => vi.fn());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/app/(app)/dashboard/school/actions', () => ({ proposeFrontDeskAction: propose }));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// As tests/contacts-current-read-state.test.ts does: the shared ErrorState with
// its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { SchoolModule } = await import('@/components/modules/school-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const ZONE = 'America/New_York';
const fail = { code: 'XX000', message: 'database unavailable' };

const ADA = { id: 'member-1', display_name: 'Ada Rivera', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben Rivera', role: 'child', is_active: true, color: null, birthday: null };
const CY = { id: 'member-3', display_name: 'Cy Rivera', role: 'child', is_active: true, color: null, birthday: null };

let db: InMemorySupabase;
let fetched: { url: string; body: unknown }[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-14T02:30:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ maxRows: 1000 });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = ZONE;
  h.app.members = [ADA, BEN, CY];
  h.app.selfMember = ADA;
  h.app.family = { ...h.app.family, timezone: ZONE };
  Object.assign(h.app, { role: 'parent' });
  propose.mockReset();
  fetched = [];
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    fetched.push({ url, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ text: 'Ben has an essay due tomorrow.' }) };
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** The page once the desk's own read (an effect, four queries) has landed. */
async function screen(): Promise<ReactNode> {
  let tree = render(h.hooks, createElement(SchoolModule));
  for (let pass = 0; pass < 4; pass++) { await settle(); tree = render(h.hooks, createElement(SchoolModule)); }
  return tree;
}
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
function dialog(tree: ReactNode, title: string): Node {
  const found = dialogs(tree).filter((node) => node.props['aria-label'] === title);
  expect(found, `one open "${title}" dialog`).toHaveLength(1);
  return found[0];
}
/** The control a Field wraps, found by the label the user reads. */
function field(scope: Node, label: string): Node {
  const wrapper = nodes(scope).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');
const optionValues = (select: Node) => options(select).map((node) => node.props.value);
const headings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node).trim());
const tableRows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'tr' && nodes(node).some((cell) => cell.type === 'td')).map((row) => text(row));
const stored = (table: string) => db.table(table) as Record<string, unknown>[];
const inserts = (table: string) => h.calls.filter((call) => call.table === table && call.calls.includes('insert'));

async function press(tree: ReactNode, name: string | RegExp, index = 0): Promise<ReactNode> {
  const found = allByName(tree, name, 'button');
  if (found.length <= index) throw new Error(`button ${String(name)} #${index} is not on screen (${found.length} found)`);
  await click(found[index]);
  return screen();
}
async function goTo(tree: ReactNode, tab: 'Overview' | 'Assignments' | 'Classes' | 'Grades'): Promise<ReactNode> {
  return press(tree, tab);
}
/** Type into (or pick in) the fields of one dialog, by label, and re-render. */
async function fill(tree: ReactNode, title: string, values: Record<string, string>): Promise<ReactNode> {
  const scope = dialog(tree, title);
  for (const [label, value] of Object.entries(values)) change(field(scope, label), value);
  return screen();
}
/** The dialog's one action button: a real button, inside the dialog, with a handler. */
function saveButton(tree: ReactNode, title: string, name: string): Node {
  const button = byName(dialog(tree, title), name, 'button');
  expect(button.props.type).toBe('button');
  expect(typeof button.props.onClick).toBe('function');
  return button;
}

const event = (id: string, title: string, starts_at: string, more: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, title, event_type: 'assignment', starts_at, notes: null, member_id: null, school_name: null, created_by: 'user-1', ...more,
});
const klass = (id: string, member_id: string, subject: string, day_of_week: number | null, more: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, member_id, subject, teacher: null, room: null, time_slot: null, day_of_week, school_name: null, created_by: 'user-1', ...more,
});
const grade = (id: string, member_id: string, subject: string, more: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, member_id, subject, title: null, grade: null, grade_type: 'test', score: 45, max_score: 50, date: '2026-10-01', created_by: 'user-1', ...more,
});
const message = (id: string, subject: string, body: string, occurred_at: string) => ({
  id, family_id: FAMILY, channel: 'email', direction: 'inbound', status: 'new', ai_handled: false,
  from_addr: 'office@lincoln-school.org', subject, body, occurred_at,
});
function seedSixAssignments() {
  db.seed('school_events', [1, 2, 3, 4, 5, 6].map((n) => event(`essay-${n}`, `Essay ${n}`, `2026-10-${14 + n}T16:00:00Z`)));
}
function seedDesk() {
  db.seed('family_members', [{ id: BEN.id, family_id: FAMILY, display_name: BEN.display_name, is_active: true, created_at: '2026-01-01T00:00:00Z' }]);
  db.seed('family_inbox_messages', [
    message('msg-1', 'Field trip permission slip', 'Please sign the permission slip for the class field trip to the science museum.', '2026-10-13T09:00:00Z'),
    message('msg-2', 'School photo day order form', 'Please sign and return the order form for school photo day.', '2026-10-12T09:00:00Z'),
  ]);
}

describe('the school page', () => {
  describe('the header and the tabs', () => {
    it('CONTROL-9E45FCCE39F1 Add Item opens a menu of the three things a family can add, and closes it again', async () => {
      const closed = await screen();
      expect(allByName(closed, t('school.schoolEvent'), 'button')).toHaveLength(0);

      const opened = await press(closed, t('school.addItem'));
      expect([t('school.schoolEvent'), t('school.class'), t('school.grade')].map((name) => allByName(opened, name, 'button').length)).toEqual([1, 1, 1]);
      expect(dialogTitles(opened)).toEqual([]);

      const again = await press(opened, t('school.addItem'));
      expect([t('school.schoolEvent'), t('school.class'), t('school.grade')].map((name) => allByName(again, name, 'button').length)).toEqual([0, 0, 0]);
    });

    it('CONTROL-74498E183183 the menu\'s School Event opens the Add School Event dialog and closes the menu', async () => {
      const tree = await press(await press(await screen(), t('school.addItem')), t('school.schoolEvent'));
      expect(dialogTitles(tree)).toEqual([t('school.addSchoolEvent')]);
      expect(allByName(tree, t('school.schoolEvent'), 'button')).toHaveLength(0);
      expect(field(dialog(tree, t('school.addSchoolEvent')), t('school.type')).props.value).toBe('assignment');
    });

    it('CONTROL-B6306BE1F66C the menu\'s Class opens the Add Class dialog and closes the menu', async () => {
      const tree = await press(await press(await screen(), t('school.addItem')), t('school.class'));
      expect(dialogTitles(tree)).toEqual([t('school.addClass')]);
      expect(allByName(tree, t('school.class'), 'button')).toHaveLength(0);
    });

    it('CONTROL-11A88E565959 the menu\'s Grade opens the Add Grade dialog and closes the menu', async () => {
      const tree = await press(await press(await screen(), t('school.addItem')), t('school.grade'));
      expect(dialogTitles(tree)).toEqual([t('school.addGrade')]);
      expect(allByName(tree, t('school.grade'), 'button')).toHaveLength(0);
    });

    it('CONTROL-0F2507D17E46 each tab shows its own part of the page and is marked as the open one', async () => {
      db.seed('school_events', [event('essay-1', 'Essay 1', '2026-10-15T16:00:00Z')]);
      db.seed('school_classes', [klass('class-1', BEN.id, 'Robotics', 2)]);
      db.seed('grades', [grade('grade-1', BEN.id, 'Biology')]);
      const active = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && String(node.props.className).includes('tab-item-active')).map((node) => text(node));
      const main = (tree: ReactNode) => headings(tree).filter((heading) => [
        t('schoolDesk.title'), t('school.upcomingAssignments'), t('school.allClasses'), t('school.allGrades'), t('school.todayAposSClasses'), t('school.schoolAnnouncements'),
      ].includes(heading));

      const overview = await screen();
      expect(active(overview)).toEqual(['Overview']);
      expect(main(overview)).toEqual([t('schoolDesk.title'), t('school.upcomingAssignments'), t('school.todayAposSClasses'), t('school.schoolAnnouncements')]);

      const assignments = await goTo(overview, 'Assignments');
      expect(active(assignments)).toEqual(['Assignments']);
      expect(main(assignments)).toEqual([t('school.upcomingAssignments')]);

      const classes = await goTo(assignments, 'Classes');
      expect(active(classes)).toEqual(['Classes']);
      expect(main(classes)).toEqual([t('school.allClasses')]);
      expect(has(classes, 'Robotics')).toBe(true);

      const grades = await goTo(classes, 'Grades');
      expect(active(grades)).toEqual(['Grades']);
      expect(main(grades)).toEqual([t('school.allGrades')]);
      expect(tableRows(grades)).toEqual([expect.stringContaining('45/50 (90%)')]);

      const back = await goTo(grades, 'Overview');
      expect(active(back)).toEqual(['Overview']);
      expect(main(back)).toEqual(main(overview));
    });
  });

  describe('the School & Sports desk', () => {
    it('CONTROL-AC5127A2E276 Open inbox is a link to the household inbox', async () => {
      const tree = await screen();
      const link = byName(tree, t('schoolDesk.openInbox'), 'a');
      expect(link.props.href).toBe('/dashboard/inbox');
    });

    it('CONTROL-34345B47DCF1 a failed desk read says so, and Try again re-reads the desk', async () => {
      seedDesk();
      h.fault = (table) => (table === 'family_inbox_messages' ? fail : null);
      const broken = await screen();
      const alerts = nodes(broken).filter((node) => node.props.role === 'alert');
      expect(alerts.map((node) => text(node))).toEqual([`${t('schoolDesk.readFailed')}Try again`]);
      // Never "nothing needs you", and the rest of the page is still there.
      expect(has(broken, t('schoolDesk.emptyTitle'))).toBe(false);
      expect(has(broken, 'Field trip permission slip')).toBe(false);
      expect(has(broken, t('school.upcomingAssignments'))).toBe(true);

      h.fault = null;
      const healed = await press(broken, 'Try again');
      expect(nodes(healed).filter((node) => node.props.role === 'alert')).toEqual([]);
      expect(has(healed, 'Field trip permission slip')).toBe(true);
      expect(has(healed, t('schoolDesk.approvalNote', { count: 2 }))).toBe(true);
    });

    it('CONTROL-989831B58E43 Propose sends that message to the desk action, holds every Propose while it runs, and shows Handled once the row says so', async () => {
      seedDesk();
      let finish: (result: unknown) => void = () => { throw new Error('the action was not called'); };
      propose.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
      const tree = await screen();
      expect(allByName(tree, t('schoolDesk.propose'), 'button').map((button) => button.props.disabled)).toEqual([false, false]);

      const running = await press(tree, t('schoolDesk.propose'));
      expect(propose.mock.calls).toEqual([['msg-1']]);
      // The pressed one reads "Proposing…"; both are held.
      expect(allByName(running, t('schoolDesk.proposing'), 'button').map((button) => button.props.disabled)).toEqual([true]);
      expect(allByName(running, t('schoolDesk.propose'), 'button').map((button) => button.props.disabled)).toEqual([true]);

      // The server marks the message handled; the desk re-reads rather than assuming.
      await db.from('family_inbox_messages').update({ ai_handled: true }).eq('id', 'msg-1');
      finish({ ok: true, outcome: 'handled' });
      const done = await screen();
      expect(h.toasts).toEqual({ success: [t('schoolDesk.proposalApplied')], error: [] });
      expect(allByName(done, t('schoolDesk.proposing'), 'button')).toHaveLength(0);
      expect(allByName(done, t('schoolDesk.propose'), 'button').map((button) => button.props.disabled)).toEqual([false]);
      expect(has(done, t('schoolDesk.handled'))).toBe(true);
      expect(has(done, t('schoolDesk.approvalNote', { count: 1 }))).toBe(true);
    });

    it('CONTROL-989831B58E43 Propose reports approval, refusal and a dropped call in the words the family reads, and frees the buttons', async () => {
      seedDesk();
      const tree = await screen();

      propose.mockResolvedValueOnce({ ok: true, outcome: 'pending_approval', approvalId: 'approval-1', reason: 'always' });
      const queued = await press(tree, t('schoolDesk.propose'), 1);
      expect(propose.mock.calls).toEqual([['msg-2']]);
      expect(h.toasts).toEqual({ success: [t('schoolDesk.sentForApproval')], error: [] });
      // Nothing ran, so nothing is "Handled".
      expect(has(queued, t('schoolDesk.handled'))).toBe(false);
      expect(allByName(queued, t('schoolDesk.propose'), 'button').map((button) => button.props.disabled)).toEqual([false, false]);

      // Approval was needed but no approval row could be opened: not "sent".
      propose.mockResolvedValueOnce({ ok: true, outcome: 'pending_approval', approvalId: null, reason: 'always' });
      const unqueued = await press(queued, t('schoolDesk.propose'));
      expect(h.toasts.error).toEqual([t('schoolDesk.approvalNotRecorded')]);

      propose.mockResolvedValueOnce({ ok: false, error: t('schoolDesk.parentsOnly'), code: 'denied' });
      const refused = await press(unqueued, t('schoolDesk.propose'));
      expect(h.toasts.error).toEqual([t('schoolDesk.approvalNotRecorded'), t('schoolDesk.parentsOnly')]);

      propose.mockRejectedValueOnce(new Error('POST dropped'));
      const dropped = await press(refused, t('schoolDesk.propose'));
      expect(h.toasts.error).toEqual([t('schoolDesk.approvalNotRecorded'), t('schoolDesk.parentsOnly'), t('schoolDesk.couldNotPropose')]);
      expect(h.toasts.success).toEqual([t('schoolDesk.sentForApproval')]);
      expect(allByName(dropped, t('schoolDesk.proposing'), 'button')).toHaveLength(0);
      expect(allByName(dropped, t('schoolDesk.propose'), 'button').map((button) => button.props.disabled)).toEqual([false, false]);
    });
  });

  describe('upcoming assignments', () => {
    it('CONTROL-3135CE3E0E9B View all assignments opens the Assignments tab with every assignment, not the first five', async () => {
      seedSixAssignments();
      const overview = await screen();
      expect(tableRows(overview)).toHaveLength(5);
      expect(has(overview, 'Essay 6')).toBe(false);

      const all = await press(overview, t('school.viewAllAssignments'));
      expect(headings(all)).not.toContain(t('school.todayAposSClasses'));
      expect(tableRows(all)).toHaveLength(6);
      expect(has(all, 'Essay 6')).toBe(true);
    });

    it('CONTROL-CD0FBC2F268B the "View all 6 assignments" footer opens the Assignments tab with every assignment', async () => {
      seedSixAssignments();
      const overview = await screen();
      const name = t('schoolModule.viewAllNAssignments', { count: 6 });
      expect(name).toBe('View all 6 assignments');

      const all = await press(overview, name);
      expect(headings(all)).not.toContain(t('school.todayAposSClasses'));
      expect(tableRows(all)).toHaveLength(6);
      // The footer belongs to the shortened list only.
      expect(allByName(all, name, 'button')).toHaveLength(0);
    });

    it('CONTROL-0CE1E3187CD9 Add Assignment, shown when there are none, opens the event dialog set to an assignment', async () => {
      const empty = await screen();
      expect(has(empty, t('school.noAssignmentsYet'))).toBe(true);
      expect(dialogTitles(empty)).toEqual([]);

      const tree = await press(empty, t('school.addAssignment'));
      expect(dialogTitles(tree)).toEqual([t('school.addSchoolEvent')]);
      expect(field(dialog(tree, t('school.addSchoolEvent')), t('school.type')).props.value).toBe('assignment');
    });

    it('CONTROL-DD7E2FC72A92 the row\'s button deletes that assignment once confirmed, and the row leaves the list', async () => {
      db.seed('school_events', [event('essay-1', 'Essay 1', '2026-10-15T03:00:00Z', { member_id: BEN.id }), event('essay-2', 'Essay 2', '2026-10-16T16:00:00Z')]);
      const tree = await screen();
      // Due 23:00 on the 14th in New York: tomorrow on the family's clock.
      expect(tableRows(tree)).toEqual([expect.stringMatching(/Essay 1.*Ben.*assignment.*Oct 14.*tomorrow/), expect.stringMatching(/Essay 2.*All.*Oct 16/)]);
      const name = t('schoolModule.deleteEventTitle', { title: 'Essay 1' });

      // Declined: nothing is asked of the database.
      h.confirmAnswer = false;
      const kept = await press(tree, name);
      expect(stored('school_events').map((row) => row.id)).toEqual(['essay-1', 'essay-2']);
      expect(h.toasts).toEqual({ success: [], error: [] });

      h.confirmAnswer = true;
      const after = await press(kept, name);
      expect(stored('school_events').map((row) => row.id)).toEqual(['essay-2']);
      expect(h.toasts).toEqual({ success: [t('schoolModule.eventDeleted')], error: [] });
      expect(tableRows(after)).toEqual([expect.stringContaining('Essay 2')]);
      expect(allByName(after, name, 'button')).toHaveLength(0);
    });

    it('CONTROL-DD7E2FC72A92 a delete the database refuses, or that removes nothing, is reported and the row stays', async () => {
      db.seed('school_events', [event('essay-1', 'Essay 1', '2026-10-15T16:00:00Z'), event('essay-2', 'Essay 2', '2026-10-16T16:00:00Z')]);
      const tree = await screen();

      h.fault = (table, calls) => (table === 'school_events' && calls.includes('delete') ? fail : null);
      const refused = await press(tree, t('schoolModule.deleteEventTitle', { title: 'Essay 1' }));
      expect(h.toasts).toEqual({ success: [], error: [describeDbError(fail)] });
      expect(stored('school_events').map((row) => row.id)).toEqual(['essay-1', 'essay-2']);
      expect(tableRows(refused)).toHaveLength(2);

      // Another device already removed it: zero rows deleted is not "deleted".
      h.fault = null;
      await db.from('school_events').delete().eq('id', 'essay-2');
      await press(refused, t('schoolModule.deleteEventTitle', { title: 'Essay 2' }));
      expect(h.toasts).toEqual({ success: [], error: [describeDbError(fail), t('errors.thatChangeWasNotSaved')] });
    });
  });

  describe('the Classes tab', () => {
    it('CONTROL-29B166DA6731 the tab\'s Add Class button opens the Add Class dialog', async () => {
      db.seed('school_classes', [klass('class-1', BEN.id, 'Robotics', 2)]);
      const classes = await goTo(await screen(), 'Classes');
      expect(allByName(classes, t('school.addClass'), 'button')).toHaveLength(1);
      expect(dialogTitles(classes)).toEqual([]);

      expect(dialogTitles(await press(classes, t('school.addClass')))).toEqual([t('school.addClass')]);
    });

    it('CONTROL-19AC1EBF58B6 with no classes, the empty list\'s own Add Class button opens the Add Class dialog', async () => {
      const classes = await goTo(await screen(), 'Classes');
      expect(has(classes, t('school.noClassesAdded'))).toBe(true);
      // The header's, then the empty state's.
      expect(allByName(classes, t('school.addClass'), 'button')).toHaveLength(2);
      expect(dialogTitles(classes)).toEqual([]);

      expect(dialogTitles(await press(classes, t('school.addClass'), 1))).toEqual([t('school.addClass')]);
    });
  });

  describe('the Grades tab', () => {
    it('CONTROL-B37B3EFAAC6D the tab\'s Add Grade button opens the Add Grade dialog', async () => {
      db.seed('grades', [grade('grade-1', BEN.id, 'Biology')]);
      const grades = await goTo(await screen(), 'Grades');
      expect(allByName(grades, t('school.addGrade'), 'button')).toHaveLength(1);
      expect(dialogTitles(grades)).toEqual([]);

      expect(dialogTitles(await press(grades, t('school.addGrade')))).toEqual([t('school.addGrade')]);
    });

    it('CONTROL-805EB3D0A350 with no grades, the empty list\'s own Add Grade button opens the Add Grade dialog', async () => {
      const grades = await goTo(await screen(), 'Grades');
      expect(has(grades, t('school.noGradesRecorded'))).toBe(true);
      expect(allByName(grades, t('school.addGrade'), 'button')).toHaveLength(2);
      expect(dialogTitles(grades)).toEqual([]);

      expect(dialogTitles(await press(grades, t('school.addGrade'), 1))).toEqual([t('school.addGrade')]);
    });
  });

  describe('today\'s classes and announcements on the overview', () => {
    it('CONTROL-958DCAF6FB34 View full schedule opens the Classes tab', async () => {
      db.seed('school_classes', [klass('class-1', BEN.id, 'Robotics', 2), klass('class-2', BEN.id, 'Chess', 3)]);
      const overview = await screen();
      expect(headings(overview)).not.toContain(t('school.allClasses'));

      const classes = await press(overview, t('school.viewFullSchedule'));
      expect(headings(classes)).toContain(t('school.allClasses'));
      expect(headings(classes)).not.toContain(t('school.todayAposSClasses'));
      // Every class, whatever its day.
      expect(has(classes, 'Robotics') && has(classes, 'Chess')).toBe(true);
    });

    it('CONTROL-265AF525D1F6 a member\'s pill shows that member\'s classes for the family\'s today', async () => {
      db.seed('school_classes', [
        klass('class-1', BEN.id, 'Robotics', 2, { time_slot: '09:00', room: 'Lab 4' }),
        // Wednesday: today in Greenwich and Tokyo, tomorrow for this family.
        klass('class-2', BEN.id, 'Chess', 3),
        klass('class-3', CY.id, 'Pottery', 2),
      ]);
      const shown = (tree: ReactNode) => ['Robotics', 'Chess', 'Pottery'].filter((subject) => has(tree, subject));
      const selected = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && String(node.props.className).includes('bg-brand text-white')).map((node) => text(node));

      const ada = await screen();
      expect(selected(ada)).toEqual(['Ada RiveraAda']);
      expect(shown(ada)).toEqual([]);
      expect(has(ada, t('school.noClassesFor', { name: 'Ada' }))).toBe(true);

      const ben = await press(ada, /^Ben Rivera/);
      expect(selected(ben)).toEqual(['Ben RiveraBen']);
      expect(shown(ben)).toEqual(['Robotics']);
      expect(has(ben, '09:00') && has(ben, 'Lab 4')).toBe(true);

      const cy = await press(ben, /^Cy Rivera/);
      expect(selected(cy)).toEqual(['Cy RiveraCy']);
      expect(shown(cy)).toEqual(['Pottery']);
    });

    it('CONTROL-1EC32566B851 Add Class under "No classes today" opens the Add Class dialog', async () => {
      const overview = await screen();
      expect(has(overview, t('school.noClassesToday'))).toBe(true);
      expect(allByName(overview, t('school.addClass'), 'button')).toHaveLength(1);
      expect(dialogTitles(overview)).toEqual([]);

      expect(dialogTitles(await press(overview, t('school.addClass')))).toEqual([t('school.addClass')]);
    });

    it('CONTROL-7ADF6991EF79 Add Announcement opens the event dialog set to an announcement, and the saved one is listed', async () => {
      const overview = await screen();
      expect(has(overview, t('school.noAnnouncements'))).toBe(true);

      const opened = await press(overview, t('school.addAnnouncement'));
      const title = t('school.addSchoolEvent');
      expect(dialogTitles(opened)).toEqual([title]);
      expect(field(dialog(opened, title), t('school.type')).props.value).toBe('announcement');

      const filled = await fill(opened, title, { [t('school.title')]: 'Picture day moved', [t('school.dateTime')]: '2026-10-13T08:00' });
      await click(saveButton(filled, title, 'Add Event'));
      const saved = await screen();
      expect(stored('school_events')).toEqual([expect.objectContaining({ title: 'Picture day moved', event_type: 'announcement' })]);
      expect(has(saved, t('school.noAnnouncements'))).toBe(false);
      expect(has(saved, 'Picture day moved')).toBe(true);
      // An announcement is not an assignment.
      expect(has(saved, t('school.noAssignmentsYet'))).toBe(true);
    });
  });

  describe('the sidebar', () => {
    it('CONTROL-528A42E231E0 View grade details opens the Grades tab', async () => {
      db.seed('grades', [grade('grade-1', BEN.id, 'Biology', { title: 'Cell quiz' })]);
      const overview = await screen();
      expect(headings(overview)).not.toContain(t('school.allGrades'));
      expect(has(overview, 'Cell quiz')).toBe(false);

      const grades = await press(overview, t('school.viewGradeDetails'));
      expect(headings(grades)).toContain(t('school.allGrades'));
      expect(tableRows(grades)).toEqual([expect.stringMatching(/Cell quiz.*Ben.*Biology.*test.*45\/50 \(90%\).*Oct 1/)]);
    });

    it('CONTROL-B6CA5438271C Ask AI opens the school coach, which asks the insights route about school and shows the answer', async () => {
      const tree = await screen();
      const ask = nodes(tree).filter((node) => node.type === 'button' && text(node).trim() === t('school.askAi'));
      expect(ask).toHaveLength(1);
      expect(dialogTitles(tree)).toEqual([]);

      await click(ask[0]);
      const opened = await screen();
      expect(dialogTitles(opened)).toEqual(['AI School Coach']);
      expect(fetched).toEqual([]);

      const answered = await press(opened, 'Generate');
      expect(fetched).toEqual([{ url: '/api/ai/insights', body: { kind: 'school', params: {} } }]);
      expect(has(answered, 'Ben has an essay due tomorrow.')).toBe(true);

      (dialog(answered, 'AI School Coach').props.onClose as () => void)();
      expect(dialogTitles(await screen())).toEqual([]);
    });
  });

  describe('the Add School Event dialog', () => {
    const TITLE = t('school.addSchoolEvent');
    const open = async () => press(await press(await screen(), t('school.addItem')), t('school.schoolEvent'));
    /** A complete event, plus whatever the case is about. */
    const filled = async (values: Record<string, string> = {}) => fill(await open(), TITLE, {
      [t('school.title')]: 'Volcano model', [t('school.dateTime')]: '2026-10-20T15:30', ...values,
    });
    const save = async (tree: ReactNode) => { await click(saveButton(tree, TITLE, 'Add Event')); return screen(); };

    it('CONTROL-B1C6B024C439 the dialog closes from its own close control without saving, and is titled Add School Event', async () => {
      const tree = await filled();
      (dialog(tree, TITLE).props.onClose as () => void)();
      const closed = await screen();
      expect(dialogTitles(closed)).toEqual([]);
      expect(inserts('school_events')).toEqual([]);
      expect(has(closed, 'Volcano model')).toBe(false);
    });

    it('CONTROL-33AD8D11B2C6 Add Event waits for a title and a date, saves the event for the family, lists it and clears the form', async () => {
      const blank = await open();
      expect(saveButton(blank, TITLE, 'Add Event').props.disabled).toBe(true);
      const titled = await fill(blank, TITLE, { [t('school.title')]: 'Volcano model' });
      expect(saveButton(titled, TITLE, 'Add Event').props.disabled).toBe(true);
      const ready = await fill(titled, TITLE, { [t('school.dateTime')]: '2026-10-20T15:30' });
      const button = saveButton(ready, TITLE, 'Add Event');
      expect(button.props.disabled).toBe(false);

      // While the write is in flight the button says so and cannot be pressed again.
      const writing = (button.props.onClick as () => Promise<void>)();
      const during = render(h.hooks, createElement(SchoolModule));
      expect(saveButton(during, TITLE, 'Saving...').props.disabled).toBe(true);
      await writing;

      const saved = await screen();
      expect(stored('school_events')).toEqual([expect.objectContaining({
        family_id: FAMILY, created_by: 'user-1', title: 'Volcano model', event_type: 'assignment',
        starts_at: '2026-10-20T19:30:00.000Z', notes: null, member_id: null, school_name: null,
      })]);
      expect(h.toasts).toEqual({ success: [t('schoolModule.eventAdded')], error: [] });
      expect(dialogTitles(saved)).toEqual([]);
      expect(tableRows(saved)).toEqual([expect.stringMatching(/Volcano model.*All.*assignment.*Oct 20/)]);

      const reopened = await press(await press(saved, t('school.addItem')), t('school.schoolEvent'));
      expect(field(dialog(reopened, TITLE), t('school.title')).props.value).toBe('');
      expect(field(dialog(reopened, TITLE), t('school.dateTime')).props.value).toBe('');
    });

    it('CONTROL-33AD8D11B2C6 a save the database refuses is reported, and the dialog keeps what was typed', async () => {
      const tree = await filled();
      h.fault = (table, calls) => (table === 'school_events' && calls.includes('insert') ? fail : null);
      const after = await save(tree);
      expect(h.toasts).toEqual({ success: [], error: [t('schoolModule.failedToSaveEvent')] });
      expect(stored('school_events')).toEqual([]);
      expect(field(dialog(after, TITLE), t('school.title')).props.value).toBe('Volcano model');
      expect(saveButton(after, TITLE, 'Add Event').props.disabled).toBe(false);
    });

    it('CONTROL-0C847E30D3F0 Title is a text field whose words become the event\'s title on the list', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.title'));
      expect([control.type, control.props.value, control.props.placeholder]).toEqual(['input', '', t('school.eGMathWorksheet')]);

      const tree = await fill(blank, TITLE, { [t('school.title')]: 'Read chapter 7', [t('school.dateTime')]: '2026-10-20T15:30' });
      expect(field(dialog(tree, TITLE), t('school.title')).props.value).toBe('Read chapter 7');
      const saved = await save(tree);
      expect(stored('school_events').map((row) => row.title)).toEqual(['Read chapter 7']);
      expect(tableRows(saved)).toEqual([expect.stringContaining('Read chapter 7')]);
    });

    it('CONTROL-00A9D70B64D9 Type offers every kind of school event, and the chosen kind is saved and shown', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.type'));
      expect(control.type).toBe('select');
      expect(optionValues(control)).toEqual(['general', 'holiday', 'field_trip', 'parent_meeting', 'exam', 'concert', 'sport', 'graduation', 'assignment', 'announcement']);

      const tree = await filled({ [t('school.type')]: 'exam' });
      expect(field(dialog(tree, TITLE), t('school.type')).props.value).toBe('exam');
      const saved = await save(tree);
      expect(stored('school_events').map((row) => row.event_type)).toEqual(['exam']);
      expect(tableRows(saved)).toEqual([expect.stringMatching(/Volcano model.*exam/)]);
    });

    it('CONTROL-CE922733647B Student offers All and each member, and the chosen child is saved and shown on the row', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.student'));
      expect(control.type).toBe('select');
      expect(options(control).map((option) => [option.props.value, text(option)])).toEqual([['', 'All'], [ADA.id, 'Ada Rivera'], [BEN.id, 'Ben Rivera'], [CY.id, 'Cy Rivera']]);

      const tree = await filled({ [t('school.student')]: CY.id });
      expect(field(dialog(tree, TITLE), t('school.student')).props.value).toBe(CY.id);
      const saved = await save(tree);
      expect(stored('school_events').map((row) => row.member_id)).toEqual([CY.id]);
      expect(tableRows(saved)).toEqual([expect.stringMatching(/Volcano model.*Cy RiveraCy/)]);
    });

    it('CONTROL-21574AFBA7AF Date & Time is a date-time field read on the family\'s clock, and a date that does not exist is refused', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.dateTime'));
      expect([control.type, control.props.type, control.props.value]).toEqual(['input', 'datetime-local', '']);

      // 23:30 on the 20th in New York is 03:30 on the 21st in Greenwich.
      const tree = await filled({ [t('school.dateTime')]: '2026-10-20T23:30' });
      expect(field(dialog(tree, TITLE), t('school.dateTime')).props.value).toBe('2026-10-20T23:30');
      const saved = await save(tree);
      expect(stored('school_events').map((row) => row.starts_at)).toEqual(['2026-10-21T03:30:00.000Z']);
      expect(tableRows(saved)).toEqual([expect.stringMatching(/Volcano model.*Oct 20/)]);

      const impossible = await fill(await press(await press(saved, t('school.addItem')), t('school.schoolEvent')), TITLE, {
        [t('school.title')]: 'Leap day quiz', [t('school.dateTime')]: '2026-02-30T10:00',
      });
      const refused = await save(impossible);
      expect(h.toasts.error).toEqual([t('schoolModule.failedToSaveEvent')]);
      expect(stored('school_events')).toHaveLength(1);
      expect(dialogTitles(refused)).toEqual([TITLE]);
    });

    it('CONTROL-119542F8850E School is an optional text field saved as the event\'s school', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.school'));
      expect([control.type, control.props.value, control.props.placeholder]).toEqual(['input', '', t('school.optional')]);

      const tree = await filled({ [t('school.school')]: 'Lincoln Elementary' });
      expect(field(dialog(tree, TITLE), t('school.school')).props.value).toBe('Lincoln Elementary');
      await save(tree);
      expect(stored('school_events').map((row) => row.school_name)).toEqual(['Lincoln Elementary']);
    });

    it('CONTROL-594FA78BFFF4 Notes is a text field whose words are saved and shown under the assignment', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.notes'));
      expect([control.type, control.props.value]).toEqual(['input', '']);

      const tree = await filled({ [t('school.notes')]: 'Bring safety goggles' });
      expect(field(dialog(tree, TITLE), t('school.notes')).props.value).toBe('Bring safety goggles');
      const saved = await save(tree);
      expect(stored('school_events').map((row) => row.notes)).toEqual(['Bring safety goggles']);
      expect(tableRows(saved)).toEqual([expect.stringContaining('Volcano modelBring safety goggles')]);
    });
  });

  describe('the Add Class dialog', () => {
    const TITLE = t('school.addClass');
    const open = async () => press(await goTo(await screen(), 'Classes'), t('school.addClass'));
    const filled = async (values: Record<string, string> = {}) => fill(await open(), TITLE, {
      [t('school.student')]: BEN.id, [t('school.subject')]: 'Geography', ...values,
    });
    const save = async (tree: ReactNode) => { await click(saveButton(tree, TITLE, 'Add Class')); return screen(); };
    /** The one class card on the Classes tab, as text. */
    const card = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).includes('rounded-xl border border-border bg-surface/20')).map((node) => text(node));

    it('CONTROL-34E62778AD47 the dialog closes from its own close control without saving, and is titled Add Class', async () => {
      const tree = await filled();
      (dialog(tree, TITLE).props.onClose as () => void)();
      const closed = await screen();
      expect(dialogTitles(closed)).toEqual([]);
      expect(inserts('school_classes')).toEqual([]);
      expect(has(closed, t('school.noClassesAdded'))).toBe(true);
    });

    it('CONTROL-E70C02B62E48 Add Class waits for a student and a subject, saves the class for the family, lists it and clears the form', async () => {
      const blank = await open();
      expect(saveButton(blank, TITLE, 'Add Class').props.disabled).toBe(true);
      const half = await fill(blank, TITLE, { [t('school.subject')]: 'Geography' });
      expect(saveButton(half, TITLE, 'Add Class').props.disabled).toBe(true);
      const ready = await fill(half, TITLE, { [t('school.student')]: BEN.id });
      const button = saveButton(ready, TITLE, 'Add Class');
      expect(button.props.disabled).toBe(false);

      const writing = (button.props.onClick as () => Promise<void>)();
      const during = render(h.hooks, createElement(SchoolModule));
      expect(saveButton(during, TITLE, 'Saving...').props.disabled).toBe(true);
      await writing;

      const saved = await screen();
      expect(stored('school_classes')).toEqual([expect.objectContaining({
        family_id: FAMILY, created_by: 'user-1', member_id: BEN.id, subject: 'Geography',
        teacher: null, room: null, time_slot: null, day_of_week: 1, school_name: null,
      })]);
      expect(h.toasts).toEqual({ success: [t('schoolModule.classAdded')], error: [] });
      expect(dialogTitles(saved)).toEqual([]);
      expect(card(saved)).toEqual([expect.stringMatching(/Geography.*Monday.*Ben Rivera/)]);

      const reopened = await press(saved, t('school.addClass'));
      expect(field(dialog(reopened, TITLE), t('school.subject')).props.value).toBe('');
      expect(field(dialog(reopened, TITLE), t('school.student')).props.value).toBe('');
    });

    it('CONTROL-E70C02B62E48 a save the database refuses is reported, and the dialog keeps what was typed', async () => {
      const tree = await filled();
      h.fault = (table, calls) => (table === 'school_classes' && calls.includes('insert') ? fail : null);
      const after = await save(tree);
      expect(h.toasts).toEqual({ success: [], error: [t('schoolModule.failedToSaveClass')] });
      expect(stored('school_classes')).toEqual([]);
      expect(field(dialog(after, TITLE), t('school.subject')).props.value).toBe('Geography');
      expect(saveButton(after, TITLE, 'Add Class').props.disabled).toBe(false);
    });

    it('CONTROL-E5E9B9F6506F Student offers each member after a "Select student" prompt, and the class is saved for the chosen child', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.student'));
      expect(control.type).toBe('select');
      expect(options(control).map((option) => [option.props.value, text(option)])).toEqual([['', t('school.selectStudent')], [ADA.id, 'Ada Rivera'], [BEN.id, 'Ben Rivera'], [CY.id, 'Cy Rivera']]);

      const tree = await filled({ [t('school.student')]: CY.id });
      expect(field(dialog(tree, TITLE), t('school.student')).props.value).toBe(CY.id);
      const saved = await save(tree);
      expect(stored('school_classes').map((row) => row.member_id)).toEqual([CY.id]);
      expect(card(saved)).toEqual([expect.stringMatching(/Geography.*Cy Rivera/)]);
    });

    it('CONTROL-1C155AEA7087 Subject is a text field whose words become the class\'s name on the list', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.subject'));
      expect([control.type, control.props.value, control.props.placeholder]).toEqual(['input', '', t('school.eGMath')]);

      const tree = await filled({ [t('school.subject')]: 'Woodwork' });
      expect(field(dialog(tree, TITLE), t('school.subject')).props.value).toBe('Woodwork');
      const saved = await save(tree);
      expect(stored('school_classes').map((row) => row.subject)).toEqual(['Woodwork']);
      expect(card(saved)).toEqual([expect.stringContaining('Woodwork')]);
    });

    it('CONTROL-379D6D69CDFE Teacher is an optional text field saved and shown on the class', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.teacher'));
      expect([control.type, control.props.value, control.props.placeholder]).toEqual(['input', '', t('school.optional')]);

      const tree = await filled({ [t('school.teacher')]: 'Ms Okafor' });
      expect(field(dialog(tree, TITLE), t('school.teacher')).props.value).toBe('Ms Okafor');
      const saved = await save(tree);
      expect(stored('school_classes').map((row) => row.teacher)).toEqual(['Ms Okafor']);
      expect(card(saved)).toEqual([expect.stringContaining('Ms Okafor · Monday')]);
    });

    it('CONTROL-F2F88634D290 Room is a text field saved and shown on the class', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.room'));
      expect([control.type, control.props.value, control.props.placeholder]).toEqual(['input', '', t('school.eGRoom203')]);

      const tree = await filled({ [t('school.room')]: 'Annex 12' });
      expect(field(dialog(tree, TITLE), t('school.room')).props.value).toBe('Annex 12');
      const saved = await save(tree);
      expect(stored('school_classes').map((row) => row.room)).toEqual(['Annex 12']);
      expect(card(saved)).toEqual([expect.stringContaining('Annex 12 · Monday')]);
    });

    it('CONTROL-EC807F2246E1 Time is a text field saved as the class\'s time slot and shown on the class', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.time'));
      expect([control.type, control.props.value, control.props.placeholder]).toEqual(['input', '', t('school.eG800Am')]);

      const tree = await filled({ [t('school.time')]: '10:45 AM' });
      expect(field(dialog(tree, TITLE), t('school.time')).props.value).toBe('10:45 AM');
      const saved = await save(tree);
      expect(stored('school_classes').map((row) => row.time_slot)).toEqual(['10:45 AM']);
      expect(card(saved)).toEqual([expect.stringContaining('10:45 AM')]);
    });

    it('CONTROL-E8E2BBCD0CC8 Day of Week offers Sunday to Saturday, and the chosen day is saved and shown', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.dayOfWeek'));
      expect([control.type, control.props.value]).toEqual(['select', '1']);
      expect(options(control).map((option) => [option.props.value, text(option)])).toEqual([
        ['0', 'Sunday'], ['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'], ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday'],
      ]);

      const tree = await filled({ [t('school.dayOfWeek')]: '4' });
      expect(field(dialog(tree, TITLE), t('school.dayOfWeek')).props.value).toBe('4');
      const saved = await save(tree);
      expect(stored('school_classes').map((row) => row.day_of_week)).toEqual([4]);
      expect(card(saved)).toEqual([expect.stringContaining('Thursday')]);
    });

    it('CONTROL-2DA935F382AB School is an optional text field saved as the class\'s school', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.school'));
      expect([control.type, control.props.value, control.props.placeholder]).toEqual(['input', '', t('school.optional')]);

      const tree = await filled({ [t('school.school')]: 'Lincoln Elementary' });
      expect(field(dialog(tree, TITLE), t('school.school')).props.value).toBe('Lincoln Elementary');
      await save(tree);
      expect(stored('school_classes').map((row) => row.school_name)).toEqual(['Lincoln Elementary']);
    });
  });

  describe('the Add Grade dialog', () => {
    const TITLE = t('school.addGrade');
    const open = async () => press(await goTo(await screen(), 'Grades'), t('school.addGrade'));
    const filled = async (values: Record<string, string> = {}) => fill(await open(), TITLE, {
      [t('school.student')]: BEN.id, [t('school.subject')]: 'Biology', ...values,
    });
    const save = async (tree: ReactNode) => { await click(saveButton(tree, TITLE, 'Add Grade')); return screen(); };

    it('CONTROL-373BD0A36BE5 the dialog closes from its own close control without saving, and is titled Add Grade', async () => {
      const tree = await filled();
      (dialog(tree, TITLE).props.onClose as () => void)();
      const closed = await screen();
      expect(dialogTitles(closed)).toEqual([]);
      expect(inserts('grades')).toEqual([]);
      expect(has(closed, t('school.noGradesRecorded'))).toBe(true);
    });

    it('CONTROL-5D6D1CAEA107 Add Grade waits for a student and a subject, saves the grade dated the family\'s today, lists it and clears the form', async () => {
      const blank = await open();
      expect(saveButton(blank, TITLE, 'Add Grade').props.disabled).toBe(true);
      const half = await fill(blank, TITLE, { [t('school.student')]: BEN.id });
      expect(saveButton(half, TITLE, 'Add Grade').props.disabled).toBe(true);
      const ready = await fill(half, TITLE, { [t('school.subject')]: 'Biology' });
      const button = saveButton(ready, TITLE, 'Add Grade');
      expect(button.props.disabled).toBe(false);

      const writing = (button.props.onClick as () => Promise<void>)();
      const during = render(h.hooks, createElement(SchoolModule));
      expect(saveButton(during, TITLE, 'Saving...').props.disabled).toBe(true);
      await writing;

      const saved = await screen();
      // Still the 13th in New York, though the 14th in Greenwich.
      expect(stored('grades')).toEqual([expect.objectContaining({
        family_id: FAMILY, created_by: 'user-1', member_id: BEN.id, subject: 'Biology',
        title: null, grade: null, grade_type: 'test', score: null, max_score: 100, date: '2026-10-13',
      })]);
      expect(h.toasts).toEqual({ success: [t('schoolModule.gradeAdded')], error: [] });
      expect(dialogTitles(saved)).toEqual([]);
      expect(tableRows(saved)).toEqual([expect.stringMatching(/^Biology.*Ben.*Biology.*test.*—.*Oct 13$/)]);

      const reopened = await press(saved, t('school.addGrade'));
      expect(field(dialog(reopened, TITLE), t('school.subject')).props.value).toBe('');
      expect(field(dialog(reopened, TITLE), t('school.student')).props.value).toBe('');
    });

    it('CONTROL-5D6D1CAEA107 a save the database refuses is reported, and the dialog keeps what was typed', async () => {
      const tree = await filled();
      h.fault = (table, calls) => (table === 'grades' && calls.includes('insert') ? fail : null);
      const after = await save(tree);
      expect(h.toasts).toEqual({ success: [], error: [t('schoolModule.failedToSaveGrade')] });
      expect(stored('grades')).toEqual([]);
      expect(field(dialog(after, TITLE), t('school.subject')).props.value).toBe('Biology');
      expect(saveButton(after, TITLE, 'Add Grade').props.disabled).toBe(false);
    });

    it('CONTROL-DDFEF6820B85 Student offers each member after a "Select student" prompt, and the grade is saved for the chosen child', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.student'));
      expect(control.type).toBe('select');
      expect(options(control).map((option) => [option.props.value, text(option)])).toEqual([['', t('school.selectStudent')], [ADA.id, 'Ada Rivera'], [BEN.id, 'Ben Rivera'], [CY.id, 'Cy Rivera']]);

      const tree = await filled({ [t('school.student')]: CY.id });
      expect(field(dialog(tree, TITLE), t('school.student')).props.value).toBe(CY.id);
      const saved = await save(tree);
      expect(stored('grades').map((row) => row.member_id)).toEqual([CY.id]);
      expect(tableRows(saved)).toEqual([expect.stringContaining('Cy RiveraCy')]);
    });

    it('CONTROL-B56B97C9C227 Subject is a text field saved and shown as the grade\'s subject', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.subject'));
      expect([control.type, control.props.value, control.props.placeholder]).toEqual(['input', '', t('school.eGMath')]);

      const tree = await filled({ [t('school.subject')]: 'Chemistry' });
      expect(field(dialog(tree, TITLE), t('school.subject')).props.value).toBe('Chemistry');
      const saved = await save(tree);
      expect(stored('grades').map((row) => row.subject)).toEqual(['Chemistry']);
      expect(tableRows(saved)).toEqual([expect.stringContaining('Chemistry')]);
    });

    it('CONTROL-F579705620A5 Title is a text field saved and shown as the name of the graded work', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.title'));
      expect([control.type, control.props.value, control.props.placeholder]).toEqual(['input', '', t('school.eGChapter5Test')]);

      const tree = await filled({ [t('school.title')]: 'Cell structure quiz' });
      expect(field(dialog(tree, TITLE), t('school.title')).props.value).toBe('Cell structure quiz');
      const saved = await save(tree);
      expect(stored('grades').map((row) => row.title)).toEqual(['Cell structure quiz']);
      expect(tableRows(saved)).toEqual([expect.stringMatching(/^Cell structure quiz.*Biology/)]);
    });

    it('CONTROL-E314C16FE695 Type offers every kind of graded work, and the chosen kind is saved and shown', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.type'));
      expect([control.type, control.props.value]).toEqual(['select', 'test']);
      expect(options(control).map((option) => [option.props.value, text(option)])).toEqual([
        ['test', 'Test'], ['quiz', 'Quiz'], ['homework', 'Homework'], ['project', 'Project'], ['final', 'Final'], ['participation', 'Participation'], ['other', 'Other'],
      ]);

      const tree = await filled({ [t('school.type')]: 'project' });
      expect(field(dialog(tree, TITLE), t('school.type')).props.value).toBe('project');
      const saved = await save(tree);
      expect(stored('grades').map((row) => row.grade_type)).toEqual(['project']);
      expect(tableRows(saved)).toEqual([expect.stringMatching(/Biology.*project/)]);
    });

    it('CONTROL-4834EA2CAC08 Score is a number field saved as the points earned and shown against the maximum', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.score'));
      expect([control.type, control.props.type, control.props.value, control.props.placeholder]).toEqual(['input', 'number', '', t('school.eG92')]);

      const tree = await filled({ [t('school.score')]: '87.5' });
      expect(field(dialog(tree, TITLE), t('school.score')).props.value).toBe('87.5');
      const saved = await save(tree);
      expect(stored('grades').map((row) => [row.score, row.max_score])).toEqual([[87.5, 100]]);
      expect(tableRows(saved)).toEqual([expect.stringContaining('87.5/100 (88%)')]);
    });

    it('CONTROL-F67CA8C6FA19 Max Score is a number field starting at 100, saved as the points possible and used for the percentage', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.maxScore'));
      expect([control.type, control.props.type, control.props.value]).toEqual(['input', 'number', '100']);

      const tree = await filled({ [t('school.score')]: '18', [t('school.maxScore')]: '20' });
      expect(field(dialog(tree, TITLE), t('school.maxScore')).props.value).toBe('20');
      const saved = await save(tree);
      expect(stored('grades').map((row) => [row.score, row.max_score])).toEqual([[18, 20]]);
      expect(tableRows(saved)).toEqual([expect.stringContaining('18/20 (90%)')]);
    });

    it('CONTROL-A1491B2190B8 Letter Grade is an optional text field saved and shown when there is no score', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.letterGradeOptional'));
      expect([control.type, control.props.value, control.props.placeholder]).toEqual(['input', '', t('school.eGA')]);

      const tree = await filled({ [t('school.letterGradeOptional')]: 'B+' });
      expect(field(dialog(tree, TITLE), t('school.letterGradeOptional')).props.value).toBe('B+');
      const saved = await save(tree);
      expect(stored('grades').map((row) => [row.grade, row.score])).toEqual([['B+', null]]);
      expect(tableRows(saved)).toEqual([expect.stringMatching(/Biology.*test.*B\+/)]);
    });

    it('CONTROL-5E6FCE6AE567 Date is a date field saved as the day of the grade and shown on its row', async () => {
      const blank = await open();
      const control = field(dialog(blank, TITLE), t('school.date'));
      expect([control.type, control.props.type, control.props.value]).toEqual(['input', 'date', '']);

      const tree = await filled({ [t('school.date')]: '2026-09-30' });
      expect(field(dialog(tree, TITLE), t('school.date')).props.value).toBe('2026-09-30');
      const saved = await save(tree);
      expect(stored('grades').map((row) => row.date)).toEqual(['2026-09-30']);
      expect(tableRows(saved)).toEqual([expect.stringMatching(/Sep 30$/)]);
    });
  });
});
