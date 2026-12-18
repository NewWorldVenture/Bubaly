// components/modules/signups-module.tsx — Registrations & Signups. A family
// keeps the camps, school forms and activities it has to register for
// (opportunities), grouped by how close each deadline is; a parent or adult
// adds, edits, marks registered and deletes them. Every control on the screen
// and in its dialog is driven here the way a user would: click, type, pick,
// submit; and the outcome is read back from the database, the screen and the
// toasts.
//
// The REAL SignupsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, confirm, the locale
// provider and the UI primitives (plain host elements).
//
// `opportunities` is not in the realtime publication
// (lib/realtime/published-tables.ts), so the harness's rule is production's:
// the list on screen changes only when the module re-reads it.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { isRealtimePublished } from '@/lib/realtime/published-tables';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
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
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);

const { SignupsModule } = await import('@/components/modules/signups-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

let db: ReturnType<typeof createInMemorySupabase>;

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };

// Today is 2026-10-10 for the family (UTC), whatever zone the machine is in.
const MISSED = { id: 'opp-missed', title: 'Swim lessons', member_id: 'member-2', category: 'sports', deadline: '2026-10-01', status: 'interested' };
const SOON = { id: 'opp-soon', title: 'Soccer camp', member_id: 'member-1', category: 'camp', deadline: '2026-10-15', status: 'interested', cost: 120, notes: 'Bring shin pads' };
const LATER = { id: 'opp-later', title: 'Science fair', member_id: null, category: 'school', deadline: '2026-12-01', status: 'waitlisted' };
const UNDATED = { id: 'opp-undated', title: 'Piano', member_id: null, category: null, deadline: null, status: 'interested' };
const DONE = { id: 'opp-done', title: 'Art class', member_id: 'member-2', category: 'class', deadline: '2026-10-12', status: 'registered' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({
    defaults: { opportunities: { family_id: FAMILY, created_by: 'user-1', member_id: null, category: null, url: null, cost: null, opens_at: null, deadline: null, status: 'interested', notes: null } },
  });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  asked.length = 0;
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); h.fault = null; });

const screen = () => render(h.hooks, createElement(SignupsModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = () => h.calls.filter((call) => call.table === 'opportunities' && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const stored = (id: string) => db.table('opportunities').find((row) => row.id === id);
const header = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'header')!;
const headings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node).trim());
/** The four tiles: Open, Closing soon, Missed, Registered. */
const stats = (tree: ReactNode) => nodes(tree)
  .filter((node) => node.type === 'div' && typeof node.props.className === 'string' && node.props.className.startsWith('text-2xl'))
  .map((node) => Number(text(node)));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option')
  .map((node) => [node.props.value, text(node)]);
const submitButton = (tree: ReactNode) => nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');

/** Open the Add dialog from the header. */
async function openAdd(): Promise<ReactNode> {
  await click(byName(header(screen()), t('signups.addSignup'), 'button'));
  return screen();
}
/** Type a title into the open Add dialog. */
function titled(tree: ReactNode, title: string): ReactNode {
  change(field(tree, t('signups.whatIsIt')), title);
  return screen();
}
/** The one row the Add dialog wrote. */
function added() {
  expect(db.table('opportunities')).toHaveLength(1);
  return db.table('opportunities')[0];
}

