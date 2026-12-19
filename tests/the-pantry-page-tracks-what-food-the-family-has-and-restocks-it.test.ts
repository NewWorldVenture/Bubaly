// components/modules/pantry-module.tsx — the Pantry page. A family keeps what
// is in the pantry, fridge and freezer (pantry_items): how much, where, when it
// expires and when it counts as running low; and sends what is expiring or low
// to the grocery list. Every control on the page and in its editor is driven
// here the way a user would: click, type, pick, submit; and the outcome is read
// back from the database, the screen and the toasts.
//
// The REAL PantryModule, its real server actions (pantry/actions.ts) and the
// real service behind them, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase clients, the session, app context, toast,
// confirm, the locale provider, the UI primitives (plain host elements) and the
// grocery action (another page's write path).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
// The session a server action resolves first: it can be held (a slow network)
// or made to throw (no network at all), which is how a server action rejects.
const session = vi.hoisted(() => ({
  hold: null as Promise<void> | null,
  down: null as Error | null,
  confirms: [] as { title: string; body?: string }[],
}));
const grocery = vi.hoisted(() => ({ add: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// As the harness's confirmModule, and it keeps what was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { session.confirms.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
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
vi.mock('@/components/ui/card', async () => {
  const { createElement: el } = await import('react');
  return { Card: ({ children }: { children?: ReactNode }) => el('section', null, children) };
});
// The pantry's server actions run for real, as the signed-in parent, on the same database.
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => {
    if (session.hold) await session.hold;
    if (session.down) throw session.down;
    return { user: { id: h.app.userId }, active: {
      familyId: h.app.familyId, role: 'parent', member: { id: 'member-1' }, family: { timezone: 'UTC', name: 'Fixture family' },
    } };
  },
}));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => h.db }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/app/(app)/dashboard/grocery/actions', () => ({ addGroceryItemsAction: grocery.add }));

