// "Send to Instacart": the family's open list becomes ONE Instacart shopping-list
// page (Instacart Developer Platform, "Create shopping list page",
// POST /idp/v1/products/products_link), or — with no key, or when Instacart
// cannot answer — a plain Instacart search link with no error shown.
//
// Bubaly never orders or pays; these cases pin what leaves Bubaly, who may send
// it, and that the family is never shown a configuration error.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import type { ServiceScope } from '@/lib/services/types';
import { createInMemorySupabase } from './helpers/in-memory-supabase';

const mocks = vi.hoisted(() => ({ requireUserContext: vi.fn(), createServer: vi.fn(), revalidatePath: vi.fn() }));
vi.mock('@/lib/supabase/auth', () => ({ requireUserContext: mocks.requireUserContext }));
vi.mock('@/lib/supabase/server', () => ({ createServer: mocks.createServer }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));

import {
  acceptInstacartLink, buildInstacartShoppingListRequest, cleanInstacartItemName,
  INSTACART_LIST_TITLE, MAX_INSTACART_ITEM_CHARS, MAX_INSTACART_LINE_ITEMS, measurementFromQuantity,
} from '@/lib/grocery/instacart';
import {
  instacartConfig, resetInstacartLinkCacheForTests, sendGroceryListToInstacart,
} from '@/lib/grocery/instacart-send';
import { sendGroceryListToInstacartAction } from '@/app/(app)/dashboard/grocery/actions';
import { getTool } from '@/lib/ai/tools/registry';

const FAMILY = 'family-ic';
const OTHER_FAMILY = 'family-other';
const LIST = 'list-ic';
const OTHER_LIST = 'list-other';
const KEY = 'ic-test-key-not-real';
const PAGE = 'https://customers.dev.instacart.tools/store/shopping_lists/1234';

let db: ReturnType<typeof createInMemorySupabase<SupabaseClient<Database>>>;
let quiet: ReturnType<typeof vi.spyOn>[] = [];
let userSeq = 0;

function okResponse(url: string = PAGE): Response {
  return new Response(JSON.stringify({ products_link_url: url }), { status: 200, headers: { 'content-type': 'application/json' } });
}

function scopeFor(role: ServiceScope['role'], extra: Partial<ServiceScope> = {}): ServiceScope {
  userSeq += 1;
  return {
    db: db as unknown as SupabaseClient<Database>,
    familyId: FAMILY, userId: `user-${userSeq}`, memberId: `member-${userSeq}`,
    role, actorKind: 'member', tz: 'America/New_York', ...extra,
  };
}