describe('the signups tracker', () => {
  describe('the header and the empty state', () => {
    it('CONTROL-7C663AE6AC5E the header Add signup button opens a blank Add signup dialog for a parent or adult, and is not offered to a child', async () => {
      db.seed('opportunities', [SOON]);
      const tree = screen();
      const add = byName(header(tree), t('signups.addSignup'), 'button');
      expect(dialogs(tree)).toHaveLength(0);

      await click(add);

      const open = screen();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.addSignup')]);
      expect(field(open, t('signups.whatIsIt')).props.value).toBe('');
      expect(field(open, t('signups.category')).props.value).toBe('camp');
      expect(field(open, 'For').props.value).toBe('');
      expect(field(open, t('signups.status')).props.value).toBe('interested');

      // The dialog's own close (Escape, the X, the backdrop) puts it away.
      (dialogs(open)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      Object.assign(h.app, { role: 'adult' });
      expect(allByName(header(screen()), t('signups.addSignup'), 'button')).toHaveLength(1);
      Object.assign(h.app, { role: 'child' });
      const childs = screen();
      expect(allByName(childs, t('signups.addSignup'), 'button')).toHaveLength(0);
      expect(has(childs, 'Soccer camp')).toBe(true);
    });

    it('CONTROL-07C73ECC52E3 with nothing tracked the empty state offers Add signup, which opens the blank dialog; a child is told there is nothing yet', async () => {
      const empty = screen();
      expect(has(empty, t('signups.noSignupsTracked'))).toBe(true);
      expect(has(empty, t('uiText.addCampSchoolAndActivityRegistrationsTo'))).toBe(true);
      const buttons = allByName(empty, t('signups.addSignup'), 'button');
      expect(buttons).toHaveLength(2);
      const inEmptyState = buttons.filter((button) => !nodes(header(empty)).includes(button));
      expect(inEmptyState).toHaveLength(1);

      await click(inEmptyState[0]);

      const open = screen();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.addSignup')]);
      expect(field(open, t('signups.whatIsIt')).props.value).toBe('');

      (dialogs(open)[0].props.onClose as () => void)();
      Object.assign(h.app, { role: 'child' });
      const childs = screen();
      expect(has(childs, t('uiText.noSignupsHaveBeenAddedYet'))).toBe(true);
      expect(allByName(childs, t('signups.addSignup'), 'button')).toHaveLength(0);
    });
  });

  describe('the list', () => {
    it('groups signups by urgency against the family\'s today, counts them, and shows who, when and how much', () => {
      db.seed('opportunities', [MISSED, SOON, LATER, UNDATED, DONE]);
      const tree = screen();
      expect(headings(tree)).toEqual(['Deadline passed (1)', 'Closing soon (1)', 'Upcoming (1)', 'No deadline (1)']);
      expect(stats(tree)).toEqual([4, 1, 1, 1]);
      expect(has(tree, `${t('signups.deadline')} Oct 15, 2026 · in 5d`)).toBe(true);
      expect(has(tree, `${t('signups.deadline')} Oct 1, 2026 · 9d ago`)).toBe(true);
      expect(has(tree, 'Bring shin pads')).toBe(true);
      expect(has(tree, '120')).toBe(true);
    });

    it('shows when registration opens for a signup that has an opening day', () => {
      db.seed('opportunities', [{ ...LATER, opens_at: '2026-11-03' }, SOON]);
      const tree = screen();
      expect(has(tree, `${t('signups.registrationOpens')} Nov 3, 2026`)).toBe(true);
      expect(nodes(tree).filter((node) => node.type === 'span' && text(node).startsWith(t('signups.registrationOpens')))).toHaveLength(1);
    });

    it('a read that failed shows the error instead of the list', () => {
      db.seed('opportunities', [SOON]);
      h.readErrors = { opportunities: 'network down' };
      const tree = screen();
      expect(text(nodes(tree).find((node) => node.props.role === 'alert'))).toBe('network down');
      expect(has(tree, 'Soccer camp')).toBe(false);
    });

    it('CONTROL-B05CB647F8D2 the member filter buttons narrow the list and the counts to one person, and Everyone brings them all back', async () => {
      db.seed('opportunities', [MISSED, SOON, LATER]);
      const all = screen();
      expect(['Everyone', 'Ada', 'Ben'].map((name) => allByName(all, name, 'button').length)).toEqual([1, 1, 1]);
      expect(byName(all, 'Everyone', 'button').props.className).toContain('bg-brand ');
      expect(byName(all, 'Ben', 'button').props.className).not.toContain('bg-brand ');
      expect(stats(all)).toEqual([3, 1, 1, 0]);

      await click(byName(all, 'Ben', 'button'));
      const bens = screen();
      expect(headings(bens)).toEqual(['Deadline passed (1)']);
      expect(has(bens, 'Swim lessons')).toBe(true);
      expect(has(bens, 'Soccer camp')).toBe(false);
      expect(has(bens, 'Science fair')).toBe(false);
      expect(stats(bens)).toEqual([1, 0, 1, 0]);
      expect(byName(bens, 'Ben', 'button').props.className).toContain('bg-brand ');
      expect(byName(bens, 'Everyone', 'button').props.className).not.toContain('bg-brand ');

      await click(byName(bens, 'Ada', 'button'));
      const adas = screen();
      expect(headings(adas)).toEqual(['Closing soon (1)']);
      expect(has(adas, 'Soccer camp')).toBe(true);
      expect(has(adas, 'Swim lessons')).toBe(false);

      await click(byName(adas, 'Everyone', 'button'));
      const back = screen();
      expect(headings(back)).toEqual(['Deadline passed (1)', 'Closing soon (1)', 'Upcoming (1)']);
      expect(stats(back)).toEqual([3, 1, 1, 0]);
    });

    it('CONTROL-A75E7CC1E2CF CONTROL-433BF01C5631 the Show decided checkbox, named by its label, reveals the decided signups and hides them again', () => {
      db.seed('opportunities', [SOON, DONE, { id: 'opp-passed', title: 'Chess club', status: 'passed' }]);
      const hidden = screen();
      const label = nodes(hidden).find((node) => node.type === 'label' && text(node) === t('signups.showDecided'))!;
      const box = nodes(label.props.children as ReactNode).filter((node) => node.type === 'input');
      expect(box).toHaveLength(1);
      expect(box[0].props).toMatchObject({ type: 'checkbox', checked: false });
      expect(headings(hidden)).toEqual(['Closing soon (1)']);
      expect(has(hidden, 'Art class')).toBe(false);
      // Decided ones are counted even while hidden.
      expect(stats(hidden)).toEqual([1, 1, 0, 1]);

      (box[0].props.onChange as (event: unknown) => void)({ target: { checked: true } });
      const shown = screen();
      const shownBox = nodes(shown).find((node) => node.type === 'input' && node.props.type === 'checkbox')!;
      expect(shownBox.props.checked).toBe(true);
      expect(headings(shown)).toEqual(['Closing soon (1)', 'Decided (2)']);
      expect(has(shown, 'Art class')).toBe(true);
      expect(has(shown, 'Chess club')).toBe(true);

      (shownBox.props.onChange as (event: unknown) => void)({ target: { checked: false } });
      const again = screen();
      expect(headings(again)).toEqual(['Closing soon (1)']);
      expect(has(again, 'Art class')).toBe(false);
    });

    it('CONTROL-68551557D7AD CONTROL-EC98C4E3CA13 the Register link opens a safe address in a new tab and does not link an unsafe one', () => {
      db.seed('opportunities', [
        { ...SOON, url: 'https://camp.example/register?year=2027' },
        { ...LATER, url: 'javascript:alert(1)' },
        { ...UNDATED, url: null },
      ]);
      const links = allByName(screen(), t('signups.register'), 'a');
      expect(links).toHaveLength(2);
      const [safe, unsafe] = links;
      expect(safe.props).toMatchObject({ href: 'https://camp.example/register?year=2027', target: '_blank', rel: 'noopener noreferrer' });
      expect(unsafe.props.href).toBeUndefined();
    });

    it('CONTROL-3A99E4CD0CBA the Mark registered button sets that signup to registered, is not offered once it is, and reports a failed or refused change', async () => {
      db.seed('opportunities', [SOON, LATER, DONE]);
      const tree = screen();
      // One per signup that is not registered yet; Art class already is.
      const marks = allByName(tree, t('signups.markRegistered'), 'button');
      expect(marks).toHaveLength(2);

      await click(marks[0]);
      expect(stored('opp-soon')).toMatchObject({ status: 'registered', title: 'Soccer camp', deadline: '2026-10-15' });
      expect(stored('opp-later')).toMatchObject({ status: 'waitlisted' });
      expect(h.toasts.error).toEqual([]);

      h.fault = (table, calls) => (table === 'opportunities' && calls.includes('update') ? fail : null);
      await click(marks[1]);
      expect(stored('opp-later')).toMatchObject({ status: 'waitlisted' });
      expect(h.toasts.error).toEqual([failed]);
      h.fault = null;

      // A change that matched no row (refused by RLS, or deleted elsewhere) is not silent.
      db.replace('opportunities', []);
      await click(marks[1]);
      expect(h.toasts.error).toEqual([failed, notSaved]);

      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), t('signups.markRegistered'))).toHaveLength(0);
    });

    it('CONTROL-37BA64FC5966 the Edit button opens that signup in the Edit signup dialog with its saved values', async () => {
      db.seed('opportunities', [
        { ...SOON, url: 'https://camp.example/r', opens_at: '2026-09-01' },
        LATER,
      ]);
      const tree = screen();
      const edits = allByName(tree, t('signups.edit'), 'button');
      expect(edits).toHaveLength(2);

      await click(edits[0]);
      const soon = screen();
      expect(dialogTitles(soon)).toEqual([t('dialogTitle.editSignup')]);
      expect(field(soon, t('signups.whatIsIt')).props.value).toBe('Soccer camp');
      expect(field(soon, t('signups.category')).props.value).toBe('camp');
      expect(field(soon, 'For').props.value).toBe('member-1');
      expect(field(soon, t('signups.registrationOpens')).props.value).toBe('2026-09-01');
      expect(field(soon, t('signups.deadline')).props.value).toBe('2026-10-15');
      expect(field(soon, t('signups.cost')).props.value).toBe('120');
      expect(field(soon, t('signups.status')).props.value).toBe('interested');
      expect(field(soon, t('signups.registrationLink')).props.value).toBe('https://camp.example/r');
      expect(field(soon, t('signups.notes')).props.value).toBe('Bring shin pads');
      expect(text(submitButton(soon)[0])).toBe('Save changes');

      // The other row's button opens the other signup.
      await click(edits[1]);
      const later = screen();
      expect(field(later, t('signups.whatIsIt')).props.value).toBe('Science fair');
      expect(field(later, 'For').props.value).toBe('');
      expect(field(later, t('signups.status')).props.value).toBe('waitlisted');

      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), t('signups.edit'))).toHaveLength(0);
    });

    it('CONTROL-7A1C012CBC17 the Delete button asks by name first, keeps the signup on a decline, deletes it on a yes, and reports a failed or refused delete', async () => {
      db.seed('opportunities', [SOON, LATER]);
      const tree = screen();
      const deletes = allByName(tree, t('signups.delete'), 'button');
      expect(deletes).toHaveLength(2);

      h.confirmAnswer = false;
      await click(deletes[0]);
      expect(asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Soccer camp' }), body: t('confirm.cannotBeUndone') }]);
      expect(db.table('opportunities')).toHaveLength(2);
      expect(writes()).toHaveLength(0);

      h.confirmAnswer = true;
      h.fault = (table, calls) => (table === 'opportunities' && calls.includes('delete') ? fail : null);
      await click(deletes[0]);
      expect(db.table('opportunities')).toHaveLength(2);
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      h.fault = null;

      await click(deletes[0]);
      expect(db.table('opportunities').map((row) => row.id)).toEqual(['opp-later']);
      expect(h.toasts.success).toEqual([t('signupsModule.signupDeleted')]);

      // Already gone: the delete matched nothing and says so rather than "deleted".
      await click(deletes[0]);
      expect(h.toasts).toEqual({ success: [t('signupsModule.signupDeleted')], error: [failed, notSaved] });

      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), t('signups.delete'))).toHaveLength(0);
    });
  });

  describe('the add and edit dialog', () => {
    it('CONTROL-69DDFBB0B3BB the dialog is titled Add signup or Edit signup, and closing it puts it away without saving', async () => {
      db.seed('opportunities', [SOON]);
      const adding = titled(await openAdd(), 'Half typed');
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addSignup')]);
      (dialogs(adding)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      await click(byName(screen(), t('signups.edit'), 'button'));
      const editing = screen();
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editSignup')]);
      (dialogs(editing)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(db.table('opportunities')).toHaveLength(1);
    });

    it('CONTROL-E4A3B8F2C22B submitting the form adds a signup for this family with the defaults, and saves an edit to that signup only', async () => {
      const adding = titled(await openAdd(), '  Ski week  ');
      await submit(form(adding));
      expect(added()).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', title: 'Ski week', category: 'camp', member_id: null,
        url: null, cost: null, opens_at: null, deadline: null, status: 'interested', notes: null,
      });
      expect(h.toasts).toEqual({ success: ['Signup added'], error: [] });
      expect(dialogs(screen())).toHaveLength(0);

      db.replace('opportunities', []);
      db.seed('opportunities', [SOON, LATER]);
      resetHookSlots(h.hooks); h.rows = {}; h.calls = [];
      await click(allByName(screen(), t('signups.edit'), 'button')[0]);
      const editing = titled(screen(), 'Soccer camp (week 2)');
      await submit(form(editing));
      expect(stored('opp-soon')).toMatchObject({ title: 'Soccer camp (week 2)', member_id: 'member-1', category: 'camp', deadline: '2026-10-15', cost: 120, notes: 'Bring shin pads', status: 'interested' });
      expect(stored('opp-later')).toMatchObject({ title: 'Science fair', status: 'waitlisted' });
      expect(db.table('opportunities')).toHaveLength(2);
      expect(writes().map((call) => call.calls[0])).toEqual(['update']);
      expect(h.toasts.success).toEqual(['Signup added', 'Signup updated']);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('an edit the database refuses or that matches no row is reported, and the dialog stays open with what was typed', async () => {
      db.seed('opportunities', [SOON]);
      await click(byName(screen(), t('signups.edit'), 'button'));
      const editing = titled(screen(), 'Renamed');

      h.fault = (table, calls) => (table === 'opportunities' && calls.includes('update') ? fail : null);
      await submit(form(editing));
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(stored('opp-soon')).toMatchObject({ title: 'Soccer camp' });
      h.fault = null;

      db.replace('opportunities', []);
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [failed, notSaved] });
      const still = screen();
      expect(dialogTitles(still)).toEqual([t('dialogTitle.editSignup')]);
      expect(field(still, t('signups.whatIsIt')).props.value).toBe('Renamed');
    });

    it('CONTROL-082D646FF562 the What is it? field is the title: it is required, and what is typed is saved trimmed', async () => {
      const open = await openAdd();
      const title = field(open, t('signups.whatIsIt'));
      expect(title.type).toBe('input');
      expect(title.props.placeholder).toBe(t('signups.eGSummerSoccerCamp'));

      // Blank, or only spaces: refused with a message, nothing written, dialog still open.
      await submit(form(open));
      await submit(form(titled(open, '   ')));
      expect(h.toasts).toEqual({ success: [], error: [t('signupsModule.titleIsRequired'), t('signupsModule.titleIsRequired')] });
      expect(writes()).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addSignup')]);

      const typed = titled(screen(), ' Robotics club ');
      expect(field(typed, t('signups.whatIsIt')).props.value).toBe(' Robotics club ');
      await submit(form(typed));
      expect(added()).toMatchObject({ title: 'Robotics club' });
    });

    it('CONTROL-BF29755369B9 the Category select offers the six categories and saves the one picked', async () => {
      const open = titled(await openAdd(), 'Robotics club');
      const category = field(open, t('signups.category'));
      expect(category.type).toBe('select');
      expect(options(category)).toEqual([['camp', 'Camp'], ['school', 'School'], ['sports', 'Sports'], ['activity', 'Activity'], ['class', 'Class'], ['other', 'Other']]);

      change(category, 'class');
      const picked = screen();
      expect(field(picked, t('signups.category')).props.value).toBe('class');
      await submit(form(picked));
      expect(added()).toMatchObject({ title: 'Robotics club', category: 'class' });
    });

    it('CONTROL-F4CF9603E842 the For select offers the whole family and each member, and saves the member picked', async () => {
      const open = titled(await openAdd(), 'Robotics club');
      const who = field(open, 'For');
      expect(who.type).toBe('select');
      expect(options(who)).toEqual([['', t('signups.wholeFamily')], ['member-1', 'Ada'], ['member-2', 'Ben']]);

      change(who, 'member-2');
      const picked = screen();
      expect(field(picked, 'For').props.value).toBe('member-2');
      await submit(form(picked));
      expect(added()).toMatchObject({ title: 'Robotics club', member_id: 'member-2' });
    });

    it('CONTROL-931C1F6D34D6 the Registration opens date is saved as the day picked', async () => {
      const open = titled(await openAdd(), 'Robotics club');
      const opens = field(open, t('signups.registrationOpens'));
      expect(opens.props.type).toBe('date');

      change(opens, '2026-11-03');
      const picked = screen();
      expect(field(picked, t('signups.registrationOpens')).props.value).toBe('2026-11-03');
      await submit(form(picked));
      expect(added()).toMatchObject({ opens_at: '2026-11-03', deadline: null });
    });

    it('a double tap on Add signup saves it once', async () => {
      const typed = titled(await openAdd(), 'Robotics club');
      const sent = form(typed);
      await Promise.all([submit(sent), submit(sent)]);
      expect(db.table('opportunities')).toHaveLength(1);
      expect(h.toasts).toEqual({ success: ['Signup added'], error: [] });
    });

    it('CONTROL-F5165F6E4349 the Deadline date is saved as the day picked', async () => {
      const open = titled(await openAdd(), 'Robotics club');
      const deadline = field(open, t('signups.deadline'));
      expect(deadline.props.type).toBe('date');

      change(deadline, '2026-11-20');
      const picked = screen();
      expect(field(picked, t('signups.deadline')).props.value).toBe('2026-11-20');
      await submit(form(picked));
      expect(added()).toMatchObject({ deadline: '2026-11-20', opens_at: null });
    });

    it('CONTROL-912E31DF4E30 the Cost field takes a non-negative amount to the cent and saves it as a number', async () => {
      const open = titled(await openAdd(), 'Robotics club');
      const cost = field(open, t('signups.cost'));
      expect(cost.props).toMatchObject({ type: 'number', inputMode: 'decimal', min: 0, step: '0.01' });

      change(cost, '149.50');
      const typed = screen();
      expect(field(typed, t('signups.cost')).props.value).toBe('149.50');
      await submit(form(typed));
      expect(added().cost).toBe(149.5);
    });

    it('CONTROL-EB583B05DFAA the Status select offers the five statuses and saves the one picked', async () => {
      const open = titled(await openAdd(), 'Robotics club');
      const status = field(open, t('signups.status'));
      expect(status.type).toBe('select');
      expect(options(status)).toEqual([['interested', 'Interested'], ['registered', 'Registered'], ['waitlisted', 'Waitlisted'], ['passed', 'Passed'], ['missed', 'Missed']]);

      change(status, 'waitlisted');
      const picked = screen();
      expect(field(picked, t('signups.status')).props.value).toBe('waitlisted');
      await submit(form(picked));
      expect(added()).toMatchObject({ status: 'waitlisted' });
    });

    it('CONTROL-9F7443F3717D the Registration link field is a URL field whose address is saved trimmed', async () => {
      const open = titled(await openAdd(), 'Robotics club');
      const link = field(open, t('signups.registrationLink'));
      expect(link.props.type).toBe('url');

      change(link, ' https://robots.example/join ');
      const typed = screen();
      expect(field(typed, t('signups.registrationLink')).props.value).toBe(' https://robots.example/join ');
      await submit(form(typed));
      expect(added()).toMatchObject({ url: 'https://robots.example/join' });
    });

    it('CONTROL-FFD99B3CB02B the Notes box is saved trimmed', async () => {
      const open = titled(await openAdd(), 'Robotics club');
      const notes = field(open, t('signups.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.placeholder).toBe(t('signups.spotsLimitedBringForms'));

      change(notes, '  Needs a laptop\nand a signed form  ');
      const typed = screen();
      expect(field(typed, t('signups.notes')).props.value).toBe('  Needs a laptop\nand a signed form  ');
      await submit(form(typed));
      expect(added()).toMatchObject({ notes: 'Needs a laptop\nand a signed form' });
    });

    it('CONTROL-300F757955F3 the submit button reads Add signup or Save changes, is disabled and reads Saving… while the save runs, and comes back after a failure', async () => {
      const open = titled(await openAdd(), 'Robotics club');
      const buttons = submitButton(open);
      expect(buttons).toHaveLength(1);
      expect(text(buttons[0])).toBe('Add signup');
      expect(buttons[0].props.disabled).toBe(false);

      h.fault = (table, calls) => (table === 'opportunities' && calls.includes('insert') ? fail : null);
      const running = submit(form(open));
      const during = submitButton(screen());
      expect(text(during[0])).toBe('Saving…');
      expect(during[0].props.disabled).toBe(true);
      await running;

      // The failure is shown, nothing was written, and the button is usable again.
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table('opportunities')).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.addSignup')]);
      expect(text(submitButton(after)[0])).toBe('Add signup');
      expect(submitButton(after)[0].props.disabled).toBe(false);
      h.fault = null;

      await submit(form(after));
      expect(added()).toMatchObject({ title: 'Robotics club' });
      expect(h.toasts.success).toEqual(['Signup added']);
      expect(dialogs(screen())).toHaveLength(0);

      // On a fresh visit, editing that signup.
      resetHookSlots(h.hooks); h.rows = {};
      await click(byName(screen(), t('signups.edit'), 'button'));
      const editing = submitButton(screen());
      expect(editing).toHaveLength(1);
      expect(text(editing[0])).toBe('Save changes');
    });

    it('CONTROL-2002A8AC10B7 the Cancel button closes the dialog without saving, and the next Add starts blank', async () => {
      const open = titled(await openAdd(), 'Abandoned');
      const cancel = byName(form(open), t('signups.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(db.table('opportunities')).toEqual([]);
      expect(field(await openAdd(), t('signups.whatIsIt')).props.value).toBe('');
    });
  });
});

// SCREEN-AFTER-WRITE
describe('the list on screen after a write', () => {
  it('opportunities is not streamed, so only the module\'s own re-read can update the list', () => {
    expect(isRealtimePublished('opportunities')).toBe(false);
  });

  it('an added signup is in the list, under its urgency, as soon as it is saved', async () => {
    db.seed('opportunities', [SOON]);
    const open = titled(await openAdd(), 'Robotics club');
    change(field(open, t('signups.deadline')), '2026-12-20');
    await submit(form(screen()));

    const tree = screen();
    expect(h.toasts.success).toEqual(['Signup added']);
    expect(has(tree, 'Robotics club')).toBe(true);
    expect(headings(tree)).toEqual(['Closing soon (1)', 'Upcoming (1)']);
    expect(stats(tree)).toEqual([2, 1, 0, 0]);
  });

  it('an edited signup shows its new title and deadline as soon as it is saved', async () => {
    db.seed('opportunities', [SOON]);
    await click(byName(screen(), t('signups.edit'), 'button'));
    const editing = titled(screen(), 'Soccer camp (week 2)');
    change(field(editing, t('signups.deadline')), '2026-10-01');
    await submit(form(screen()));

    const tree = screen();
    expect(has(tree, 'Soccer camp (week 2)')).toBe(true);
    expect(headings(tree)).toEqual(['Deadline passed (1)']);
    expect(has(tree, `${t('signups.deadline')} Oct 1, 2026 · 9d ago`)).toBe(true);
  });

  it('a signup marked registered leaves the open groups and is counted as registered at once', async () => {
    db.seed('opportunities', [SOON, LATER]);
    await click(allByName(screen(), t('signups.markRegistered'), 'button')[0]);

    const tree = screen();
    expect(headings(tree)).toEqual(['Upcoming (1)']);
    expect(has(tree, 'Soccer camp')).toBe(false);
    expect(stats(tree)).toEqual([1, 0, 0, 1]);
    expect(allByName(tree, t('signups.markRegistered'), 'button')).toHaveLength(1);
  });

  it('a deleted signup is gone from the list when the toast says it was deleted', async () => {
    db.seed('opportunities', [SOON, LATER]);
    await click(allByName(screen(), t('signups.delete'), 'button')[0]);

    const tree = screen();
    expect(h.toasts.success).toEqual([t('signupsModule.signupDeleted')]);
    expect(has(tree, 'Soccer camp')).toBe(false);
    expect(has(tree, 'Science fair')).toBe(true);
    expect(allByName(tree, t('signups.delete'), 'button')).toHaveLength(1);
  });
});
