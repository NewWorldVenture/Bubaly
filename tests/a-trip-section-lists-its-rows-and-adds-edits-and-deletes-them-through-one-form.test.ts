// components/vacations/shared.tsx — TripCrudSection, the schema-driven list
// every trip tab (activities, budget, documents, emergency, family, lodging,
// travel) is built from. It lists the trip's rows of one table, opens one form
// to add a row or edit one, and deletes a row after asking. Every control is
// driven here the way a user would: click, type, pick, submit; and the outcome
// is read back from the database, the screen and the toasts.
//
// The REAL TripCrudSection, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider,
// the browser's confirm() and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { Plane } from 'lucide-react';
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
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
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

const { TripCrudSection } = await import('@/components/vacations/shared');
type FieldDef = import('@/components/vacations/shared').FieldDef;

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const TABLE = 'vacation_transport';
const TITLE = 'Transport';
const fail = { code: 'XX000', message: 'database unavailable' };

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };

const FIELDS: FieldDef[] = [
  { name: 'name', label: 'Name', type: 'text', required: true },
  { name: 'kind', label: 'Type', type: 'select', half: true, options: [{ value: 'flight', label: 'Flight' }, { value: 'train', label: 'Train' }] },
  { name: 'category', label: 'Category', type: 'select', required: true, half: true, options: [{ value: 'food', label: 'Food' }, { value: 'lodging', label: 'Lodging' }] },
  { name: 'member_id', label: 'Family member', type: 'member', half: true },
  { name: 'cost_cents', label: 'Cost ($)', type: 'money', half: true },
  { name: 'departs_at', label: 'Departs', type: 'datetime', half: true },
  { name: 'notes', label: 'Notes', type: 'textarea' },
  { name: 'booked', label: 'Booked', type: 'checkbox', half: true },
];

type Row = { id: string } & Record<string, unknown>;
const renderRow = (row: Row, members: Map<string, { display_name: string }>) =>
  createElement('p', null, `${String(row.name)} · ${String(row.kind ?? '-')} · ${String(row.cost_cents ?? '-')} · ${members.get(String(row.member_id))?.display_name ?? 'nobody'} · ${row.booked ? 'booked' : 'open'}`);

