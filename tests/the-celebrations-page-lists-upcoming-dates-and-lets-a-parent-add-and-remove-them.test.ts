// components/modules/celebrations-module.tsx — the Celebrations page. It lists
// the next 120 days of members' birthdays (from their profiles) and the
// family's own dates (family_dates). A parent can add a date in a dialog
// (title, type, date) and remove a family date from its row; nobody else sees
// either control. Every control is driven here the way a user would: click,
// type, pick, submit; and the outcome is read back from the database, the
// screen and the toasts.
//
// The REAL CelebrationsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, confirm, the locale
// provider and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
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

const { CelebrationsModule } = await import('@/components/modules/celebrations-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

const FAMILY = h.app.familyId;
const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: '1990-11-01' };
const GRAN = { id: 'd1', family_id: FAMILY, title: 'Gran’s birthday', kind: 'birthday', event_date: '1950-10-20', member_id: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-12T12:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(CelebrationsModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const rowTitles = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li').map((li) => text(nodes(li).find((n) => n.type === 'p')));
const deleteButtons = (tree: ReactNode) => allByName(tree, t('a11y.delete'), 'button');

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}

/** The header Add button (the dialog's own submit button is also named Add). */
const headerAdd = (tree: ReactNode) => {
  const header = nodes(tree).find((node) => node.type === 'header');
  return byName(header!, 'Add', 'button');
};

async function openDialog(): Promise<ReactNode> {
  await click(headerAdd(screen()));
  return screen();
}

/** Fill the dialog the way a user types into it. */
async function fill(values: { title?: string; kind?: string; date?: string }) {
  let tree: ReactNode = await openDialog();
  if (values.title !== undefined) { change(field(tree, t('celebrations.whatAreWeCelebrating')), values.title); tree = screen(); }
  if (values.kind !== undefined) { change(field(tree, t('celebrations.type')), values.kind); tree = screen(); }
  if (values.date !== undefined) { change(field(tree, t('celebrations.date')), values.date); tree = screen(); }
  return tree;
}

describe('the celebrations page', () => {
  it('lists members’ birthdays and the family’s own dates, soonest first', () => {
    db.seed('family_dates', [GRAN]);
    const tree = screen();
    expect(rowTitles(tree)).toEqual(['Gran’s birthday· turning 76', "Ada's birthday· turning 36"]);
  });

  it('CONTROL-F5CA22355A0D the header Add button opens the add dialog for a parent and is not offered to anyone else', async () => {
    const closed = screen();
    expect(dialogs(closed)).toHaveLength(0);
    const add = headerAdd(closed);
    expect(add.props.type).toBe('button');
    await click(add);
    const opened = screen();
    expect(dialogs(opened).map((node) => node.props['aria-label'])).toEqual([t('celebrations.addACelebration')]);
    expect(field(opened, t('celebrations.whatAreWeCelebrating')).props.value).toBe('');

    for (const role of ['adult', 'teen', 'child', 'guest']) {
      Object.assign(h.app, { role });
      resetHookSlots(h.hooks);
      const header = nodes(screen()).find((node) => node.type === 'header');
      expect(allByName(header!, 'Add', 'button'), role).toHaveLength(0);
    }
  });

  it('CONTROL-024CE5BB686A a failed read shows the error with a retry that re-reads the dates', async () => {
    db.seed('family_dates', [GRAN]);
    h.readErrors = { family_dates: 'network down' };
    const broken = screen();
    const alert = nodes(broken).find((node) => node.props.role === 'alert');
    expect(text(alert)).toContain(t('celebrationsModule.couldNotLoadCelebrationsRefresh'));
    expect(rowTitles(broken)).toEqual([]);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['family_dates']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Gran’s birthday')).toBe(true);
  });

  it('CONTROL-EE556B1FE718 the delete button on a family date removes it after a confirm, keeps it on a decline, and reports a failure', async () => {
    db.seed('family_dates', [GRAN]);
    const tree = screen();
    // Only the family's own date has a delete; a member's birthday lives on their profile.
    const buttons = deleteButtons(tree);
    expect(buttons).toHaveLength(1);
    const li = nodes(tree).find((node) => node.type === 'li' && nodes(node).includes(buttons[0]));
    expect(text(li)).toContain('Gran’s birthday');

    h.confirmAnswer = false;
    await click(buttons[0]);
    expect(db.table('family_dates')).toHaveLength(1);
    expect(writes('family_dates')).toHaveLength(0);

    faultOn = (table, calls) => (table === 'family_dates' && calls.some((c) => c.method === 'delete') ? fail : null);
    h.confirmAnswer = true;
    await click(deleteButtons(screen())[0]);
    expect(db.table('family_dates')).toHaveLength(1);
    expect(h.toasts.error).toEqual([failed]);
    faultOn = null;

    await click(deleteButtons(screen())[0]);
    expect(db.table('family_dates')).toEqual([]);
    expect(h.toasts.success).toEqual([t('celebrationsModule.removed')]);
    // family_dates streams no realtime event: the removed date must leave the screen anyway.
    const after = screen();
    expect(has(after, 'Gran’s birthday')).toBe(false);
    expect(deleteButtons(after)).toHaveLength(0);
  });

  it('a delete the database matched no row for is reported, not toasted as done', async () => {
    db.seed('family_dates', [GRAN]);
    const tree = screen();
    db.replace('family_dates', []);
    await click(deleteButtons(tree)[0]);
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toEqual([]);
  });

  it('a non-parent sees the dates but no delete button', () => {
    db.seed('family_dates', [GRAN]);
    Object.assign(h.app, { role: 'adult' });
    const tree = screen();
    expect(has(tree, 'Gran’s birthday')).toBe(true);
    expect(deleteButtons(tree)).toHaveLength(0);
  });

  it('CONTROL-EB92A403C4A3 the add dialog closes through its own onClose', async () => {
    const opened = await openDialog();
    const [dialog] = dialogs(opened);
    (dialog.props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-757920F1AEA9 submitting the form saves the date for this family, toasts, and closes the dialog', async () => {
    const tree = await fill({ title: '  Mum & Dad’s anniversary  ', kind: 'anniversary', date: '2005-11-03' });
    await submit(form(tree));

    expect(h.toasts.error).toEqual([]);
    expect(db.table('family_dates')).toHaveLength(1);
    expect(db.table('family_dates')[0]).toMatchObject({
      family_id: FAMILY, title: 'Mum & Dad’s anniversary', kind: 'anniversary', event_date: '2005-11-03', created_by: h.app.userId,
    });
    expect(h.toasts.success).toEqual([t('celebrationsModule.celebrationAdded')]);
    expect(dialogs(screen())).toHaveLength(0);
    // family_dates streams no realtime event: the new date must reach the screen anyway.
    expect(rowTitles(screen())).toEqual(["Ada's birthday· turning 36", 'Mum & Dad’s anniversary· turning 21']);

    // Reopened, the dialog starts blank again.
    const again = await openDialog();
    expect(field(again, t('celebrations.whatAreWeCelebrating')).props.value).toBe('');
    expect(field(again, t('celebrations.type')).props.value).toBe('birthday');
    expect(field(again, t('celebrations.date')).props.value).toBe('');
  });

  it('a failed save is reported and keeps the dialog open with what was typed', async () => {
    faultOn = (table, calls) => (table === 'family_dates' && calls.some((c) => c.method === 'insert') ? fail : null);
    const tree = await fill({ title: 'Diwali', kind: 'holiday', date: '2026-11-08' });
    await submit(form(tree));
    expect(db.table('family_dates')).toEqual([]);
    expect(h.toasts.error).toEqual([failed]);
    expect(h.toasts.success).toEqual([]);
    const after = screen();
    expect(dialogs(after)).toHaveLength(1);
    expect(field(after, t('celebrations.whatAreWeCelebrating')).props.value).toBe('Diwali');
  });

  it('CONTROL-1FF84A0E1B2C the title field is required: a blank title saves nothing', async () => {
    const tree = await fill({ title: '   ', date: '2026-12-01' });
    const title = field(tree, t('celebrations.whatAreWeCelebrating'));
    expect(title.props).toMatchObject({ required: true, value: '   ', placeholder: t('celebrationsModule.eGMomDadS') });
    await submit(form(tree));
    expect(writes('family_dates')).toHaveLength(0);
    expect(dialogs(screen())).toHaveLength(1);

    change(field(screen(), t('celebrations.whatAreWeCelebrating')), 'Graduation');
    await submit(form(screen()));
    expect(db.table('family_dates')[0]).toMatchObject({ title: 'Graduation' });
  });

  it('CONTROL-CC47AB8FEC5A the type select offers the four kinds and saves the one picked', async () => {
    const tree = await openDialog();
    const select = field(tree, t('celebrations.type'));
    expect(select.type).toBe('select');
    expect(select.props.value).toBe('birthday');
    const options = nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((o) => [o.props.value, text(o)])).toEqual([
      ['birthday', t('celebrations.birthday')], ['anniversary', t('celebrations.anniversary')],
      ['holiday', t('celebrations.holiday')], ['other', t('celebrations.other')],
    ]);
    change(select, 'other');
    change(field(screen(), t('celebrations.whatAreWeCelebrating')), 'Housewarming');
    change(field(screen(), t('celebrations.date')), '2026-12-05');
    expect(field(screen(), t('celebrations.type')).props.value).toBe('other');
    await submit(form(screen()));
    expect(db.table('family_dates')[0]).toMatchObject({ kind: 'other', title: 'Housewarming' });
  });

  it('CONTROL-14CADD39AB69 the date field is a required date input: no date saves nothing, a picked date is saved', async () => {
    const tree = await fill({ title: 'Recital' });
    const date = field(tree, t('celebrations.date'));
    expect(date.props).toMatchObject({ type: 'date', required: true, value: '' });
    await submit(form(tree));
    expect(writes('family_dates')).toHaveLength(0);

    change(date, '2026-10-30');
    expect(field(screen(), t('celebrations.date')).props.value).toBe('2026-10-30');
    await submit(form(screen()));
    expect(db.table('family_dates')[0]).toMatchObject({ title: 'Recital', event_date: '2026-10-30' });
  });

  it('CONTROL-8B23BF121CCD the Cancel button closes the dialog without saving', async () => {
    const tree = await fill({ title: 'Never saved', date: '2026-10-30' });
    const cancel = byName(tree, t('celebrations.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(writes('family_dates')).toHaveLength(0);
  });

  it('CONTROL-6FCD16A326C3 the dialog Add button is the form’s submit and is busy while the save runs', async () => {
    const tree = await fill({ title: 'Name day', kind: 'holiday', date: '2026-11-11' });
    const submitButton = allByName(form(tree), 'Add', 'button')[0];
    expect(submitButton.props.type).toBe('submit');
    expect(submitButton.props.disabled).toBe(false);

    const running = (form(tree).props.onSubmit as (event: unknown) => Promise<unknown>)({ preventDefault() {} });
    const busy = allByName(form(screen()), 'Add', 'button')[0];
    expect(busy.props['data-loading']).toBe(true);
    expect(busy.props.disabled).toBe(true);
    await running;
    await settle();

    expect(db.table('family_dates')[0]).toMatchObject({ title: 'Name day', kind: 'holiday', event_date: '2026-11-11' });
    expect(dialogs(screen())).toHaveLength(0);
  });
});
