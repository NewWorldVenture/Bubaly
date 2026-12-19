// components/modules/closet-module.tsx — the Closet. Each family member has a
// wardrobe (wardrobe_items); the module suggests today's outfit from it for the
// temperature and the occasion, logs what was worn (outfit_logs, bumping each
// item's wear count), keeps saved outfits (outfits), and edits items in a
// dialog with a photo. Every control on the screen and in its two dialogs is
// driven here the way a user would: click, type, pick, submit; and the outcome
// is read back from the database, the bucket, the screen and the toasts.
//
// The REAL ClosetModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, the weather network call, app context, toast, confirm,
// the locale provider and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, change, click, deliver, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const weather = vi.hoisted(() => ({ fetchForecast: vi.fn() }));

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
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/media/family-media-img', async () => (await import('./helpers/module-harness')).ui);
// The forecast is a network call to Open-Meteo.
vi.mock('@/lib/weather/open-meteo', () => ({ fetchForecast: (...args: unknown[]) => weather.fetchForecast(...args) }));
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

const { ClosetModule } = await import('@/components/modules/closet-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TODAY = '2026-10-10';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const NOT_SAVED = "That change wasn't saved — you may not have permission. Refresh and try again.";
const BUCKET = 'family-media';

let db: ReturnType<typeof createInMemorySupabase>;

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.storage = { objects: new Map(), refused: new Set() };
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  weather.fetchForecast.mockReset();
  weather.fetchForecast.mockResolvedValue(null);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const BUILDER = 'Build an outfit';

/**
 * The screen as it is now. A dialog that is no longer rendered has unmounted,
 * and React forgets an unmounted component's state; the harness keys state by
 * position, so it is dropped here, or a form reopened later in the same test
 * would come back holding the previous opening's photo and seasons.
 */
function screen(): ReactNode {
  const tree = render(h.hooks, createElement(ClosetModule));
  const open = dialogTitles(tree);
  const gone = [
    ...(open.some((title) => title !== BUILDER) ? [] : ['ItemForm']),
    ...(open.includes(BUILDER) ? [] : ['OutfitBuilder']),
  ];
  for (const key of [...h.hooks.byPath.keys()]) {
    if (gone.some((name) => key.includes(`>${name}`))) h.hooks.byPath.delete(key);
  }
  return tree;
}

function dialog(tree: ReactNode): Node {
  const open = dialogs(tree);
  if (open.length !== 1) throw new Error(`expected one dialog, found ${open.length}`);
  return open[0];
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
const submitButton = (tree: ReactNode): Node => {
  const found = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  if (found.length !== 1) throw new Error(`expected one submit button, found ${found.length}`);
  return found[0];
};
const item = (name: string) => db.table('wardrobe_items').find((row) => row.name === name);
const itemById = (id: string) => db.table('wardrobe_items').find((row) => row.id === id);
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const stored = () => [...(h.storage.objects.get(BUCKET) ?? [])];
/** The closet cards on screen, by the name on each card's Edit button. */
const cards = (tree: ReactNode) => allByName(tree, /^Edit /, 'button').map((node) => String(node.props['aria-label']).slice('Edit '.length));
const tabs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'tab');
const tab = (tree: ReactNode, name: string): Node => {
  const found = tabs(tree).find((node) => text(node) === name);
  if (!found) throw new Error(`no tab for ${name}`);
  return found;
};

/** Open a dialog from a control, and return the screen with it open. */
async function open(tree: ReactNode, name: string | RegExp): Promise<ReactNode> {
  await click(byName(tree, name, 'button'));
  return screen();
}

/** A render taken while the first matching write is in flight. */
function during(table: string, method: string): { tree: ReactNode | null } {
  const seen: { tree: ReactNode | null } = { tree: null };
  h.fault = (target, calls) => {
    if (seen.tree === null && target === table && calls.includes(method)) seen.tree = screen();
    return null;
  };
  return seen;
}

function seedCloset() {
  db.seed('wardrobe_items', [
    { id: 'hoodie', name: 'Grey hoodie', category: 'top' },
    { id: 'jeans', name: 'Blue jeans', category: 'bottom' },
    { id: 'boots', name: 'Rain boots', category: 'shoes' },
  ]);
}
const SUGGESTED = ['hoodie', 'jeans', 'boots'];
const SUGGESTED_NAMES = 'Grey hoodie + Blue jeans + Rain boots';

/**
 * Add an item through the form with one field set: the field is found by its
 * label, must carry the name the handler reads, and gets a value no default
 * could produce. Returns the saved row.
 */
async function addItemWith(label: string, name: string, value: string) {
  const tree = await open(screen(), t('closet.addItem'));
  const control = field(dialog(tree), label);
  expect(control.props.name).toBe(name);
  await submit(form(tree), { name: 'Wool coat', [name]: value });
  expect(h.toasts.error).toEqual([]);
  expect(h.toasts.success).toEqual(['Item added']);
  deliver(h, 'wardrobe_items');
  return item(name === 'name' ? value.trim() : 'Wool coat')!;
}
/** Reopen a saved item's form: what the closet shows of the fields its card leaves out. */
async function editFormFor(name: string): Promise<Node> {
  return dialog(await open(screen(), `Edit ${name}`));
}

describe('the closet', () => {
  it('CONTROL-AA276B618426 a failed read shows the error with a retry that re-reads the closet, outfits, history and weather location', async () => {
    seedCloset();
    h.readErrors = { wardrobe_items: 'network down' };
    const broken = screen();
    expect(nodes(broken).find((node) => node.props.role === 'alert')).toBeTruthy();
    expect(has(broken, 'Could not load the closet. Refresh and try again.')).toBe(true);
    expect(cards(broken)).toEqual([]);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['wardrobe_items', 'outfits', 'outfit_logs', 'weather_locations']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(cards(healed)).toEqual(['Grey hoodie', 'Blue jeans', 'Rain boots']);
  });

  describe('the header and the member switcher', () => {
    it('CONTROL-25F249C66E17 Build outfit opens the outfit builder', async () => {
      seedCloset();
      const tree = screen();
      expect(dialogTitles(tree)).toEqual([]);
      const button = byName(tree, 'Build outfit', 'button');
      expect(button.props.disabled).toBe(false);

      await click(button);

      expect(dialogTitles(screen())).toEqual(['Build an outfit']);
    });

    it('CONTROL-BB8B6255C834 Add item opens an empty item form', async () => {
      seedCloset();
      const tree = screen();
      expect(dialogTitles(tree)).toEqual([]);

      await click(byName(tree, 'Add item', 'button'));

      const opened = screen();
      expect(dialogTitles(opened)).toEqual(['Add a closet item']);
      expect(field(dialog(opened), 'Name').props.defaultValue).toBe('');
      expect(text(submitButton(opened))).toBe('Add item');
    });

    it('CONTROL-53853AA77E01 a member tab switches the closet, the suggestion and the counts to that member', async () => {
      seedCloset();
      db.seed('wardrobe_items', [{ id: 'cap', name: 'Red cap', category: 'accessory', member_id: 'member-2' }]);
      const tree = screen();
      const list = nodes(tree).find((node) => node.props.role === 'tablist')!;
      expect(list.props['aria-label']).toBe('Family member');
      expect(tabs(tree).map((node) => [text(node), node.props['aria-selected']])).toEqual([['Ada', true], ['Ben', false]]);
      expect(cards(tree)).toEqual(['Grey hoodie', 'Blue jeans', 'Rain boots']);
      expect(has(tree, 'Today’s outfit for Ada')).toBe(true);

      await click(tab(tree, 'Ben'));

      const bens = screen();
      expect(tabs(bens).map((node) => [text(node), node.props['aria-selected']])).toEqual([['Ada', false], ['Ben', true]]);
      expect(cards(bens)).toEqual(['Red cap']);
      expect(has(bens, 'Today’s outfit for Ben')).toBe(true);
      expect(has(bens, '1 of 1 items')).toBe(true);

      await click(tab(bens, 'Ada'));
      expect(cards(screen())).toEqual(['Grey hoodie', 'Blue jeans', 'Rain boots']);
    });
  });

  describe('today’s outfit', () => {
    const temperature = (tree: ReactNode) => byName(tree, 'Temperature in Fahrenheit', 'input');
    const temperatureLabel = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'label'
      && nodes(node.props.children as ReactNode).some((child) => child.props['aria-label'] === 'Temperature in Fahrenheit'))!;

    it('CONTROL-C065736B54C7 the temperature label wraps the field and says whether the number is the forecast or typed in', async () => {
      seedCloset();
      db.seed('weather_locations', [{ id: 'loc-1', family_id: FAMILY, name: 'Lisbon', latitude: 38.72, longitude: -9.14, is_default: true, sort_order: 0 }]);
      weather.fetchForecast.mockResolvedValue({ current: { temp: 40.6 } });
      const before = screen();
      expect(text(temperatureLabel(before))).toBe('°F· manual');
      await settle();

      const forecast = screen();
      expect(weather.fetchForecast).toHaveBeenCalledWith(38.72, -9.14, 1);
      expect(temperature(forecast).props.value).toBe(41);
      expect(text(temperatureLabel(forecast))).toBe('°F· Lisbon');

      change(temperature(forecast), '52');
      const typed = screen();
      expect(temperature(typed).props.value).toBe(52);
      expect(text(temperatureLabel(typed))).toBe('°F· manual');
    });

    it('CONTROL-CFE66F5DDBCF typing a temperature re-picks the outfit for it and is what a logged wear records', async () => {
      seedCloset();
      const tree = screen();
      const input = temperature(tree);
      expect(input.props).toMatchObject({ type: 'number', value: 68, min: -30, max: 120 });
      // 68°F is mild: the engine wants outerwear, and this closet has none.
      expect(has(tree, 'Nothing suitable for: outerwear')).toBe(true);

      change(input, '95');

      const hot = screen();
      expect(temperature(hot).props.value).toBe(95);
      expect(has(hot, 'Nothing suitable for:')).toBe(false);
      await click(byName(hot, 'Wearing this', 'button'));
      expect(db.table('outfit_logs')).toHaveLength(1);
      expect(db.table('outfit_logs')[0]).toMatchObject({ temp_c: 35, weather: 'hot' });
      deliver(h, 'outfit_logs', 'wardrobe_items');
      expect(has(screen(), 'everyday · 95°F')).toBe(true);
    });

    it('CONTROL-FF8EC5131ED5 the occasion select re-picks the outfit and is what a logged wear and a saved suggestion record', async () => {
      seedCloset();
      const tree = screen();
      const select = byName(tree, 'Occasion', 'select');
      expect(select.props.value).toBe('everyday');
      expect(optionValues(select)).toEqual(['everyday', 'school', 'work', 'sport', 'dressy', 'party', 'outdoor', 'sleep']);

      // Nothing in this closet is sleepwear.
      change(select, 'sleep');
      const asleep = screen();
      expect(byName(asleep, 'Occasion', 'select').props.value).toBe('sleep');
      expect(has(asleep, 'Nothing in the closet fits today yet')).toBe(true);
      expect(allByName(asleep, 'Wearing this', 'button')).toEqual([]);

      change(byName(asleep, 'Occasion', 'select'), 'work');
      const atWork = screen();
      await click(byName(atWork, 'Wearing this', 'button'));
      expect(db.table('outfit_logs')[0]).toMatchObject({ occasion: 'work', item_ids: SUGGESTED });
      await click(byName(screen(), 'Save as outfit', 'button'));
      expect(db.table('outfits')[0]).toMatchObject({ occasion: 'work', name: 'Work · mild day' });
      deliver(h, 'outfit_logs', 'outfits', 'wardrobe_items');
      const after = screen();
      expect(has(after, 'work · 68°F')).toBe(true);
      expect(has(after, 'Work · mild day')).toBe(true);
    });

    it('CONTROL-72D153AF17EB Wearing this logs today’s suggestion once, counts a wear on each item, and is busy while it saves', async () => {
      seedCloset();
      const tree = screen();
      expect(has(tree, 'Outfits you log show up here')).toBe(true);
      const button = byName(tree, 'Wearing this', 'button');
      expect(button.props.disabled).toBe(false);
      const mid = during('outfit_logs', 'insert');

      await click(button);

      expect(byName(mid.tree, 'Wearing this', 'button').props).toMatchObject({ disabled: true, 'data-loading': true });
      expect(h.toasts).toEqual({ success: ['Logged today’s outfit'], error: [] });
      expect(db.table('outfit_logs')).toHaveLength(1);
      expect(db.table('outfit_logs')[0]).toMatchObject({
        family_id: FAMILY, member_id: 'member-1', outfit_id: null, worn_on: TODAY, item_ids: SUGGESTED,
        occasion: 'everyday', temp_c: 20, weather: 'mild', created_by: 'user-1',
      });
      expect(SUGGESTED.map((id) => itemById(id))).toEqual(SUGGESTED.map(() => expect.objectContaining({ wear_count: 1, last_worn_on: TODAY })));
      deliver(h, 'outfit_logs', 'wardrobe_items');
      const after = screen();
      expect(byName(after, 'Wearing this', 'button').props.disabled).toBe(false);
      expect(has(after, 'Outfits you log show up here')).toBe(false);
      expect(nodes(after).filter((node) => node.type === 'span' && text(node) === 'Today')).toHaveLength(1);
      expect(has(after, SUGGESTED_NAMES)).toBe(true);
      expect(has(after, 'everyday · 68°F')).toBe(true);
      expect(has(after, '1 outfit logged this week')).toBe(true);
    });

    it('CONTROL-72D153AF17EB a wear the database refuses is reported, logged nowhere and counted on no item', async () => {
      seedCloset();
      h.fault = (table, calls) => (table === 'outfit_logs' && calls.includes('insert') ? fail : null);

      await click(byName(screen(), 'Wearing this', 'button'));

      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table('outfit_logs')).toEqual([]);
      expect(SUGGESTED.map((id) => itemById(id)!.wear_count)).toEqual([0, 0, 0]);
      expect(byName(screen(), 'Wearing this', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-948705EC4092 Save as outfit keeps the suggestion as a saved outfit named for the occasion and weather', async () => {
      seedCloset();
      const tree = screen();
      expect(has(tree, 'Save today’s suggestion or build one from the closet.')).toBe(true);

      await click(byName(tree, 'Save as outfit', 'button'));

      expect(h.toasts).toEqual({ success: ['Outfit saved'], error: [] });
      expect(db.table('outfits')).toHaveLength(1);
      expect(db.table('outfits')[0]).toMatchObject({
        family_id: FAMILY, member_id: 'member-1', name: 'Everyday · mild day', occasion: 'everyday',
        item_ids: SUGGESTED, temp_min_c: 16, temp_max_c: 24, created_by: 'user-1',
      });
      deliver(h, 'outfits');
      const after = screen();
      expect(has(after, 'Save today’s suggestion or build one from the closet.')).toBe(false);
      expect(has(after, 'Everyday · mild day')).toBe(true);
      expect(has(after, `Everyday · 61–75°F · ${SUGGESTED_NAMES}`)).toBe(true);

      h.fault = (table, calls) => (table === 'outfits' && calls.includes('insert') ? fail : null);
      await click(byName(after, 'Save as outfit', 'button'));
      expect(h.toasts).toEqual({ success: ['Outfit saved'], error: [failed] });
      expect(db.table('outfits')).toHaveLength(1);
    });
  });

  describe('the filters and the closet cards', () => {
    function seedWithLaundry() {
      seedCloset();
      db.seed('wardrobe_items', [{ id: 'socks', name: 'Wool socks', category: 'accessory', status: 'laundry' }]);
    }

    it('CONTROL-C225D11932DE the category filter narrows the cards to one category', async () => {
      seedCloset();
      const tree = screen();
      const select = byName(tree, 'Category filter', 'select');
      expect(select.props.value).toBe('all');
      expect(optionValues(select)).toEqual(['all', 'top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory', 'uniform', 'sleepwear', 'activewear', 'swim']);
      expect(cards(tree)).toEqual(['Grey hoodie', 'Blue jeans', 'Rain boots']);

      change(select, 'shoes');

      const shoes = screen();
      expect(byName(shoes, 'Category filter', 'select').props.value).toBe('shoes');
      expect(cards(shoes)).toEqual(['Rain boots']);
      expect(has(shoes, '1 of 3 items')).toBe(true);

      change(byName(shoes, 'Category filter', 'select'), 'bottom');
      expect(cards(screen())).toEqual(['Blue jeans']);
    });

    it('CONTROL-2CC6460FE386 the status filter starts on what is in the closet and shows any other status on request', async () => {
      seedWithLaundry();
      const tree = screen();
      const select = byName(tree, 'Status filter', 'select');
      expect(select.props.value).toBe('active');
      expect(optionValues(select)).toEqual(['all', 'active', 'laundry', 'storage', 'outgrown', 'donated', 'lost']);
      expect(cards(tree)).toEqual(['Grey hoodie', 'Blue jeans', 'Rain boots']);
      expect(has(tree, '3 of 4 items')).toBe(true);

      change(select, 'laundry');
      const laundry = screen();
      expect(cards(laundry)).toEqual(['Wool socks']);
      expect(has(laundry, '1 of 4 items')).toBe(true);

      change(byName(laundry, 'Status filter', 'select'), 'all');
      const all = screen();
      expect(cards(all)).toEqual(['Grey hoodie', 'Blue jeans', 'Rain boots', 'Wool socks']);
      expect(has(all, '4 of 4 items')).toBe(true);
    });

    it('CONTROL-F953C5D50DFA an empty closet offers Add the first item, which opens the item form', async () => {
      const tree = screen();
      expect(has(tree, 'Ada’s closet is empty')).toBe(true);
      expect(cards(tree)).toEqual([]);

      await click(byName(tree, 'Add the first item', 'button'));

      const opened = screen();
      expect(dialogTitles(opened)).toEqual(['Add a closet item']);
      await submit(form(opened), { name: 'First shirt' });
      expect(item('First shirt')).toMatchObject({ member_id: 'member-1', family_id: FAMILY });
      deliver(h, 'wardrobe_items');
      const after = screen();
      expect(has(after, 'Ada’s closet is empty')).toBe(false);
      expect(cards(after)).toEqual(['First shirt']);
    });

    it('CONTROL-D8590EC182B7 the laundry button sends an item to the laundry and takes it off the ready-to-wear list', async () => {
      seedCloset();
      const tree = screen();
      const button = byName(tree, 'Send Grey hoodie to the laundry', 'button');
      expect(button.props.title).toBe('To laundry');

      await click(button);

      expect(itemById('hoodie')).toMatchObject({ status: 'laundry' });
      expect([itemById('jeans')!.status, itemById('boots')!.status]).toEqual(['active', 'active']);
      expect(h.toasts).toEqual({ success: ['Grey hoodie: In the laundry'], error: [] });
      deliver(h, 'wardrobe_items');
      const after = screen();
      expect(cards(after)).toEqual(['Blue jeans', 'Rain boots']);
      expect(has(after, '2 of 3 items')).toBe(true);
      expect(has(after, '2 ready · 1 in laundry')).toBe(true);

      // A row another phone deleted: the update touches nothing, and says so.
      db.replace('wardrobe_items', db.table('wardrobe_items').filter((row) => row.id !== 'jeans'));
      await click(byName(after, 'Send Blue jeans to the laundry', 'button'));
      expect(h.toasts.error).toEqual([NOT_SAVED]);

      h.fault = (table, calls) => (table === 'wardrobe_items' && calls.includes('update') ? fail : null);
      await click(byName(after, 'Send Rain boots to the laundry', 'button'));
      expect(h.toasts.error).toEqual([NOT_SAVED, failed]);
      expect(itemById('boots')).toMatchObject({ status: 'active' });
      expect(h.toasts.success).toEqual(['Grey hoodie: In the laundry']);
    });

    it('CONTROL-CD33210EE933 the back-in-closet button returns a laundry item to the ready-to-wear list', async () => {
      seedWithLaundry();
      change(byName(screen(), 'Status filter', 'select'), 'laundry');
      const laundry = screen();
      expect(allByName(laundry, 'Send Wool socks to the laundry', 'button')).toEqual([]);
      const button = byName(laundry, 'Return Wool socks to the closet', 'button');
      expect(button.props.title).toBe('Back in closet');

      await click(button);

      expect(itemById('socks')).toMatchObject({ status: 'active' });
      expect(h.toasts).toEqual({ success: ['Wool socks: In closet'], error: [] });
      deliver(h, 'wardrobe_items');
      const emptied = screen();
      expect(cards(emptied)).toEqual([]);
      expect(has(emptied, '0 of 4 items')).toBe(true);
      change(byName(emptied, 'Status filter', 'select'), 'active');
      const ready = screen();
      expect(cards(ready)).toEqual(['Grey hoodie', 'Blue jeans', 'Rain boots', 'Wool socks']);
      expect(allByName(ready, 'Send Wool socks to the laundry', 'button')).toHaveLength(1);
    });

    it('CONTROL-A5F160F98A31 the edit button opens that item’s form filled in, and saving updates the card', async () => {
      seedCloset();
      db.table('wardrobe_items').find((row) => row.id === 'jeans')!.color = 'indigo';
      const tree = screen();

      await click(byName(tree, 'Edit Blue jeans', 'button'));

      const opened = screen();
      expect(dialogTitles(opened)).toEqual(['Edit · Blue jeans']);
      expect(field(dialog(opened), 'Name').props.defaultValue).toBe('Blue jeans');
      expect(field(dialog(opened), 'Category').props.defaultValue).toBe('bottom');
      expect(field(dialog(opened), 'Color').props.defaultValue).toBe('indigo');
      expect(text(submitButton(opened))).toBe('Save changes');

      await submit(form(opened), { name: 'Black jeans' });

      expect(h.toasts).toEqual({ success: ['Item updated'], error: [] });
      expect(db.table('wardrobe_items')).toHaveLength(3);
      expect(itemById('jeans')).toMatchObject({ name: 'Black jeans', color: 'indigo', category: 'bottom' });
      expect(itemById('hoodie')).toMatchObject({ name: 'Grey hoodie' });
      deliver(h, 'wardrobe_items');
      const after = screen();
      expect(dialogTitles(after)).toEqual([]);
      expect(cards(after)).toEqual(['Grey hoodie', 'Black jeans', 'Rain boots']);
    });

    it('CONTROL-47974E9F3C30 the remove button asks first, then deletes the item, its photo and its card', async () => {
      seedCloset();
      const photo = `${FAMILY}/closet/hoodie.jpg`;
      db.table('wardrobe_items').find((row) => row.id === 'hoodie')!.photo_path = photo;
      h.storage.objects.set(BUCKET, new Set([photo]));
      const tree = screen();

      h.confirmAnswer = false;
      await click(byName(tree, 'Remove Grey hoodie', 'button'));
      expect(db.table('wardrobe_items')).toHaveLength(3);
      expect(writes('wardrobe_items')).toEqual([]);

      h.fault = (table, calls) => (table === 'wardrobe_items' && calls.includes('delete') ? fail : null);
      h.confirmAnswer = true;
      await click(byName(tree, 'Remove Grey hoodie', 'button'));
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(cards(screen())).toEqual(['Grey hoodie', 'Blue jeans', 'Rain boots']);
      expect(stored()).toEqual([photo]);

      h.fault = null;
      await click(byName(screen(), 'Remove Grey hoodie', 'button'));
      expect(db.table('wardrobe_items').map((row) => row.id)).toEqual(['jeans', 'boots']);
      expect(stored()).toEqual([]);
      expect(h.toasts).toEqual({ success: ['Item removed'], error: [failed] });
      // No realtime event carries a DELETE here: the card goes without one.
      const after = screen();
      expect(cards(after)).toEqual(['Blue jeans', 'Rain boots']);
      expect(has(after, '2 of 2 items')).toBe(true);
    });
  });

  describe('saved outfits', () => {
    function seedOutfits() {
      seedCloset();
      db.seed('outfits', [
        { id: 'rainy', name: 'Rainy school day', occasion: 'school', item_ids: ['hoodie', 'boots'] },
        { id: 'gym', name: 'Gym kit', occasion: 'sport', item_ids: ['jeans'], is_favorite: true },
      ]);
    }
    /** The row of the saved-outfits list that names this outfit. */
    const outfitRow = (tree: ReactNode, name: string): Node => {
      const row = nodes(tree).find((node) => node.type === 'li' && has(node, name) && nodes(node.props.children as ReactNode).some((child) => child.props['aria-label'] === 'Delete outfit'));
      if (!row) throw new Error(`no saved outfit named ${name}`);
      return row;
    };
    const star = (tree: ReactNode, name: string) => byName(outfitRow(tree, name), /^(Favourite|Unfavourite)$/, 'button');

    it('CONTROL-F99FFEBED7BB the star marks an outfit a favourite and un-marks it again', async () => {
      seedOutfits();
      const tree = screen();
      expect(star(tree, 'Rainy school day').props['aria-label']).toBe('Favourite');
      expect(star(tree, 'Gym kit').props['aria-label']).toBe('Unfavourite');

      await click(star(tree, 'Rainy school day'));

      expect(db.table('outfits').map((row) => [row.id, row.is_favorite])).toEqual([['rainy', true], ['gym', true]]);
      deliver(h, 'outfits');
      const starred = screen();
      expect(star(starred, 'Rainy school day').props['aria-label']).toBe('Unfavourite');

      await click(star(starred, 'Gym kit'));
      expect(db.table('outfits').map((row) => [row.id, row.is_favorite])).toEqual([['rainy', true], ['gym', false]]);
      deliver(h, 'outfits');
      expect(star(screen(), 'Gym kit').props['aria-label']).toBe('Favourite');
      expect(h.toasts.error).toEqual([]);

      h.fault = (table, calls) => (table === 'outfits' && calls.includes('update') ? fail : null);
      await click(star(screen(), 'Gym kit'));
      expect(h.toasts.error).toEqual([failed]);
      expect(db.table('outfits').find((row) => row.id === 'gym')!.is_favorite).toBe(false);
    });

    it('CONTROL-84589A2DB680 Wear logs that saved outfit for today, counts a wear on its items only, and is busy while it saves', async () => {
      seedOutfits();
      const tree = screen();
      const button = byName(outfitRow(tree, 'Rainy school day'), 'Wear', 'button');
      expect(button.props.disabled).toBe(false);
      const mid = during('outfit_logs', 'insert');

      await click(button);

      expect(allByName(mid.tree, 'Wear', 'button').map((node) => node.props.disabled)).toEqual([true, true]);
      expect(h.toasts).toEqual({ success: ['Logged today’s outfit'], error: [] });
      expect(db.table('outfit_logs')).toHaveLength(1);
      expect(db.table('outfit_logs')[0]).toMatchObject({ outfit_id: 'rainy', member_id: 'member-1', worn_on: TODAY, item_ids: ['hoodie', 'boots'] });
      expect(SUGGESTED.map((id) => itemById(id)!.wear_count)).toEqual([1, 0, 1]);
      deliver(h, 'outfit_logs', 'wardrobe_items');
      const after = screen();
      expect(allByName(after, 'Wear', 'button').map((node) => node.props.disabled)).toEqual([false, false]);
      expect(nodes(after).filter((node) => node.type === 'span' && text(node) === 'Grey hoodie + Rain boots')).toHaveLength(1);
      expect(has(after, 'Most worn: Grey hoodie (1×), Rain boots (1×)')).toBe(true);

      h.fault = null;
      await click(byName(outfitRow(after, 'Gym kit'), 'Wear', 'button'));
      expect(db.table('outfit_logs').map((row) => row.outfit_id)).toEqual(['rainy', 'gym']);
      expect(SUGGESTED.map((id) => itemById(id)!.wear_count)).toEqual([1, 1, 1]);
    });

    it('CONTROL-D7192ACB7B20 the delete button asks first, then deletes that outfit and takes it off the list', async () => {
      seedOutfits();
      const tree = screen();

      h.confirmAnswer = false;
      await click(byName(outfitRow(tree, 'Rainy school day'), 'Delete outfit', 'button'));
      expect(db.table('outfits')).toHaveLength(2);
      expect(writes('outfits')).toEqual([]);

      h.confirmAnswer = true;
      await click(byName(outfitRow(tree, 'Rainy school day'), 'Delete outfit', 'button'));
      expect(db.table('outfits').map((row) => row.id)).toEqual(['gym']);
      expect(h.toasts).toEqual({ success: ['Outfit deleted'], error: [] });
      const after = screen();
      expect(has(after, 'Rainy school day')).toBe(false);
      expect(has(after, 'Gym kit')).toBe(true);

      h.fault = (table, calls) => (table === 'outfits' && calls.includes('delete') ? fail : null);
      await click(byName(outfitRow(after, 'Gym kit'), 'Delete outfit', 'button'));
      expect(h.toasts).toEqual({ success: ['Outfit deleted'], error: [failed] });
      expect(has(screen(), 'Gym kit')).toBe(true);
    });
  });

  describe('the item form', () => {
    it('CONTROL-7BFC5A97CAAC the item form opens for the member whose closet is showing and closes itself once the item is saved', async () => {
      seedCloset();
      await click(tab(screen(), 'Ben'));
      const opened = await open(screen(), 'Add the first item');
      expect(dialogTitles(opened)).toEqual(['Add a closet item']);
      expect(field(dialog(opened), 'Whose').props.defaultValue).toBe('member-2');

      await submit(form(opened), { name: 'Striped tee' });

      expect(h.toasts).toEqual({ success: ['Item added'], error: [] });
      expect(item('Striped tee')).toMatchObject({ member_id: 'member-2' });
      deliver(h, 'wardrobe_items');
      const after = screen();
      expect(dialogTitles(after)).toEqual([]);
      expect(cards(after)).toEqual(['Striped tee']);
    });

    it('CONTROL-D936A605BE5B the item dialog is titled for adding or for the item being edited, and its close leaves without saving', async () => {
      seedCloset();
      const adding = await open(screen(), 'Add item');
      expect(dialog(adding).props['aria-label']).toBe('Add a closet item');

      (dialog(adding).props.onClose as () => void)();

      const closed = screen();
      expect(dialogTitles(closed)).toEqual([]);
      expect(writes('wardrobe_items')).toEqual([]);

      const editing = await open(closed, 'Edit Rain boots');
      expect(dialog(editing).props['aria-label']).toBe('Edit · Rain boots');
      (dialog(editing).props.onClose as () => void)();
      expect(dialogTitles(screen())).toEqual([]);
      expect(itemById('boots')).toMatchObject({ name: 'Rain boots' });
    });

    it('CONTROL-C73A757F18CA submitting the item form adds the item to the family’s closet, and a blank name or a failed save keeps the form open', async () => {
      const opened = await open(screen(), 'Add the first item');

      await submit(form(opened), { name: '   ' });
      expect(h.toasts).toEqual({ success: [], error: ['Name is required'] });
      expect(writes('wardrobe_items')).toEqual([]);
      expect(dialogTitles(screen())).toEqual(['Add a closet item']);

      h.fault = (table, calls) => (table === 'wardrobe_items' && calls.includes('insert') ? fail : null);
      await submit(form(screen()), { name: 'Linen shirt' });
      expect(h.toasts).toEqual({ success: [], error: ['Name is required', failed] });
      expect(db.table('wardrobe_items')).toEqual([]);
      expect(dialogTitles(screen())).toEqual(['Add a closet item']);

      h.fault = null;
      await submit(form(screen()), { name: 'Linen shirt' });
      expect(h.toasts.success).toEqual(['Item added']);
      expect(db.table('wardrobe_items')).toHaveLength(1);
      expect(db.table('wardrobe_items')[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', member_id: 'member-1', name: 'Linen shirt', category: 'top', status: 'active',
        color: null, size: null, brand: null, warmth: 3, formality: 2, seasons: [], photo_path: null, purchased_on: null, price_cents: null, notes: null,
      });
      deliver(h, 'wardrobe_items');
      const after = screen();
      expect(dialogTitles(after)).toEqual([]);
      expect(cards(after)).toEqual(['Linen shirt']);
    });

    it('CONTROL-C73A757F18CA an edit the database matched no row for is reported as not saved and keeps the form open', async () => {
      seedCloset();
      const opened = await open(screen(), 'Edit Rain boots');
      db.replace('wardrobe_items', db.table('wardrobe_items').filter((row) => row.id !== 'boots'));

      await submit(form(opened), { name: 'Snow boots' });

      expect(h.toasts).toEqual({ success: [], error: [NOT_SAVED] });
      expect(dialogTitles(screen())).toEqual(['Edit · Rain boots']);
    });

    it('CONTROL-917F840CFFC4 the Name field names the item, trimmed, on its card', async () => {
      const row = await addItemWith('Name', 'name', '  Corduroy jacket ');
      expect(row).toMatchObject({ name: 'Corduroy jacket' });
      expect(cards(screen())).toEqual(['Corduroy jacket']);
      expect(field(await editFormFor('Corduroy jacket'), 'Name').props.defaultValue).toBe('Corduroy jacket');
    });

    it('CONTROL-450202B3D614 the Whose select offers every member and files the item in the one chosen', async () => {
      const opened = await open(screen(), 'Add the first item');
      const select = field(dialog(opened), 'Whose');
      expect(select.props).toMatchObject({ name: 'member_id', defaultValue: 'member-1' });
      expect(optionValues(select)).toEqual(['member-1', 'member-2']);

      await submit(form(opened), { name: 'Wool coat', [String(select.props.name)]: 'member-2' });

      expect(item('Wool coat')).toMatchObject({ member_id: 'member-2' });
      deliver(h, 'wardrobe_items');
      const adas = screen();
      expect(cards(adas)).toEqual([]);
      await click(tab(adas, 'Ben'));
      expect(cards(screen())).toEqual(['Wool coat']);
    });

    it('CONTROL-A10E74F63EF1 the Category select files the item under the chosen category', async () => {
      const row = await addItemWith('Category', 'category', 'outerwear');
      expect(row).toMatchObject({ category: 'outerwear' });
      const after = screen();
      expect(has(after, 'Outerwear')).toBe(true);
      change(byName(after, 'Category filter', 'select'), 'outerwear');
      expect(cards(screen())).toEqual(['Wool coat']);
      const reopened = field(await editFormFor('Wool coat'), 'Category');
      expect(reopened.props.defaultValue).toBe('outerwear');
      expect(optionValues(reopened)).toEqual(['top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory', 'uniform', 'sleepwear', 'activewear', 'swim']);
    });

    it('CONTROL-B9C46839DB47 the Status select saves where the item is, and the closet lists it under that status', async () => {
      const row = await addItemWith('Status', 'status', 'storage');
      expect(row).toMatchObject({ status: 'storage' });
      const ready = screen();
      expect(cards(ready)).toEqual([]);
      expect(has(ready, '0 of 1 items')).toBe(true);
      change(byName(ready, 'Status filter', 'select'), 'storage');
      const storage = screen();
      expect(cards(storage)).toEqual(['Wool coat']);
      expect(has(storage, 'In storage')).toBe(true);
      const reopened = field(await editFormFor('Wool coat'), 'Status');
      expect(reopened.props.defaultValue).toBe('storage');
      expect(optionValues(reopened)).toEqual(['active', 'laundry', 'storage', 'outgrown', 'donated', 'lost']);
    });

    it('CONTROL-8EC8C13C4F66 the Color field is saved trimmed and shown on the card', async () => {
      const row = await addItemWith('Color', 'color', ' charcoal ');
      expect(row).toMatchObject({ color: 'charcoal' });
      expect(has(screen(), 'Top · charcoal')).toBe(true);
      expect(field(await editFormFor('Wool coat'), 'Color').props.defaultValue).toBe('charcoal');
    });

    it('CONTROL-33AA0198FA78 the Size field is saved trimmed and shown on the card', async () => {
      const row = await addItemWith('Size', 'size', ' XL ');
      expect(row).toMatchObject({ size: 'XL' });
      expect(has(screen(), 'Top · XL')).toBe(true);
      expect(field(await editFormFor('Wool coat'), 'Size').props.defaultValue).toBe('XL');
    });

    it('CONTROL-9F25A8E5BCCC the Brand field is saved trimmed and comes back when the item is edited', async () => {
      const row = await addItemWith('Brand', 'brand', ' Patagonia ');
      expect(row).toMatchObject({ brand: 'Patagonia' });
      expect(field(await editFormFor('Wool coat'), 'Brand').props.defaultValue).toBe('Patagonia');
    });

    it('CONTROL-EA3068D0BC0A the Warmth field takes 1 to 5 and is saved as a number shown on the card', async () => {
      const opened = await open(screen(), 'Add the first item');
      expect(field(dialog(opened), 'Warmth (1 light – 5 heavy)').props).toMatchObject({ type: 'number', min: 1, max: 5, defaultValue: 3 });
      (dialog(opened).props.onClose as () => void)();
      screen();

      const row = await addItemWith('Warmth (1 light – 5 heavy)', 'warmth', '5');
      expect(row).toMatchObject({ warmth: 5, formality: 2 });
      expect(has(screen(), 'warmth 5/5 · formality 2/5')).toBe(true);
      expect(field(await editFormFor('Wool coat'), 'Warmth (1 light – 5 heavy)').props.defaultValue).toBe(5);
    });

    it('CONTROL-EA3D9F6F1EB6 the Formality field takes 1 to 5 and is saved as a number shown on the card', async () => {
      const opened = await open(screen(), 'Add the first item');
      expect(field(dialog(opened), 'Formality (1 lounge – 5 dressy)').props).toMatchObject({ type: 'number', min: 1, max: 5, defaultValue: 2 });
      (dialog(opened).props.onClose as () => void)();
      screen();

      const row = await addItemWith('Formality (1 lounge – 5 dressy)', 'formality', '4');
      expect(row).toMatchObject({ formality: 4, warmth: 3 });
      expect(has(screen(), 'warmth 3/5 · formality 4/5')).toBe(true);
      expect(field(await editFormFor('Wool coat'), 'Formality (1 lounge – 5 dressy)').props.defaultValue).toBe(4);
    });

    it('CONTROL-B3DDD68B0933 a season chip toggles on and off, and the seasons left on are saved with the item', async () => {
      const opened = await open(screen(), 'Add the first item');
      const chip = (tree: ReactNode, season: string) => byName(dialog(tree), new RegExp(`${season}$`), 'button');
      const pressed = (tree: ReactNode) => ['Spring', 'Summer', 'Fall', 'Winter'].map((season) => chip(tree, season).props['aria-pressed']);
      expect(pressed(opened)).toEqual([false, false, false, false]);
      expect(chip(opened, 'Winter').props.type).toBe('button');

      await click(chip(opened, 'Winter'));
      await click(chip(screen(), 'Summer'));
      expect(pressed(screen())).toEqual([false, true, false, true]);
      await click(chip(screen(), 'Summer'));
      await click(chip(screen(), 'Fall'));
      const chosen = screen();
      expect(pressed(chosen)).toEqual([false, false, true, true]);
      expect(writes('wardrobe_items')).toEqual([]);

      await submit(form(chosen), { name: 'Wool coat' });

      expect(item('Wool coat')).toMatchObject({ seasons: ['winter', 'fall'] });
      deliver(h, 'wardrobe_items');
      const reopened = await open(screen(), 'Edit Wool coat');
      expect(pressed(reopened)).toEqual([false, false, true, true]);
    });

    it('CONTROL-66AAF2549BDB the Purchased on field saves the date as picked and brings it back when the item is edited', async () => {
      const row = await addItemWith('Purchased on', 'purchased_on', '2026-03-01');
      expect(row).toMatchObject({ purchased_on: '2026-03-01' });
      const reopened = field(await editFormFor('Wool coat'), 'Purchased on');
      expect(reopened.props).toMatchObject({ type: 'date', defaultValue: '2026-03-01' });
    });

    it('CONTROL-71D9323C4F28 the Price field saves dollars as cents and the card shows the cost per wear', async () => {
      const row = await addItemWith('Price ($)', 'price', '12.5');
      expect(row).toMatchObject({ price_cents: 1250 });
      expect(has(screen(), '$12.50/wear')).toBe(true);
      const reopened = field(await editFormFor('Wool coat'), 'Price ($)');
      expect(reopened.props).toMatchObject({ type: 'number', min: '0', step: '0.01', defaultValue: '12.50' });
    });

    describe('the photo', () => {
      const photoLabel = (tree: ReactNode): Node => nodes(dialog(tree)).find((node) => node.type === 'label'
        && nodes(node.props.children as ReactNode).some((child) => child.props.type === 'file'))!;
      const fileInput = (tree: ReactNode): Node => nodes(photoLabel(tree).props.children as ReactNode).find((node) => node.props.type === 'file')!;
      const thumbnail = (tree: ReactNode) => nodes(dialog(tree)).find((node) => node.type === 'img')!.props.src;
      const file = (name: string, size: number) => ({ name, size }) as unknown as File;
      async function pick(tree: ReactNode, picked: File): Promise<ReactNode> {
        change(fileInput(tree), [picked]);
        await settle();
        return screen();
      }

      it('CONTROL-8D31057C8E97 the photo label names the file picker, turns into Replace photo once there is one, and refuses a photo over 25 MB', async () => {
        const opened = await open(screen(), 'Add the first item');
        expect(text(photoLabel(opened))).toBe('Add a photo');
        expect(thumbnail(opened)).toBeNull();

        const refused = await pick(opened, file('huge.png', 25 * 1024 * 1024 + 1));
        expect(h.toasts.error).toEqual(['Photo is too large (max 25 MB)']);
        expect(stored()).toEqual([]);
        expect(text(photoLabel(refused))).toBe('Add a photo');

        const withPhoto = await pick(refused, file('coat.png', 2048));
        expect(text(photoLabel(withPhoto))).toBe('Replace photo');
        expect(h.toasts.error).toEqual(['Photo is too large (max 25 MB)']);
      });

      it('CONTROL-B4350A0158AC picking a photo uploads it to the family’s closet folder, shows it, and saves it on the item', async () => {
        const opened = await open(screen(), 'Add the first item');
        expect(fileInput(opened).props).toMatchObject({ type: 'file', accept: 'image/*' });

        const withPhoto = await pick(opened, file('coat.png', 2048));

        expect(stored()).toHaveLength(1);
        const [path] = stored();
        expect(path.startsWith(`${FAMILY}/closet/`)).toBe(true);
        expect(path.endsWith('.png')).toBe(true);
        expect(thumbnail(withPhoto)).toBe(path);
        expect(submitButton(withPhoto).props.disabled).toBe(false);

        await submit(form(withPhoto), { name: 'Wool coat' });

        expect(item('Wool coat')).toMatchObject({ photo_path: path });
        expect(stored()).toEqual([path]);
        deliver(h, 'wardrobe_items');
        const after = screen();
        expect(nodes(after).filter((node) => node.type === 'img' && node.props.alt === 'Wool coat').map((node) => node.props.src)).toEqual([path]);
      });

      it('CONTROL-2CA5BEDAEAB3 Remove takes the photo off the item, and saving deletes it from storage', async () => {
        seedCloset();
        const photo = `${FAMILY}/closet/hoodie.jpg`;
        db.table('wardrobe_items').find((row) => row.id === 'hoodie')!.photo_path = photo;
        h.storage.objects.set(BUCKET, new Set([photo]));
        const noPhoto = await open(screen(), 'Edit Rain boots');
        expect(allByName(dialog(noPhoto), 'Remove', 'button')).toEqual([]);
        (dialog(noPhoto).props.onClose as () => void)();

        const opened = await open(screen(), 'Edit Grey hoodie');
        expect(thumbnail(opened)).toBe(photo);
        const remove = byName(dialog(opened), 'Remove', 'button');
        expect(remove.props.type).toBe('button');

        await click(remove);

        const removed = screen();
        expect(thumbnail(removed)).toBeNull();
        expect(text(photoLabel(removed))).toBe('Add a photo');
        expect(allByName(dialog(removed), 'Remove', 'button')).toEqual([]);
        // Not until the save: the row still points at it.
        expect(stored()).toEqual([photo]);
        expect(itemById('hoodie')).toMatchObject({ photo_path: photo });

        await submit(form(removed));

        expect(h.toasts).toEqual({ success: ['Item updated'], error: [] });
        expect(itemById('hoodie')).toMatchObject({ photo_path: null, name: 'Grey hoodie' });
        expect(stored()).toEqual([]);
        deliver(h, 'wardrobe_items');
        expect(nodes(screen()).filter((node) => node.type === 'img' && node.props.alt === 'Grey hoodie').map((node) => node.props.src)).toEqual([null]);
      });

      it('CONTROL-731CB9089394 Cancel closes the item form without saving and removes a photo it had uploaded', async () => {
        const opened = await open(screen(), 'Add the first item');
        const withPhoto = await pick(opened, file('coat.png', 2048));
        expect(stored()).toHaveLength(1);
        const cancel = byName(dialog(withPhoto), 'Cancel', 'button');
        expect(cancel.props.type).toBe('button');

        await click(cancel);

        expect(dialogTitles(screen())).toEqual([]);
        expect(db.table('wardrobe_items')).toEqual([]);
        expect(writes('wardrobe_items')).toEqual([]);
        expect(stored()).toEqual([]);
        expect(h.toasts).toEqual({ success: [], error: [] });
      });
    });

    it('CONTROL-1E5E4792AB3A the Notes field is saved trimmed and comes back when the item is edited', async () => {
      const row = await addItemWith('Notes', 'notes', '  Dry-clean only ');
      expect(row).toMatchObject({ notes: 'Dry-clean only' });
      const reopened = field(await editFormFor('Wool coat'), 'Notes');
      expect(reopened.type).toBe('textarea');
      expect(reopened.props.defaultValue).toBe('Dry-clean only');
    });

    it('CONTROL-73FE5DE56581 the submit button is the form’s submit, reads Add item or Save changes, and is busy while the save is in flight', async () => {
      seedCloset();
      const editing = await open(screen(), 'Edit Rain boots');
      expect(submitButton(editing).props).toMatchObject({ type: 'submit', disabled: false });
      expect(text(submitButton(editing))).toBe('Save changes');
      (dialog(editing).props.onClose as () => void)();

      const adding = await open(screen(), 'Add item');
      const button = submitButton(adding);
      expect(button.props).toMatchObject({ type: 'submit', disabled: false });
      expect(text(button)).toBe('Add item');
      const mid = during('wardrobe_items', 'insert');

      await submit(form(adding), { name: 'Wool coat' });

      expect(submitButton(mid.tree).props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      expect(item('Wool coat')).toBeTruthy();
      expect(dialogTitles(screen())).toEqual([]);
    });
  });

  describe('the outfit builder', () => {
    function seedForBuilder() {
      seedCloset();
      db.seed('wardrobe_items', [
        { id: 'socks', name: 'Wool socks', category: 'accessory', status: 'laundry' },
        { id: 'cap', name: 'Red cap', category: 'accessory', member_id: 'member-2' },
      ]);
    }
    const builder = async () => open(screen(), 'Build outfit');
    const chips = (tree: ReactNode) => nodes(dialog(tree)).filter((node) => node.type === 'button' && 'aria-pressed' in node.props);
    const chip = (tree: ReactNode, name: string) => byName(dialog(tree), name, 'button');
    async function pickItems(names: string[]): Promise<ReactNode> {
      for (const name of names) await click(chip(screen(), name));
      return screen();
    }

    it('CONTROL-1480E128B644 the builder offers only the showing member’s ready-to-wear items and closes itself once the outfit is saved', async () => {
      seedForBuilder();
      const opened = await builder();
      expect(chips(opened).map((node) => text(node))).toEqual(['Grey hoodie', 'Blue jeans', 'Rain boots']);
      expect(has(dialog(opened), 'No active items for this member yet.')).toBe(false);

      const picked = await pickItems(['Rain boots']);
      await submit(form(picked), { name: 'Puddle day' });

      expect(h.toasts).toEqual({ success: ['Outfit saved'], error: [] });
      expect(db.table('outfits')[0]).toMatchObject({ member_id: 'member-1', item_ids: ['boots'] });
      expect(dialogTitles(screen())).toEqual([]);
    });

    it('CONTROL-1480E128B644 the builder says so when the showing member has nothing ready to wear', async () => {
      db.seed('wardrobe_items', [{ id: 'socks', name: 'Wool socks', category: 'accessory', status: 'laundry' }]);
      const opened = await builder();
      expect(chips(opened)).toEqual([]);
      expect(has(dialog(opened), 'No active items for this member yet.')).toBe(true);
    });

    it('CONTROL-46FC3D16F596 the builder dialog is titled Build an outfit, and its close leaves without saving', async () => {
      seedForBuilder();
      const opened = await builder();
      expect(dialog(opened).props['aria-label']).toBe('Build an outfit');
      await pickItems(['Grey hoodie']);

      (dialog(screen()).props.onClose as () => void)();

      expect(dialogTitles(screen())).toEqual([]);
      expect(writes('outfits')).toEqual([]);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-7EB72E02EE2E submitting the builder saves the outfit to the saved list, and a missing name, no items or a failed save keeps it open', async () => {
      seedForBuilder();
      const opened = await builder();

      await submit(form(opened), { name: '  ' });
      expect(h.toasts.error).toEqual(['Give the outfit a name']);
      await submit(form(screen()), { name: 'Puddle day' });
      expect(h.toasts.error).toEqual(['Give the outfit a name', 'Pick at least one item']);
      expect(writes('outfits')).toEqual([]);

      const picked = await pickItems(['Rain boots', 'Grey hoodie']);
      h.fault = (table, calls) => (table === 'outfits' && calls.includes('insert') ? fail : null);
      await submit(form(picked), { name: 'Puddle day' });
      expect(h.toasts).toEqual({ success: [], error: ['Give the outfit a name', 'Pick at least one item', failed] });
      expect(db.table('outfits')).toEqual([]);
      expect(dialogTitles(screen())).toEqual(['Build an outfit']);

      h.fault = null;
      await submit(form(screen()), { name: 'Puddle day' });
      expect(h.toasts.success).toEqual(['Outfit saved']);
      expect(db.table('outfits')).toHaveLength(1);
      expect(db.table('outfits')[0]).toMatchObject({
        family_id: FAMILY, member_id: 'member-1', name: 'Puddle day', occasion: 'everyday', item_ids: ['boots', 'hoodie'], notes: null, created_by: 'user-1',
      });
      deliver(h, 'outfits');
      const after = screen();
      expect(dialogTitles(after)).toEqual([]);
      expect(has(after, 'Puddle day')).toBe(true);
      expect(has(after, 'Everyday · Rain boots + Grey hoodie')).toBe(true);
    });

    it('CONTROL-203FEFBB9AB5 the builder’s Name field names the saved outfit, trimmed', async () => {
      seedForBuilder();
      const opened = await builder();
      const name = field(dialog(opened), 'Name');
      expect(name.props.name).toBe('name');
      const picked = await pickItems(['Blue jeans']);

      await submit(form(picked), { [String(name.props.name)]: '  Saturday errands ' });

      expect(db.table('outfits')[0]).toMatchObject({ name: 'Saturday errands' });
      deliver(h, 'outfits');
      expect(has(screen(), 'Saturday errands')).toBe(true);
    });

    it('CONTROL-867BF72A1BBD the builder’s Occasion select saves the occasion the saved list then shows', async () => {
      seedForBuilder();
      const opened = await builder();
      const select = field(dialog(opened), 'Occasion');
      expect(select.props).toMatchObject({ name: 'occasion', defaultValue: 'everyday' });
      expect(optionValues(select)).toEqual(['everyday', 'school', 'work', 'sport', 'dressy', 'party', 'outdoor', 'sleep']);
      const picked = await pickItems(['Blue jeans']);

      await submit(form(picked), { name: 'Birthday', [String(select.props.name)]: 'party' });

      expect(db.table('outfits')[0]).toMatchObject({ occasion: 'party' });
      deliver(h, 'outfits');
      expect(has(screen(), 'Party · Blue jeans')).toBe(true);
    });

    it('CONTROL-4EC6C6F7D3E3 an item chip toggles in and out of the outfit, in the order picked, and the count on Save follows', async () => {
      seedForBuilder();
      const opened = await builder();
      const pressed = (tree: ReactNode) => chips(tree).map((node) => node.props['aria-pressed']);
      expect(pressed(opened)).toEqual([false, false, false]);
      expect(chip(opened, 'Rain boots').props.type).toBe('button');
      expect(text(submitButton(opened))).toBe('Save outfit (0)');

      const three = await pickItems(['Rain boots', 'Grey hoodie', 'Blue jeans']);
      expect(pressed(three)).toEqual([true, true, true]);
      expect(text(submitButton(three))).toBe('Save outfit (3)');
      const two = await pickItems(['Grey hoodie']);
      expect(pressed(two)).toEqual([false, true, true]);
      expect(text(submitButton(two))).toBe('Save outfit (2)');
      expect(writes('outfits')).toEqual([]);

      await submit(form(two), { name: 'Puddle day' });

      expect(db.table('outfits')[0]).toMatchObject({ item_ids: ['boots', 'jeans'] });
      deliver(h, 'outfits');
      expect(has(screen(), 'Everyday · Rain boots + Blue jeans')).toBe(true);
    });

    it('CONTROL-FC003AF9EB59 the builder’s Notes field is saved, trimmed, on the outfit', async () => {
      seedForBuilder();
      const opened = await builder();
      const notes = field(dialog(opened), 'Notes');
      expect(notes.type).toBe('textarea');
      expect(notes.props.name).toBe('notes');
      const picked = await pickItems(['Blue jeans']);

      await submit(form(picked), { name: 'Puddle day', [String(notes.props.name)]: '  Bring the umbrella ' });

      expect(db.table('outfits')[0]).toMatchObject({ notes: 'Bring the umbrella' });
    });

    it('CONTROL-A3968F6E9A91 the builder’s Cancel closes it and saves nothing', async () => {
      seedForBuilder();
      await builder();
      const picked = await pickItems(['Blue jeans']);
      const cancel = byName(dialog(picked), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      const closed = screen();
      expect(dialogTitles(closed)).toEqual([]);
      expect(writes('outfits')).toEqual([]);
      // A fresh opening starts empty: the abandoned picks are gone.
      expect(text(submitButton(await open(closed, 'Build outfit')))).toBe('Save outfit (0)');
    });

    it('CONTROL-5A17D5D73D5D the builder’s Save outfit button is the form’s submit and is busy while the save is in flight', async () => {
      seedForBuilder();
      await builder();
      const picked = await pickItems(['Blue jeans']);
      const button = submitButton(picked);
      expect(button.props).toMatchObject({ type: 'submit', disabled: false });
      expect(text(button)).toBe('Save outfit (1)');
      const mid = during('outfits', 'insert');

      await submit(form(picked), { name: 'Puddle day' });

      expect(submitButton(mid.tree).props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      expect(db.table('outfits')).toHaveLength(1);
      expect(dialogTitles(screen())).toEqual([]);
    });
  });
});