function signIn(role: 'parent' | 'adult' | 'teen' | 'child' | 'caregiver' | 'guest' = 'parent') {
  userSeq += 1;
  mocks.requireUserContext.mockResolvedValue({
    user: { id: `user-${userSeq}` },
    active: {
      familyId: FAMILY, role,
      family: { name: 'Family', timezone: 'America/New_York' },
      member: { id: `member-${userSeq}` },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetInstacartLinkCacheForTests();
  quiet = [vi.spyOn(console, 'error').mockImplementation(() => {}), vi.spyOn(console, 'warn').mockImplementation(() => {})];
  db = createInMemorySupabase<SupabaseClient<Database>>({
    defaults: {
      grocery_items: { quantity: null, category: null, is_checked: false, source_meal_id: null, idempotency_key: null },
      grocery_lists: { is_archived: false, archived_at: null, store: null, list_icon: null, list_color: null, sort_order: 0 },
    },
  });
  db.seed('grocery_lists', [
    { id: LIST, family_id: FAMILY, name: 'Groceries', created_by: 'user-0', created_at: '2026-12-01T00:00:00Z' },
    { id: OTHER_LIST, family_id: OTHER_FAMILY, name: 'Theirs', created_by: 'user-x', created_at: '2026-12-01T00:00:00Z' },
  ]);
  db.seed('grocery_items', [
    { id: 'i-1', family_id: FAMILY, list_id: LIST, name: 'Milk', quantity: '2 gal', created_at: '2026-12-01T00:00:01Z' },
    { id: 'i-2', family_id: FAMILY, list_id: LIST, name: '3 apples', quantity: null, created_at: '2026-12-01T00:00:02Z' },
    { id: 'i-3', family_id: FAMILY, list_id: LIST, name: 'Olive oil', quantity: '1 bottle', created_at: '2026-12-01T00:00:03Z' },
    { id: 'i-4', family_id: FAMILY, list_id: LIST, name: 'Bread', quantity: null, is_checked: true, created_at: '2026-12-01T00:00:04Z' },
    { id: 'o-1', family_id: OTHER_FAMILY, list_id: OTHER_LIST, name: 'Caviar', quantity: null, created_at: '2026-12-01T00:00:05Z' },
  ]);
  mocks.createServer.mockResolvedValue(db);
});

afterEach(() => {
  for (const spy of quiet) spy.mockRestore();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the request Bubaly builds for Instacart', () => {
  it('has the documented shape: a title, a shopping_list link type, an expiry and one line per item', () => {
    const body = buildInstacartShoppingListRequest(
      [{ name: 'Milk', quantity: '2 gal' }, { name: 'Bananas', quantity: '6' }],
      { linkbackUrl: 'https://www.bubaly.com/dashboard/grocery' },
    );
    expect(body).toEqual({
      title: INSTACART_LIST_TITLE,
      link_type: 'shopping_list',
      expires_in: 30,
      line_items: [
        { name: 'Milk', line_item_measurements: [{ quantity: 2, unit: 'gallon' }] },
        { name: 'Bananas', line_item_measurements: [{ quantity: 6, unit: 'each' }] },
      ],
      landing_page_configuration: { partner_linkback_url: 'https://www.bubaly.com/dashboard/grocery' },
    });
  });

  it('lifts a quantity typed into the name out of it, the way quick capture does', () => {
    const body = buildInstacartShoppingListRequest([{ name: '3 apples' }, { name: 'eggs x2' }]);
    expect(body.line_items).toEqual([
      { name: 'apples', line_item_measurements: [{ quantity: 3, unit: 'each' }] },
      { name: 'eggs', line_item_measurements: [{ quantity: 2, unit: 'each' }] },
    ]);
  });

  it('keeps a quantity Instacart cannot measure as words on the line instead of sending a bad unit', () => {
    const body = buildInstacartShoppingListRequest([{ name: 'Olive oil', quantity: '1 bottle' }]);
    expect(body.line_items).toEqual([{ name: 'Olive oil', display_text: '1 bottle Olive oil' }]);
  });

  it('maps the units families type onto the units Instacart documents', () => {
    expect(measurementFromQuantity('12 oz')).toEqual({ quantity: 12, unit: 'ounce' });
    expect(measurementFromQuantity('1.5 lbs')).toEqual({ quantity: 1.5, unit: 'pound' });
    expect(measurementFromQuantity('1 dozen')).toEqual({ quantity: 12, unit: 'each' });
    expect(measurementFromQuantity('2 pk')).toEqual({ quantity: 2, unit: 'package' });
    expect(measurementFromQuantity('0')).toBeNull();
    expect(measurementFromQuantity('a few')).toBeNull();
    expect(measurementFromQuantity('5000')).toEqual({ quantity: 99, unit: 'each' });
  });

  it('sends one line for items that differ only by case, spacing or a plural s', () => {
    const body = buildInstacartShoppingListRequest([{ name: 'Milk' }, { name: 'milks' }, { name: '  MILK ' }]);
    expect(body.line_items.map((l) => l.name)).toEqual(['Milk']);
  });

  it('stops at the line cap rather than refusing a long list', () => {
    const many = Array.from({ length: MAX_INSTACART_LINE_ITEMS + 25 }, (_, i) => ({ name: `item ${String.fromCharCode(97 + (i % 26))}${i}` }));
    expect(buildInstacartShoppingListRequest(many).line_items).toHaveLength(MAX_INSTACART_LINE_ITEMS);
  });

  it('leaves the link back out when it is not an https address', () => {
    expect(buildInstacartShoppingListRequest([{ name: 'Milk' }], { linkbackUrl: 'javascript:alert(1)' }).landing_page_configuration).toBeUndefined();
  });
});

describe('item text is cleaned before it leaves Bubaly', () => {
  it('drops control characters, links and markup and keeps one line', () => {
    expect(cleanInstacartItemName('Milk\u0000\n\t<b>whole</b> see https://evil.example/x')).toBe('Milk b whole /b see');
  });

  it('caps a long name', () => {
    expect(cleanInstacartItemName('a'.repeat(500))).toHaveLength(MAX_INSTACART_ITEM_CHARS);
  });

  it('drops a line with nothing searchable in it', () => {
    expect(cleanInstacartItemName('!!! ---')).toBe('');
    expect(cleanInstacartItemName(42 as unknown as string)).toBe('');
    expect(buildInstacartShoppingListRequest([{ name: '???' }, { name: 'Rice' }]).line_items).toEqual([{ name: 'Rice' }]);
  });

  it('accepts only an https link on an Instacart domain from the answer', () => {
    expect(acceptInstacartLink('https://www.instacart.com/store/shopping_lists/1')).toBe('https://www.instacart.com/store/shopping_lists/1');
    expect(acceptInstacartLink(PAGE)).toBe(PAGE);
    expect(acceptInstacartLink('http://www.instacart.com/x')).toBeNull();
    expect(acceptInstacartLink('https://instacart.com.evil.example/x')).toBeNull();
    expect(acceptInstacartLink('https://user:pw@www.instacart.com/x')).toBeNull();
    expect(acceptInstacartLink(null)).toBeNull();
  });
});

describe('the key and the host come from the environment', () => {
  it('is off without a key', () => {
    expect(instacartConfig({})).toBeNull();
    expect(instacartConfig({ INSTACART_API_KEY: '   ' })).toBeNull();
  });

  it('uses production unless the documented development host is named', () => {
    expect(instacartConfig({ INSTACART_API_KEY: KEY })).toEqual({ apiKey: KEY, baseUrl: 'https://connect.instacart.com' });
    expect(instacartConfig({ INSTACART_API_KEY: KEY, INSTACART_API_BASE_URL: 'https://connect.dev.instacart.tools/' }))
      .toEqual({ apiKey: KEY, baseUrl: 'https://connect.dev.instacart.tools' });
  });

  it('never sends the key to a host Instacart does not document', () => {
    expect(instacartConfig({ INSTACART_API_KEY: KEY, INSTACART_API_BASE_URL: 'https://attacker.example' })?.baseUrl)
      .toBe('https://connect.instacart.com');
  });
});

describe('sending the list with a key', () => {
  it('posts the open items to products_link with the bearer key and returns the page link', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse());
    const res = await sendGroceryListToInstacart(scopeFor('parent'), { listId: LIST }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });

    expect(res).toMatchObject({ ok: true, data: { mode: 'list', url: PAGE, itemCount: 3 } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://connect.instacart.com/idp/v1/products/products_link');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Accept: 'application/json',
    });
    const body = JSON.parse(String(init.body));
    expect(body.title).toBe(INSTACART_LIST_TITLE);
    expect(body.link_type).toBe('shopping_list');
    // Ticked-off bread is in the trolley already; it does not go.
    expect(body.line_items).toEqual([
      { name: 'Milk', line_item_measurements: [{ quantity: 2, unit: 'gallon' }] },
      { name: 'apples', line_item_measurements: [{ quantity: 3, unit: 'each' }] },
      { name: 'Olive oil', display_text: '1 bottle Olive oil' },
    ]);
  });

  it('sends nothing but item names and quantities: no list name, ids or family details', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse());
    await sendGroceryListToInstacart(scopeFor('parent'), { listId: LIST }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });
    const sent = String((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body);
    for (const leak of ['Groceries', FAMILY, LIST, 'i-1', 'member-', 'user-']) expect(sent).not.toContain(leak);
  });

  it('sends only the items a parent picked', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse());
    const res = await sendGroceryListToInstacart(scopeFor('adult'), { listId: LIST, itemIds: ['i-3'] }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });
    expect(res).toMatchObject({ ok: true, data: { itemCount: 1 } });
    expect(JSON.parse(String((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body)).line_items.map((l: { name: string }) => l.name)).toEqual(['Olive oil']);
  });

  it('reuses the link for an unchanged list instead of asking Instacart again', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse());
    const scope = scopeFor('parent');
    await sendGroceryListToInstacart(scope, { listId: LIST }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });
    const again = await sendGroceryListToInstacart(scope, { listId: LIST }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });
    expect(again).toMatchObject({ ok: true, data: { mode: 'list', url: PAGE } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('gives a request id to every answer', async () => {
    const res = await sendGroceryListToInstacart(scopeFor('parent'), { listId: LIST }, { env: {}, requestId: 'req-123' });
    expect(res).toMatchObject({ ok: true, data: { requestId: 'req-123' } });
  });
});

