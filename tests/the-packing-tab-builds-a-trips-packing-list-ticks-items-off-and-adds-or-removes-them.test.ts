// components/vacations/trip-packing.tsx — TripPacking, a trip's Packing tab.
// It lists the trip's packing items by category with a packed count, builds a
// smart list from the trip (kind, nights, weather, activities), ticks items
// off, adds one item through a modal form, and removes an item. Every control
// is driven here the way a user would: click, tick, type, pick, submit; and
// the outcome is read back from the database, the screen and the toasts.
//
// The REAL TripPacking, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, app context, toast, the locale provider, confirm and
// the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// useConfirm answers h.confirmAnswer and records what it was asked.
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);
vi.mock('@/components/ui/confirm', async () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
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

const { TripPacking } = await import('@/components/vacations/trip-packing');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const TRIP = 'trip-1';
const fail = { code: 'XX000', message: 'database unavailable' };
let db: ReturnType<typeof createInMemorySupabase>;

const view = () => render(h.hooks, createElement(TripPacking, { vacationId: TRIP }));
const checkboxes = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'input' && n.props.type === 'checkbox');
const dialog = (tree: ReactNode) => nodes(tree).find((n) => n.props.role === 'dialog');
/** The control a <Field label> wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((n) => n.type === 'label' && Array.isArray(n.props.children) && n.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((n) => n.type === 'input' || n.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
/** The checkbox whose aria-labelledby names this item. */
function box(tree: ReactNode, name: string): Node {
  const label = nodes(tree).find((n) => n.type === 'span' && typeof n.props.id === 'string' && text(n).startsWith(name));
  if (!label) throw new Error(`no item ${name}`);
  const found = checkboxes(tree).find((n) => n.props['aria-labelledby'] === label.props.id);
  if (!found) throw new Error(`item ${name} has no checkbox labelled by it`);
  return found;
}
const itemRow = (tree: ReactNode, name: string) => nodes(tree).find((n) => n.type === 'li' && text(n).startsWith(name));

