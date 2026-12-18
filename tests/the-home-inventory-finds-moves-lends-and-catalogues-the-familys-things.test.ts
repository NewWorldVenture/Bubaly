// components/modules/inventory-module.tsx — the Home Inventory page. A family
// catalogues its things room by room, asks "where is the…?", confirms an item
// is still where the card says, logs a move, lends something out and gets it
// back, and keeps the room/container tree in order.
//
// Every control on the page and in its four forms (item, room/container, move,
// lend) is driven here the way a person would use it, and the outcome is read
// from what a person or the database would see: the row written (with its
// family, author and the exact fields), the toast, the dialog opening or
// closing, the list narrowing. Failures are driven too: a refused write, a write
// that matched no row, a missing name.
//
// The REAL InventoryModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Mocked: the realtime hook, the Supabase client
// (both at the harness's in-memory database), app context, toast, confirm,
// locale (the real en-US catalogue) and the plain UI primitives. The retry
// control is the REAL ErrorState.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { pluralize, translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { CONFIRM_REASON, statusMeta } from '@/lib/inventory/finder';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS, MEMBER } from './helpers/household-fixtures';
import { allByName, byName, change, click, expand, form, has, nodes, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
/** Every question the page asked through useConfirm, answered with h.confirmAnswer. */
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => {
  const ask = async (options: { title: string; body?: string }) => { asked.push(options); return h.confirmAnswer; };
  return { useConfirm: () => ask };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The real ErrorState, so its Try again button is the page's retry.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await import('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/media/family-media-img', async () => (await import('./helpers/module-harness')).ui);

const { InventoryModule } = await import('@/components/modules/inventory-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const plural = (key: string, count: number) => pluralize(SOURCE_MESSAGES, 'en-US', key, count);
let db: ReturnType<typeof createInMemorySupabase>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.storage = { objects: new Map(), refused: new Set() };
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  asked.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/**
 * Render the page as React commits it: a component that left the tree forgets
 * its state, so a form opened again starts as a fresh mount.
 */
function screen(): ReactNode {
  const s = h.hooks;
  for (let pass = 0; pass < 40; pass++) {
    s.pending = [];
    const visited = new Set<string>();
    const byPath = s.byPath;
    const record = byPath.set.bind(byPath);
    byPath.set = (key: string, value: unknown[]) => { visited.add(key); return record(key, value); };
    let tree: ReactNode;
    try {
      tree = expand(createElement(InventoryModule), s);
    } finally {
      delete (byPath as { set?: unknown }).set;
    }
    for (const key of [...byPath.keys()]) if (!visited.has(key)) byPath.delete(key);
    const effects = s.pending;
    s.pending = [];
    if (!effects.length) return tree;
    for (const run of effects) run();
  }
  throw new Error('effects did not settle after 40 renders');
}

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialog = (tree: ReactNode) => {
  const open = dialogs(tree);
  expect(open).toHaveLength(1);
  return open[0];
};
/** A named field of the open form. */
const field = (tree: ReactNode, name: string): Node => {
  const found = nodes(form(tree)).find((node) => node.props.name === name);
  if (!found) throw new Error(`no field named ${name}`);
  return found;
};
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const select = (tree: ReactNode, label: string) => nodes(tree).find((node) => node.type === 'select' && node.props['aria-label'] === label) as Node;
const searchBox = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'input' && node.props['aria-label'] === t('inventory.searchTheInventory')) as Node;
/** A room or container in the side list: the unlabelled button that shows its name. */
const place = (tree: ReactNode, name: string) => {
  const found = nodes(tree).filter((node) => node.type === 'button' && node.props['aria-label'] === undefined && text(node).includes(name) && !!node.props.onClick);
  expect(found).toHaveLength(1);
  return found[0];
};
/** The items the list shows, by the Remove button each card carries. */
const listed = (tree: ReactNode) => nodes(tree)
  .map((node) => node.props['aria-label'])
  .filter((label): label is string => typeof label === 'string' && label.startsWith('Remove '))
  .map((label) => label.slice('Remove '.length))
  .sort();
const submitButton = (tree: ReactNode) => nodes(form(tree)).find((node) => node.type === 'button' && node.props.type === 'submit') as Node;
const row = (table: string, id: string) => db.table(table).find((r) => r.id === id);
const writes = (table: string, method: string) => h.calls.filter((call) => call.table === table && call.calls.includes(method));
const bucket = () => [...(h.storage.objects.get('family-media') ?? [])].sort();
const refuse = (table: string, method: string) => {
  h.fault = (name, calls) => (name === table && calls.includes(method) ? { message: 'new row violates row-level security policy', code: '42501' } : null);
};
const REFUSED = describeDbError({ message: 'new row violates row-level security policy', code: '42501' });

function seedHome() {
  db.seed('home_locations', [
    { id: 'loc-1', name: 'Garage', kind: 'garage' },
    { id: 'loc-2', name: 'Hall closet', kind: 'closet' },
    { id: 'loc-3', name: 'Blue tote', kind: 'box', parent_id: 'loc-1' },
  ]);
  db.seed('inventory_items', [
    { id: 'item-1', name: 'Ski helmet', category: 'sports', location_id: 'loc-1', brand: 'Giro', tags: ['winter'], updated_at: '2026-10-01T00:00:00+00:00' },
    { id: 'item-2', name: 'Cordless drill', category: 'tools', location_id: 'loc-3', updated_at: '2026-10-02T00:00:00+00:00' },
    { id: 'item-3', name: 'Passport', category: 'documents', location_id: null, updated_at: '2026-10-03T00:00:00+00:00' },
    { id: 'item-4', name: 'Old TV', category: 'electronics', location_id: 'loc-2', status: 'disposed', updated_at: '2026-10-04T00:00:00+00:00' },
  ]);
}

describe('the home inventory page', () => {
  it('CONTROL-0A12BE13FB72 a failed load says so and Try again re-reads all three lists', async () => {
    seedHome();
    h.readErrors.inventory_items = 'network down';
    const failed = screen();
    expect(has(failed, t('inventoryModule.couldNotLoadTheHome'))).toBe(true);
    expect(has(failed, t('inventory.homeInventory'))).toBe(false);

    await click(byName(failed, t('states.tryAgain'), 'button'));

    expect([...h.refreshes].sort()).toEqual(['home_locations', 'inventory_items', 'inventory_moves']);
    const loaded = screen();
    expect(has(loaded, t('inventoryModule.couldNotLoadTheHome'))).toBe(false);
    expect(listed(loaded)).toEqual(['Cordless drill', 'Passport', 'Ski helmet']);
  });

  describe('finding things', () => {
    it('CONTROL-CCA4E7145D78 CONTROL-A1EE8459C5D6 typing in the labelled search box lists where each match is, and says when nothing matches', () => {
      seedHome();
      const tree = screen();
      const box = searchBox(tree);
      // The search box is named and sits inside its label, so the whole row focuses it.
      const label = nodes(tree).find((node) => node.type === 'label' && nodes(node.props.children as ReactNode).includes(box));
      expect(label).toBeDefined();
      expect(box.props.placeholder).toBe(t('inventory.whereIsThePassportSkiHelmet'));

      change(box, 'drill');
      const found = screen();
      expect(searchBox(found).props.value).toBe('drill');
      expect(has(found, 'Cordless drill')).toBe(true);
      expect(has(found, 'Garage › Blue tote')).toBe(true);
      expect(allByName(found, t('inventory.confirmItsHere'))).toHaveLength(1);

      change(searchBox(found), 'zeppelin');
      const none = screen();
      expect(has(none, `${t('inventory.nothingMatches')}zeppelin${t('inventory.tryABrandTagSerialOr')}`)).toBe(true);
      expect(allByName(none, t('inventory.confirmItsHere'))).toHaveLength(0);
    });

    it('CONTROL-4B412EB9F6F2 Clear empties the search and hides the matches', async () => {
      seedHome();
      expect(allByName(screen(), t('inventory.clear'))).toHaveLength(0);
      change(searchBox(screen()), 'helmet');
      const searching = screen();
      expect(allByName(searching, t('inventory.confirmItsHere'))).toHaveLength(1);

      await click(byName(searching, t('inventory.clear'), 'button'));

      const cleared = screen();
      expect(searchBox(cleared).props.value).toBe('');
      expect(allByName(cleared, t('inventory.clear'))).toHaveLength(0);
      expect(allByName(cleared, t('inventory.confirmItsHere'))).toHaveLength(0);
    });

    it('CONTROL-85EE1AE6F165 Confirm it\'s here on a search match records a confirmation where the item already is', async () => {
      seedHome();
      change(searchBox(screen()), 'helmet');

      await click(byName(screen(), t('inventory.confirmItsHere'), 'button'));

      expect(db.table('inventory_moves')).toHaveLength(1);
      expect(db.table('inventory_moves')[0]).toMatchObject({
        family_id: FAMILY, item_id: 'item-1', from_location_id: 'loc-1', to_location_id: 'loc-1',
        moved_by: MEMBER, reason: CONFIRM_REASON, created_by: 'user-1',
      });
      expect(row('inventory_items', 'item-1')).toMatchObject({ location_id: 'loc-1' });
      expect(h.toasts.success).toEqual([t('inventoryModule.confirmedHere', { name: 'Ski helmet' })]);
    });

    it('CONTROL-A92C76D5B0DA Moved on a search match opens the move form for that item', async () => {
      seedHome();
      change(searchBox(screen()), 'helmet');

      await click(byName(screen(), t('inventory.moved'), 'button'));

      const tree = screen();
      expect(dialog(tree).props['aria-label']).toBe(t('inventory.movedTitle', { name: 'Ski helmet' }));
      expect(field(tree, 'to_location_id').props.defaultValue).toBe('loc-1');
    });
  });

  describe('the room list', () => {
    it('CONTROL-0C19600EAE87 CONTROL-D967703ED2A7 CONTROL-03CE989DDCCC CONTROL-2080C4EA1977 a room, a container, No location and All items each filter the list', async () => {
      seedHome();
      expect(listed(screen())).toEqual(['Cordless drill', 'Passport', 'Ski helmet']);

      await click(place(screen(), 'Garage'));
      expect(listed(screen())).toEqual(['Ski helmet']);

      await click(place(screen(), 'Blue tote'));
      expect(listed(screen())).toEqual(['Cordless drill']);

      await click(place(screen(), t('inventory.noLocation')));
      expect(listed(screen())).toEqual(['Passport']);

      await click(byName(screen(), t('inventory.allItems'), 'button'));
      const all = screen();
      expect(listed(all)).toEqual(['Cordless drill', 'Passport', 'Ski helmet']);
      expect(has(all, plural('inventory.itemCount', 3))).toBe(true);
    });

    it('CONTROL-E81704CB4087 CONTROL-BC77CC610ECE CONTROL-3D393B466725 CONTROL-B1D77A5FFDB6 CONTROL-51199FB1CE76 CONTROL-C1827D2979E2 CONTROL-476A762B7B31 CONTROL-5F2C01C237D5 Add room opens the room form and adds a top-level room for the family', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addRoom'), 'button'));

      const tree = screen();
      expect(dialog(tree).props['aria-label']).toBe(t('inventory.addRoomOrArea'));
      expect(field(tree, 'name').props.placeholder).toBe(t('uiText.garage'));
      expect(field(tree, 'kind').props.defaultValue).toBe('room');
      expect(field(tree, 'parent_id').props.defaultValue).toBe('');
      // Only top-level places are offered as a parent.
      expect(optionValues(field(tree, 'parent_id'))).toEqual(['', 'loc-1', 'loc-2']);

      await submit(form(tree), { name: '  Attic  ', kind: 'attic', notes: ' Ladder in the hall ' });

      const added = db.table('home_locations').find((r) => r.name === 'Attic');
      expect(added).toMatchObject({ family_id: FAMILY, created_by: 'user-1', kind: 'attic', parent_id: null, notes: 'Ladder in the hall' });
      expect(h.toasts.success).toEqual([t('inventory.roomAdded')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-E7CA99FF4BB1 the room form refuses a blank name and shows a refused save, staying open', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addRoom'), 'button'));

      await submit(form(screen()), { name: '   ' });
      expect(h.toasts.error).toEqual([t('inventoryModule.nameIsRequired')]);
      expect(writes('home_locations', 'insert')).toHaveLength(0);

      refuse('home_locations', 'insert');
      await submit(form(screen()), { name: 'Attic' });
      expect(h.toasts.error).toEqual([t('inventoryModule.nameIsRequired'), REFUSED]);
      expect(db.table('home_locations')).toHaveLength(3);
      const still = screen();
      expect(dialogs(still)).toHaveLength(1);
      expect(submitButton(still).props.disabled).toBe(false);
    });

    it('CONTROL-49AA5680728D Cancel closes the room form without writing', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addRoom'), 'button'));
      expect(dialogs(screen())).toHaveLength(1);

      await click(byName(form(screen()), t('inventory.cancel'), 'button'));

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('home_locations', 'insert')).toHaveLength(0);
    });

    it('CONTROL-CC3EADD49A8D the add-a-container button on a room adds a box inside that room', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addContainerIn', { name: 'Garage' }), 'button'));

      const tree = screen();
      expect(dialog(tree).props['aria-label']).toBe(t('inventory.addContainerIn', { name: 'Garage' }));
      expect(field(tree, 'parent_id').props.defaultValue).toBe('loc-1');
      expect(field(tree, 'kind').props.defaultValue).toBe('box');
      expect(field(tree, 'name').props.placeholder).toBe(t('uiText.shelfBBlueTote'));

      await submit(form(tree), { name: 'Shelf B' });

      expect(db.table('home_locations').find((r) => r.name === 'Shelf B')).toMatchObject({ family_id: FAMILY, parent_id: 'loc-1', kind: 'box' });
      expect(h.toasts.success).toEqual([t('inventory.addedTo', { name: 'Garage' })]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-1CC0EBEEB727 Edit on a room opens it filled in and saves the change to that row', async () => {
      seedHome();
      await click(byName(screen(), t('itemAction.edit', { name: 'Hall closet' }), 'button'));

      const tree = screen();
      expect(dialog(tree).props['aria-label']).toBe(t('inventory.editLocation', { name: 'Hall closet' }));
      expect(field(tree, 'name').props.defaultValue).toBe('Hall closet');
      expect(field(tree, 'kind').props.defaultValue).toBe('closet');
      // A place cannot be put inside itself.
      expect(optionValues(field(tree, 'parent_id'))).toEqual(['', 'loc-1']);

      await submit(form(tree), { name: 'Coat closet' });

      expect(row('home_locations', 'loc-2')).toMatchObject({ name: 'Coat closet', kind: 'closet', parent_id: null });
      expect(db.table('home_locations')).toHaveLength(3);
      expect(h.toasts.success).toEqual([t('inventory.locationUpdated')]);
    });

    it('CONTROL-1D36748675C7 Delete on a room asks first, warning its items lose their place, then removes it from the list', async () => {
      seedHome();
      h.confirmAnswer = false;
      await click(byName(screen(), t('itemAction.delete', { name: 'Garage' }), 'button'));
      expect(asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Garage' }), body: t('inventory.itemsLoseLocation') }]);
      expect(row('home_locations', 'loc-1')).toBeDefined();
      expect(writes('home_locations', 'delete')).toHaveLength(0);

      h.confirmAnswer = true;
      await click(byName(screen(), t('itemAction.delete', { name: 'Garage' }), 'button'));

      expect(row('home_locations', 'loc-1')).toBeUndefined();
      expect(h.toasts.success).toEqual([t('inventoryModule.locationDeleted')]);
      expect(allByName(screen(), t('itemAction.delete', { name: 'Garage' }))).toHaveLength(0);
    });

    it('CONTROL-B20DEF5BE9C4 Delete on a container inside a room removes that container only', async () => {
      seedHome();
      db.replace('inventory_items', []);
      await click(byName(screen(), t('itemAction.delete', { name: 'Blue tote' }), 'button'));

      expect(asked).toEqual([{ title: t('confirm.deleteNamed', { name: 'Blue tote' }), body: t('confirm.cannotBeUndone') }]);
      expect(db.table('home_locations').map((r) => r.id).sort()).toEqual(['loc-1', 'loc-2']);
      expect(allByName(screen(), t('itemAction.delete', { name: 'Blue tote' }))).toHaveLength(0);
    });

    it('a location delete that matched no row says it was not saved', async () => {
      seedHome();
      const tree = screen();
      db.replace('home_locations', db.table('home_locations').filter((r) => r.id !== 'loc-2'));
      await click(byName(tree, t('itemAction.delete', { name: 'Hall closet' }), 'button'));
      expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([]);
    });
  });

  describe('the item list', () => {
    it('CONTROL-AB5A04639892 the category filter narrows the list to one category', () => {
      seedHome();
      const tree = screen();
      const category = select(tree, t('inventory.category'));
      expect(optionValues(category)[0]).toBe('all');

      change(category, 'tools');

      const narrowed = screen();
      expect(select(narrowed, t('inventory.category')).props.value).toBe('tools');
      expect(listed(narrowed)).toEqual(['Cordless drill']);
      expect(has(narrowed, plural('inventory.itemCount', 1))).toBe(true);
    });

    it('CONTROL-AECD1F83F06A the status filter shows what is owned by default and one status when picked', () => {
      seedHome();
      const tree = screen();
      expect(listed(tree)).not.toContain('Old TV');

      change(select(tree, t('inventory.status')), 'disposed');

      const disposed = screen();
      expect(select(disposed, t('inventory.status')).props.value).toBe('disposed');
      expect(listed(disposed)).toEqual(['Old TV']);
      change(select(disposed, t('inventory.status')), 'lost');
      expect(has(screen(), t('inventory.noItemsMatchTheseFilters'))).toBe(true);
    });

    it('CONTROL-0F97DF2EDD0A an empty inventory offers Add the first item, which opens the item form', async () => {
      const tree = screen();
      expect(has(tree, t('inventory.nothingCataloguedYet'))).toBe(true);
      expect(dialogs(tree)).toHaveLength(0);

      await click(byName(tree, t('inventory.addTheFirstItem'), 'button'));

      const open = screen();
      expect(dialogs(open)).toHaveLength(1);
      expect(field(open, 'name').props.defaultValue).toBe('');
    });

    it('CONTROL-73EBB8ADE16E the per-item Confirm it\'s here button records a confirmation, and a refused one says so', async () => {
      seedHome();
      const label = `${t('inventory.confirmItsHere')}: Cordless drill`;
      await click(byName(screen(), label, 'button'));
      expect(db.table('inventory_moves')).toHaveLength(1);
      expect(db.table('inventory_moves')[0]).toMatchObject({
        family_id: FAMILY, item_id: 'item-2', from_location_id: 'loc-3', to_location_id: 'loc-3', reason: CONFIRM_REASON, moved_by: MEMBER,
      });
      expect(h.toasts.success).toEqual([t('inventoryModule.confirmedHere', { name: 'Cordless drill' })]);

      refuse('inventory_moves', 'insert');
      await click(byName(screen(), label, 'button'));
      expect(db.table('inventory_moves')).toHaveLength(1);
      expect(h.toasts.error).toEqual([REFUSED]);
    });

    it('CONTROL-2AE935FF7B16 Returned on a lent item puts it back in place and clears the loan', async () => {
      seedHome();
      db.seed('inventory_items', [{ id: 'item-5', name: 'Tent', location_id: 'loc-1', status: 'lent', lent_to: 'The Nguyens', lent_on: '2026-09-20' }]);
      const tree = screen();
      // A lent item offers Returned instead of Lend.
      expect(allByName(tree, t('itemAction.lend', { name: 'Tent' }))).toHaveLength(0);

      await click(byName(tree, t('itemAction.returned', { name: 'Tent' }), 'button'));

      expect(row('inventory_items', 'item-5')).toMatchObject({ status: 'in_place', lent_to: null, lent_on: null });
      expect(h.toasts.success).toEqual([`Tent: ${statusMeta('in_place').label}`]);
    });

    it('CONTROL-3504A74A2C20 Remove on an item asks first, then deletes it, its moves and its photo', async () => {
      seedHome();
      const photo = `${FAMILY}/inventory/helmet.jpg`;
      db.replace('inventory_items', db.table('inventory_items').map((r) => (r.id === 'item-1' ? { ...r, photo_path: photo } : r)));
      h.storage.objects.set('family-media', new Set([photo]));
      db.seed('inventory_moves', [{ id: 'move-1', item_id: 'item-1', from_location_id: 'loc-2', to_location_id: 'loc-1', moved_at: '2026-10-09T12:00:00+00:00' }]);

      h.confirmAnswer = false;
      await click(byName(screen(), t('itemAction.remove', { name: 'Ski helmet' }), 'button'));
      expect(asked).toEqual([{ title: t('confirm.removeNamed', { name: 'Ski helmet' }), body: t('confirm.cannotBeUndone') }]);
      expect(row('inventory_items', 'item-1')).toBeDefined();
      expect(writes('inventory_items', 'delete')).toHaveLength(0);

      h.confirmAnswer = true;
      await click(byName(screen(), t('itemAction.remove', { name: 'Ski helmet' }), 'button'));

      expect(row('inventory_items', 'item-1')).toBeUndefined();
      expect(bucket()).toEqual([]);
      expect(h.toasts.success).toEqual([t('inventoryModule.itemRemoved')]);
      const after = screen();
      expect(listed(after)).toEqual(['Cordless drill', 'Passport']);
      expect(has(after, t('inventory.recentMoves'))).toBe(false);
    });
  });

  describe('the item form', () => {
    it('CONTROL-A98C9EB844BF CONTROL-53483890BEFC CONTROL-6CD4B9B35800 CONTROL-1DCB1A28AB74 CONTROL-08CFF266A493 CONTROL-2FC265FBFD7B CONTROL-535321F2C387 CONTROL-20228AFFEA7C CONTROL-33CFB92F8B10 CONTROL-7DA97630DEBE CONTROL-325272243C60 CONTROL-AEB065AC3DCE CONTROL-58D11730ACF9 CONTROL-C954AD5689E4 CONTROL-B171035CEE4D CONTROL-B34A318C8A8A CONTROL-E06F9FD57586 CONTROL-E008C58CA3BC Add item opens a blank form and saves every field to a new row for the family', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addItem'), 'button'));

      const tree = screen();
      expect(dialogs(tree)).toHaveLength(1);
      expect(field(tree, 'name').props.defaultValue).toBe('');
      expect(field(tree, 'category').props.defaultValue).toBe('other');
      expect(field(tree, 'location_id').props.defaultValue).toBe('');
      expect(optionValues(field(tree, 'location_id'))).toEqual(['', 'loc-1', 'loc-3', 'loc-2']);
      expect(optionValues(field(tree, 'owner_member_id'))).toEqual(['', MEMBER]);
      expect(field(tree, 'quantity').props.defaultValue).toBe(1);
      expect(field(tree, 'value').props.defaultValue).toBe('');

      await submit(form(tree), {
        name: '  Snowboard ', category: 'sports', location_id: 'loc-3', owner_member_id: MEMBER, quantity: '2', value: '149.99',
        purchased_on: '2025-12-01', brand: ' Burton ', model: 'Custom', serial_number: 'SN-42', warranty_until: '2027-12-01',
        tags: 'Winter, Insured , ,', notes: '  Wax in the drawer ',
      });

      const added = db.table('inventory_items').find((r) => r.name === 'Snowboard');
      expect(added).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', category: 'sports', location_id: 'loc-3', owner_member_id: MEMBER, quantity: 2,
        value_cents: 14999, purchased_on: '2025-12-01', brand: 'Burton', model: 'Custom', serial_number: 'SN-42',
        warranty_until: '2027-12-01', tags: ['winter', 'insured'], photo_path: null, notes: 'Wax in the drawer',
      });
      expect(h.toasts.success).toHaveLength(1);
      expect(h.toasts.error).toEqual([]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('the item form opened while a room is picked starts in that room', async () => {
      seedHome();
      await click(place(screen(), 'Hall closet'));
      await click(byName(screen(), t('inventory.addItem'), 'button'));
      expect(field(screen(), 'location_id').props.defaultValue).toBe('loc-2');
    });

    it('the item form refuses a blank name, and a refused save keeps the form open with the error', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addItem'), 'button'));

      await submit(form(screen()), { name: '  ' });
      expect(h.toasts.error).toEqual([t('inventoryModule.nameIsRequired')]);
      expect(writes('inventory_items', 'insert')).toHaveLength(0);

      refuse('inventory_items', 'insert');
      await submit(form(screen()), { name: 'Snowboard' });
      expect(h.toasts.error).toEqual([t('inventoryModule.nameIsRequired'), REFUSED]);
      expect(db.table('inventory_items')).toHaveLength(4);
      const still = screen();
      expect(dialogs(still)).toHaveLength(1);
      expect(submitButton(still).props.disabled).toBe(false);
    });

    it('the item form save button is busy while the save is in flight', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addItem'), 'button'));
      expect(submitButton(screen()).props.disabled).toBe(false);

      const saving = submit(form(screen()), { name: 'Snowboard' });
      expect(submitButton(screen()).props['data-loading']).toBe(true);
      await saving;
      expect(db.table('inventory_items').some((r) => r.name === 'Snowboard')).toBe(true);
    });

    it('CONTROL-5366E042AF22 Edit on an item opens it filled in and updates that row, and a row that is gone says it was not saved', async () => {
      seedHome();
      db.replace('inventory_items', db.table('inventory_items').map((r) => (r.id === 'item-1'
        ? { ...r, value_cents: 1250, quantity: 1, tags: ['winter', 'kids'], notes: 'Top shelf', owner_member_id: MEMBER }
        : r)));
      await click(byName(screen(), t('itemAction.edit', { name: 'Ski helmet' }), 'button'));

      const tree = screen();
      expect(field(tree, 'name').props.defaultValue).toBe('Ski helmet');
      expect(field(tree, 'category').props.defaultValue).toBe('sports');
      expect(field(tree, 'location_id').props.defaultValue).toBe('loc-1');
      expect(field(tree, 'owner_member_id').props.defaultValue).toBe(MEMBER);
      expect(field(tree, 'value').props.defaultValue).toBe('12.50');
      expect(field(tree, 'brand').props.defaultValue).toBe('Giro');
      expect(field(tree, 'tags').props.defaultValue).toBe('winter, kids');
      expect(field(tree, 'notes').props.defaultValue).toBe('Top shelf');

      await submit(form(tree), { name: 'Kids ski helmet', value: '20' });

      expect(row('inventory_items', 'item-1')).toMatchObject({ name: 'Kids ski helmet', value_cents: 2000, brand: 'Giro', tags: ['winter', 'kids'], location_id: 'loc-1' });
      expect(db.table('inventory_items')).toHaveLength(4);
      expect(h.toasts.success).toHaveLength(1);
      expect(dialogs(screen())).toHaveLength(0);

      await click(byName(screen(), t('itemAction.edit', { name: 'Passport' }), 'button'));
      db.replace('inventory_items', db.table('inventory_items').filter((r) => r.id !== 'item-3'));
      await submit(form(screen()), { name: 'Passport (Ada)' });
      expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('CONTROL-43CF0632D448 CONTROL-64C413515F4E choosing a photo uploads it, keeps Save busy meanwhile, and the saved row points at it', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addItem'), 'button'));
      const tree = screen();
      const photoLabel = nodes(form(tree)).find((node) => node.type === 'label' && nodes(node.props.children as ReactNode).some((n) => n.props.type === 'file')) as Node;
      const input = nodes(photoLabel.props.children as ReactNode).find((node) => node.props.type === 'file') as Node;
      expect(input.props.accept).toBe('image/*');
      const before = text(photoLabel);
      expect(allByName(form(tree), t('inventory.remove'))).toHaveLength(0);

      change(input, [{ name: 'board.jpg', size: 2048 }]);
      // In flight: Save waits for the upload.
      expect(submitButton(screen()).props.disabled).toBe(true);
      await settle();

      const uploaded = screen();
      expect(bucket()).toHaveLength(1);
      const [path] = bucket();
      expect(path.startsWith(`${FAMILY}/inventory/`)).toBe(true);
      expect(nodes(form(uploaded)).find((node) => node.type === 'img')?.props.src).toBe(path);
      expect(submitButton(uploaded).props.disabled).toBe(false);
      // The label now offers a replacement, and a Remove button appears.
      expect(text(nodes(form(uploaded)).find((node) => node.type === 'label' && nodes(node.props.children as ReactNode).some((n) => n.props.type === 'file')))).not.toBe(before);
      expect(allByName(form(uploaded), t('inventory.remove'))).toHaveLength(1);

      await submit(form(uploaded), { name: 'Snowboard' });
      expect(db.table('inventory_items').find((r) => r.name === 'Snowboard')?.photo_path).toBe(path);
      expect(bucket()).toEqual([path]);
    });

    it('a photo over 25 MB is refused before it is uploaded', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addItem'), 'button'));
      const input = nodes(form(screen())).find((node) => node.props.type === 'file') as Node;
      change(input, [{ name: 'huge.jpg', size: 26 * 1024 * 1024 }]);
      await settle();
      expect(h.toasts.error).toEqual([t('validation.photoTooLarge', { max: 25 })]);
      expect(bucket()).toEqual([]);
    });

    it('CONTROL-5DA9A6217967 Remove drops the chosen photo, so the row saves without it and the upload leaves the bucket', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addItem'), 'button'));
      change(nodes(form(screen())).find((node) => node.props.type === 'file') as Node, [{ name: 'board.jpg', size: 2048 }]);
      await settle();
      expect(bucket()).toHaveLength(1);

      await click(byName(form(screen()), t('inventory.remove'), 'button'));
      const removed = screen();
      expect(nodes(form(removed)).find((node) => node.type === 'img')?.props.src).toBeNull();
      expect(allByName(form(removed), t('inventory.remove'))).toHaveLength(0);

      await submit(form(removed), { name: 'Snowboard' });
      expect(db.table('inventory_items').find((r) => r.name === 'Snowboard')?.photo_path).toBeNull();
      expect(bucket()).toEqual([]);
    });

    it('CONTROL-14C92A3A1FCB Cancel, or closing the dialog, leaves without saving and removes a photo uploaded for it', async () => {
      seedHome();
      await click(byName(screen(), t('inventory.addItem'), 'button'));
      change(nodes(form(screen())).find((node) => node.props.type === 'file') as Node, [{ name: 'board.jpg', size: 2048 }]);
      await settle();
      expect(bucket()).toHaveLength(1);

      await click(byName(form(screen()), t('inventory.cancel'), 'button'));
      await settle();
      expect(dialogs(screen())).toHaveLength(0);
      expect(bucket()).toEqual([]);
      expect(writes('inventory_items', 'insert')).toHaveLength(0);

      // The dialog's own close (X, Escape, backdrop) is the same abandon.
      await click(byName(screen(), t('inventory.addItem'), 'button'));
      (dialog(screen()).props.onClose as () => void)();
      await settle();
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('inventory_items', 'insert')).toHaveLength(0);
    });
  });

  describe('moving an item', () => {
    it('CONTROL-2D955FF9597A CONTROL-66ED19C7E7A6 CONTROL-335DFF90DA69 CONTROL-2FA96FE32BD1 CONTROL-B3DB78BB09CE CONTROL-B3C1BB0F509E CONTROL-B41F7FECC997 Move on an item logs the move from where it was to the picked place, and finds a lost item', async () => {
      seedHome();
      db.replace('inventory_items', db.table('inventory_items').map((r) => (r.id === 'item-1' ? { ...r, status: 'lost' } : r)));
      await click(byName(screen(), t('itemAction.move', { name: 'Ski helmet' }), 'button'));

      const tree = screen();
      expect(dialog(tree).props['aria-label']).toBe(t('inventory.movedTitle', { name: 'Ski helmet' }));
      expect(field(tree, 'to_location_id').props.defaultValue).toBe('loc-1');
      expect(optionValues(field(tree, 'to_location_id'))).toEqual(['', 'loc-1', 'loc-3', 'loc-2']);
      expect(field(tree, 'reason').props.placeholder).toBe(t('inventory.springCleanBackFromRepair'));

      await submit(form(tree), { to_location_id: 'loc-2', reason: '  spring clean ' });

      expect(row('inventory_items', 'item-1')).toMatchObject({ location_id: 'loc-2', status: 'in_place' });
      expect(db.table('inventory_moves')).toHaveLength(1);
      expect(db.table('inventory_moves')[0]).toMatchObject({
        family_id: FAMILY, item_id: 'item-1', from_location_id: 'loc-1', to_location_id: 'loc-2', moved_by: MEMBER, reason: 'spring clean', created_by: 'user-1',
      });
      expect(h.toasts.success).toEqual([t('inventoryModule.moveLogged')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('a refused move records no history and keeps the form open with the error', async () => {
      seedHome();
      await click(byName(screen(), t('itemAction.move', { name: 'Ski helmet' }), 'button'));
      refuse('inventory_items', 'update');

      await submit(form(screen()), { to_location_id: 'loc-2' });

      expect(row('inventory_items', 'item-1')).toMatchObject({ location_id: 'loc-1' });
      expect(db.table('inventory_moves')).toEqual([]);
      expect(h.toasts.error).toEqual([REFUSED]);
      const still = screen();
      expect(dialogs(still)).toHaveLength(1);
      expect(submitButton(still).props.disabled).toBe(false);
    });

    it('CONTROL-A0AB657FE194 Cancel closes the move form without moving anything', async () => {
      seedHome();
      await click(byName(screen(), t('itemAction.move', { name: 'Ski helmet' }), 'button'));
      await click(byName(form(screen()), t('inventory.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('inventory_items', 'update')).toHaveLength(0);
      expect(db.table('inventory_moves')).toEqual([]);
    });
  });

  describe('lending an item', () => {
    it('CONTROL-F5B6CCF3016D CONTROL-B943D57A4438 CONTROL-12D031312F2C CONTROL-EAEE480968C3 CONTROL-088C1BE5D6DF CONTROL-0CAEAB2EA07F CONTROL-340BA15734E0 Lend on an item marks it lent to that person, since the family\'s today by default', async () => {
      seedHome();
      // 02:00 UTC on the 10th is still the 9th for a family in Los Angeles.
      vi.setSystemTime(new Date('2026-10-10T02:00:00Z'));
      h.timeZone = 'America/Los_Angeles';
      await click(byName(screen(), t('itemAction.lend', { name: 'Ski helmet' }), 'button'));

      const tree = screen();
      expect(dialog(tree).props['aria-label']).toBe(t('inventory.lendOutTitle', { name: 'Ski helmet' }));
      expect(field(tree, 'lent_on').props.defaultValue).toBe('2026-10-09');
      expect(field(tree, 'lent_to').props.placeholder).toBe(t('inventory.theNguyensNextDoor'));

      await submit(form(tree), { lent_to: '  The Nguyens ' });

      expect(row('inventory_items', 'item-1')).toMatchObject({ status: 'lent', lent_to: 'The Nguyens', lent_on: '2026-10-09' });
      expect(h.toasts.success).toEqual([t('modules.markedLentOut', { name: 'Ski helmet' })]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('the lend form asks who has it, and a lend that matched no row says it was not saved', async () => {
      seedHome();
      await click(byName(screen(), t('itemAction.lend', { name: 'Ski helmet' }), 'button'));

      await submit(form(screen()), { lent_to: '   ' });
      expect(h.toasts.error).toEqual([t('inventoryModule.whoHasIt')]);
      expect(writes('inventory_items', 'update')).toHaveLength(0);

      db.replace('inventory_items', db.table('inventory_items').filter((r) => r.id !== 'item-1'));
      await submit(form(screen()), { lent_to: 'Bo', lent_on: '2026-10-01' });
      expect(h.toasts.error).toEqual([t('inventoryModule.whoHasIt'), t('errors.thatChangeWasNotSaved')]);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('CONTROL-36EC97CEA0EB Cancel closes the lend form without lending', async () => {
      seedHome();
      await click(byName(screen(), t('itemAction.lend', { name: 'Ski helmet' }), 'button'));
      await click(byName(form(screen()), t('inventory.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('inventory_items', 'update')).toHaveLength(0);
      expect(row('inventory_items', 'item-1')).toMatchObject({ status: 'in_place', lent_to: null });
    });
  });
});