describe('falling back without a key, or when Instacart cannot answer', () => {
  it('without a key makes no call and returns one Instacart search link, not an error', async () => {
    const fetchImpl = vi.fn();
    const res = await sendGroceryListToInstacart(scopeFor('parent'), { listId: LIST }, { env: {}, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: true, data: { mode: 'search', reason: 'not_configured', itemCount: 3 } });
    if (!res.ok) throw new Error(res.error);
    expect(res.data.url).toBe('https://www.instacart.com/store/s?k=Milk');
  });

  it('falls back to the search link when Instacart refuses the request', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{"error":"bad"}', { status: 400 }));
    const res = await sendGroceryListToInstacart(scopeFor('parent'), { listId: LIST }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });
    expect(res).toMatchObject({ ok: true, data: { mode: 'search', reason: 'unavailable' } });
  });

  it('falls back to the search link when the network fails', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('socket hang up'));
    const res = await sendGroceryListToInstacart(scopeFor('parent'), { listId: LIST }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });
    expect(res).toMatchObject({ ok: true, data: { mode: 'search', reason: 'unavailable' } });
  });

  it('does not pass on a link to a site that is not Instacart', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse('https://phish.example/list'));
    const res = await sendGroceryListToInstacart(scopeFor('parent'), { listId: LIST }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });
    expect(res).toMatchObject({ ok: true, data: { mode: 'search' } });
    if (!res.ok) throw new Error(res.error);
    expect(res.data.url).not.toContain('phish');
  });

  it('stops calling Instacart for one person after ten pages in ten minutes', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => okResponse());
    const scope = scopeFor('parent');
    const results = [];
    for (let i = 0; i < 11; i += 1) {
      // A different pick each time, so the cache cannot answer it.
      db.seed('grocery_items', [{ id: `r-${i}`, family_id: FAMILY, list_id: LIST, name: `thing ${i}`, created_at: '2026-12-02T00:00:00Z' }]);
      results.push(await sendGroceryListToInstacart(scope, { listId: LIST, itemIds: [`r-${i}`] }, { env: { INSTACART_API_KEY: KEY }, fetchImpl }));
    }
    expect(fetchImpl).toHaveBeenCalledTimes(10);
    expect(results[10]).toMatchObject({ ok: true, data: { mode: 'search', reason: 'busy' } });
  });

  it('does not spend the key on a request Bubaly is acting on for someone else\'s words', async () => {
    const fetchImpl = vi.fn();
    const res = await sendGroceryListToInstacart(scopeFor('parent', { untrustedRequest: true }), { listId: LIST }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: true, data: { mode: 'search', reason: 'untrusted' } });
  });
});

