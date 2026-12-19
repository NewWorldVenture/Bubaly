// components/modules/renewals-module.tsx — Renewals & Expirations. A family
// keeps the IDs, licenses, registrations, warranties and subscriptions that
// lapse (renewals), grouped by how close each expiry is against that
// renewal's OWN reminder window; a parent or adult adds, edits, marks renewed
// for another year and deletes them. Every control on the screen and in its
// dialog is driven here the way a user would: click, type, pick, submit; and
// the outcome is read back from the database, the screen and the toasts.
//
// The REAL RenewalsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, confirm, the locale
// provider and the UI primitives (plain host elements).
//
// `renewals` is not in the realtime publication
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

const { RenewalsModule } = await import('@/components/modules/renewals-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

let db: ReturnType<typeof createInMemorySupabase>;

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };

// Today is 2026-10-10 for the family (UTC), whatever zone the machine is in.
const LAPSED = { id: 'ren-lapsed', title: 'Passport — Ben', member_id: 'member-2', category: 'passport', expires_at: '2026-09-30', reminder_days: 30, status: 'active' };
const SOON = { id: 'ren-soon', title: 'Driving licence', member_id: 'member-1', category: 'license', expires_at: '2026-10-25', reminder_days: 45, status: 'active', cost: 45.5, notes: 'Photo is in the hall drawer' };
const LATER = { id: 'ren-later', title: 'Boiler warranty', member_id: null, category: 'warranty', expires_at: '2027-03-01', reminder_days: 14, status: 'active' };
const DONE = { id: 'ren-done', title: 'Car registration', member_id: null, category: 'registration', expires_at: '2026-10-12', reminder_days: 30, status: 'renewed' };
const DROPPED = { id: 'ren-dropped', title: 'Gym membership', member_id: null, category: 'subscription', expires_at: '2026-11-01', reminder_days: 30, status: 'cancelled' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({
    defaults: { renewals: { family_id: FAMILY, created_by: 'user-1', member_id: null, category: null, url: null, cost: null, reminder_days: 30, status: 'active', notes: null } },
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

const screen = () => render(h.hooks, createElement(RenewalsModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = () => h.calls.filter((call) => call.table === 'renewals' && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const stored = (id: string) => db.table('renewals').find((row) => row.id === id);
const header = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'header')!;
const headings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node).trim());
/** The three tiles: Tracked, Expiring soon, Expired. */
const stats = (tree: ReactNode) => nodes(tree)
  .filter((node) => node.type === 'div' && typeof node.props.className === 'string' && node.props.className.startsWith('text-2xl'))
  .map((node) => Number(text(node)));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrappers = nodes(tree).filter((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  expect(wrappers).toHaveLength(1);
  const controls = nodes(wrappers[0].props.children as ReactNode).filter((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  expect(controls).toHaveLength(1);
  return controls[0];
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option')
  .map((node) => [node.props.value, text(node)]);
const submitButton = (tree: ReactNode) => nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');

/** Open the Add dialog from the header. */
async function openAdd(): Promise<ReactNode> {
  await click(byName(header(screen()), t('renewals.addRenewal'), 'button'));
  return screen();
}
/** Type a title and pick an expiry date — the two things a renewal must have. */
function filled(title: string, expires = '2027-06-30'): ReactNode {
  change(field(screen(), t('renewals.whatExpires')), title);
  change(field(screen(), t('renewals.expiresOn')), expires);
  return screen();
}
/** The one row the Add dialog wrote. */
function added() {
  expect(db.table('renewals')).toHaveLength(1);
  return db.table('renewals')[0];
}

describe('the renewals tracker', () => {
  describe('the header and the empty state', () => {
    it('CONTROL-EC168645E267 the header Add renewal button opens a blank Add renewal dialog for a parent or adult, and is not offered to a child', async () => {
      db.seed('renewals', [SOON]);
      const tree = screen();
      const add = byName(header(tree), t('renewals.addRenewal'), 'button');
      expect(dialogs(tree)).toHaveLength(0);

      await click(add);

      const open = screen();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.addRenewal')]);
      expect(field(open, t('renewals.whatExpires')).props.value).toBe('');
      expect(field(open, t('renewals.category')).props.value).toBe('id');
      expect(field(open, 'For').props.value).toBe('');
      expect(field(open, t('renewals.expiresOn')).props.value).toBe('');
      expect(field(open, t('renewals.remindMeDaysBefore')).props.value).toBe(30);
      expect(field(open, t('renewals.status')).props.value).toBe('active');

      // The dialog's own close (Escape, the X, the backdrop) puts it away.
      (dialogs(open)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      Object.assign(h.app, { role: 'adult' });
      expect(allByName(header(screen()), t('renewals.addRenewal'), 'button')).toHaveLength(1);
      Object.assign(h.app, { role: 'child' });
      const childs = screen();
      expect(allByName(childs, t('renewals.addRenewal'), 'button')).toHaveLength(0);
      expect(has(childs, 'Driving licence')).toBe(true);
    });

    it('CONTROL-89269F27BB9A with nothing tracked the empty state offers Add renewal, which opens the blank dialog; a child is told there is nothing yet', async () => {
      const empty = screen();
      expect(has(empty, t('renewals.nothingTrackedYet'))).toBe(true);
      expect(has(empty, t('uiText.addTheDocumentsLicensesAndWarrantiesYou'))).toBe(true);
      const buttons = allByName(empty, t('renewals.addRenewal'), 'button');
      expect(buttons).toHaveLength(2);
      const inEmptyState = buttons.filter((button) => !nodes(header(empty)).includes(button));
      expect(inEmptyState).toHaveLength(1);

      await click(inEmptyState[0]);

      const open = screen();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.addRenewal')]);
      expect(field(open, t('renewals.whatExpires')).props.value).toBe('');

      (dialogs(open)[0].props.onClose as () => void)();
      Object.assign(h.app, { role: 'child' });
      const childs = screen();
      expect(has(childs, t('uiText.noRenewalsHaveBeenAddedYet'))).toBe(true);
      expect(allByName(childs, t('renewals.addRenewal'), 'button')).toHaveLength(0);
    });
  });

  describe('the list', () => {
    it('groups renewals by each one\'s own reminder window against the family\'s today, counts them, and shows who, when and how much', () => {
      db.seed('renewals', [
        LAPSED, SOON, LATER, DONE,
        { id: 'ren-today', title: 'Library card', expires_at: '2026-10-10', reminder_days: 0, category: 'id' },
        // Sixteen days out with a fourteen-day reminder: not "soon" yet.
        { id: 'ren-outside', title: 'Streaming plan', expires_at: '2026-10-26', reminder_days: 14, category: 'subscription' },
        { id: 'ren-far', title: 'Home insurance', expires_at: '2027-08-01', reminder_days: 30, category: 'insurance' },
      ]);
      const tree = screen();
      // Every count differs from every other, so a tally on the wrong card or heading cannot pass.
      expect(headings(tree)).toEqual(['Expired (1)', 'Expiring soon (2)', 'Upcoming (3)']);
      expect(stats(tree)).toEqual([6, 2, 1]);
      expect(has(tree, `${t('renewals.expires')} Sep 30, 2026 · 10d ago`)).toBe(true);
      expect(has(tree, `${t('renewals.expires')} Oct 25, 2026 · in 15d`)).toBe(true);
      expect(has(tree, `${t('renewals.expires')} Oct 10, 2026 · today`)).toBe(true);
      expect(has(tree, `${t('renewals.expires')} Oct 26, 2026 · in 16d`)).toBe(true);
      expect(has(tree, 'Photo is in the hall drawer')).toBe(true);
      expect(has(tree, '45.5')).toBe(true);
      // The category is shown by its label, and the person by name.
      expect(has(tree, t('renewalsModule.category.license'))).toBe(true);
      expect(has(tree, 'Ben')).toBe(true);
    });

    it('today is the family\'s day, not the machine\'s: late on the 10th in Honolulu a renewal dated the 10th still expires today', () => {
      vi.setSystemTime(new Date('2026-10-11T08:30:00Z'));
      db.seed('renewals', [{ id: 'ren-today', title: 'Library card', expires_at: '2026-10-10', reminder_days: 7 }]);
      h.timeZone = 'Pacific/Honolulu';
      expect(has(screen(), `${t('renewals.expires')} Oct 10, 2026 · today`)).toBe(true);
      h.timeZone = 'UTC';
      expect(has(screen(), `${t('renewals.expires')} Oct 10, 2026 · 1d ago`)).toBe(true);
    });

    it('a read that failed shows the error instead of the list', () => {
      db.seed('renewals', [SOON]);
      h.readErrors = { renewals: 'network down' };
      const tree = screen();
      expect(text(nodes(tree).find((node) => node.props.role === 'alert'))).toBe('network down');
      expect(has(tree, 'Driving licence')).toBe(false);
    });

    it('CONTROL-A5880E9CF00C CONTROL-EBE9F885309E the Show renewed / closed checkbox, named by its label, reveals the renewed and cancelled ones and hides them again', () => {
      db.seed('renewals', [SOON, DONE, DROPPED]);
      const hidden = screen();
      const labels = nodes(hidden).filter((node) => node.type === 'label' && text(node) === t('renewals.showRenewedClosed'));
      expect(labels).toHaveLength(1);
      const box = nodes(labels[0].props.children as ReactNode).filter((node) => node.type === 'input');
      expect(box).toHaveLength(1);
      expect(box[0].props).toMatchObject({ type: 'checkbox', checked: false });
      expect(headings(hidden)).toEqual(['Expiring soon (1)']);
      expect(has(hidden, 'Car registration')).toBe(false);
      expect(has(hidden, 'Gym membership')).toBe(false);
      // Only the active one is tracked, shown or not.
      expect(stats(hidden)).toEqual([1, 1, 0]);

      (box[0].props.onChange as (event: unknown) => void)({ target: { checked: true } });
      const shown = screen();
      const shownBoxes = nodes(shown).filter((node) => node.type === 'input' && node.props.type === 'checkbox');
      expect(shownBoxes).toHaveLength(1);
      expect(shownBoxes[0].props.checked).toBe(true);
      expect(headings(shown)).toEqual(['Expiring soon (1)', 'Renewed / closed (2)']);
      expect(has(shown, 'Car registration')).toBe(true);
      expect(has(shown, 'Gym membership')).toBe(true);
      // Each closed one says why it is closed.
      expect(has(shown, 'Renewed')).toBe(true);
      expect(has(shown, 'Cancelled')).toBe(true);

      (shownBoxes[0].props.onChange as (event: unknown) => void)({ target: { checked: false } });
      const again = screen();
      expect(headings(again)).toEqual(['Expiring soon (1)']);
      expect(has(again, 'Car registration')).toBe(false);
    });

    it('CONTROL-624212AFB84B the Renew link opens a safe address in a new tab and does not link an unsafe one', () => {
      db.seed('renewals', [
        { ...SOON, url: 'https://dmv.example/renew?id=7' },
        { ...LATER, url: 'javascript:alert(1)' },
        { ...LAPSED, url: null },
      ]);
      const tree = screen();
      // An unsafe address gets no Renew link at all, not an anchor that goes nowhere.
      const links = allByName(tree, t('renewals.renew'), 'a');
      expect(links).toHaveLength(1);
      expect(links[0].props).toMatchObject({ href: 'https://dmv.example/renew?id=7', target: '_blank', rel: 'noopener noreferrer' });
      expect(nodes(tree).filter((node) => node.type === 'a' && !node.props.href)).toHaveLength(0);
      expect(has(tree, 'Boiler warranty')).toBe(true);
    });

    it('CONTROL-4F6373E2CAF2 the Mark renewed button moves that renewal\'s expiry on a year and keeps it active, is offered only for active ones, and reports a failed or refused change', async () => {
      db.seed('renewals', [SOON, LATER, DONE]);
      (nodes(screen()).find((node) => node.type === 'input' && node.props.type === 'checkbox')!.props.onChange as (event: unknown) => void)({ target: { checked: true } });
      const tree = screen();
      expect(has(tree, 'Car registration')).toBe(true);
      // One per active renewal; the already-renewed Car registration has none.
      const marks = allByName(tree, t('renewals.markRenewed'), 'button');
      expect(marks).toHaveLength(2);
      expect(marks[0].props.title).toBe(t('renewals.renewForAnotherYear'));

      await click(marks[0]);
      expect(stored('ren-soon')).toMatchObject({ expires_at: '2027-10-25', status: 'active', title: 'Driving licence', reminder_days: 45 });
      expect(stored('ren-later')).toMatchObject({ expires_at: '2027-03-01' });
      expect(stored('ren-done')).toMatchObject({ expires_at: '2026-10-12', status: 'renewed' });
      expect(h.toasts).toEqual({ success: [t('renewalsModule.renewedForAnotherYear')], error: [] });

      h.fault = (table, calls) => (table === 'renewals' && calls.includes('update') ? fail : null);
      await click(marks[1]);
      expect(stored('ren-later')).toMatchObject({ expires_at: '2027-03-01' });
      expect(h.toasts.error).toEqual([failed]);
      h.fault = null;

      // A change that matched no row (refused by RLS, or deleted elsewhere) is not silent.
      db.replace('renewals', []);
      await click(marks[1]);
      expect(h.toasts).toEqual({ success: [t('renewalsModule.renewedForAnotherYear')], error: [failed, notSaved] });

      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), t('renewals.markRenewed'))).toHaveLength(0);
    });

    it('CONTROL-A14B4F3C2CAC the Edit button opens that renewal in the Edit renewal dialog with its saved values', async () => {
      db.seed('renewals', [{ ...SOON, url: 'https://dmv.example/renew' }, LATER]);
      const tree = screen();
      const edits = allByName(tree, t('renewals.edit'), 'button');
      expect(edits).toHaveLength(2);

      await click(edits[0]);
      const soon = screen();
      expect(dialogTitles(soon)).toEqual([t('dialogTitle.editRenewal')]);
      expect(field(soon, t('renewals.whatExpires')).props.value).toBe('Driving licence');
      expect(field(soon, t('renewals.category')).props.value).toBe('license');
      expect(field(soon, 'For').props.value).toBe('member-1');
      expect(field(soon, t('renewals.expiresOn')).props.value).toBe('2026-10-25');
      expect(field(soon, t('renewals.remindMeDaysBefore')).props.value).toBe(45);
      expect(field(soon, t('renewals.renewalCost')).props.value).toBe('45.5');
      expect(field(soon, t('renewals.status')).props.value).toBe('active');
      expect(field(soon, t('renewals.renewalLink')).props.value).toBe('https://dmv.example/renew');
      expect(field(soon, t('renewals.notes')).props.value).toBe('Photo is in the hall drawer');
      expect(text(submitButton(soon)[0])).toBe('Save changes');

      // The other row's button opens the other renewal.
      await click(edits[1]);
      const later = screen();
      expect(field(later, t('renewals.whatExpires')).props.value).toBe('Boiler warranty');
      expect(field(later, 'For').props.value).toBe('');
      expect(field(later, t('renewals.expiresOn')).props.value).toBe('2027-03-01');
      expect(field(later, t('renewals.remindMeDaysBefore')).props.value).toBe(14);

      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), t('renewals.edit'))).toHaveLength(0);
    });

    it('CONTROL-D644959289C0 the Delete button asks by name first, keeps the renewal on a decline, deletes it on a yes, and reports a failed or refused delete', async () => {
      db.seed('renewals', [SOON, LATER]);
      const tree = screen();
      const deletes = allByName(tree, t('renewals.delete'), 'button');
      expect(deletes).toHaveLength(2);

      h.confirmAnswer = false;
      await click(deletes[0]);
      expect(asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Driving licence' }), body: t('confirm.cannotBeUndone') }]);
      expect(db.table('renewals')).toHaveLength(2);
      expect(writes()).toHaveLength(0);

      h.confirmAnswer = true;
      h.fault = (table, calls) => (table === 'renewals' && calls.includes('delete') ? fail : null);
      await click(deletes[0]);
      expect(db.table('renewals')).toHaveLength(2);
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      h.fault = null;

      await click(deletes[0]);
      expect(db.table('renewals').map((row) => row.id)).toEqual(['ren-later']);
      expect(h.toasts.success).toEqual([t('renewalsModule.renewalDeleted')]);

      // Already gone: the delete matched nothing and says so rather than "deleted".
      await click(deletes[0]);
      expect(h.toasts).toEqual({ success: [t('renewalsModule.renewalDeleted')], error: [failed, notSaved] });

      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), t('renewals.delete'))).toHaveLength(0);
    });
  });

  describe('the add and edit dialog', () => {
    it('CONTROL-CF5D448E9607 the dialog is titled Add renewal or Edit renewal, and closing it puts it away without saving', async () => {
      db.seed('renewals', [SOON]);
      await openAdd();
      const adding = filled('Half typed');
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addRenewal')]);
      (dialogs(adding)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      await click(byName(screen(), t('renewals.edit'), 'button'));
      const editing = screen();
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editRenewal')]);
      (dialogs(editing)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(db.table('renewals')).toHaveLength(1);
    });

    it('CONTROL-D5DA17AC1B82 submitting the form adds a renewal for this family with the defaults, and saves an edit to that renewal only', async () => {
      await openAdd();
      await submit(form(filled('  TV licence  ', '2027-01-15')));
      expect(added()).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', title: 'TV licence', category: 'id', member_id: null,
        expires_at: '2027-01-15', reminder_days: 30, url: null, cost: null, status: 'active', notes: null,
      });
      expect(h.toasts).toEqual({ success: ['Renewal added'], error: [] });
      expect(dialogs(screen())).toHaveLength(0);

      db.replace('renewals', []);
      db.seed('renewals', [SOON, LATER]);
      resetHookSlots(h.hooks); h.rows = {}; h.calls = [];
      await click(allByName(screen(), t('renewals.edit'), 'button')[0]);
      change(field(screen(), t('renewals.whatExpires')), 'Driving licence (Ada)');
      await submit(form(screen()));
      expect(stored('ren-soon')).toMatchObject({ title: 'Driving licence (Ada)', member_id: 'member-1', category: 'license', expires_at: '2026-10-25', reminder_days: 45, cost: 45.5, notes: 'Photo is in the hall drawer', status: 'active' });
      expect(stored('ren-later')).toMatchObject({ title: 'Boiler warranty', expires_at: '2027-03-01' });
      expect(db.table('renewals')).toHaveLength(2);
      expect(writes().map((call) => call.calls[0])).toEqual(['update']);
      expect(h.toasts.success).toEqual(['Renewal added', 'Renewal updated']);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('an edit the database refuses or that matches no row is reported, and the dialog stays open with what was typed', async () => {
      db.seed('renewals', [SOON]);
      await click(byName(screen(), t('renewals.edit'), 'button'));
      change(field(screen(), t('renewals.whatExpires')), 'Renamed');

      h.fault = (table, calls) => (table === 'renewals' && calls.includes('update') ? fail : null);
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(stored('ren-soon')).toMatchObject({ title: 'Driving licence' });
      h.fault = null;

      db.replace('renewals', []);
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [failed, notSaved] });
      const still = screen();
      expect(dialogTitles(still)).toEqual([t('dialogTitle.editRenewal')]);
      expect(field(still, t('renewals.whatExpires')).props.value).toBe('Renamed');
    });

    it('CONTROL-FA89879F62C2 the What expires? field is the title: it is required, and what is typed is saved trimmed', async () => {
      const open = await openAdd();
      const title = field(open, t('renewals.whatExpires'));
      expect(title.type).toBe('input');
      expect(title.props.placeholder).toBe(t('renewals.eGPassportMom'));
      change(field(open, t('renewals.expiresOn')), '2027-06-30');

      // Blank, or only spaces: refused with a message, nothing written, dialog still open.
      await submit(form(screen()));
      change(field(screen(), t('renewals.whatExpires')), '   ');
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [t('renewalsModule.titleIsRequired'), t('renewalsModule.titleIsRequired')] });
      expect(writes()).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addRenewal')]);

      change(field(screen(), t('renewals.whatExpires')), ' Passport — Ada ');
      const typed = screen();
      expect(field(typed, t('renewals.whatExpires')).props.value).toBe(' Passport — Ada ');
      await submit(form(typed));
      expect(added()).toMatchObject({ title: 'Passport — Ada' });
    });

    it('CONTROL-1CD92FE0BD45 the Category select offers the eight categories by their labels and saves the one picked', async () => {
      await openAdd();
      const open = filled('Fridge');
      const category = field(open, t('renewals.category'));
      expect(category.type).toBe('select');
      expect(options(category)).toEqual([
        ['id', 'ID'], ['passport', 'Passport'], ['license', 'License'], ['registration', 'Registration'],
        ['warranty', 'Warranty'], ['insurance', 'Insurance'], ['subscription', 'Subscription'], ['other', 'Other'],
      ]);

      change(category, 'warranty');
      const picked = screen();
      expect(field(picked, t('renewals.category')).props.value).toBe('warranty');
      await submit(form(picked));
      expect(added()).toMatchObject({ title: 'Fridge', category: 'warranty' });
    });

    it('CONTROL-0302850372E0 the For select offers the whole family and each member, and saves the member picked', async () => {
      await openAdd();
      const open = filled('Passport');
      const who = field(open, 'For');
      expect(who.type).toBe('select');
      expect(options(who)).toEqual([['', t('renewals.wholeFamily')], ['member-1', 'Ada'], ['member-2', 'Ben']]);

      change(who, 'member-2');
      const picked = screen();
      expect(field(picked, 'For').props.value).toBe('member-2');
      await submit(form(picked));
      expect(added()).toMatchObject({ title: 'Passport', member_id: 'member-2' });
    });

    it('CONTROL-EBE5753A7844 the Expires on date is required, and the day picked is the day saved', async () => {
      const open = await openAdd();
      const expires = field(open, t('renewals.expiresOn'));
      expect(expires.props.type).toBe('date');
      change(field(open, t('renewals.whatExpires')), 'Passport');

      // No date: refused with a message, nothing written, dialog still open.
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [t('renewalsModule.expiryDateIsRequired')] });
      expect(writes()).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addRenewal')]);

      change(field(screen(), t('renewals.expiresOn')), '2031-02-28');
      const picked = screen();
      expect(field(picked, t('renewals.expiresOn')).props.value).toBe('2031-02-28');
      await submit(form(picked));
      expect(added()).toMatchObject({ title: 'Passport', expires_at: '2031-02-28' });
    });

    it('CONTROL-9A8894498FF5 the Remind me (days before) field starts at 30, takes a whole number of days from 0 up, and saves it', async () => {
      await openAdd();
      const open = filled('Passport');
      const days = field(open, t('renewals.remindMeDaysBefore'));
      expect(days.props).toMatchObject({ type: 'number', min: 0, value: 30 });

      change(days, '90');
      const typed = screen();
      expect(field(typed, t('renewals.remindMeDaysBefore')).props.value).toBe(90);
      await submit(form(typed));
      expect(added()).toMatchObject({ reminder_days: 90 });

      // A fraction is rounded to whole days rather than refused by the integer column.
      db.replace('renewals', []);
      await openAdd();
      filled('Licence');
      change(field(screen(), t('renewals.remindMeDaysBefore')), '7.6');
      await submit(form(screen()));
      expect(added()).toMatchObject({ title: 'Licence', reminder_days: 8 });
    });

    it('CONTROL-CF102988DDE7 the Renewal cost field takes a non-negative amount to the cent and saves it as a number', async () => {
      await openAdd();
      const open = filled('Passport');
      const cost = field(open, t('renewals.renewalCost'));
      expect(cost.props).toMatchObject({ type: 'number', inputMode: 'decimal', min: 0, step: '0.01', value: '' });

      change(cost, '149.50');
      const typed = screen();
      expect(field(typed, t('renewals.renewalCost')).props.value).toBe('149.50');
      await submit(form(typed));
      expect(added().cost).toBe(149.5);
    });

    it('CONTROL-8D11916523E2 the Status select offers the four statuses and saves the one picked', async () => {
      await openAdd();
      const open = filled('Gym');
      const status = field(open, t('renewals.status'));
      expect(status.type).toBe('select');
      expect(options(status)).toEqual([['active', 'Active'], ['renewed', 'Renewed'], ['expired', 'Expired'], ['cancelled', 'Cancelled']]);

      change(status, 'cancelled');
      const picked = screen();
      expect(field(picked, t('renewals.status')).props.value).toBe('cancelled');
      await submit(form(picked));
      expect(added()).toMatchObject({ title: 'Gym', status: 'cancelled' });
    });

    it('CONTROL-3A4B2725045B the Renewal link field is a URL field whose address is saved trimmed', async () => {
      await openAdd();
      const open = filled('Passport');
      const link = field(open, t('renewals.renewalLink'));
      expect(link.props.type).toBe('url');

      change(link, ' https://passports.example/renew ');
      const typed = screen();
      expect(field(typed, t('renewals.renewalLink')).props.value).toBe(' https://passports.example/renew ');
      await submit(form(typed));
      expect(added()).toMatchObject({ url: 'https://passports.example/renew' });
    });

    it('CONTROL-AAF6682B1F8A the Notes box is saved trimmed', async () => {
      await openAdd();
      const open = filled('Passport');
      const notes = field(open, t('renewals.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.placeholder).toBe(t('renewals.policyAccountWhereTheDocumentLives'));

      change(notes, '  Policy 44-A\nin the blue folder  ');
      const typed = screen();
      expect(field(typed, t('renewals.notes')).props.value).toBe('  Policy 44-A\nin the blue folder  ');
      await submit(form(typed));
      expect(added()).toMatchObject({ notes: 'Policy 44-A\nin the blue folder' });
    });

    it('CONTROL-14680E4D1959 the Cancel button closes the dialog without saving, and the next Add starts blank', async () => {
      await openAdd();
      const open = filled('Abandoned');
      const cancel = byName(form(open), t('renewals.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(db.table('renewals')).toEqual([]);
      const fresh = await openAdd();
      expect(field(fresh, t('renewals.whatExpires')).props.value).toBe('');
      expect(field(fresh, t('renewals.expiresOn')).props.value).toBe('');
    });

    it('CONTROL-C2AE1D14A015 the submit button reads Add renewal or Save changes, is disabled and reads Saving… while the save runs, and comes back after a failure', async () => {
      await openAdd();
      const open = filled('Passport');
      const buttons = submitButton(open);
      expect(buttons).toHaveLength(1);
      expect(text(buttons[0])).toBe('Add renewal');
      expect(buttons[0].props.disabled).toBe(false);

      h.fault = (table, calls) => (table === 'renewals' && calls.includes('insert') ? fail : null);
      const running = submit(form(open));
      const during = submitButton(screen());
      expect(text(during[0])).toBe('Saving…');
      expect(during[0].props.disabled).toBe(true);
      await running;

      // The failure is shown, nothing was written, and the button is usable again.
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table('renewals')).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.addRenewal')]);
      expect(text(submitButton(after)[0])).toBe('Add renewal');
      expect(submitButton(after)[0].props.disabled).toBe(false);
      h.fault = null;

      await submit(form(after));
      expect(added()).toMatchObject({ title: 'Passport' });
      expect(h.toasts.success).toEqual(['Renewal added']);
      expect(dialogs(screen())).toHaveLength(0);

      // On a fresh visit, editing that renewal.
      resetHookSlots(h.hooks); h.rows = {};
      await click(byName(screen(), t('renewals.edit'), 'button'));
      const editing = submitButton(screen());
      expect(editing).toHaveLength(1);
      expect(text(editing[0])).toBe('Save changes');
    });
  });
});