const { PantryModule } = await import('@/components/modules/pantry-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
// The service words a database failure itself; these tests hold only that the reason reaches the user.
const fail = { code: 'XX000', message: 'database unavailable' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

// The family's day is 2026-10-10. Milk expires in two days ("use it soon"),
// rice is a staple at or under its threshold ("running low"), peas are neither.
const MILK = { id: 'milk', name: 'Milk', quantity: 2, unit: 'gal', location: 'fridge', category: 'Dairy & Eggs', expires_at: '2026-10-12', low_threshold: null, is_staple: false, notes: null };
const RICE = { id: 'rice', name: 'Rice', quantity: 1, unit: 'bag', location: 'pantry', category: 'Pantry', expires_at: null, low_threshold: 2, is_staple: true, notes: 'Basmati' };
const PEAS = { id: 'peas', name: 'Peas', quantity: 4, unit: null, location: 'freezer', category: 'Frozen', expires_at: '2027-01-01', low_threshold: null, is_staple: false, notes: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.family = { ...h.app.family, timezone: 'UTC' };
  session.hold = null; session.down = null; session.confirms = [];
  grocery.add.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function seed(...rows: Record<string, unknown>[]) {
  db.seed('pantry_items', rows.map((row) => ({ family_id: h.app.familyId, ...row })));
}
const stored = (id: string) => db.table('pantry_items').find((row) => row.id === id);
const named = (name: string) => db.table('pantry_items').find((row) => row.name === name);
const failing = (method: string) => { faultOn = (table, calls) => (table === 'pantry_items' && calls.some((c) => c.method === method) ? fail : null); };

const screen = (): ReactNode => render(h.hooks, createElement(PantryModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);

/** One item's row in the inventory: the innermost block holding its name and its own − button. */
function row(tree: ReactNode, name: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div' && text(node).includes(name) && allByName(node, t('pantry.decrease')).length === 1);
  if (!found.length) throw new Error(`no inventory row for ${name}`);
  return found[found.length - 1];
}
/** A card (Use it soon, Running low, a location) by its heading. */
function card(tree: ReactNode, heading: string): Node {
  const found = nodes(tree).find((node) => node.type === 'section' && nodes(node).some((n) => n.type === 'h2' && text(n).includes(heading)));
  if (!found) throw new Error(`no card headed ${heading}`);
  return found;
}
/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const stapleLabel = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'label' && text(node).includes(t('pantry.stapleAlwaysKeepThisStocked')))!;
const stapleBox = (tree: ReactNode) => nodes(stapleLabel(tree)).find((node) => node.type === 'input' && node.props.type === 'checkbox')!;
const tick = (box: Node, checked: boolean) => (box.props.onChange as (event: unknown) => void)({ target: { checked } });

async function openAdd(): Promise<ReactNode> {
  await click(byName(screen(), new RegExp(`${t('pantry.addItem')}$`), 'button'));
  return screen();
}
async function openEdit(name: string): Promise<ReactNode> {
  await click(byName(row(screen(), name), t('pantry.edit'), 'button'));
  return screen();
}

describe('the pantry page', () => {
  it('CONTROL-2607011E8E5E a failed read shows the error with a retry that re-reads the pantry', async () => {
    seed(MILK);
    h.readErrors = { pantry_items: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain('network down');
    expect(has(broken, 'Milk')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['pantry_items']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Milk')).toBe(true);
  });

  it('counts what is tracked, expiring, expired and low by the FAMILY\'s day', () => {
    // 15:00 UTC on the 10th is already the 11th in Tokyo: milk dated the 10th is expired there.
    h.app.family = { ...h.app.family, timezone: 'Asia/Tokyo' };
    seed({ ...MILK, expires_at: '2026-10-10' }, RICE, PEAS);
    const tree = screen();
    const stat = (label: string) => text(nodes(tree).find((node) => node.props.className === 'stat-card' && text(node).includes(label)));
    expect(stat(t('pantryModule.stat.itemsTracked'))).toContain('3');
    expect(stat(t('pantryModule.stat.expired'))).toContain('1');
    expect(stat(t('pantry.runningLow'))).toContain('1');
    expect(text(row(tree, 'Milk'))).toContain('Expired yesterday');
  });

  it('CONTROL-9147F4CB5D7C the header Add item button opens a blank Add pantry item editor, even after an edit', async () => {
    seed(MILK);
    expect(dialogs(screen())).toHaveLength(0);
    // An edit first, so a stale "editing" item would show.
    const editing = await openEdit('Milk');
    await click(byName(editing, t('pantry.cancel'), 'button'));

    const tree = await openAdd();

    expect(dialogTitles(tree)).toEqual([t('dialogTitle.addPantryItem')]);
    expect(field(tree, t('pantry.itemName')).props.defaultValue).toBe('');
    expect(field(tree, t('pantry.quantity')).props.defaultValue).toBe(1);
  });

  it('CONTROL-D4EE3630E105 an empty pantry offers Add your first item, which opens the editor', async () => {
    const empty = screen();
    expect(has(empty, t('pantry.yourPantryIsEmpty'))).toBe(true);

    await click(byName(empty, new RegExp(t('pantry.addYourFirstItem')), 'button'));

    const tree = screen();
    expect(dialogTitles(tree)).toEqual([t('dialogTitle.addPantryItem')]);
    await submit(form(tree), { name: 'Flour' });
    expect(named('Flour')).toMatchObject({ name: 'Flour', quantity: 1, location: 'pantry' });
    const after = screen();
    expect(has(after, t('pantry.yourPantryIsEmpty'))).toBe(false);
    expect(text(row(after, 'Flour'))).toContain('Flour');
  });

  describe('sending food to the grocery list', () => {
    it('CONTROL-CB0DCDDE19CD Restock all sends the expiring items to the grocery list and says what was added, already there, or refused', async () => {
      seed(MILK, RICE, PEAS);
      grocery.add.mockResolvedValue({ ok: true, listId: 'list-1', added: 1, skipped: [] });
      const soon = card(screen(), t('pantry.useItSoon'));
      expect(text(soon)).toContain('Milk');
      expect(text(soon)).not.toContain('Peas');

      await click(byName(soon, new RegExp(t('pantry.restockAll')), 'button'));

      expect(grocery.add.mock.calls).toEqual([[{ items: [{ name: 'Milk', quantity: '1 gal', category: 'Dairy & Eggs' }] }]]);
      expect(h.toasts.success).toEqual(['Added 1 item to your grocery list']);

      // Everything was on the list already: a warning, not a cheerful "added".
      grocery.add.mockResolvedValue({ ok: true, listId: 'list-1', added: 0, skipped: ['Milk'] });
      await click(byName(card(screen(), t('pantry.useItSoon')), new RegExp(t('pantry.restockAll')), 'button'));
      expect(h.toasts.error).toEqual(['Milk is already on your list']);

      grocery.add.mockResolvedValue({ ok: false, error: 'Only parents can add groceries.' });
      await click(byName(card(screen(), t('pantry.useItSoon')), new RegExp(t('pantry.restockAll')), 'button'));
      expect(h.toasts.error).toEqual(['Milk is already on your list', 'Only parents can add groceries.']);
      expect(h.toasts.success).toHaveLength(1);
    });

    it('CONTROL-EA90FABB7A6E Add all to grocery list sends the low items at their restock amount and reports a refusal', async () => {
      seed(MILK, RICE, PEAS);
      grocery.add.mockResolvedValue({ ok: true, listId: 'list-1', added: 1, skipped: [] });
      const low = card(screen(), t('pantry.runningLow'));
      expect(text(low)).toContain('Rice');
      expect(text(low)).toContain('1 bag');
      expect(text(low)).not.toContain('Milk');

      await click(byName(low, new RegExp(t('pantry.addAllToGroceryList')), 'button'));

      expect(grocery.add.mock.calls).toEqual([[{ items: [{ name: 'Rice', quantity: '2 bag', category: 'Pantry' }] }]]);
      expect(h.toasts.success).toEqual(['Added 1 item to your grocery list']);

      grocery.add.mockResolvedValue({ ok: false, error: 'Could not add those items.' });
      await click(byName(card(screen(), t('pantry.runningLow')), new RegExp(t('pantry.addAllToGroceryList')), 'button'));
      expect(h.toasts.error).toEqual(['Could not add those items.']);
    });
  });

  describe('an item in the lists', () => {
    it('CONTROL-CF5FC204A43B Used it up takes an expiring item out of the pantry and off the screen, and reports a failed removal', async () => {
      seed(MILK, RICE);
      const usedUp = (tree: ReactNode) => nodes(card(tree, t('pantry.useItSoon'))).filter((node) => node.type === 'button' && node.props.title === t('pantry.usedItUp'));
      expect(usedUp(screen())).toHaveLength(1);

      failing('delete');
      await click(usedUp(screen())[0]);
      expect(h.toasts.error).toEqual([expect.stringMatching(/\S/)]);
      expect(h.toasts.success).toEqual([]);
      expect(stored('milk')).toBeTruthy();
      expect(has(screen(), 'Milk')).toBe(true);

      faultOn = null;
      await click(usedUp(screen())[0]);
      expect(stored('milk')).toBeUndefined();
      expect(stored('rice')).toBeTruthy();
      expect(h.toasts.success).toEqual([t('pantryModule.removed')]);
      const after = screen();
      expect(has(after, 'Milk')).toBe(false);
      expect(has(after, t('pantry.useItSoon'))).toBe(false);
    });

    it('CONTROL-4FA60B97BC72 the − button takes one off that item only, on the screen and in the database', async () => {
      seed(MILK, PEAS);
      const minus = byName(row(screen(), 'Milk'), t('pantry.decrease'), 'button');

      await click(minus);

      expect(stored('milk')).toMatchObject({ quantity: 1, unit: 'gal' });
      expect(stored('peas')).toMatchObject({ quantity: 4 });
      const after = screen();
      expect(text(row(after, 'Milk'))).toContain('1 gal');
      expect(text(row(after, 'Peas'))).toContain('4');
      expect(h.toasts.error).toEqual([]);

      // Another member's +1 landed since this screen was drawn: the tap is a
      // delta on what the pantry holds NOW, not a total from the stale screen.
      stored('milk')!.quantity = 6;
      await click(byName(row(after, 'Milk'), t('pantry.decrease'), 'button'));
      expect(stored('milk')).toMatchObject({ quantity: 5 });
      expect(text(row(screen(), 'Milk'))).toContain('5 gal');
    });

    it('CONTROL-091613672840 the + button adds one to that item only, and a failed change is reported and not shown', async () => {
      seed(MILK, PEAS);

      await click(byName(row(screen(), 'Milk'), t('pantry.increase'), 'button'));

      expect(stored('milk')).toMatchObject({ quantity: 3, unit: 'gal' });
      expect(stored('peas')).toMatchObject({ quantity: 4 });
      expect(text(row(screen(), 'Milk'))).toContain('3 gal');

      failing('update');
      await click(byName(row(screen(), 'Peas'), t('pantry.increase'), 'button'));
      expect(h.toasts.error).toEqual([expect.stringMatching(/\S/)]);
      expect(stored('peas')).toMatchObject({ quantity: 4 });
      expect(text(row(screen(), 'Peas'))).toContain('4');
    });

    it('CONTROL-8E6CD9D1E775 the Edit button opens the editor on that item with what it holds', async () => {
      seed(MILK, RICE);

      const tree = await openEdit('Rice');

      expect(dialogTitles(tree)).toEqual([t('dialogTitle.editItem')]);
      expect(field(tree, t('pantry.itemName')).props.defaultValue).toBe('Rice');
      expect(field(tree, t('pantry.location')).props.defaultValue).toBe('pantry');
      expect(field(tree, t('pantry.category')).props.defaultValue).toBe('Pantry');
      expect(field(tree, t('pantry.quantity')).props.defaultValue).toBe(1);
      expect(field(tree, t('pantry.unit')).props.defaultValue).toBe('bag');
      expect(field(tree, t('pantry.lowAt')).props.defaultValue).toBe(2);
      expect(field(tree, t('pantry.notes')).props.defaultValue).toBe('Basmati');
      expect(stapleBox(tree).props.checked).toBe(true);
    });

    it('CONTROL-EFA655EA382D the Remove button deletes that item only, clears it from the screen, and reports a failed removal', async () => {
      seed(MILK, RICE);

      failing('delete');
      await click(byName(row(screen(), 'Rice'), t('pantry.remove'), 'button'));
      expect(h.toasts.error).toEqual([expect.stringMatching(/\S/)]);
      expect(stored('rice')).toBeTruthy();
      expect(has(screen(), 'Rice')).toBe(true);

      faultOn = null;
      await click(byName(row(screen(), 'Rice'), t('pantry.remove'), 'button'));
      expect(stored('rice')).toBeUndefined();
      expect(stored('milk')).toBeTruthy();
      expect(h.toasts.success).toEqual([t('pantryModule.removed')]);
      const after = screen();
      expect(has(after, 'Rice')).toBe(false);
      expect(has(after, 'Milk')).toBe(true);
    });
  });

  describe('removing asks first', () => {
    it('the Remove button asks, naming the item, and a declined question removes nothing', async () => {
      seed(MILK, RICE);
      h.confirmAnswer = false;

      await click(byName(row(screen(), 'Rice'), t('pantry.remove'), 'button'));

      expect(session.confirms).toEqual([{ title: t('confirm.removeNamed', { name: 'Rice' }), body: t('confirm.cannotBeUndone') }]);
      expect(session.confirms[0].title).toBe('Remove “Rice”?');
      expect(stored('rice')).toMatchObject(RICE);
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(has(screen(), 'Rice')).toBe(true);

      h.confirmAnswer = true;
      await click(byName(row(screen(), 'Rice'), t('pantry.remove'), 'button'));
      expect(session.confirms).toHaveLength(2);
      expect(stored('rice')).toBeUndefined();
      expect(has(screen(), 'Rice')).toBe(false);
    });

    it('Used it up asks, naming the item, and a declined question removes nothing', async () => {
      seed(MILK, RICE);
      h.confirmAnswer = false;
      const usedUp = (tree: ReactNode) => nodes(card(tree, t('pantry.useItSoon'))).filter((node) => node.type === 'button' && node.props.title === t('pantry.usedItUp'));

      await click(usedUp(screen())[0]);

      expect(session.confirms).toEqual([{ title: t('confirm.removeNamed', { name: 'Milk' }), body: t('confirm.cannotBeUndone') }]);
      expect(stored('milk')).toMatchObject(MILK);
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(text(card(screen(), t('pantry.useItSoon')))).toContain('Milk');

      h.confirmAnswer = true;
      await click(usedUp(screen())[0]);
      expect(stored('milk')).toBeUndefined();
      expect(has(screen(), 'Milk')).toBe(false);
    });
  });

  describe('when the server cannot be reached at all', () => {
    const offline = () => new TypeError('Failed to fetch');

    it('the − and + buttons say the item could not be updated and leave the count alone', async () => {
      seed(MILK);
      session.down = offline();

      await click(byName(row(screen(), 'Milk'), t('pantry.decrease'), 'button'));
      await click(byName(row(screen(), 'Milk'), t('pantry.increase'), 'button'));

      const reason = describeDbError(session.down, t('actions.couldNotUpdateThatItem'));
      expect(reason).toMatch(/\S/);
      expect(h.toasts.error).toEqual([reason, reason]);
      expect(stored('milk')).toMatchObject({ quantity: 2 });
      expect(text(row(screen(), 'Milk'))).toContain('2 gal');
    });

    it('the Remove and Used it up buttons say the item could not be removed and keep it', async () => {
      seed(MILK);
      session.down = offline();

      await click(byName(row(screen(), 'Milk'), t('pantry.remove'), 'button'));
      await click(nodes(card(screen(), t('pantry.useItSoon'))).filter((node) => node.type === 'button' && node.props.title === t('pantry.usedItUp'))[0]);

      const reason = describeDbError(session.down, t('actions.couldNotRemoveThatItem'));
      expect(h.toasts.error).toEqual([reason, reason]);
      expect(h.toasts.success).toEqual([]);
      expect(stored('milk')).toMatchObject(MILK);
      expect(has(screen(), 'Milk')).toBe(true);
    });

    it('Restock all and Add all to grocery list say the items could not be added', async () => {
      seed(MILK, RICE);
      const down = offline();
      grocery.add.mockRejectedValue(down);

      await click(byName(card(screen(), t('pantry.useItSoon')), new RegExp(t('pantry.restockAll')), 'button'));
      await click(byName(card(screen(), t('pantry.runningLow')), new RegExp(t('pantry.addAllToGroceryList')), 'button'));

      const reason = describeDbError(down, t('actions.couldNotAddThoseItems'));
      expect(h.toasts.error).toEqual([reason, reason]);
      expect(h.toasts.success).toEqual([]);
      expect(grocery.add).toHaveBeenCalledTimes(2);
    });
  });

  describe('the item editor', () => {
    it('CONTROL-E94AD5D6AED5 the dialog is titled for adding or editing and its own close dismisses it without saving', async () => {
      seed(MILK);
      const adding = await openAdd();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addPantryItem')]);
      (dialogs(adding)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const editing = await openEdit('Milk');
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editItem')]);
      (dialogs(editing)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('pantry_items')).toHaveLength(1);
      expect(stored('milk')).toMatchObject(MILK);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-1E67AE5F720B submitting the form adds the item, shows it, and closes; a blank name or a failed save keeps the editor open with the reason', async () => {
      seed(MILK);
      const tree = await openAdd();

      await submit(form(tree), { name: '   ' });
      expect(h.toasts.error).toEqual([t('pantryModule.nameIsRequired')]);
      expect(db.table('pantry_items')).toHaveLength(1);
      expect(dialogs(screen())).toHaveLength(1);

      failing('insert');
      await submit(form(screen()), { name: 'Eggs' });
      expect(h.toasts.error).toEqual([t('pantryModule.nameIsRequired'), expect.stringMatching(/\S/)]);
      expect(db.table('pantry_items')).toHaveLength(1);
      expect(dialogs(screen())).toHaveLength(1);
      expect(byName(screen(), 'Add item', 'button').props.disabled).toBe(false);

      faultOn = null;
      await submit(form(screen()), { name: 'Eggs' });
      expect(named('Eggs')).toMatchObject({ name: 'Eggs', family_id: h.app.familyId, quantity: 1, unit: null, location: 'pantry', category: 'Pantry', is_staple: false });
      expect(h.toasts.success).toEqual(['Item added']);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(text(row(after, 'Eggs'))).toContain('Eggs');
    });

    it('a save that cannot reach the server at all says so and keeps the editor open', async () => {
      seed(MILK);
      const tree = await openEdit('Milk');
      session.down = new TypeError('Failed to fetch');

      await submit(form(tree), { name: 'Oat milk' });

      expect(h.toasts.error).toEqual([describeDbError(session.down, t('actions.couldNotSaveThatItem'))]);
      expect(stored('milk')).toMatchObject({ name: 'Milk' });
      const after = screen();
      expect(dialogs(after)).toHaveLength(1);
      expect(byName(after, 'Save', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-2E6D31A91510 the Item name field renames the item', async () => {
      seed(MILK);
      const tree = await openEdit('Milk');
      const name = field(tree, t('pantry.itemName'));
      expect(name).toMatchObject({ type: 'input', props: { name: 'name', defaultValue: 'Milk' } });

      await submit(form(tree), { [name.props.name as string]: '  Oat milk  ' });

      expect(stored('milk')).toMatchObject({ name: 'Oat milk', quantity: 2, unit: 'gal' });
      expect(h.toasts.success).toEqual(['Updated']);
      const after = screen();
      expect(text(row(after, 'Oat milk'))).toContain('Oat milk');
      expect(has(after, 'Milk')).toBe(false);
    });

    it('CONTROL-A62B2D5041FB the Location select offers the six places and moves the item to the one picked', async () => {
      seed(MILK);
      const tree = await openEdit('Milk');
      const location = field(tree, t('pantry.location'));
      expect(location).toMatchObject({ type: 'select', props: { name: 'location', defaultValue: 'fridge' } });
      expect(optionValues(location)).toEqual(['pantry', 'fridge', 'freezer', 'counter', 'garage', 'other']);

      await submit(form(tree), { [location.props.name as string]: 'freezer' });

      expect(stored('milk')).toMatchObject({ location: 'freezer' });
      const after = screen();
      expect(text(card(after, 'Freezer'))).toContain('Milk');
      expect(nodes(after).filter((node) => node.type === 'h2').map((node) => text(node)).some((heading) => heading.includes('Fridge'))).toBe(false);
    });

    it('CONTROL-5E7FDAA6FAE9 the Category select offers the eight categories and files the item under the one picked', async () => {
      seed(MILK);
      const tree = await openEdit('Milk');
      const category = field(tree, t('pantry.category'));
      expect(category).toMatchObject({ type: 'select', props: { name: 'category', defaultValue: 'Dairy & Eggs' } });
      expect(optionValues(category)).toEqual(['Produce', 'Dairy & Eggs', 'Meat & Seafood', 'Pantry', 'Frozen', 'Beverages', 'Household', 'Other']);

      await submit(form(tree), { [category.props.name as string]: 'Beverages' });

      expect(stored('milk')).toMatchObject({ category: 'Beverages' });
      expect(text(row(screen(), 'Milk'))).toContain(t('groceryCategory.beverages'));
    });

    it('CONTROL-80629AA474C2 the Quantity field sets the count', async () => {
      seed(MILK);
      const tree = await openEdit('Milk');
      const quantity = field(tree, t('pantry.quantity'));
      expect(quantity).toMatchObject({ type: 'input', props: { name: 'quantity', type: 'number', min: 0, defaultValue: 2 } });

      await submit(form(tree), { [quantity.props.name as string]: '7.5' });

      expect(stored('milk')).toMatchObject({ quantity: 7.5, unit: 'gal' });
      expect(text(row(screen(), 'Milk'))).toContain('7.5 gal');
    });

    it('CONTROL-E7B13EBDF361 the Unit field sets the unit shown beside the count', async () => {
      seed(MILK);
      const tree = await openEdit('Milk');
      const unit = field(tree, t('pantry.unit'));
      expect(unit).toMatchObject({ type: 'input', props: { name: 'unit', defaultValue: 'gal' } });

      await submit(form(tree), { [unit.props.name as string]: ' cartons ' });

      expect(stored('milk')).toMatchObject({ quantity: 2, unit: 'cartons' });
      expect(text(row(screen(), 'Milk'))).toContain('2 cartons');
    });

    it('CONTROL-EBAE0B23793E the Low at field sets the restock threshold, which marks the item as running low', async () => {
      seed(MILK);
      expect(has(screen(), 'Low')).toBe(false);
      const tree = await openEdit('Milk');
      const lowAt = field(tree, t('pantry.lowAt'));
      expect(lowAt).toMatchObject({ type: 'input', props: { name: 'low_threshold', type: 'number', min: 0, defaultValue: '' } });

      await submit(form(tree), { [lowAt.props.name as string]: '3' });

      expect(stored('milk')).toMatchObject({ low_threshold: 3, quantity: 2 });
      const after = screen();
      expect(text(row(after, 'Milk'))).toContain('Low');
      expect(text(card(after, t('pantry.runningLow')))).toContain('Milk');
    });

    it('CONTROL-4844D7F7E526 the Expiration date field sets the best-by date the item is judged by', async () => {
      seed(PEAS);
      expect(has(screen(), t('pantry.useItSoon'))).toBe(false);
      const tree = await openEdit('Peas');
      const expires = field(tree, t('pantry.expirationDate'));
      expect(expires).toMatchObject({ type: 'input', props: { name: 'expires_at', type: 'date', defaultValue: '2027-01-01' } });

      await submit(form(tree), { [expires.props.name as string]: '2026-10-11' });

      expect(stored('peas')).toMatchObject({ expires_at: '2026-10-11' });
      const after = screen();
      expect(text(row(after, 'Peas'))).toContain('Expires tomorrow');
      expect(text(card(after, t('pantry.useItSoon')))).toContain('Peas');
    });

    it('CONTROL-F555BCA7C25F the staple label names its checkbox, and unticking it saves the item as no longer a staple', async () => {
      seed({ ...RICE, low_threshold: null });
      expect(text(row(screen(), 'Rice'))).toContain('staple');
      const tree = await openEdit('Rice');
      const label = stapleLabel(tree);
      expect(label.type).toBe('label');
      expect(text(label)).toBe(t('pantry.stapleAlwaysKeepThisStocked'));
      // The label wraps the box, so its text is the box's accessible name and a tap on it toggles.
      expect(nodes(label.props.children as ReactNode)).toContain(stapleBox(tree));
      expect(stapleBox(tree).props.checked).toBe(true);

      tick(stapleBox(tree), false);
      const unticked = screen();
      expect(stapleBox(unticked).props.checked).toBe(false);
      await submit(form(unticked));

      expect(stored('rice')).toMatchObject({ is_staple: false });
      const after = screen();
      expect(text(row(after, 'Rice'))).not.toContain('staple');
      expect(has(after, t('pantry.useItSoon'))).toBe(false);
      expect(nodes(after).filter((node) => node.type === 'h2').map((node) => text(node)).some((heading) => heading.includes(t('pantry.runningLow')))).toBe(false);
    });

    it('CONTROL-F2F54ACF43A3 ticking the staple checkbox saves a new item as a staple', async () => {
      const tree = await openAdd();
      const box = stapleBox(tree);
      expect(box.props).toMatchObject({ type: 'checkbox', checked: false });

      tick(box, true);
      const ticked = screen();
      expect(stapleBox(ticked).props.checked).toBe(true);
      await submit(form(ticked), { name: 'Salt', quantity: '5' });

      expect(named('Salt')).toMatchObject({ is_staple: true, quantity: 5 });
      expect(text(row(screen(), 'Salt'))).toContain('staple');
    });

    it('CONTROL-5280456B7544 the Notes field saves a note, which the editor shows the next time it opens', async () => {
      seed(MILK);
      const tree = await openEdit('Milk');
      const notes = field(tree, t('pantry.notes'));
      expect(notes).toMatchObject({ type: 'textarea', props: { name: 'notes', defaultValue: '' } });

      await submit(form(tree), { [notes.props.name as string]: '  The blue carton  ' });

      expect(stored('milk')).toMatchObject({ notes: 'The blue carton' });
      expect(field(await openEdit('Milk'), t('pantry.notes')).props.defaultValue).toBe('The blue carton');
    });

    it('CONTROL-D0F4F3FBF880 the Cancel button closes the editor without saving', async () => {
      seed(MILK);
      const tree = await openEdit('Milk');
      const cancel = byName(form(tree), t('pantry.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(stored('milk')).toMatchObject(MILK);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-86E5435C2F6D the submit button is named for adding or saving, and is disabled while a save is on its way', async () => {
      seed(MILK);
      const adding = await openAdd();
      const add = byName(form(adding), 'Add item', 'button');
      expect(add.props).toMatchObject({ type: 'submit', disabled: false });
      // A fresh mount for the second editor, as closing and reopening is in the browser.
      resetHookSlots(h.hooks);

      const editing = await openEdit('Milk');
      const save = byName(form(editing), 'Save', 'button');
      expect(save.props).toMatchObject({ type: 'submit', disabled: false });
      expect(allByName(form(editing), 'Add item', 'button')).toHaveLength(0);

      let release!: () => void;
      session.hold = new Promise<void>((resolve) => { release = resolve; });
      const saving = submit(form(editing), { name: 'Whole milk' });
      await settle();
      const pending = byName(form(screen()), 'Save', 'button');
      expect(pending.props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      expect(stored('milk')).toMatchObject({ name: 'Milk' });

      release();
      await saving;
      expect(stored('milk')).toMatchObject({ name: 'Whole milk' });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(text(row(after, 'Whole milk'))).toContain('Whole milk');
    });
  });
});
