// lib/grocery/instacart.ts — the family's list as ONE Instacart shopping-list page.
//
// Instacart Developer Platform, "Create shopping list page":
//   https://docs.instacart.com/developer_platform_api/api/products/create_shopping_list_page
//   POST {base}/idp/v1/products/products_link
//   Authorization: Bearer <key>; JSON in, `{ products_link_url }` out.
// Units come from
//   https://docs.instacart.com/developer_platform_api/api/units_of_measurement
//
// WHAT THIS IS NOT. Bubaly never orders or pays. The page Instacart returns is a
// list the family opens, picks a store on, and checks out from in their own
// Instacart account. Nothing here holds a cart, a card or an order state.
//
// This file is pure (no env, no network) so the request shape is testable on
// its own; lib/grocery/instacart-send.ts owns the key, the call and the gates.
import { parseGroceryItem } from '@/lib/capture/parse';
import { normalizeName } from '@/lib/groceries/normalize-name';
import { itemSearchUrl, retailerById } from '@/lib/grocery/retailers';

/** The two hosts the docs name. The base URL is an allow-list, never free text. */
export const INSTACART_PRODUCTION_BASE_URL = 'https://connect.instacart.com';
export const INSTACART_DEVELOPMENT_BASE_URL = 'https://connect.dev.instacart.tools';
export const INSTACART_BASE_URLS: readonly string[] = [INSTACART_PRODUCTION_BASE_URL, INSTACART_DEVELOPMENT_BASE_URL];
export const INSTACART_PRODUCTS_LINK_PATH = '/idp/v1/products/products_link';

/** One page is a shopping trip, not a warehouse order. Extra lines are left off, not refused. */
export const MAX_INSTACART_LINE_ITEMS = 100;
/** A product name is a search term; a sentence is not one. */
export const MAX_INSTACART_ITEM_CHARS = 100;
/** Days the page lives. The docs allow up to 365; a shopping list goes stale long before that. */
export const INSTACART_LINK_DAYS = 30;
/** No real household buys more than this of one thing in one shop. */
const MAX_QUANTITY = 99;

/** The page title the family sees on Instacart. Fixed, so no list name or family name leaves Bubaly. */
export const INSTACART_LIST_TITLE = 'Shopping list from Bubaly';

export type InstacartMeasurement = { quantity: number; unit: string };
export type InstacartLineItem = {
  name: string;
  display_text?: string;
  line_item_measurements?: InstacartMeasurement[];
};
export type InstacartShoppingListRequest = {
  title: string;
  link_type: 'shopping_list';
  expires_in: number;
  line_items: InstacartLineItem[];
  landing_page_configuration?: { partner_linkback_url: string };
};

export type InstacartSourceItem = { name: string; quantity?: string | null };

// Units the docs list, keyed by every spelling a family types, mapped to one
// documented spelling. A unit not here is NOT sent: the docs say an unknown unit
// makes quantity matching fail, so it rides in the display text instead.
const UNIT_ALIASES: Record<string, string> = {
  each: 'each', ea: 'each', ct: 'each', count: 'each', pc: 'each', pcs: 'each', piece: 'each', pieces: 'each',
  cup: 'cup', cups: 'cup', c: 'cup',
  gallon: 'gallon', gallons: 'gallon', gal: 'gallon', gals: 'gallon',
  ml: 'milliliter', mls: 'milliliter', milliliter: 'milliliter', milliliters: 'milliliter', millilitre: 'milliliter', millilitres: 'milliliter',
  l: 'liter', liter: 'liter', liters: 'liter', litre: 'liter', litres: 'liter',
  pint: 'pint', pints: 'pint', pt: 'pint', pts: 'pint',
  quart: 'quart', quarts: 'quart', qt: 'quart', qts: 'quart',
  tablespoon: 'tablespoon', tablespoons: 'tablespoon', tbsp: 'tablespoon', tb: 'tablespoon', tbs: 'tablespoon',
  teaspoon: 'teaspoon', teaspoons: 'teaspoon', tsp: 'teaspoon', ts: 'teaspoon',
  g: 'gram', gs: 'gram', gram: 'gram', grams: 'gram',
  kg: 'kilogram', kgs: 'kilogram', kilogram: 'kilogram', kilograms: 'kilogram',
  oz: 'ounce', ounce: 'ounce', ounces: 'ounce',
  lb: 'pound', lbs: 'pound', pound: 'pound', pounds: 'pound',
  bunch: 'bunch', bunches: 'bunch',
  can: 'can', cans: 'can',
  head: 'head', heads: 'head',
  package: 'package', packages: 'package', pack: 'package', packs: 'package', pkg: 'package', pk: 'package',
  packet: 'packet', packets: 'packet',
};