let db: ReturnType<typeof createInMemorySupabase>;
let asked: string[];
let answer: boolean;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-26T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { [TABLE]: { kind: null, category: null, member_id: null, cost_cents: null, departs_at: null, notes: null, booked: false } } });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'America/New_York';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  asked = []; answer = true;
  vi.stubGlobal('confirm', (message: string) => { asked.push(message); return answer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const draw = (): ReactNode => render(h.hooks, createElement(TripCrudSection<Row>, {
  table: TABLE, vacationId: 'trip-1', title: TITLE, icon: Plane, fields: FIELDS, renderRow,
  emptyText: 'No transport yet', addLabel: 'Add transport',
}));

const dialog = (tree: ReactNode) => nodes(tree).find((n) => n.props.role === 'dialog');
/** A form field by its visible label: the Field's <label> and the control inside it. */
function field(tree: ReactNode, label: string, type: 'input' | 'select' | 'textarea'): Node {
  const host = nodes(form(tree)).find((n) => n.type === 'label' && text(n).startsWith(label) && nodes(n.props.children as ReactNode).some((c) => c.type === type));
  if (!host) throw new Error(`no ${type} labelled ${label}`);
  const control = nodes(host.props.children as ReactNode).find((c) => c.type === type) as Node;
  // The Field hands its own id to the control it labels.
  expect(control.props.id).toBe('field');
  return control;
}
const submitButton = (tree: ReactNode) => nodes(form(tree)).find((n) => n.type === 'button' && n.props.type === 'submit') as Node;

function seedTrain() {
  db.seed(TABLE, [{
    id: 'row-1', family_id: FAMILY, vacation_id: 'trip-1', name: 'Night train', kind: 'train', category: 'lodging',
    member_id: 'member-1', cost_cents: 1250, departs_at: '2026-11-07T19:30:00.000Z', notes: 'Cabin 4', booked: false,
  }]);
}

async function openAdd(): Promise<ReactNode> {
  await click(byName(draw(), /Add transport/));
  return draw();
}

describe('a trip section', () => {
  it('opens an empty Add form from its add button', async () => {
    const before = draw();
    expect(has(before, 'No transport yet')).toBe(true);
    const add = byName(before, /Add transport/);
    expect(dialog(before)).toBeUndefined();

    await click(add);

    const tree = draw();
    expect(dialog(tree)?.props['aria-label']).toBe(t('trips.addSection', { section: TITLE }));
    expect(field(tree, 'Name', 'input').props.value).toBe('');
    expect(text(submitButton(tree))).toBe('Add');
  });

  it('adds a row from every kind of field and lists it at once', async () => {
    let tree: ReactNode = await openAdd();
    const name = field(tree, 'Name', 'input');
    expect(name.props.type).toBe('text');
    change(name, 'Red-eye to Lisbon');
    tree = draw();
    const kind = field(tree, 'Type', 'select');
    expect(nodes(kind.props.children as ReactNode).filter((n) => n.type === 'option').map((o) => text(o))).toEqual(['—', 'Flight', 'Train']);
    change(kind, 'flight');
    tree = draw();
    change(field(tree, 'Category', 'select'), 'lodging');
    tree = draw();
    const member = field(tree, 'Family member', 'select');
    expect(nodes(member.props.children as ReactNode).filter((n) => n.type === 'option').map((o) => text(o))).toEqual([t('shared.select'), 'Ada', 'Ben']);
    change(member, 'member-2');
    tree = draw();
    const cost = field(tree, 'Cost ($)', 'input');
    expect(cost.props.type).toBe('number');
    expect(cost.props.step).toBe('0.01');
    change(cost, '412.35');
    tree = draw();
    const departs = field(tree, 'Departs', 'input');
    expect(departs.props.type).toBe('datetime-local');
    change(departs, '2026-11-07T14:30');
    tree = draw();
    change(field(tree, 'Notes', 'textarea'), 'Window seats');
    tree = draw();
    const booked = nodes(form(tree)).find((n) => n.type === 'input' && n.props.type === 'checkbox') as Node;
    const bookedLabel = nodes(form(tree)).find((n) => n.type === 'label' && nodes(n.props.children as ReactNode).includes(booked));
    expect(text(bookedLabel)).toBe('Booked');
    expect(booked.props.checked).toBe(false);
    (booked.props.onChange as (e: unknown) => void)({ target: { checked: true } });
    tree = draw();

    const button = submitButton(tree);
    expect(button.props.type).toBe('submit');
    await submit(form(tree));

    const saved = db.table(TABLE);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      family_id: FAMILY, vacation_id: 'trip-1', created_by: h.app.userId,
      name: 'Red-eye to Lisbon', kind: 'flight', category: 'lodging', member_id: 'member-2',
      cost_cents: 41235, notes: 'Window seats', booked: true,
    });
    // 2:30 PM on the family's (New York) clock, whatever the device's zone.
    expect(Date.parse(String(saved[0].departs_at))).toBe(Date.parse('2026-11-07T19:30:00Z'));
    expect(h.toasts.success).toEqual(['Added']);
    const after = draw();
    expect(dialog(after)).toBeUndefined();
    expect(has(after, 'Red-eye to Lisbon · flight · 41235 · Ben · booked')).toBe(true);
  });

  it('shows the Add button as pending and ignores a second submit while the first is saving', async () => {
    let tree: ReactNode = await openAdd();
    change(field(tree, 'Name', 'input'), 'Ferry');
    tree = draw();
    change(field(tree, 'Category', 'select'), 'food');
    tree = draw();
    expect(submitButton(tree).props.disabled).toBe(false);

    const first = (form(tree).props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
    const pending = draw();
    expect(submitButton(pending).props.disabled).toBe(true);
    expect(submitButton(pending).props['data-loading']).toBe(true);
    let prevented = false;
    await (form(pending).props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() { prevented = true; } });
    expect(prevented).toBe(true);
    await first;

    expect(db.table(TABLE).map((r) => r.name)).toEqual(['Ferry']);
  });

  it('shows a required pick-list as unpicked on a new form, so what it shows is what it holds', async () => {
    // A <select> whose value matches none of its options shows its FIRST
    // option. A required list with no blank option opened showing "Food" while
    // holding '', and the save then said "Category is required".
    const tree = await openAdd();
    const category = field(tree, 'Category', 'select');
    const options = nodes(category.props.children as ReactNode).filter((n) => n.type === 'option');
    expect(category.props.value).toBe('');
    const shown = options.find((o) => o.props.value === category.props.value);
    expect(shown && text(shown)).toBe(t('shared.select'));
    // It is a prompt, not a choice: it cannot be picked back once a category is.
    expect(shown?.props.disabled).toBe(true);
    expect(options.filter((o) => !o.props.disabled).map((o) => text(o))).toEqual(['Food', 'Lodging']);

    change(field(tree, 'Name', 'input'), 'Taxi');
    await submit(form(draw()));
    expect(h.toasts.error).toEqual([t('trips.fieldIsRequired', { field: 'Category' })]);
    expect(db.table(TABLE)).toHaveLength(0);
  });

  it('refuses to add a row whose required field is blank and keeps the form open', async () => {
    const tree = await openAdd();
    expect(field(tree, 'Name', 'input').props.value).toBe('');
    await submit(form(tree));

    expect(db.table(TABLE)).toHaveLength(0);
    expect(h.toasts.error).toEqual([t('trips.fieldIsRequired', { field: 'Name' })]);
    expect(dialog(draw())).toBeDefined();
  });

  it('keeps the form open and says why when the save fails', async () => {
    let tree: ReactNode = await openAdd();
    change(field(tree, 'Name', 'input'), 'Bus');
    tree = draw();
    change(field(tree, 'Category', 'select'), 'food');
    h.fault = (table, calls) => (table === TABLE && calls.includes('insert') ? fail : null);
    await submit(form(draw()));

    expect(db.table(TABLE)).toHaveLength(0);
    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    expect(dialog(draw())).toBeDefined();
    expect(h.toasts.success).toEqual([]);
  });

  it('closes the form without saving from its Cancel button', async () => {
    let tree: ReactNode = await openAdd();
    change(field(tree, 'Name', 'input'), 'Never saved');
    tree = draw();
    const cancel = byName(tree, t('shared.cancel'));
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialog(draw())).toBeUndefined();
    expect(db.table(TABLE)).toHaveLength(0);
  });

  it('closes the form without saving when the dialog itself is dismissed', async () => {
    let tree: ReactNode = await openAdd();
    change(field(tree, 'Name', 'input'), 'Never saved');
    tree = draw();
    const modal = dialog(tree) as Node;

    (modal.props.onClose as () => void)();

    expect(dialog(draw())).toBeUndefined();
    expect(db.table(TABLE)).toHaveLength(0);
  });

  it('opens a row in an Edit form filled with its values and saves the change to the list', async () => {
    seedTrain();
    const before = draw();
    expect(has(before, 'Night train · train · 1250 · Ada · open')).toBe(true);
    const edit = byName(before, t('a11y.edit'));

    await click(edit);

    let tree: ReactNode = draw();
    expect(dialog(tree)?.props['aria-label']).toBe(t('trips.editSection', { section: TITLE }));
    expect(field(tree, 'Name', 'input').props.value).toBe('Night train');
    expect(field(tree, 'Type', 'select').props.value).toBe('train');
    expect(field(tree, 'Category', 'select').props.value).toBe('lodging');
    expect(field(tree, 'Family member', 'select').props.value).toBe('member-1');
    expect(field(tree, 'Cost ($)', 'input').props.value).toBe('12.5');
    // The stored instant comes back on the family's clock.
    expect(field(tree, 'Departs', 'input').props.value).toBe('2026-11-07T14:30');
    expect(field(tree, 'Notes', 'textarea').props.value).toBe('Cabin 4');
    expect(text(submitButton(tree))).toBe('Save');

    change(field(tree, 'Name', 'input'), 'Sleeper to Vienna');
    tree = draw();
    change(field(tree, 'Cost ($)', 'input'), '99.99');
    await submit(form(draw()));

    expect(db.table(TABLE)).toHaveLength(1);
    expect(db.table(TABLE)[0]).toMatchObject({ id: 'row-1', name: 'Sleeper to Vienna', cost_cents: 9999, kind: 'train', notes: 'Cabin 4' });
    expect(h.toasts.success).toEqual(['Saved']);
    const after = draw();
    expect(dialog(after)).toBeUndefined();
    expect(has(after, 'Sleeper to Vienna · train · 9999 · Ada · open')).toBe(true);
    expect(has(after, 'Night train')).toBe(false);
  });

  it('deletes a row after asking, and takes it off the list', async () => {
    seedTrain();
    db.seed(TABLE, [{ id: 'row-2', family_id: FAMILY, vacation_id: 'trip-1', name: 'Airport taxi', kind: null, category: 'food' }]);
    const before = draw();
    const deletes = allByName(before, t('a11y.delete'));
    expect(deletes).toHaveLength(2);

    answer = false;
    await click(deletes[0]);
    expect(asked).toEqual([t('shared.deleteThisItem')]);
    expect(db.table(TABLE)).toHaveLength(2);

    answer = true;
    await click(allByName(draw(), t('a11y.delete'))[0]);

    expect(db.table(TABLE).map((r) => r.id)).toEqual(['row-2']);
    expect(h.toasts.success).toEqual([t('shared.deleted')]);
    const after = draw();
    expect(has(after, 'Night train')).toBe(false);
    expect(has(after, 'Airport taxi')).toBe(true);
  });

  it('keeps a row on the list and says why when its delete fails', async () => {
    seedTrain();
    h.fault = (table, calls) => (table === TABLE && calls.includes('delete') ? fail : null);

    await click(byName(draw(), t('a11y.delete')));

    expect(db.table(TABLE)).toHaveLength(1);
    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    expect(has(draw(), 'Night train')).toBe(true);
  });

  it('says the section could not be loaded and re-reads it from Try again', async () => {
    seedTrain();
    h.readErrors[TABLE] = 'network down';
    const before = draw();
    const alert = nodes(before).find((n) => n.props.role === 'alert') as Node;
    expect(text(alert)).toContain(t('shared.sectionLoadFailed'));
    expect(has(before, 'Night train')).toBe(false);

    await click(byName(alert, 'Try again'));

    expect(h.refreshes).toContain(TABLE);
    const after = draw();
    expect(nodes(after).some((n) => n.props.role === 'alert')).toBe(false);
    expect(has(after, 'Night train · train · 1250 · Ada · open')).toBe(true);
  });
});
