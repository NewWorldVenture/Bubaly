// components/modules/shopping-module.tsx — the Shopping page. A family keeps
// one list per store (grocery_lists); each list holds what is left to buy
// (grocery_items), grouped by aisle. From here they add, tick, delete and
// search items, hand the open lines to a retailer (links and a copied list,
// never an order), put a finished shop in the pantry, and create, rename and
// archive lists. Every control on the screen and in its three dialogs is driven
// the way a user would: click, type, pick, submit; and the outcome is read back
// from the server action's arguments, the database, the screen and the toasts.
//
// The REAL ShoppingModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook (showing exactly what the component's own fetcher answered),
// the Supabase client, the grocery server actions (which have their own suites:
// tests/shopping-handoff-write-boundary.test.ts, tests/grocery-write-path.test.ts),
// app context, toast, the locale provider and the UI primitives.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES, getMessages } from '@/lib/i18n/messages';
import { groceryCategoryLabel } from '@/lib/i18n/grocery-category';
import { pluralize, translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { RETAILERS, itemSearchUrl } from '@/lib/grocery/retailers';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
/** The language the page is read in, and every question `useConfirm()` was asked. */
const reader = vi.hoisted(() => ({ locale: 'en-US' as 'en-US' | 'de-DE', asked: [] as Record<string, unknown>[] }));
const actions = vi.hoisted(() => ({
  add: vi.fn(), setChecked: vi.fn(), remove: vi.fn(), clearChecked: vi.fn(), recordTrip: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).fetchedQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness's confirm, which also keeps what was asked, so a test can read the question the family saw.
vi.mock('@/components/ui/confirm', () => {
  const ask = async (request: Record<string, unknown>) => { reader.asked.push(request); return h.confirmAnswer; };
  return { useConfirm: () => ask };
});
// The harness's locale provider, reading the REAL catalogue of whichever language the test picked (en-US unless it says otherwise).
vi.mock('@/components/i18n/locale-provider', async () => {
  const base = (await import('./helpers/module-harness')).localeProviderModule(h);
  const catalogues = await import('@/lib/i18n/messages');
  const lookup = await import('@/lib/i18n/translate');
  return {
    ...base,
    useTranslations: () => (key: string, params?: Record<string, string | number>) =>
      lookup.translate(catalogues.getMessages(reader.locale), key, params),
    usePlural: () => (key: string, count: number, params?: Record<string, string | number>) =>
      lookup.pluralize(catalogues.getMessages(reader.locale), reader.locale, key, count, params),
  };
});
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/badge', async () => (await import('./helpers/module-harness')).ui);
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
vi.mock('@/app/(app)/dashboard/grocery/actions', () => ({
  addGroceryItemsAction: actions.add,
  setGroceryItemCheckedAction: actions.setChecked,
  removeGroceryItemAction: actions.remove,
  clearCheckedGroceriesAction: actions.clearChecked,
  recordShoppingTripAction: actions.recordTrip,
}));

const { ShoppingModule } = await import('@/components/modules/shopping-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const plural = (key: string, count: number) => pluralize(SOURCE_MESSAGES, 'en-US', key, count);
const DE = getMessages('de-DE');
const tDe = (key: string, params?: Record<string, string | number>) => translate(DE, key, params);
const pluralDe = (key: string, count: number) => pluralize(DE, 'de-DE', key, count);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

type Row = Record<string, unknown>;
let db: ReturnType<typeof createInMemorySupabase>;
/** While set, every database call waits for it: a write caught in flight. */
let gate: Promise<void> | null;
/** While set, a query ending in `.single()` (the new list's insert) is refused by the database. */
let refuseSingle: boolean;

const COSTCO = { id: 'list-costco', family_id: FAMILY, name: 'Costco run', list_icon: '🏪', store: 'costco', sort_order: 0, created_at: '2026-09-01T00:00:00Z' };
const PHARMACY = { id: 'list-pharmacy', family_id: FAMILY, name: 'Pharmacy', list_icon: '💊', store: null, sort_order: 1, created_at: '2026-09-02T00:00:00Z' };
const MILK = { id: 'item-milk', list_id: 'list-costco', name: 'Milk', category: 'Dairy & Eggs', quantity: '2 L', created_at: '2026-09-03T00:00:01Z' };
const EGGS = { id: 'item-eggs', list_id: 'list-costco', name: 'Eggs', category: 'Dairy & Eggs', created_at: '2026-09-03T00:00:02Z' };
const APPLES = { id: 'item-apples', list_id: 'list-costco', name: 'Apples', category: 'Produce', created_at: '2026-09-03T00:00:03Z' };
const BREAD = { id: 'item-bread', list_id: 'list-costco', name: 'Bread', category: 'Pantry', is_checked: true, created_at: '2026-09-03T00:00:04Z' };
const RICE = { id: 'item-rice', list_id: 'list-costco', name: 'Rice', category: 'Pantry', is_checked: true, created_at: '2026-09-03T00:00:05Z' };
const ASPIRIN = { id: 'item-aspirin', list_id: 'list-pharmacy', name: 'Aspirin', category: 'Personal Care', created_at: '2026-09-03T00:00:06Z' };

const itemRow = (id: string) => db.table('grocery_items').find((row) => row.id === id);
const listRow = (id: string) => db.table('grocery_lists').find((row) => row.id === id);
const drop = (table: string, keep: (row: Row) => boolean) => db.replace(table, db.table(table).filter(keep));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/** The same in-memory database, with every call held behind `gate` while one is set. */
function gated(real: ReturnType<typeof createInMemorySupabase>) {
  return {
    from: (table: string) => {
      const builder = real.from(table) as unknown as Record<string, (...args: never[]) => unknown>;
      const held = gate;
      // The harness's own `h.fault` answers at the builder's await; `.single()` returns a promise of its own.
      if (refuseSingle) builder.single = async () => ({ data: null, count: null, error: { ...fail, details: null, hint: null } });
      if (held) {
        const single = builder.single.bind(builder);
        const then = builder.then.bind(builder) as (...args: unknown[]) => unknown;
        builder.single = () => held.then(() => single());
        builder.then = ((resolve: unknown, reject: unknown) => held.then(() => then(resolve, reject))) as never;
      }
      return builder;
    },
    rpc: real.rpc.bind(real),
    table: real.table.bind(real),
  };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({
    defaults: {
      grocery_lists: { family_id: FAMILY, is_archived: false, archived_at: null, sort_order: 0 },
      grocery_items: { family_id: FAMILY, is_checked: false, quantity: null, category: 'Other' },
    },
  });
  gate = null;
  refuseSingle = false;
  h.db = gated(db);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  reader.locale = 'en-US'; reader.asked = [];

  // The server actions, standing in at the network boundary: each does to the
  // database what the real one reports having done, so the screen's re-read
  // has something true to show.
  actions.add.mockReset().mockImplementation(async ({ items, listId }: { items: { name: string; category: string }[]; listId: string }) => {
    const skipped: string[] = [];
    let added = 0;
    for (const item of items) {
      const there = db.table('grocery_items').some((row) => row.list_id === listId && String(row.name).toLowerCase() === item.name.toLowerCase());
      if (there) { skipped.push(item.name); continue; }
      db.seed('grocery_items', [{ list_id: listId, name: item.name, category: item.category, created_at: '2026-09-04T00:00:00Z' }]);
      added += 1;
    }
    return { ok: true, listId, added, skipped };
  });
  actions.setChecked.mockReset().mockImplementation(async (id: string, checked: boolean) => {
    itemRow(id)!.is_checked = checked;
    return { ok: true, id };
  });
  actions.remove.mockReset().mockImplementation(async (id: string) => {
    drop('grocery_items', (row) => row.id !== id);
    return { ok: true, id };
  });
  actions.clearChecked.mockReset().mockImplementation(async (listId: string) => {
    const before = db.table('grocery_items').length;
    drop('grocery_items', (row) => !(row.list_id === listId && row.is_checked));
    return { ok: true, removed: before - db.table('grocery_items').length };
  });
  actions.recordTrip.mockReset().mockImplementation(async ({ listId, amount }: { listId: string; amount: number | null }) => {
    const bought = db.table('grocery_items').filter((row) => row.list_id === listId && row.is_checked).map((row) => String(row.name));
    drop('grocery_items', (row) => !(row.list_id === listId && row.is_checked));
    return { ok: true, pantryUpdated: bought, pantryFailed: [], clearFailed: [], unitMismatch: [], cleared: bought.length, purchaseRecorded: amount !== null };
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const MODALS = /NewListModal|EditListModal|BoughtModal/;

/**
 * The screen once its reads have landed: the lists, then (the first list being
 * picked in an effect) that list's items. A dialog that is no longer rendered
 * is unmounted, as React would: its slots are dropped, so opening it again is a
 * fresh mount with fresh state.
 */
async function screen(): Promise<ReactNode> {
  for (let pass = 0; pass < 4; pass++) {
    render(h.hooks, createElement(ShoppingModule));
    await settle();
  }
  const tree = render(h.hooks, createElement(ShoppingModule));
  if (!dialogs(tree).length) {
    for (const path of [...h.hooks.byPath.keys()]) if (MODALS.test(path)) h.hooks.byPath.delete(path);
  }
  return tree;
}

function seedShop() {
  db.seed('grocery_lists', [COSTCO, PHARMACY]);
  db.seed('grocery_items', [MILK, EGGS, APPLES, BREAD, RICE, ASPIRIN]);
}

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input');
  if (!control) throw new Error(`field ${label} holds no input`);
  return control;
}
/** The buttons a Field wraps (the icon picker). */
function fieldButtons(tree: ReactNode, label: string): Node[] {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  return nodes(wrapper.props.children as ReactNode).filter((node) => node.type === 'button');
}
const submitButton = (tree: ReactNode) => {
  const found = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  if (found.length !== 1) throw new Error(`the open form has ${found.length} submit buttons`);
  return found[0];
};
const heading = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node));
const byPlaceholder = (tree: ReactNode, placeholder: string) => {
  const found = nodes(tree).find((node) => node.type === 'input' && node.props.placeholder === placeholder);
  if (!found) throw new Error(`no input with placeholder ${placeholder}`);
  return found;
};
/** An item's row on the list: the div holding its check button, name and delete button. */
function itemRowOnScreen(tree: ReactNode, name: string): Node {
  const row = nodes(tree).find((node) => node.type === 'div'
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'span' && text(child) === name)
    && nodes(node.props.children as ReactNode).filter((child) => child.props['aria-label'] === t('shopping.deleteItem')).length === 1
    && !nodes(node.props.children as ReactNode).some((child) => child.type === 'div'));
  if (!row) throw new Error(`no row for ${name}`);
  return row;
}
const shown = (tree: ReactNode, name: string) => nodes(tree).some((node) => node.type === 'span' && text(node) === name);
const closeDialog = (tree: ReactNode) => (dialogs(tree)[0].props.onClose as () => void)();
const chips = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && 'aria-pressed' in node.props);
const chip = (tree: ReactNode, store: string) => {
  const found = chips(tree).find((node) => text(node).trim().endsWith(store));
  if (!found) throw new Error(`no chip for ${store}`);
  return found;
};

describe('the shopping page', () => {
  describe('reading the lists', () => {
    it('CONTROL-5902A7F32140 a failed read shows the error with a retry that re-reads the lists and the items', async () => {
      seedShop();
      h.fault = (table) => (table === 'grocery_lists' ? fail : null);
      const broken = await screen();
      expect(nodes(broken).filter((node) => node.props.role === 'alert')).toHaveLength(1);
      expect(has(broken, t('shoppingModule.couldNotLoadShoppingLists'))).toBe(true);
      expect(has(broken, 'Costco run')).toBe(false);

      h.fault = null;
      h.refreshes = [];
      await click(byName(broken, 'Try again', 'button'));

      expect(h.refreshes).toEqual(['grocery_lists', 'grocery_items']);
      const healed = await screen();
      expect(nodes(healed).filter((node) => node.props.role === 'alert')).toHaveLength(0);
      expect(heading(healed)).toEqual([t('shopping.myLists'), 'Costco run']);
      expect(shown(healed, 'Milk')).toBe(true);
    });

    it('a failed read of the items is an error too, not an empty list', async () => {
      seedShop();
      h.fault = (table) => (table === 'grocery_items' ? fail : null);
      const broken = await screen();
      expect(has(broken, t('shoppingModule.couldNotLoadShoppingLists'))).toBe(true);
      expect(has(broken, t('shopping.listIsEmpty'))).toBe(false);
    });

    it('an archived list, under either flag, is not on the page', async () => {
      db.seed('grocery_lists', [
        COSTCO,
        { id: 'list-old', family_id: FAMILY, name: 'Old flag', is_archived: true, sort_order: 2 },
        { id: 'list-stamped', family_id: FAMILY, name: 'Stamped', archived_at: '2026-08-01T00:00:00Z', sort_order: 3 },
      ]);
      const tree = await screen();
      expect(has(tree, 'Costco run')).toBe(true);
      expect(has(tree, 'Old flag')).toBe(false);
      expect(has(tree, 'Stamped')).toBe(false);
    });
  });

  describe('the list sidebar', () => {
    it('CONTROL-5FD5D549F156 the round plus button is named and opens the new list dialog', async () => {
      seedShop();
      const tree = await screen();
      const plus = byName(tree, t('a11y.add'), 'button');
      expect(text(plus).trim()).toBe('');
      expect(dialogs(tree)).toHaveLength(0);
      await click(plus);
      expect(dialogTitles(await screen())).toEqual([t('shopping.newShoppingList')]);
    });

    it('CONTROL-5A3056A4DA16 a list button makes that list the open one and shows its own items', async () => {
      seedShop();
      const first = await screen();
      // The first list is picked on arrival.
      expect(heading(first)).toEqual([t('shopping.myLists'), 'Costco run']);
      expect(shown(first, 'Milk')).toBe(true);
      expect(shown(first, 'Aspirin')).toBe(false);

      await click(byName(first, /Pharmacy/, 'button'));
      const second = await screen();
      expect(heading(second)).toEqual([t('shopping.myLists'), 'Pharmacy']);
      expect(shown(second, 'Aspirin')).toBe(true);
      expect(shown(second, 'Milk')).toBe(false);

      await click(byName(second, /Costco run/, 'button'));
      const back = await screen();
      expect(heading(back)).toEqual([t('shopping.myLists'), 'Costco run']);
      expect(shown(back, 'Milk')).toBe(true);
      expect(shown(back, 'Aspirin')).toBe(false);
    });

    it('CONTROL-4F00C85D8477 the pencil on the open list opens that list in the edit dialog', async () => {
      seedShop();
      const tree = await screen();
      // One pencil: only the open list carries it.
      expect(allByName(tree, t('shopping.editList'), 'button')).toHaveLength(1);
      await click(byName(tree, t('shopping.editList'), 'button'));
      const editing = await screen();
      expect(dialogTitles(editing)).toEqual([t('shopping.editList')]);
      expect(field(editing, t('shopping.listName')).props.value).toBe('Costco run');

      // And for the other list, once it is the open one.
      closeDialog(editing);
      await click(byName(await screen(), /Pharmacy/, 'button'));
      await click(byName(await screen(), t('shopping.editList'), 'button'));
      expect(field(await screen(), t('shopping.listName')).props.value).toBe('Pharmacy');
    });

    it('CONTROL-1CE76ABB5A7F the dashed New list button opens the new list dialog', async () => {
      seedShop();
      await click(byName(await screen(), t('shopping.newList'), 'button'));
      expect(dialogTitles(await screen())).toEqual([t('shopping.newShoppingList')]);
    });

    it('CONTROL-47B3BE8B3180 with no lists the empty state offers Create List, which opens the new list dialog', async () => {
      const empty = await screen();
      expect(has(empty, t('shopping.noListsYet'))).toBe(true);
      expect(has(empty, t('shoppingModule.createAShoppingListFor'))).toBe(true);
      const offers = allByName(empty, t('shopping.createList'), 'button');
      expect(offers).toHaveLength(1);
      await click(offers[0]);
      expect(dialogTitles(await screen())).toEqual([t('shopping.newShoppingList')]);
    });
  });

  describe('the open list header', () => {
    it('CONTROL-3A88E3E9FD36 the Bought button appears once something is ticked and opens the pantry dialog with what was ticked', async () => {
      db.seed('grocery_lists', [COSTCO]);
      db.seed('grocery_items', [MILK, EGGS]);
      expect(allByName(await screen(), t('shoppingModule.bought'), 'button')).toHaveLength(0);

      db.seed('grocery_items', [BREAD, RICE]);
      resetHookSlots(h.hooks); h.rows = {};
      await click(byName(await screen(), t('shoppingModule.bought'), 'button'));
      const open = await screen();
      expect(dialogTitles(open)).toEqual([t('shoppingModule.bought')]);
      const bought = nodes(dialogs(open)[0]).filter((node) => node.type === 'li').map((node) => text(node));
      expect(bought).toEqual(['Bread', 'Rice']);
    });

    it('CONTROL-7309283A7B87 the Clear button clears the ticked items of the open list, says how many, and is held while it runs', async () => {
      seedShop();
      const tree = await screen();
      const clear = byName(tree, new RegExp(`^${t('shopping.clear')}`), 'button');
      expect(text(clear)).toContain('2');
      expect(clear.props.disabled).toBe(false);

      const answer = deferred<{ ok: true; removed: number }>();
      actions.clearChecked.mockImplementationOnce(() => answer.promise);
      const going = click(clear);
      await settle();
      const during = await screen();
      const held = byName(during, new RegExp(`^${t('shopping.clear')}`), 'button');
      expect(held.props.disabled).toBe(true);
      // A second tap while the first is out does not send a second clear.
      await click(held);
      expect(actions.clearChecked).toHaveBeenCalledTimes(1);
      expect(actions.clearChecked).toHaveBeenCalledWith('list-costco');

      drop('grocery_items', (row) => !row.is_checked);
      answer.resolve({ ok: true, removed: 2 });
      await going;

      expect(h.toasts.success).toEqual([pluralize(SOURCE_MESSAGES, 'en-US', 'shoppingModule.clearedCompletedItems', 2)]);
      const after = await screen();
      expect(shown(after, 'Bread')).toBe(false);
      expect(shown(after, 'Rice')).toBe(false);
      expect(shown(after, 'Milk')).toBe(true);
      expect(allByName(after, new RegExp(`^${t('shopping.clear')}`), 'button')).toHaveLength(0);
      expect(allByName(after, t('shoppingModule.bought'), 'button')).toHaveLength(0);
    });

    it('a clear the server refuses is reported and leaves the ticked items on the screen', async () => {
      seedShop();
      actions.clearChecked.mockResolvedValueOnce({ ok: false, error: 'Could not clear the checked items' });
      await click(byName(await screen(), new RegExp(`^${t('shopping.clear')}`), 'button'));
      expect(h.toasts.error).toEqual(['Could not clear the checked items']);
      expect(h.toasts.success).toEqual([]);
      const after = await screen();
      expect(shown(after, 'Bread')).toBe(true);
      expect(byName(after, new RegExp(`^${t('shopping.clear')}`), 'button').props.disabled).toBe(false);
    });

    it('CONTROL-4BD1CD51B4A4 typing in the search box narrows the list to the items that match, whatever the case', async () => {
      seedShop();
      const tree = await screen();
      const search = byPlaceholder(tree, t('shoppingModule.searchPlaceholder'));
      expect(search.props.value).toBe('');
      expect(search.props.inputMode).toBe('search');

      change(search, 'APPL');
      const narrowed = await screen();
      expect(byPlaceholder(narrowed, t('shoppingModule.searchPlaceholder')).props.value).toBe('APPL');
      expect(shown(narrowed, 'Apples')).toBe(true);
      expect(shown(narrowed, 'Milk')).toBe(false);
      expect(shown(narrowed, 'Bread')).toBe(false);

      change(byPlaceholder(narrowed, t('shoppingModule.searchPlaceholder')), 'r');
      const other = await screen();
      expect(shown(other, 'Bread')).toBe(true);
      expect(shown(other, 'Rice')).toBe(true);
      expect(shown(other, 'Apples')).toBe(false);
    });

    it('CONTROL-078B116DFCCC the clear-search button appears with a search, is named, and brings the whole list back', async () => {
      seedShop();
      const tree = await screen();
      expect(allByName(tree, t('a11y.clearSearch'), 'button')).toHaveLength(0);

      change(byPlaceholder(tree, t('shoppingModule.searchPlaceholder')), 'milk');
      const narrowed = await screen();
      expect(shown(narrowed, 'Apples')).toBe(false);
      const clear = byName(narrowed, t('a11y.clearSearch'), 'button');
      expect(text(clear).trim()).toBe('');

      await click(clear);
      const whole = await screen();
      expect(byPlaceholder(whole, t('shoppingModule.searchPlaceholder')).props.value).toBe('');
      expect(shown(whole, 'Apples')).toBe(true);
      expect(shown(whole, 'Milk')).toBe(true);
      expect(allByName(whole, t('a11y.clearSearch'), 'button')).toHaveLength(0);
    });

    it('a search that matches nothing says nothing matches, and does not call a list with items on it empty', async () => {
      seedShop();
      const tree = await screen();
      change(byPlaceholder(tree, t('shoppingModule.searchPlaceholder')), 'zzz');
      const none = await screen();
      expect(has(none, t('shoppingModule.noMatchesTitle', { query: 'zzz' }))).toBe(true);
      expect(has(none, 'Nothing on this list matches “zzz”')).toBe(true);
      expect(has(none, t('shoppingModule.noMatchesBody'))).toBe(true);
      expect(has(none, t('shopping.listIsEmpty'))).toBe(false);
      expect(has(none, t('shoppingModule.addItemsBelowToGet'))).toBe(false);
      // The five items are still on the list: the progress beside the message says so.
      expect(has(none, '2/5')).toBe(true);
      expect(shown(none, 'Milk')).toBe(false);

      // Clearing the search brings the list back and takes the message away.
      await click(byName(none, t('a11y.clearSearch'), 'button'));
      const whole = await screen();
      expect(shown(whole, 'Milk')).toBe(true);
      expect(has(whole, t('shoppingModule.noMatchesBody'))).toBe(false);
    });

    it('a list with nothing on it says it is empty, with or without a search typed', async () => {
      db.seed('grocery_lists', [PHARMACY]);
      const tree = await screen();
      expect(has(tree, t('shopping.listIsEmpty'))).toBe(true);
      expect(has(tree, t('shoppingModule.addItemsBelowToGet'))).toBe(true);
      expect(has(tree, t('shoppingModule.noMatchesBody'))).toBe(false);

      change(byPlaceholder(tree, t('shoppingModule.searchPlaceholder')), 'zzz');
      const searched = await screen();
      expect(has(searched, t('shopping.listIsEmpty'))).toBe(true);
      expect(has(searched, t('shoppingModule.noMatchesBody'))).toBe(false);
    });

    it('the search box and the quick-add box are named for a screen reader, not only by a placeholder', async () => {
      seedShop();
      const tree = await screen();
      const search = byName(tree, t('shoppingModule.searchThisList'), 'input');
      expect(search.props['aria-label']).toBe('Search this list');
      expect(search).toBe(byPlaceholder(tree, t('shoppingModule.searchPlaceholder')));
      const add = byName(tree, t('shoppingModule.itemToAdd'), 'input');
      expect(add.props['aria-label']).toBe('Item to add');
      expect(add).toBe(byPlaceholder(tree, t('shopping.addItem')));
    });
  });

  describe('counts and labels in the reader’s language', () => {
    const sidebarLine = (tree: ReactNode, list: string) => text(byName(tree, new RegExp(list), 'button'));
    const categoryLine = (tree: ReactNode, label: string) => {
      const found = nodes(tree).find((node) => node.type === 'button' && text(node).startsWith(label));
      if (!found) throw new Error(`no category ${label}`);
      return text(found);
    };

    it('one item is “1 item”, in the sidebar, on the category heading and on the Clear button', async () => {
      db.seed('grocery_lists', [PHARMACY]);
      db.seed('grocery_items', [ASPIRIN]);
      const tree = await screen();
      expect(sidebarLine(tree, 'Pharmacy')).toBe('💊Pharmacy1 item');
      expect(categoryLine(tree, 'Personal Care')).toBe('Personal Care1 item');
      expect(text(tree)).not.toMatch(/1 items/);

      await click(byName(itemRowOnScreen(tree, 'Aspirin').props.children as ReactNode, t('uiText.checkItem'), 'button'));
      const ticked = await screen();
      expect(categoryLine(ticked, 'Personal Care')).toBe('Personal Care1 item1 done');
      expect(text(byName(ticked, /^Clear/, 'button')).trim()).toBe('Clear 1 done');
    });

    it('several items are counted in the plural', async () => {
      seedShop();
      const tree = await screen();
      expect(sidebarLine(tree, 'Costco run')).toBe('🏪Costco run5 items');
      // Only the open list shows a count.
      expect(sidebarLine(tree, 'Pharmacy')).toBe('💊Pharmacy');
      expect(text(byName(tree, /^Clear/, 'button')).trim()).toBe('Clear 2 done');
    });

    it('a family reading in German sees the counts, the search box and the Add button in German', async () => {
      reader.locale = 'de-DE';
      seedShop();
      const tree = await screen();
      expect(sidebarLine(tree, 'Costco run')).toBe('🏪Costco run5 Artikel');
      expect(text(byName(tree, new RegExp(`${pluralDe('shoppingModule.clearDone', 2)}$`), 'button')).trim()).toBe('2 erledigte Artikel entfernen');
      const pantry = groceryCategoryLabel(tDe, 'Pantry');
      expect(categoryLine(tree, pantry)).toBe(`${pantry}2 Artikel2 erledigt`);
      const search = byPlaceholder(tree, 'Suchen…');
      expect(search.props['aria-label']).toBe('Diese Liste durchsuchen');
      const box = byPlaceholder(tree, tDe('shopping.addItem'));
      expect(box.props['aria-label']).toBe('Artikel zum Hinzufügen');
      // No English count is left on the screen.
      expect(text(tree)).not.toMatch(/\d+ items?\b|\d+ done\b/);

      change(box, 'Joghurt');
      const typed = await screen();
      expect(text(submitButton(typed))).toBe('Hinzufügen');

      change(byPlaceholder(typed, 'Suchen…'), 'zzz');
      const none = await screen();
      expect(has(none, 'Nichts auf dieser Liste passt zu „zzz“')).toBe(true);
      expect(has(none, tDe('shopping.listIsEmpty'))).toBe(false);
    });

    it('a single item on a German list is counted in the singular form', async () => {
      reader.locale = 'de-DE';
      db.seed('grocery_lists', [PHARMACY]);
      db.seed('grocery_items', [{ ...ASPIRIN, is_checked: true }]);
      const tree = await screen();
      expect(text(byName(tree, new RegExp(`${pluralDe('shoppingModule.clearDone', 1)}$`), 'button')).trim()).toBe('1 erledigten Artikel entfernen');
      expect(sidebarLine(tree, 'Pharmacy')).toBe('💊Pharmacy1 Artikel');
    });
  });

  describe('the purchase hand-off', () => {
    it('CONTROL-DAD4E3A33D62 a store chip is pressed by a click, hands over to another store, and is released by a second click', async () => {
      seedShop();
      const tree = await screen();
      expect(chips(tree).map((node) => text(node).trim().replace(/^\S+\s+/, ''))).toEqual(RETAILERS.map((r) => r.name));
      expect(chips(tree).map((node) => node.props['aria-pressed'])).toEqual([false, false, false, false, false]);
      expect(has(tree, t('shoppingModule.pickAStoreToGet'))).toBe(true);
      expect(has(tree, t('shoppingModule.bubalyIsNotPaidBy'))).toBe(true);

      await click(chip(tree, 'Walmart'));
      const walmart = await screen();
      expect(chip(walmart, 'Walmart').props['aria-pressed']).toBe(true);
      expect(chip(walmart, 'Target').props['aria-pressed']).toBe(false);
      expect(has(walmart, t('shoppingModule.useTheLinkOnAn', { store: 'Walmart' }))).toBe(true);

      await click(chip(walmart, 'Target'));
      const target = await screen();
      expect(chip(target, 'Target').props['aria-pressed']).toBe(true);
      expect(chip(target, 'Walmart').props['aria-pressed']).toBe(false);
      expect(has(target, t('shoppingModule.useTheLinkOnAn', { store: 'Target' }))).toBe(true);

      await click(chip(target, 'Target'));
      const none = await screen();
      expect(chips(none).map((node) => node.props['aria-pressed'])).toEqual([false, false, false, false, false]);
      expect(has(none, t('shoppingModule.pickAStoreToGet'))).toBe(true);
      expect(nodes(none).filter((node) => node.type === 'a')).toHaveLength(0);
    });

    it('CONTROL-14973DF8FE2F Copy list puts what is still to buy on the clipboard, says how many lines, and reports a browser that refuses', async () => {
      seedShop();
      const writeText = vi.fn(async (_text: string) => {});
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      const tree = await screen();
      const copy = byName(tree, t('shoppingModule.copyList'), 'button');
      expect(copy.props.disabled).toBe(false);
      await click(copy);
      // Quantity first, one line each, in the list's own order; the ticked Bread and Rice are not in it.
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0].split('\n').sort()).toEqual(['2 L Milk', 'Apples', 'Eggs'].sort());
      expect(h.toasts.success).toEqual([t('shoppingModule.listCopied', { count: 3 })]);

      writeText.mockRejectedValueOnce(new Error('NotAllowedError'));
      await click(byName(await screen(), t('shoppingModule.copyList'), 'button'));
      expect(h.toasts.error).toEqual([t('shoppingModule.thisBrowserWouldNotLet')]);

      vi.stubGlobal('navigator', {});
      await click(byName(await screen(), t('shoppingModule.copyList'), 'button'));
      expect(h.toasts.error).toEqual([t('shoppingModule.thisBrowserWouldNotLet'), t('shoppingModule.thisBrowserWouldNotLet')]);
      expect(h.toasts.success).toHaveLength(1);
      expect(byName(await screen(), t('shoppingModule.copyList'), 'button').props.disabled).toBe(false);
    });

    it('CONTROL-53318B72EE79 the Open store link names the picked store and goes to its grocery page in a new tab', async () => {
      seedShop();
      const tree = await screen();
      expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);

      await click(chip(tree, 'Kroger'));
      const kroger = byName(await screen(), t('shoppingModule.openStore', { store: 'Kroger' }), 'a');
      expect(kroger.props).toMatchObject({ href: 'https://www.kroger.com/', target: '_blank', rel: 'noreferrer noopener' });

      await click(chip(await screen(), 'Instacart'));
      const swapped = await screen();
      expect(allByName(swapped, t('shoppingModule.openStore', { store: 'Kroger' }), 'a')).toHaveLength(0);
      expect(byName(swapped, t('shoppingModule.openStore', { store: 'Instacart' }), 'a').props.href).toBe('https://www.instacart.com/store');
    });

    it('CONTROL-3689CC6B6818 each item still to buy gets a named search link at the picked store, and a ticked item gets none', async () => {
      seedShop();
      await click(chip(await screen(), 'Walmart'));
      const walmart = await screen();
      const milk = byName(walmart, t('shoppingModule.searchStoreForItem', { store: 'Walmart', item: 'Milk' }), 'a');
      expect(milk.props).toMatchObject({ href: 'https://www.walmart.com/search?q=Milk&typeahead=Milk', target: '_blank', rel: 'noreferrer noopener' });
      expect(milk.props.href).toBe(itemSearchUrl('walmart', 'Milk'));
      // The link's only content is its icon; the name is the aria-label.
      expect(text(milk).trim()).toBe('');
      expect(byName(walmart, t('shoppingModule.searchStoreForItem', { store: 'Walmart', item: 'Apples' }), 'a').props.href)
        .toBe('https://www.walmart.com/search?q=Apples&typeahead=Apples');
      expect(allByName(walmart, t('shoppingModule.searchStoreForItem', { store: 'Walmart', item: 'Bread' }), 'a')).toHaveLength(0);
      // Three open items, three search links, and the one store link.
      expect(nodes(walmart).filter((node) => node.type === 'a')).toHaveLength(4);

      await click(chip(walmart, 'Target'));
      expect(byName(await screen(), t('shoppingModule.searchStoreForItem', { store: 'Target', item: 'Milk' }), 'a').props.href)
        .toBe('https://www.target.com/s?searchTerm=Milk');
    });
  });

  describe('the items', () => {
    const categoryButton = (tree: ReactNode, label: string) => {
      const found = nodes(tree).find((node) => node.type === 'button' && text(node).startsWith(label) && /\d+ item/.test(text(node)));
      if (!found) throw new Error(`no category ${label}`);
      return found;
    };

    it('CONTROL-B8FCF55E85CD a category heading folds its own items away and unfolds them again', async () => {
      seedShop();
      const tree = await screen();
      const dairy = categoryButton(tree, 'Dairy & Eggs');
      expect(text(dairy)).toContain('2');
      expect(text(categoryButton(tree, 'Pantry'))).toBe(`Pantry${plural('shoppingModule.itemCount', 2)}${plural('shoppingModule.doneCount', 2)}`);
      expect(text(dairy)).toBe(`Dairy & Eggs${plural('shoppingModule.itemCount', 2)}`);

      await click(dairy);
      const folded = await screen();
      expect(shown(folded, 'Milk')).toBe(false);
      expect(shown(folded, 'Eggs')).toBe(false);
      expect(shown(folded, 'Apples')).toBe(true);
      expect(shown(folded, 'Bread')).toBe(true);

      await click(categoryButton(folded, 'Produce'));
      const both = await screen();
      expect(shown(both, 'Apples')).toBe(false);
      expect(shown(both, 'Bread')).toBe(true);

      await click(categoryButton(both, 'Dairy & Eggs'));
      const unfolded = await screen();
      expect(shown(unfolded, 'Milk')).toBe(true);
      expect(shown(unfolded, 'Eggs')).toBe(true);
      expect(shown(unfolded, 'Apples')).toBe(false);
    });

    it('CONTROL-6FA661461273 the check button ticks an item and unticks a ticked one, is held while it runs, and reports a refusal', async () => {
      seedShop();
      const tree = await screen();
      const check = byName(itemRowOnScreen(tree, 'Eggs').props.children as ReactNode, t('uiText.checkItem'), 'button');
      expect(check.props.disabled).toBe(false);

      const answer = deferred<{ ok: true; id: string }>();
      actions.setChecked.mockImplementationOnce(() => answer.promise);
      const going = click(check);
      await settle();
      const during = await screen();
      const held = byName(itemRowOnScreen(during, 'Eggs').props.children as ReactNode, t('uiText.checkItem'), 'button');
      expect(held.props.disabled).toBe(true);
      // Only that row is held.
      expect(byName(itemRowOnScreen(during, 'Milk').props.children as ReactNode, t('uiText.checkItem'), 'button').props.disabled).toBe(false);
      await click(held);
      expect(actions.setChecked).toHaveBeenCalledTimes(1);
      expect(actions.setChecked).toHaveBeenCalledWith('item-eggs', true);

      itemRow('item-eggs')!.is_checked = true;
      answer.resolve({ ok: true, id: 'item-eggs' });
      await going;

      const ticked = await screen();
      const uncheck = byName(itemRowOnScreen(ticked, 'Eggs').props.children as ReactNode, t('uiText.uncheckItem'), 'button');
      expect(uncheck.props.disabled).toBe(false);
      expect(text(byName(ticked, new RegExp(`^${t('shopping.clear')}`), 'button'))).toContain('3');
      expect(allByName(itemRowOnScreen(ticked, 'Milk').props.children as ReactNode, t('uiText.checkItem'), 'button')).toHaveLength(1);

      await click(uncheck);
      expect(actions.setChecked).toHaveBeenLastCalledWith('item-eggs', false);
      const unticked = await screen();
      expect(allByName(itemRowOnScreen(unticked, 'Eggs').props.children as ReactNode, t('uiText.checkItem'), 'button')).toHaveLength(1);

      actions.setChecked.mockResolvedValueOnce({ ok: false, error: 'Could not update that item' });
      await click(byName(itemRowOnScreen(unticked, 'Milk').props.children as ReactNode, t('uiText.checkItem'), 'button'));
      expect(h.toasts.error).toEqual(['Could not update that item']);
      const refused = await screen();
      expect(allByName(itemRowOnScreen(refused, 'Milk').props.children as ReactNode, t('uiText.checkItem'), 'button')).toHaveLength(1);
    });

    it('CONTROL-7F1213E360C2 the delete button removes that item from the list, is held while it runs, and reports a refusal', async () => {
      seedShop();
      const tree = await screen();
      const remove = byName(itemRowOnScreen(tree, 'Eggs').props.children as ReactNode, t('shopping.deleteItem'), 'button');
      expect(remove.props.disabled).toBe(false);

      const answer = deferred<{ ok: true; id: string }>();
      actions.remove.mockImplementationOnce(() => answer.promise);
      const going = click(remove);
      await settle();
      const during = await screen();
      const held = byName(itemRowOnScreen(during, 'Eggs').props.children as ReactNode, t('shopping.deleteItem'), 'button');
      expect(held.props.disabled).toBe(true);
      expect(byName(itemRowOnScreen(during, 'Milk').props.children as ReactNode, t('shopping.deleteItem'), 'button').props.disabled).toBe(false);
      await click(held);
      expect(actions.remove).toHaveBeenCalledTimes(1);
      expect(actions.remove).toHaveBeenCalledWith('item-eggs');

      drop('grocery_items', (row) => row.id !== 'item-eggs');
      answer.resolve({ ok: true, id: 'item-eggs' });
      await going;

      const after = await screen();
      expect(shown(after, 'Eggs')).toBe(false);
      expect(shown(after, 'Milk')).toBe(true);

      actions.remove.mockResolvedValueOnce({ ok: false, error: 'Could not remove that item' });
      await click(byName(itemRowOnScreen(after, 'Milk').props.children as ReactNode, t('shopping.deleteItem'), 'button'));
      expect(actions.remove).toHaveBeenLastCalledWith('item-milk');
      expect(h.toasts.error).toEqual(['Could not remove that item']);
      expect(shown(await screen(), 'Milk')).toBe(true);
    });
  });

  describe('quick add', () => {
    const addForm = (tree: ReactNode) => form(tree);
    const nameBox = (tree: ReactNode) => byPlaceholder(addForm(tree).props.children as ReactNode, t('shopping.addItem'));
    const categoryBox = (tree: ReactNode) => byName(addForm(tree).props.children as ReactNode, t('fieldName.category'), 'select');

    it('CONTROL-C0B8481448BE submitting the quick-add form adds the typed item to the open list and shows it there', async () => {
      seedShop();
      await click(byName(await screen(), /Pharmacy/, 'button'));
      const tree = await screen();
      change(nameBox(tree), '  Plasters ');
      await submit(addForm(await screen()));

      expect(actions.add).toHaveBeenCalledTimes(1);
      expect(actions.add).toHaveBeenCalledWith({ items: [{ name: 'Plasters', category: 'Other' }], listId: 'list-pharmacy' });
      const after = await screen();
      expect(shown(after, 'Plasters')).toBe(true);
      expect(shown(after, 'Aspirin')).toBe(true);
      expect(h.toasts.error).toEqual([]);
    });

    it('the quick-add form says so when the item was already on the list, and reports a refused add without losing what was typed', async () => {
      seedShop();
      change(nameBox(await screen()), 'milk');
      await submit(addForm(await screen()));
      expect(h.toasts.error).toEqual(['milk is already on your list']);
      expect(db.table('grocery_items').filter((row) => String(row.name).toLowerCase() === 'milk')).toHaveLength(1);
      expect(nameBox(await screen()).props.value).toBe('');

      actions.add.mockResolvedValueOnce({ ok: false, error: 'Could not add those items' });
      change(nameBox(await screen()), 'Butter');
      await submit(addForm(await screen()));
      expect(h.toasts.error).toEqual(['milk is already on your list', 'Could not add those items']);
      const refused = await screen();
      expect(nameBox(refused).props.value).toBe('Butter');
      expect(shown(refused, 'Butter')).toBe(false);
    });

    it('the quick-add form sends nothing for a blank name and refuses one longer than 120 characters', async () => {
      seedShop();
      change(nameBox(await screen()), '   ');
      await submit(addForm(await screen()));
      expect(actions.add).not.toHaveBeenCalled();
      expect(h.toasts.error).toEqual([]);

      change(nameBox(await screen()), 'x'.repeat(121));
      await submit(addForm(await screen()));
      expect(actions.add).not.toHaveBeenCalled();
      expect(h.toasts.error).toEqual([t('validation.itemNameTooLong', { max: 120 })]);

      change(nameBox(await screen()), 'y'.repeat(120));
      await submit(addForm(await screen()));
      expect(actions.add).toHaveBeenCalledTimes(1);
    });

    it('CONTROL-254376EE0669 the category select is named, offers the eleven aisles, and files the new item under the one picked', async () => {
      seedShop();
      const tree = await screen();
      const select = categoryBox(tree);
      expect(select.props.value).toBe('Other');
      const options = nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');
      expect(options.map((node) => node.props.value)).toEqual(['Produce', 'Dairy & Eggs', 'Meat & Seafood', 'Pantry', 'Beverages', 'Frozen', 'Household', 'Personal Care', 'Baby', 'Pet', 'Other']);
      expect(options.map((node) => text(node))).toEqual(options.map((node) => node.props.value));

      change(select, 'Frozen');
      const picked = await screen();
      expect(categoryBox(picked).props.value).toBe('Frozen');
      change(nameBox(picked), 'Peas');
      await submit(addForm(await screen()));

      expect(actions.add).toHaveBeenCalledWith({ items: [{ name: 'Peas', category: 'Frozen' }], listId: 'list-costco' });
      const after = await screen();
      const frozen = nodes(after).find((node) => node.type === 'button' && text(node).startsWith('Frozen'));
      expect(text(frozen)).toContain('1 item');
      expect(shown(after, 'Peas')).toBe(true);
      // The pick stays for the next item.
      expect(categoryBox(after).props.value).toBe('Frozen');
    });

    it('CONTROL-383FD4EDBEA3 the item box holds what is typed and is emptied once the item is added', async () => {
      seedShop();
      const tree = await screen();
      const box = nameBox(tree);
      expect(box.props.value).toBe('');
      expect(box.props.placeholder).toBe(t('shopping.addItem'));

      change(box, 'Oat milk');
      const typed = await screen();
      expect(nameBox(typed).props.value).toBe('Oat milk');
      await submit(addForm(typed));

      expect(actions.add).toHaveBeenCalledWith({ items: [{ name: 'Oat milk', category: 'Other' }], listId: 'list-costco' });
      const after = await screen();
      expect(nameBox(after).props.value).toBe('');
      expect(shown(after, 'Oat milk')).toBe(true);
    });

    it('CONTROL-C96B6C7A4AE7 the Add button is the form’s submit, appears once something is typed, and is held while the add runs', async () => {
      seedShop();
      const tree = await screen();
      const buttonsIn = (t2: ReactNode) => nodes(addForm(t2).props.children as ReactNode).filter((node) => node.type === 'button');
      expect(buttonsIn(tree)).toHaveLength(0);

      change(nameBox(tree), 'Yoghurt');
      const typed = await screen();
      const add = submitButton(typed);
      expect(buttonsIn(typed)).toEqual([add]);
      expect(text(add)).toBe(t('a11y.add'));
      expect(add.props.type).toBe('submit');
      expect(add.props.disabled).toBe(false);

      const answer = deferred<{ ok: true; listId: string; added: number; skipped: string[] }>();
      actions.add.mockImplementationOnce(() => answer.promise);
      const going = submit(addForm(typed));
      await settle();
      const during = await screen();
      expect(submitButton(during).props.disabled).toBe(true);
      await submit(addForm(during));
      expect(actions.add).toHaveBeenCalledTimes(1);

      db.seed('grocery_items', [{ list_id: 'list-costco', name: 'Yoghurt', category: 'Other' }]);
      answer.resolve({ ok: true, listId: 'list-costco', added: 1, skipped: [] });
      await going;

      const after = await screen();
      expect(buttonsIn(after)).toHaveLength(0);
      expect(shown(after, 'Yoghurt')).toBe(true);
    });
  });

  describe('the new list dialog', () => {
    async function openNew(): Promise<ReactNode> {
      await click(byName(await screen(), t('shopping.newList'), 'button'));
      return screen();
    }
    const presetGroup = (tree: ReactNode) => {
      const group = nodes(tree).find((node) => node.props.role === 'group');
      if (!group) throw new Error('no preset group');
      return group;
    };
    const presets = (tree: ReactNode) => nodes(presetGroup(tree).props.children as ReactNode).filter((node) => node.type === 'button');
    const preset = (tree: ReactNode, name: string) => {
      const found = presets(tree).find((node) => text(node).endsWith(name));
      if (!found) throw new Error(`no preset ${name}`);
      return found;
    };

    it('CONTROL-FC227A747BDB CONTROL-469B53BB475C creating a list saves it for the family, opens it, and lists it in the sidebar', async () => {
      seedShop();
      const open = await openNew();
      change(field(open, t('shopping.listName')), '  Hardware store ');
      await submit(form(await screen()));

      const made = db.table('grocery_lists').find((row) => row.name === 'Hardware store');
      expect(made).toMatchObject({ family_id: FAMILY, name: 'Hardware store', created_by: 'user-1', list_icon: '🛒', store: null });
      expect(db.table('grocery_lists')).toHaveLength(3);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      // The new list is the open one, with nothing on it yet, and is in the sidebar.
      expect(heading(after)).toEqual([t('shopping.myLists'), 'Hardware store']);
      expect(has(after, t('shopping.listIsEmpty'))).toBe(true);
      expect(allByName(after, /Hardware store/, 'button')).toHaveLength(1);
      expect(allByName(after, /Costco run/, 'button')).toHaveLength(1);
      expect(h.toasts.error).toEqual([]);
    });

    it('the new list form refuses a blank or over-long name and reports a failed save, keeping the dialog open', async () => {
      seedShop();
      const open = await openNew();
      await submit(form(open));
      expect(h.toasts.error).toEqual([t('shoppingModule.giveYourListAName')]);

      change(field(await screen(), t('shopping.listName')), 'n'.repeat(81));
      await submit(form(await screen()));
      expect(h.toasts.error).toEqual([t('shoppingModule.giveYourListAName'), t('validation.listNameTooLong', { max: 80 })]);
      expect(db.table('grocery_lists')).toHaveLength(2);

      change(field(await screen(), t('shopping.listName')), 'Bakery');
      refuseSingle = true;
      await submit(form(await screen()));
      refuseSingle = false;
      expect(h.toasts.error).toHaveLength(3);
      expect(h.toasts.error[2]).toBe(failed);
      expect(db.table('grocery_lists')).toHaveLength(2);
      const still = await screen();
      expect(dialogTitles(still)).toEqual([t('shopping.newShoppingList')]);
      expect(field(still, t('shopping.listName')).props.value).toBe('Bakery');
      expect(submitButton(still).props.disabled).toBe(false);
    });

    it('CONTROL-CCE7E530C136 closing the new list dialog takes it away and saves nothing', async () => {
      seedShop();
      const open = await openNew();
      change(field(open, t('shopping.listName')), 'Abandoned');
      const typed = await screen();
      expect(dialogTitles(typed)).toEqual([t('shopping.newShoppingList')]);
      closeDialog(typed);
      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(db.table('grocery_lists')).toHaveLength(2);
      // Reopened, it starts blank.
      expect(field(await openNew(), t('shopping.listName')).props.value).toBe('');
    });

    it('CONTROL-0BC96239C4E6 the store presets are a group named by the Quick start heading', async () => {
      seedShop();
      const open = await openNew();
      const group = presetGroup(open);
      const labelId = group.props['aria-labelledby'];
      expect(typeof labelId).toBe('string');
      const label = nodes(open).filter((node) => node.props.id === labelId);
      expect(label).toHaveLength(1);
      expect(text(label[0])).toBe(t('shopping.quickStartFromStore'));
      expect(presets(open).map((node) => text(node))).toEqual(
        ['🛒Grocery', '🏪Costco', '🟡Walmart', '🎯Target', '🌿Whole Foods', '📦Amazon Fresh', "🌺Trader Joe's", '📝Custom']);
    });

    it('the chosen store preset and the chosen icon are announced as pressed, and only those', async () => {
      seedShop();
      const open = await openNew();
      const pressed = (buttons: Node[]) => buttons.filter((node) => node.props['aria-pressed'] === true).map((node) => text(node));
      // Every one of them says whether it is the pick, so a screen reader hears a toggle and not a plain button.
      expect(presets(open).map((node) => typeof node.props['aria-pressed'])).toEqual(Array(8).fill('boolean'));
      expect(fieldButtons(open, t('shopping.icon')).map((node) => typeof node.props['aria-pressed'])).toEqual(Array(10).fill('boolean'));
      expect(pressed(presets(open))).toEqual(['🛒Grocery']);
      expect(pressed(fieldButtons(open, t('shopping.icon')))).toEqual(['🛒']);

      await click(preset(open, 'Whole Foods'));
      const picked = await screen();
      expect(pressed(presets(picked))).toEqual(['🌿Whole Foods']);
      expect(pressed(fieldButtons(picked, t('shopping.icon')))).toEqual(['🌿']);

      await click(fieldButtons(picked, t('shopping.icon'))[9]);
      const iconed = await screen();
      expect(pressed(fieldButtons(iconed, t('shopping.icon')))).toEqual(['🐾']);
      expect(pressed(presets(iconed))).toEqual(['🌿Whole Foods']);
    });

    it('CONTROL-118FA024D5D9 a store preset fills in the name and icon and files the list under that store', async () => {
      seedShop();
      const open = await openNew();
      expect(presets(open).map((node) => node.props.type)).toEqual(Array(8).fill('button'));
      await click(preset(open, 'Whole Foods'));
      const picked = await screen();
      expect(field(picked, t('shopping.listName')).props.value).toBe('Whole Foods');
      // A second pick replaces the first.
      await click(preset(picked, "Trader Joe's"));
      const repicked = await screen();
      expect(field(repicked, t('shopping.listName')).props.value).toBe("Trader Joe's");
      await submit(form(repicked));

      expect(db.table('grocery_lists').find((row) => row.name === "Trader Joe's")).toMatchObject({ list_icon: '🌺', store: 'trader_joes', family_id: FAMILY });
      const after = await screen();
      expect(heading(after)).toEqual([t('shopping.myLists'), "Trader Joe's"]);
      expect(text(byName(after, /Trader Joe's/, 'button'))).toContain('🌺');
    });

    it('CONTROL-8D6D35B68F70 the list name box is labelled, required of the form, and what is typed in it is the name saved', async () => {
      seedShop();
      const open = await openNew();
      const box = field(open, t('shopping.listName'));
      expect(box.props.value).toBe('');
      expect(box.props.placeholder).toBe(t('shopping.groceryListCostcoRun'));
      // The Field hands the input the id its label points at.
      expect(box.props.id).toBe('field');

      change(box, 'Garden centre');
      const typed = await screen();
      expect(field(typed, t('shopping.listName')).props.value).toBe('Garden centre');
      await submit(form(typed));
      expect(db.table('grocery_lists').map((row) => row.name)).toEqual(['Costco run', 'Pharmacy', 'Garden centre']);
      expect(heading(await screen())).toEqual([t('shopping.myLists'), 'Garden centre']);
    });

    it('CONTROL-CA6A194572E9 an icon button in the new list dialog picks the icon the list is saved and shown with', async () => {
      seedShop();
      const open = await openNew();
      const icons = fieldButtons(open, t('shopping.icon'));
      expect(icons.map((node) => text(node))).toEqual(['🛒', '🏪', '🎯', '📦', '🌿', '🌺', '🏠', '🍕', '💊', '🐾']);
      expect(icons.map((node) => node.props.type)).toEqual(Array(10).fill('button'));
      change(field(open, t('shopping.listName')), 'Pet shop');
      await click(icons[9]);
      await submit(form(await screen()));

      expect(db.table('grocery_lists').find((row) => row.name === 'Pet shop')).toMatchObject({ list_icon: '🐾', store: null });
      const after = await screen();
      expect(text(byName(after, /Pet shop/, 'button'))).toContain('🐾');
    });

    it('CONTROL-DAD16FC1E298 Cancel in the new list dialog closes it without saving', async () => {
      seedShop();
      const open = await openNew();
      change(field(open, t('shopping.listName')), 'Never mind');
      const cancel = byName(await screen(), t('shopping.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(db.table('grocery_lists')).toHaveLength(2);
      expect(heading(closed)).toEqual([t('shopping.myLists'), 'Costco run']);
    });

    it('CONTROL-0671C5D94014 Create List is the new list form’s submit and is held while the list is being saved', async () => {
      seedShop();
      const open = await openNew();
      change(field(open, t('shopping.listName')), 'Butcher');
      const typed = await screen();
      const create = submitButton(typed);
      expect(text(create)).toBe(t('shopping.createList'));
      expect(create.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });

      const release = deferred<void>();
      gate = release.promise;
      const going = submit(form(typed));
      await settle();
      gate = null;
      const during = await screen();
      expect(submitButton(during).props).toMatchObject({ disabled: true, 'data-loading': true });
      // A second submit while the first is out does not make a second list.
      await submit(form(during));

      release.resolve();
      await going;
      expect(db.table('grocery_lists').filter((row) => row.name === 'Butcher')).toHaveLength(1);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(heading(after)).toEqual([t('shopping.myLists'), 'Butcher']);
    });
  });

  describe('the edit list dialog', () => {
    async function openEdit(): Promise<ReactNode> {
      await click(byName(await screen(), t('shopping.editList'), 'button'));
      return screen();
    }

    it('CONTROL-B4625D4CA5B6 CONTROL-366FC592A9C6 saving the edit form renames the list in the database, the sidebar and the header', async () => {
      seedShop();
      const open = await openEdit();
      change(field(open, t('shopping.listName')), ' Warehouse club ');
      await submit(form(await screen()));

      expect(listRow('list-costco')).toMatchObject({ name: 'Warehouse club', list_icon: '🏪', store: 'costco' });
      expect(listRow('list-pharmacy')).toMatchObject({ name: 'Pharmacy' });
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(heading(after)).toEqual([t('shopping.myLists'), 'Warehouse club']);
      expect(allByName(after, /Warehouse club/, 'button')).toHaveLength(1);
      expect(has(after, 'Costco run')).toBe(false);
      // Its items are still under it.
      expect(shown(after, 'Milk')).toBe(true);
      expect(h.toasts.error).toEqual([]);
    });

    it('the edit form refuses a blank or over-long name and reports a failed or unwritten save, keeping the dialog open', async () => {
      seedShop();
      const open = await openEdit();
      change(field(open, t('shopping.listName')), '   ');
      await submit(form(await screen()));
      expect(h.toasts.error).toEqual([t('shoppingModule.giveYourListAName')]);

      change(field(await screen(), t('shopping.listName')), 'n'.repeat(81));
      await submit(form(await screen()));
      expect(h.toasts.error[1]).toBe(t('validation.listNameTooLong', { max: 80 }));

      change(field(await screen(), t('shopping.listName')), 'Renamed');
      h.fault = (table, calls) => (table === 'grocery_lists' && calls.includes('update') ? fail : null);
      await submit(form(await screen()));
      expect(h.toasts.error[2]).toBe(failed);
      h.fault = null;

      // A write that reached no row (RLS, or the list is gone) is not "saved".
      const kept = db.table('grocery_lists').slice();
      db.replace('grocery_lists', kept.filter((row) => row.id !== 'list-costco'));
      await submit(form(await screen()));
      expect(h.toasts.error).toHaveLength(4);
      expect(h.toasts.error[3]).toBe(t('errors.thatChangeWasNotSaved'));
      db.replace('grocery_lists', kept);

      expect(listRow('list-costco')).toMatchObject({ name: 'Costco run' });
      const still = await screen();
      expect(dialogTitles(still)).toEqual([t('shopping.editList')]);
      expect(field(still, t('shopping.listName')).props.value).toBe('Renamed');
      expect(submitButton(still).props.disabled).toBe(false);
    });

    it('CONTROL-8F0DEBF80ECB closing the edit dialog takes it away and leaves the list as it was', async () => {
      seedShop();
      const open = await openEdit();
      change(field(open, t('shopping.listName')), 'Unsaved');
      const typed = await screen();
      expect(dialogTitles(typed)).toEqual([t('shopping.editList')]);
      closeDialog(typed);
      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(listRow('list-costco')).toMatchObject({ name: 'Costco run' });
      expect(heading(closed)).toEqual([t('shopping.myLists'), 'Costco run']);
      // Reopened, it shows the saved name again, not the abandoned draft.
      expect(field(await openEdit(), t('shopping.listName')).props.value).toBe('Costco run');
    });

    it('CONTROL-5E1017DF3FE0 the edit dialog’s name box starts with the list’s name and what is typed in it is the name saved', async () => {
      seedShop();
      await click(byName(await screen(), /Pharmacy/, 'button'));
      const open = await openEdit();
      const box = field(open, t('shopping.listName'));
      expect(box.props.value).toBe('Pharmacy');
      expect(box.props.id).toBe('field');

      change(box, 'Chemist');
      const typed = await screen();
      expect(field(typed, t('shopping.listName')).props.value).toBe('Chemist');
      await submit(form(typed));
      expect(listRow('list-pharmacy')).toMatchObject({ name: 'Chemist', list_icon: '💊' });
      expect(listRow('list-costco')).toMatchObject({ name: 'Costco run' });
      expect(heading(await screen())).toEqual([t('shopping.myLists'), 'Chemist']);
    });

    it('CONTROL-EB2528154817 an icon button in the edit dialog changes the icon the list is saved and shown with', async () => {
      seedShop();
      const open = await openEdit();
      const icons = fieldButtons(open, t('shopping.icon'));
      expect(icons.map((node) => text(node))).toEqual(['🛒', '🏪', '🎯', '📦', '🌿', '🌺', '🏠', '🍕', '💊', '🐾']);
      expect(icons.map((node) => node.props.type)).toEqual(Array(10).fill('button'));
      // The list's own icon is the pressed one, until another is picked.
      expect(icons.filter((node) => node.props['aria-pressed'] === true).map((node) => text(node))).toEqual(['🏪']);
      expect(icons.map((node) => typeof node.props['aria-pressed'])).toEqual(Array(10).fill('boolean'));
      await click(icons[7]);
      expect(fieldButtons(await screen(), t('shopping.icon')).filter((node) => node.props['aria-pressed'] === true).map((node) => text(node))).toEqual(['🍕']);
      await submit(form(await screen()));

      expect(listRow('list-costco')).toMatchObject({ name: 'Costco run', list_icon: '🍕' });
      const after = await screen();
      expect(text(byName(after, /Costco run/, 'button'))).toContain('🍕');
      expect(text(byName(after, /Costco run/, 'button'))).not.toContain('🏪');
    });

    it('CONTROL-E0EB19C3F6E9 Archive stamps the list archived, takes it off the page, opens the next list, and reports a refusal', async () => {
      seedShop();
      const open = await openEdit();
      const archive = byName(open, t('shopping.archive'), 'button');
      expect(archive.props.type).toBe('button');
      await click(archive);
      await settle();

      // It asked first, naming the list and saying it does not come back.
      expect(reader.asked).toEqual([{
        title: 'Archive “Costco run”?',
        body: t('shoppingModule.archiveBody'),
        confirmLabel: t('shopping.archive'),
      }]);
      expect(typeof listRow('list-costco')!.archived_at).toBe('string');
      expect(Number.isNaN(Date.parse(String(listRow('list-costco')!.archived_at)))).toBe(false);
      expect(listRow('list-pharmacy')!.archived_at).toBeNull();
      expect(h.toasts.success).toEqual([t('shoppingModule.listArchived')]);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Costco run')).toBe(false);
      expect(heading(after)).toEqual([t('shopping.myLists'), 'Pharmacy']);
      expect(shown(after, 'Aspirin')).toBe(true);
      expect(shown(after, 'Milk')).toBe(false);

      // Refused by the database: said so, and the list stays.
      h.fault = (table, calls) => (table === 'grocery_lists' && calls.includes('update') ? fail : null);
      await click(byName(await openEdit(), t('shopping.archive'), 'button'));
      await settle();
      expect(h.toasts.error).toEqual([failed]);
      h.fault = null;
      expect(listRow('list-pharmacy')!.archived_at).toBeNull();
      expect(h.toasts.success).toHaveLength(1);
      expect(heading(await screen())).toEqual([t('shopping.myLists'), 'Pharmacy']);
    });

    it('Archive asks before it archives, and a family that says no keeps the list and the open dialog', async () => {
      seedShop();
      h.confirmAnswer = false;
      await click(byName(await openEdit(), t('shopping.archive'), 'button'));
      await settle();

      expect(reader.asked).toHaveLength(1);
      expect(reader.asked[0].title).toBe(t('shoppingModule.archiveNamed', { name: 'Costco run' }));
      expect(reader.asked[0].body).toBe('The list and everything on it will disappear from your lists. Bubaly has no way to bring an archived list back.');
      expect(listRow('list-costco')!.archived_at).toBeNull();
      expect(h.calls.some((call) => call.table === 'grocery_lists' && call.calls.includes('update'))).toBe(false);
      expect(h.toasts).toEqual({ success: [], error: [] });
      const after = await screen();
      expect(dialogTitles(after)).toEqual([t('shopping.editList')]);
      expect(heading(after)).toEqual([t('shopping.myLists'), 'Costco run']);
      expect(shown(after, 'Milk')).toBe(true);
    });

    it('CONTROL-2798D8B6E321 Cancel in the edit dialog closes it without saving', async () => {
      seedShop();
      const open = await openEdit();
      change(field(open, t('shopping.listName')), 'Never mind');
      const cancel = byName(await screen(), t('shopping.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(listRow('list-costco')).toMatchObject({ name: 'Costco run' });
      expect(heading(closed)).toEqual([t('shopping.myLists'), 'Costco run']);
    });

    it('CONTROL-C5E48638DA71 Save is the edit form’s submit and is held while the change is being saved', async () => {
      seedShop();
      const open = await openEdit();
      change(field(open, t('shopping.listName')), 'Bulk buy');
      const typed = await screen();
      const save = submitButton(typed);
      expect(text(save)).toBe(t('shopping.save'));
      expect(save.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });

      const release = deferred<void>();
      gate = release.promise;
      const going = submit(form(typed));
      await settle();
      gate = null;
      expect(submitButton(await screen()).props).toMatchObject({ disabled: true, 'data-loading': true });
      expect(listRow('list-costco')).toMatchObject({ name: 'Costco run' });

      release.resolve();
      await going;
      expect(listRow('list-costco')).toMatchObject({ name: 'Bulk buy' });
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(heading(after)).toEqual([t('shopping.myLists'), 'Bulk buy']);
    });
  });

  describe('the bought dialog', () => {
    async function openBought(): Promise<ReactNode> {
      await click(byName(await screen(), t('shoppingModule.bought'), 'button'));
      return screen();
    }
    const boughtLines = (tree: ReactNode) => nodes(dialogs(tree)[0]).filter((node) => node.type === 'li').map((node) => text(node));
    const stocked = (count: number) => t('shoppingModule.putItemsInYourPantry', { count });

    it('CONTROL-1779FFCD21D6 CONTROL-B0D041FD4919 submitting with no total puts the ticked items in the pantry, records no purchase, and takes them off the list', async () => {
      seedShop();
      const open = await openBought();
      expect(has(open, t('shoppingModule.theseGoIntoYourPantry'))).toBe(true);
      expect(has(open, t('shoppingModule.leaveTheTotalBlankIf'))).toBe(true);
      await submit(form(open));

      expect(actions.recordTrip).toHaveBeenCalledTimes(1);
      expect(actions.recordTrip).toHaveBeenCalledWith({ listId: 'list-costco', amount: null, merchant: null });
      expect(h.toasts.success).toEqual([stocked(2)]);
      expect(h.toasts.error).toEqual([]);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(shown(after, 'Bread')).toBe(false);
      expect(shown(after, 'Rice')).toBe(false);
      expect(shown(after, 'Milk')).toBe(true);
      expect(allByName(after, t('shoppingModule.bought'), 'button')).toHaveLength(0);
    });

    it('a shop where some lines did not land says which, keeps the dialog and the total, and shows only what is left to retry', async () => {
      seedShop();
      const open = await openBought();
      change(field(open, t('shoppingModule.totalSpent')), '18');
      actions.recordTrip.mockImplementationOnce(async () => {
        drop('grocery_items', (row) => row.id !== 'item-bread');
        return {
          ok: true, pantryUpdated: ['Bread'], pantryFailed: [{ name: 'Rice', error: 'refused' }],
          clearFailed: [{ name: 'Rice', error: 'refused' }], unitMismatch: [{ name: 'Bread', bought: '1 loaf', stocked: 'g' }],
          cleared: 1, purchaseRecorded: false,
        };
      });
      await submit(form(await screen()));

      expect(h.toasts.error).toEqual([
        t('shoppingModule.couldNotPutTheseIn', { names: 'Rice' }),
        t('shoppingModule.theseAreInYourPantry', { names: 'Rice' }),
        t('shoppingModule.countTheseInThePantry', { names: 'Bread (1 loaf → g)' }),
      ]);
      expect(h.toasts.success).toEqual([stocked(1)]);
      const still = await screen();
      expect(dialogTitles(still)).toEqual([t('shoppingModule.bought')]);
      expect(boughtLines(still)).toEqual(['Rice']);
      expect(field(still, t('shoppingModule.totalSpent')).props.value).toBe('18');
      expect(submitButton(still).props.disabled).toBe(false);
    });

    it('a shop the server refuses is reported and leaves the dialog open with the items still ticked', async () => {
      seedShop();
      const open = await openBought();
      actions.recordTrip.mockResolvedValueOnce({ ok: false, error: 'Could not record that shopping trip' });
      await submit(form(open));
      expect(h.toasts.error).toEqual(['Could not record that shopping trip']);
      expect(h.toasts.success).toEqual([]);
      const still = await screen();
      expect(dialogTitles(still)).toEqual([t('shoppingModule.bought')]);
      expect(boughtLines(still)).toEqual(['Bread', 'Rice']);
      expect(submitButton(still).props.disabled).toBe(false);
    });

    it('CONTROL-B66B960C4F1E closing the bought dialog takes it away and records nothing', async () => {
      seedShop();
      const open = await openBought();
      change(field(open, t('shoppingModule.totalSpent')), '55');
      const typed = await screen();
      expect(dialogTitles(typed)).toEqual([t('shoppingModule.bought')]);
      closeDialog(typed);
      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(actions.recordTrip).not.toHaveBeenCalled();
      expect(shown(closed, 'Bread')).toBe(true);
      // Reopened, the abandoned total is not carried over.
      expect(field(await openBought(), t('shoppingModule.totalSpent')).props.value).toBe('');
    });

    it('CONTROL-CE8FF5D4FE79 the Total spent box is labelled, takes a decimal comma, and a typed total is what gets recorded as the purchase', async () => {
      seedShop();
      const open = await openBought();
      const box = field(open, t('shoppingModule.totalSpent'));
      expect(box.props).toMatchObject({ value: '', inputMode: 'decimal', placeholder: t('shoppingModule.optional'), id: 'field' });

      // Not a total: nothing is sent.
      change(box, 'lots');
      await submit(form(await screen()));
      change(field(await screen(), t('shoppingModule.totalSpent')), '0');
      await submit(form(await screen()));
      change(field(await screen(), t('shoppingModule.totalSpent')), '-4');
      await submit(form(await screen()));
      expect(h.toasts.error).toEqual(Array(3).fill(t('shoppingModule.enterATotalAboveZero')));
      expect(actions.recordTrip).not.toHaveBeenCalled();
      expect(dialogTitles(await screen())).toEqual([t('shoppingModule.bought')]);

      change(field(await screen(), t('shoppingModule.totalSpent')), ' 42,50 ');
      const typed = await screen();
      expect(field(typed, t('shoppingModule.totalSpent')).props.value).toBe(' 42,50 ');
      await submit(form(typed));

      expect(actions.recordTrip).toHaveBeenCalledTimes(1);
      expect(actions.recordTrip).toHaveBeenCalledWith({ listId: 'list-costco', amount: 42.5, merchant: null });
      expect(h.toasts.success).toEqual([`${stocked(2)} ${t('shoppingModule.purchaseRecordedOnTheHousehold')}`]);
      expect(dialogs(await screen())).toHaveLength(0);
    });

    it('a total that could not be recorded is said beside what did reach the pantry', async () => {
      seedShop();
      const open = await openBought();
      change(field(open, t('shoppingModule.totalSpent')), '12.75');
      actions.recordTrip.mockImplementationOnce(async () => {
        drop('grocery_items', (row) => !row.is_checked);
        return { ok: true, pantryUpdated: ['Bread', 'Rice'], pantryFailed: [], clearFailed: [], unitMismatch: [], cleared: 2, purchaseRecorded: false, purchaseError: 'no account to charge' };
      });
      await submit(form(await screen()));
      expect(actions.recordTrip).toHaveBeenCalledWith({ listId: 'list-costco', amount: 12.75, merchant: null });
      expect(h.toasts.error).toEqual([`${stocked(2)} ${t('shoppingModule.thePurchaseWasNotRecorded', { reason: 'no account to charge' })}`]);
      expect(h.toasts.success).toEqual([]);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(shown(after, 'Bread')).toBe(false);
    });

    it('CONTROL-9B4FEC781D9E the Store box is labelled and the store typed in it is sent, trimmed, with the purchase', async () => {
      seedShop();
      const open = await openBought();
      const box = field(open, t('shoppingModule.store'));
      expect(box.props).toMatchObject({ value: '', placeholder: t('shoppingModule.optional'), id: 'field' });

      change(box, '  Corner shop ');
      change(field(open, t('shoppingModule.totalSpent')), '9');
      const typed = await screen();
      expect(field(typed, t('shoppingModule.store')).props.value).toBe('  Corner shop ');
      await submit(form(typed));

      expect(actions.recordTrip).toHaveBeenCalledWith({ listId: 'list-costco', amount: 9, merchant: 'Corner shop' });
      expect(dialogs(await screen())).toHaveLength(0);
    });

    it('CONTROL-7514CE465857 Cancel in the bought dialog closes it and records nothing', async () => {
      seedShop();
      const open = await openBought();
      const cancel = byName(open, t('shopping.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      const closed = await screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(actions.recordTrip).not.toHaveBeenCalled();
      expect(shown(closed, 'Bread')).toBe(true);
      expect(shown(closed, 'Rice')).toBe(true);
    });

    it('CONTROL-9AF1923774F4 Put it in the pantry is the bought form’s submit and is held while the shop is being recorded', async () => {
      seedShop();
      const open = await openBought();
      const put = submitButton(open);
      expect(text(put)).toBe(t('shoppingModule.putItInThePantry'));
      expect(put.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });

      const answer = deferred<Row>();
      actions.recordTrip.mockImplementationOnce(() => answer.promise);
      const going = submit(form(open));
      await settle();
      const during = await screen();
      expect(submitButton(during).props).toMatchObject({ disabled: true, 'data-loading': true });
      // A second submit while the first is out does not record the shop twice.
      await submit(form(during));
      expect(actions.recordTrip).toHaveBeenCalledTimes(1);

      drop('grocery_items', (row) => !row.is_checked);
      answer.resolve({ ok: true, pantryUpdated: ['Bread', 'Rice'], pantryFailed: [], clearFailed: [], unitMismatch: [], cleared: 2, purchaseRecorded: false });
      await going;
      expect(h.toasts.success).toEqual([stocked(2)]);
      const after = await screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(shown(after, 'Bread')).toBe(false);
    });
  });
});