describe('who may send the list, and which list', () => {
  it.each(['teen', 'child', 'caregiver', 'guest'] as const)('refuses a %s and calls nothing', async (role) => {
    const fetchImpl = vi.fn();
    const res = await sendGroceryListToInstacart(scopeFor(role), { listId: LIST }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });
    expect(res).toMatchObject({ ok: false, code: 'denied' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads nothing from another family\'s list', async () => {
    const fetchImpl = vi.fn();
    const res = await sendGroceryListToInstacart(scopeFor('parent'), { listId: OTHER_LIST }, { env: { INSTACART_API_KEY: KEY }, fetchImpl });
    expect(res).toMatchObject({ ok: false, code: 'invalid_input' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('says there is nothing to send when everything is ticked off', async () => {
    const res = await sendGroceryListToInstacart(scopeFor('parent'), { listId: LIST, itemIds: ['i-4'] }, { env: {} });
    expect(res).toMatchObject({ ok: false, code: 'invalid_input' });
  });
});

describe('the grocery screen\'s button', () => {
  it('gives a parent the Instacart page when the key is set', async () => {
    vi.stubEnv('INSTACART_API_KEY', KEY);
    const fetchMock = vi.fn().mockResolvedValue(okResponse());
    vi.stubGlobal('fetch', fetchMock);
    signIn('parent');
    const res = await sendGroceryListToInstacartAction({ listId: LIST });
    expect(res).toMatchObject({ ok: true, mode: 'list', url: PAGE, itemCount: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('gives a parent a search link, with no error, when the key is not set', async () => {
    vi.stubEnv('INSTACART_API_KEY', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    signIn('parent');
    const res = await sendGroceryListToInstacartAction({ listId: LIST });
    expect(res).toMatchObject({ ok: true, mode: 'search', itemCount: 3 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('tells a teen that a parent or adult sends the list, before reading it', async () => {
    signIn('teen');
    const res = await sendGroceryListToInstacartAction({ listId: LIST });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/parent or an adult/i);
    expect(mocks.createServer).not.toHaveBeenCalled();
  });
});

describe('Bubaly\'s tool', () => {
  it('is registered as a shopping read that changes nothing in the household', () => {
    const tool = getTool('groceries.sendToInstacart');
    expect(tool).not.toBeNull();
    expect(tool).toMatchObject({ domain: 'shopping', capability: 'view', readOnly: true, risk: 'low' });
    expect(getTool('send_grocery_list_to_instacart')?.name).toBe('groceries.sendToInstacart');
    expect(tool!.description).toMatch(/places no order and pays nothing/);
  });

  it('returns the link for the parent to open', async () => {
    vi.stubEnv('INSTACART_API_KEY', '');
    const tool = getTool('groceries.sendToInstacart')!;
    const res = await tool.execute(scopeFor('parent', { actorKind: 'ai' }), { list_id: LIST });
    expect(res).toMatchObject({ ok: true, data: { mode: 'search', item_count: 3 } });
    if (!res.ok) throw new Error(res.error);
    const data = res.data as { url: string; mode: 'list' | 'search'; item_count: number };
    expect(data.url).toMatch(/^https:\/\/www\.instacart\.com\//);
    expect(tool.summarize({}, data)).toMatch(/Instacart/);
  });

  it('refuses a child who asks Bubaly for it', async () => {
    const tool = getTool('groceries.sendToInstacart')!;
    const res = await tool.execute(scopeFor('child', { actorKind: 'ai' }), {});
    expect(res).toMatchObject({ ok: false, code: 'denied' });
  });
});