function seedList(items: Record<string, unknown>[]) {
  db.seed('vacation_packing_lists', [{ id: 'list-1', family_id: FAMILY, vacation_id: TRIP, name: 'Master list', is_master: true }]);
  db.seed('vacation_packing_items', items.map((it) => ({ family_id: FAMILY, vacation_id: TRIP, list_id: 'list-1', ...it })));
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({
    defaults: { vacation_packing_items: { packed: false, quantity: 1, ai_suggested: false, member_id: null } },
  });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  asked.splice(0);
  db.seed('vacations', [{
    id: TRIP, family_id: FAMILY, title: 'Lisbon week', kind: 'domestic', is_international: true,
    start_date: '2026-10-20', end_date: '2026-10-24',
  }]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the packing tab', () => {
  it('a failed read shows the error with a retry that reads every packing table again and then shows the list', async () => {
    seedList([{ id: 'item-1', name: 'Sunscreen', category: 'toiletries' }]);
    h.readErrors.vacation_packing_items = 'network down';

    const broken = view();
    const alert = nodes(broken).find((n) => n.props.role === 'alert');
    expect(alert && text(alert)).toContain(t('tripPacking.couldNotLoadThePacking'));
    expect(has(broken, 'Sunscreen')).toBe(false);

    await click(byName(broken, 'Try again'));

    expect(new Set(h.refreshes)).toEqual(new Set(['vacations', 'vacation_packing_lists', 'vacation_packing_items', 'vacation_weather_snapshots', 'vacation_activities']));
    const healed = view();
    expect(nodes(healed).some((n) => n.props.role === 'alert')).toBe(false);
    expect(has(healed, 'Sunscreen')).toBe(true);
  });

  it('Smart list writes the trip’s suggestions into one master list, skips what is already listed, and shows them', async () => {
    seedList([{ id: 'item-socks', name: 'Socks', category: 'clothes', quantity: 2 }]);
    db.table('vacation_packing_lists').splice(0); // no master list yet: Smart list makes it

    const tree = view();
    const smart = byName(tree, t('tripPacking.smartList'));
    expect(smart.type).toBe('button');
    expect(smart.props.disabled).toBe(false);

    // Pending while the writes run: the button shows its loading state.
    const running = (smart.props.onClick as () => Promise<void>)();
    expect(byName(view(), t('tripPacking.smartList')).props.disabled).toBe(true);
    await running;
    await settle();

    const masters = db.table('vacation_packing_lists').filter((row) => row.is_master && row.vacation_id === TRIP);
    expect(masters).toHaveLength(1);
    const items = db.table('vacation_packing_items');
    const added = items.filter((row) => row.ai_suggested);
    expect(added.length).toBeGreaterThan(5);
    expect(added.every((row) => row.list_id === masters[0].id && row.family_id === FAMILY && row.created_by === h.app.userId)).toBe(true);
    // Socks were already listed: not written again.
    expect(items.filter((row) => row.name === 'Socks')).toHaveLength(1);
    // Four nights abroad: underwear for nights + 2, and a passport.
    expect(added.find((row) => row.name === 'Underwear')).toMatchObject({ category: 'clothes', quantity: 6 });
    expect(added.some((row) => row.name === 'Passport')).toBe(true);
    expect(h.toasts.success).toEqual([t('trips.addedSuggestedItems', { count: added.length })]);

    const after = view();
    expect(byName(after, t('tripPacking.smartList')).props.disabled).toBe(false);
    expect(checkboxes(after)).toHaveLength(items.length);
    expect(has(after, 'Underwear ×6')).toBe(true);
    expect(has(after, `${t('tripPacking.packed')} 0 / ${items.length}`)).toBe(true);
  });

  it('Smart list reports a refused write and adds nothing to the screen', async () => {
    h.fault = (table, calls) => (table === 'vacation_packing_items' && calls[0] === 'insert' ? fail : null);

    await click(byName(view(), t('tripPacking.smartList')));

    expect(db.table('vacation_packing_items')).toEqual([]);
    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    expect(h.toasts.success).toEqual([]);
    const after = view();
    expect(has(after, t('tripPacking.nothingPackedYet'))).toBe(true);
    expect(byName(after, t('tripPacking.smartList')).props.disabled).toBe(false);
  });

  it('ticking an item’s box marks it packed, strikes it through and moves the packed count', async () => {
    seedList([
      { id: 'item-1', name: 'Sunscreen', category: 'toiletries' },
      { id: 'item-2', name: 'Swimsuit', category: 'beach' },
    ]);
    const before = view();
    expect(has(before, `${t('tripPacking.packed')} 0 / 2`)).toBe(true);
    const sunscreen = box(before, 'Sunscreen');
    expect(sunscreen.props.checked).toBe(false);

    change(sunscreen, true);
    await settle();

    expect(db.table('vacation_packing_items').find((row) => row.id === 'item-1')!.packed).toBe(true);
    expect(db.table('vacation_packing_items').find((row) => row.id === 'item-2')!.packed).toBe(false);
    const after = view();
    expect(box(after, 'Sunscreen').props.checked).toBe(true);
    expect(box(after, 'Swimsuit').props.checked).toBe(false);
    expect(has(after, `${t('tripPacking.packed')} 1 / 2`)).toBe(true);
    expect(has(after, '50%')).toBe(true);
    const label = nodes(after).find((n) => n.props.id === 'packing-item-item-1')!;
    expect(label.props.className).toContain('line-through');
  });

  it('a refused tick is reported and the box stays unticked', async () => {
    seedList([{ id: 'item-1', name: 'Sunscreen', category: 'toiletries' }]);
    h.fault = (table, calls) => (table === 'vacation_packing_items' && calls[0] === 'update' ? fail : null);

    change(box(view(), 'Sunscreen'), true);
    await settle();

    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    expect(db.table('vacation_packing_items')[0].packed).toBe(false);
    expect(box(view(), 'Sunscreen').props.checked).toBe(false);
  });

  it('an item’s delete button removes that item from the database and the screen', async () => {
    seedList([
      { id: 'item-1', name: 'Sunscreen', category: 'toiletries' },
      { id: 'item-2', name: 'Swimsuit', category: 'beach' },
    ]);
    const row = itemRow(view(), 'Sunscreen')!;
    const del = nodes(row.props.children as ReactNode).find((n) => n.type === 'button')!;
    expect(del.props['aria-label']).toBe(t('a11y.delete'));

    await click(del);

    expect(db.table('vacation_packing_items').map((r) => r.id)).toEqual(['item-2']);
    const after = view();
    expect(has(after, 'Sunscreen')).toBe(false);
    expect(has(after, 'Swimsuit')).toBe(true);
    expect(h.toasts.error).toEqual([]);
  });

  it('an item’s delete button asks first, naming the item, and declining keeps it', async () => {
    seedList([
      { id: 'item-1', name: 'Sunscreen', category: 'toiletries' },
      { id: 'item-2', name: 'Swimsuit', category: 'beach' },
    ]);
    h.confirmAnswer = false;
    const del = nodes(itemRow(view(), 'Sunscreen')!.props.children as ReactNode).find((n) => n.type === 'button')!;

    await click(del);

    expect(asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Sunscreen' }), body: t('confirm.cannotBeUndone') }]);
    expect(db.table('vacation_packing_items').map((r) => r.id)).toEqual(['item-1', 'item-2']);
    expect(has(view(), 'Sunscreen')).toBe(true);

    h.confirmAnswer = true;
    await click(nodes(itemRow(view(), 'Sunscreen')!.props.children as ReactNode).find((n) => n.type === 'button')!);
    expect(db.table('vacation_packing_items').map((r) => r.id)).toEqual(['item-2']);
    expect(has(view(), 'Sunscreen')).toBe(false);
  });

  it('an item’s delete button is shown on touch and on keyboard focus, not only on hover', () => {
    seedList([{ id: 'item-1', name: 'Sunscreen', category: 'toiletries' }]);
    const del = nodes(itemRow(view(), 'Sunscreen')!.props.children as ReactNode).find((n) => n.type === 'button')!;
    const classes = String(del.props.className).split(/\s+/);

    // display:none (`hidden`) cannot be focused and has no hover on a phone.
    expect(classes).not.toContain('hidden');
    expect(classes).toEqual(expect.arrayContaining(['opacity-100', 'sm:opacity-0', 'sm:group-hover:opacity-100', 'focus-visible:opacity-100', 'coarse:opacity-100']));
  });

  it('a delete that removes no row says the change was not saved and keeps the item listed', async () => {
    seedList([{ id: 'item-1', name: 'Sunscreen', category: 'toiletries' }]);
    const tree = view();
    db.table('vacation_packing_items').splice(0); // gone (or refused) in the database; still on screen

    const del = nodes(itemRow(tree, 'Sunscreen')!.props.children as ReactNode).find((n) => n.type === 'button')!;
    await click(del);

    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(has(view(), 'Sunscreen')).toBe(true);
  });

  it('Add opens the add-item dialog with a blank item, quantity 1 and category Other', async () => {
    const closed = view();
    expect(dialog(closed)).toBeUndefined();
    const open = byName(closed, 'Add');
    expect(open.props.type).toBe('button');

    await click(open);

    const tree = view();
    expect(dialog(tree)!.props['aria-label']).toBe(t('tripPacking.addPackingItem'));
    expect(field(tree, t('tripPacking.item')).props.value).toBe('');
    expect(field(tree, t('tripPacking.category')).props.value).toBe('other');
    expect(field(tree, t('tripPacking.quantity')).props.value).toBe('1');
  });

  it('the dialog’s own close dismisses it without writing', async () => {
    await click(byName(view(), 'Add'));
    change(field(view(), t('tripPacking.item')), 'Hat');

    (dialog(view())!.props.onClose as () => void)();

    expect(dialog(view())).toBeUndefined();
    expect(db.table('vacation_packing_items')).toEqual([]);
    // Reopening starts blank again.
    await click(byName(view(), 'Add'));
    expect(field(view(), t('tripPacking.item')).props.value).toBe('');
  });

  it('Cancel closes the add dialog without writing', async () => {
    await click(byName(view(), 'Add'));
    change(field(view(), t('tripPacking.item')), 'Hat');
    const cancel = byName(form(view()), t('tripPacking.cancel'));
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialog(view())).toBeUndefined();
    expect(db.table('vacation_packing_items')).toEqual([]);
    expect(h.toasts.success).toEqual([]);
  });

  it('the Item field takes the item’s name, which is saved trimmed and shown in the list', async () => {
    await click(byName(view(), 'Add'));
    const name = field(view(), t('tripPacking.item'));
    expect(name.type).toBe('input');
    expect(name.props.required).toBe(true);

    change(name, '  Rain jacket  ');
    expect(field(view(), t('tripPacking.item')).props.value).toBe('  Rain jacket  ');
    await submit(form(view()));

    expect(db.table('vacation_packing_items')).toHaveLength(1);
    expect(db.table('vacation_packing_items')[0]).toMatchObject({ name: 'Rain jacket', category: 'other', quantity: 1 });
    expect(has(view(), 'Rain jacket')).toBe(true);
  });

  it('the Category select files the item under the picked category', async () => {
    await click(byName(view(), 'Add'));
    change(field(view(), t('tripPacking.item')), 'Kindle');
    const category = field(view(), t('tripPacking.category'));
    expect(category.type).toBe('select');
    expect(nodes(category.props.children as ReactNode).filter((n) => n.type === 'option').map((n) => n.props.value)).toContain('electronics');

    change(category, 'electronics');
    expect(field(view(), t('tripPacking.category')).props.value).toBe('electronics');
    await submit(form(view()));

    expect(db.table('vacation_packing_items')[0]).toMatchObject({ name: 'Kindle', category: 'electronics' });
    const card = nodes(view()).find((n) => n.type === 'div' && nodes(n.props.children as ReactNode).some((p) => p.type === 'p' && text(p).includes('Electronics')));
    expect(card && text(card)).toContain('Kindle');
  });

  it('the Quantity field saves the count typed and the list shows it', async () => {
    await click(byName(view(), 'Add'));
    change(field(view(), t('tripPacking.item')), 'Swim nappies');
    const quantity = field(view(), t('tripPacking.quantity'));
    expect(quantity.props.type).toBe('number');
    expect(quantity.props.min).toBe('1');

    change(quantity, '7');
    expect(field(view(), t('tripPacking.quantity')).props.value).toBe('7');
    await submit(form(view()));

    expect(db.table('vacation_packing_items')[0]).toMatchObject({ name: 'Swim nappies', quantity: 7 });
    expect(has(view(), 'Swim nappies ×7')).toBe(true);
  });

  it('the dialog’s Add button submits the form, is pending while saving, then closes the dialog and confirms', async () => {
    await click(byName(view(), 'Add'));
    change(field(view(), t('tripPacking.item')), 'Beach towel');
    change(field(view(), t('tripPacking.category')), 'beach');
    change(field(view(), t('tripPacking.quantity')), '4');
    const submitButton = nodes(form(view())).find((n) => n.type === 'button' && text(n).trim() === 'Add')!;
    expect(submitButton.props.type).toBe('submit');
    expect(submitButton.props.disabled).toBe(false);

    const formNode = form(view());
    const saving = (formNode.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: {} });
    const mid = nodes(form(view())).find((n) => n.type === 'button' && n.props.type === 'submit')!;
    expect(mid.props.disabled).toBe(true);
    await saving;
    await settle();

    expect(db.table('vacation_packing_lists').filter((row) => row.is_master)).toHaveLength(1);
    expect(db.table('vacation_packing_items')).toHaveLength(1);
    expect(db.table('vacation_packing_items')[0]).toMatchObject({
      family_id: FAMILY, vacation_id: TRIP, name: 'Beach towel', category: 'beach', quantity: 4, created_by: h.app.userId,
    });
    expect(h.toasts.success).toEqual([t('tripPacking.added')]);
    const after = view();
    expect(dialog(after)).toBeUndefined();
    expect(has(after, 'Beach towel ×4')).toBe(true);
  });

  it('a refused add is reported and the dialog stays open with what was typed', async () => {
    seedList([]);
    h.fault = (table, calls) => (table === 'vacation_packing_items' && calls[0] === 'insert' ? fail : null);
    await click(byName(view(), 'Add'));
    change(field(view(), t('tripPacking.item')), 'Beach towel');

    await submit(form(view()));

    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    expect(db.table('vacation_packing_items')).toEqual([]);
    const after = view();
    expect(dialog(after)).toBeDefined();
    expect(field(after, t('tripPacking.item')).props.value).toBe('Beach towel');
    expect(nodes(form(after)).find((n) => n.props.type === 'submit')!.props.disabled).toBe(false);
  });
});