/**
 * A product name as it may leave Bubaly: no control characters, no links, one
 * line, and capped. Returns '' for anything with no letter or digit in it, so a
 * line of punctuation is dropped rather than searched for.
 */
export function cleanInstacartItemName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const flat = raw
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/g, ' ')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/[<>{}[\]`\\|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!/[\p{L}\p{N}]/u.test(flat)) return '';
  if (flat.length <= MAX_INSTACART_ITEM_CHARS) return flat;
  const cut = flat.slice(0, MAX_INSTACART_ITEM_CHARS);
  const last = cut.charCodeAt(cut.length - 1);
  return (last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut).trim();
}

/**
 * "2", "2 gal", "12 oz", "1.5 lb", "1 dozen" → one documented measurement, or
 * null when the quantity is not something Instacart can match on. Never throws.
 */
export function measurementFromQuantity(raw: string | null | undefined): InstacartMeasurement | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().toLowerCase().match(/^(\d{1,4}(?:[.,]\d{1,2})?)\s*([a-z]*)\.?$/);
  if (!m) return null;
  let quantity = Number(m[1].replace(',', '.'));
  let unitWord = m[2];
  if (unitWord === 'dozen' || unitWord === 'doz') { quantity *= 12; unitWord = 'each'; }
  if (unitWord === 'x') unitWord = '';
  const unit = unitWord === '' ? 'each' : UNIT_ALIASES[unitWord];
  if (!unit || !Number.isFinite(quantity) || quantity <= 0) return null;
  return { quantity: Math.min(quantity, unit === 'each' ? MAX_QUANTITY : 9999), unit };
}

/**
 * One line of the family's list as an Instacart line item, or null when there
 * is nothing searchable left after cleaning.
 *
 * A quantity the family typed into the name ("milk x2", "3 apples") is lifted
 * out with `parseGroceryItem`, the same rule quick capture uses, so Instacart
 * searches for "apples" and is told three.
 */
export function toInstacartLineItem(item: InstacartSourceItem): InstacartLineItem | null {
  const typedQuantity = typeof item.quantity === 'string' ? item.quantity.trim() : '';
  const parsed = typedQuantity ? { name: item.name, quantity: typedQuantity } : parseGroceryItem(String(item.name ?? ''));
  const name = cleanInstacartItemName(parsed.name);
  if (!name) return null;
  const quantityText = cleanInstacartItemName(parsed.quantity ?? '').slice(0, 20);
  const measurement = measurementFromQuantity(quantityText);
  const line: InstacartLineItem = { name };
  if (measurement) line.line_item_measurements = [measurement];
  // A quantity Instacart cannot measure still reaches the family, as words on the line.
  else if (quantityText) line.display_text = cleanInstacartItemName(`${quantityText} ${name}`);
  return line;
}

/**
 * The request body for "create shopping list page". Duplicates (under the
 * list's own `normalizeName` rule) collapse to the first, and the list is
 * capped at MAX_INSTACART_LINE_ITEMS.
 */
export function buildInstacartShoppingListRequest(
  items: InstacartSourceItem[],
  opts: { linkbackUrl?: string | null } = {},
): InstacartShoppingListRequest {
  const seen = new Set<string>();
  const lineItems: InstacartLineItem[] = [];
  for (const item of items) {
    if (lineItems.length >= MAX_INSTACART_LINE_ITEMS) break;
    const line = toInstacartLineItem(item);
    if (!line) continue;
    const key = normalizeName(line.name);
    if (seen.has(key)) continue;
    seen.add(key);
    lineItems.push(line);
  }
  const body: InstacartShoppingListRequest = {
    title: INSTACART_LIST_TITLE,
    link_type: 'shopping_list',
    expires_in: INSTACART_LINK_DAYS,
    line_items: lineItems,
  };
  if (opts.linkbackUrl && /^https:\/\/\S+$/.test(opts.linkbackUrl)) {
    body.landing_page_configuration = { partner_linkback_url: opts.linkbackUrl };
  }
  return body;
}

/**
 * The link Instacart answered with, if it is one a family can safely be sent
 * to: https, on Instacart's own domain (or its documented development domain).
 */
export function acceptInstacartLink(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const ours = host === 'instacart.com' || host.endsWith('.instacart.com')
    || host === 'instacart.tools' || host.endsWith('.instacart.tools');
  return ours ? url.toString() : null;
}

/**
 * The no-key hand-off: one Instacart search for the first thing still to buy.
 * The screen also switches its store chip to Instacart, so every other line
 * gets its own search link (lib/grocery/retailers.ts).
 */
export function instacartFallbackUrl(items: InstacartSourceItem[]): string {
  for (const item of items) {
    const line = toInstacartLineItem(item);
    if (line) return itemSearchUrl('instacart', line.name);
  }
  return retailerById('instacart')?.storeUrl ?? 'https://www.instacart.com/store';
}