// SCREEN-AFTER-WRITE
describe('the list on screen after a write', () => {
  it('renewals is not streamed, so only the module\'s own re-read can update the list', () => {
    expect(isRealtimePublished('renewals')).toBe(false);
  });

  it('an added renewal is in the list, under its urgency, as soon as it is saved', async () => {
    db.seed('renewals', [SOON]);
    await openAdd();
    await submit(form(filled('Passport — Ada', '2027-06-30')));

    const tree = screen();
    expect(h.toasts.success).toEqual(['Renewal added']);
    expect(has(tree, 'Passport — Ada')).toBe(true);
    expect(headings(tree)).toEqual(['Expiring soon (1)', 'Upcoming (1)']);
    expect(stats(tree)).toEqual([2, 1, 0]);
  });

  it('an edited renewal shows its new name and date as soon as it is saved', async () => {
    db.seed('renewals', [SOON]);
    await click(byName(screen(), t('renewals.edit'), 'button'));
    change(field(screen(), t('renewals.whatExpires')), 'Driving licence (Ada)');
    change(field(screen(), t('renewals.expiresOn')), '2026-10-01');
    await submit(form(screen()));

    const tree = screen();
    expect(has(tree, 'Driving licence (Ada)')).toBe(true);
    expect(headings(tree)).toEqual(['Expired (1)']);
    expect(has(tree, `${t('renewals.expires')} Oct 1, 2026 · 9d ago`)).toBe(true);
    expect(stats(tree)).toEqual([1, 0, 1]);
  });

  it('a renewal marked renewed shows next year\'s date and leaves Expiring soon at once', async () => {
    db.seed('renewals', [SOON, LATER]);
    await click(allByName(screen(), t('renewals.markRenewed'), 'button')[0]);

    const tree = screen();
    expect(h.toasts.success).toEqual([t('renewalsModule.renewedForAnotherYear')]);
    expect(headings(tree)).toEqual(['Upcoming (2)']);
    expect(has(tree, `${t('renewals.expires')} Oct 25, 2027 · in 380d`)).toBe(true);
    expect(has(tree, 'Oct 25, 2026')).toBe(false);
    expect(stats(tree)).toEqual([2, 0, 0]);
  });

  it('a deleted renewal is gone from the list when the toast says it was deleted', async () => {
    db.seed('renewals', [SOON, LATER]);
    await click(allByName(screen(), t('renewals.delete'), 'button')[0]);

    const tree = screen();
    expect(h.toasts.success).toEqual([t('renewalsModule.renewalDeleted')]);
    expect(has(tree, 'Driving licence')).toBe(false);
    expect(has(tree, 'Boiler warranty')).toBe(true);
    expect(allByName(tree, t('renewals.delete'), 'button')).toHaveLength(1);
  });
});

// RENEWED-MEANS-NOT-EXPIRED
describe('marking a long-lapsed renewal renewed', () => {
  it('moves it on to its next anniversary still ahead, so it is not left under Expired with a toast saying it was renewed', async () => {
    // Lapsed fourteen months ago: one year on would still be two months gone.
    db.seed('renewals', [{ id: 'ren-old', title: 'Passport — Ada', expires_at: '2025-08-10', reminder_days: 30, category: 'passport' }]);
    expect(headings(screen())).toEqual(['Expired (1)']);

    await click(byName(screen(), t('renewals.markRenewed'), 'button'));

    expect(stored('ren-old')).toMatchObject({ expires_at: '2027-08-10', status: 'active' });
    expect(h.toasts).toEqual({ success: [t('renewalsModule.renewedForAnotherYear')], error: [] });
    const tree = screen();
    expect(headings(tree)).toEqual(['Upcoming (1)']);
    expect(stats(tree)).toEqual([1, 0, 0]);
  });

  it('one that lapsed days ago, or is renewed early, still moves exactly one year on from its own date', async () => {
    db.seed('renewals', [LAPSED, LATER]);
    const marks = allByName(screen(), t('renewals.markRenewed'), 'button');
    expect(marks).toHaveLength(2);
    await click(marks[0]);
    await click(marks[1]);
    expect(stored('ren-lapsed')).toMatchObject({ expires_at: '2027-09-30' });
    expect(stored('ren-later')).toMatchObject({ expires_at: '2028-03-01' });
  });
});
