// lib/recipes/from-link.ts — read a recipe out of a public cooking page. PURE + tested.
//
// Almost every recipe site publishes a schema.org `Recipe` as JSON-LD in a
// <script type="application/ld+json"> block, because search engines show it as
// a rich result. This reads that block and nothing else: no scraping of the
// visible page, no model call, no script runs. The fetch itself happens in
// lib/recipes/link-import.ts, through the public-URL guard.
//
// THE PAGE IS UNTRUSTED. Everything that comes out of here is PLAIN TEXT:
// markup is stripped (twice, because sites double-encode it into the JSON),
// entities are decoded, control characters dropped, and every field is capped.
// The recipe module renders these strings as React text, never as HTML, so a
// page that puts `<img onerror=…>` in its ingredient list gets a literal line
// of text in a family's cookbook and nothing more. The only URL that leaves is
// the image, and only as an http(s) link with no credentials.

import { z } from 'zod';
import type { NormalizedIngredient, NormalizedRecipe, NormalizedStep } from '@/lib/recipes/providers/types';

/** The categories `family_recipes.category` is CHECK-constrained to (0014). */
export const LINK_RECIPE_CATEGORIES = ['breakfast', 'lunch', 'dinner', 'snack', 'dessert', 'drink', 'side', 'appetizer', 'other'] as const;
export type LinkRecipeCategory = (typeof LINK_RECIPE_CATEGORIES)[number];

export const LINK_RECIPE_LIMITS = {
  title: 200,
  description: 1_000,
  ingredients: 100,
  ingredientLine: 300,
  ingredientName: 200,
  quantity: 40,
  unit: 40,
  steps: 100,
  step: 2_000,
  tags: 10,
  tag: 40,
  cuisine: 80,
  url: 2_048,
  servings: 100,
  minutes: 7 * 24 * 60,
} as const;

/** What a parent previews before saving. Every string is plain text. */
export type LinkRecipe = {
  title: string;
  description: string | null;
  ingredients: NormalizedIngredient[];
  steps: NormalizedStep[];
  servings: number | null;
  prepMins: number | null;
  cookMins: number | null;
  totalMins: number | null;
  imageUrl: string | null;
  sourceUrl: string;
  category: LinkRecipeCategory;
  cuisine: string | null;
  tags: string[];
};

// ── URLs ────────────────────────────────────────────────────────────────────

const TRACKING_PARAMS = /^(?:utm_[a-z]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|_hsenc|_hsmi|yclid|ref|ref_src)$/i;

/**
 * The one spelling of a recipe page this family saves under: http(s) only, no
 * credentials, no fragment, no tracking parameters, lower-case host. It is the
 * duplicate key, so pasting the same page from a newsletter and from a search
 * result finds the copy already saved instead of writing a second.
 */
export function canonicalRecipeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > LINK_RECIPE_LIMITS.url || /\s/.test(trimmed)) return null;
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password || !url.hostname.includes('.')) return null;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
  url.hostname = url.hostname.toLowerCase();
  const href = url.href;
  return href.length <= LINK_RECIPE_LIMITS.url ? href : null;
}

/** The host a family reads in "Saved from …", without `www.`. */
export function recipeSourceHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** An image link the recipe may keep: absolute http(s), no credentials, resolved against the page. */
function imageLink(value: unknown, base: string): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > LINK_RECIPE_LIMITS.url || /\s/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed, base);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null;
    return url.href.length <= LINK_RECIPE_LIMITS.url ? url.href : null;
  } catch { return null; }
}

// ── Plain text ──────────────────────────────────────────────────────────────

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', deg: '°', frac12: '½',
  frac14: '¼', frac34: '¾', frac13: '⅓', frac23: '⅔', frac18: '⅛', times: '×', eacute: 'é',
  egrave: 'è', agrave: 'à', ccedil: 'ç', uuml: 'ü', ouml: 'ö', auml: 'ä', ntilde: 'ñ', reg: '®', trade: '™', copy: '©',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,10});/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

const stripTags = (text: string) => text
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
  .replace(/<\/?[a-z][^>]*>/gi, ' ');

/**
 * Untrusted page text → one line of plain text, at most `max` characters.
 * Tags are stripped before AND after decoding, because a site that stored
 * "&lt;p&gt;Whisk&lt;/p&gt;" in its JSON-LD would otherwise hand back markup.
 */
export function plainText(value: unknown, max: number): string {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string') return '';
  const text = stripTags(decodeEntities(stripTags(value.slice(0, max * 8))))
    // Control and bidi-override characters have no place in a recipe line.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    // A tag that sat between a word and its full stop left a space behind.
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

// ── Numbers ─────────────────────────────────────────────────────────────────

/**
 * An ISO 8601 duration (`PT1H30M`, `P0DT0H20M`, `PT45M0S`, `P1D`) → whole
 * minutes, or null. A bare number is read as minutes, which is what the few
 * sites that skip the format mean.
 */
export function parseIsoDurationMinutes(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? clampMinutes(value) : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) return clampMinutes(Number(text));
  const match = /^P(?:(\d+(?:[.,]\d+)?)W)?(?:(\d+(?:[.,]\d+)?)D)?(?:T(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/i.exec(text);
  if (!match || text.toUpperCase() === 'P' || text.toUpperCase() === 'PT') return null;
  const n = (part: string | undefined) => (part ? Number(part.replace(',', '.')) : 0);
  const minutes = n(match[1]) * 7 * 24 * 60 + n(match[2]) * 24 * 60 + n(match[3]) * 60 + n(match[4]) + n(match[5]) / 60;
  return minutes > 0 ? clampMinutes(minutes) : null;
}

function clampMinutes(minutes: number): number | null {
  const rounded = Math.round(minutes);
  return rounded > 0 && rounded <= LINK_RECIPE_LIMITS.minutes ? rounded : null;
}

/** `recipeYield` → servings: 4, "4", "4 servings", "Serves 4-6", ["4", "4 servings"]. */
export function parseServings(value: unknown): number | null {
  const candidates = Array.isArray(value) ? value : [value];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      const n = Math.round(candidate);
      if (n >= 1 && n <= LINK_RECIPE_LIMITS.servings) return n;
      continue;
    }
    if (typeof candidate !== 'string') continue;
    const match = /(\d{1,3})/.exec(plainText(candidate, 80));
    if (match) {
      const n = Number(match[1]);
      if (n >= 1 && n <= LINK_RECIPE_LIMITS.servings) return n;
    }
  }
  return null;
}

// ── Ingredients ─────────────────────────────────────────────────────────────

const UNITS = new Set([
  'cup', 'cups', 'c', 'tablespoon', 'tablespoons', 'tbsp', 'tbsps', 'tbs', 'tbl', 'teaspoon', 'teaspoons', 'tsp', 'tsps',
  'ounce', 'ounces', 'oz', 'fl oz', 'pound', 'pounds', 'lb', 'lbs', 'gram', 'grams', 'g', 'kg', 'kilogram', 'kilograms',
  'ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres', 'l', 'liter', 'liters', 'litre', 'litres', 'cl', 'dl',
  'pinch', 'pinches', 'dash', 'dashes', 'clove', 'cloves', 'can', 'cans', 'package', 'packages', 'pkg', 'slice', 'slices',
  'stick', 'sticks', 'quart', 'quarts', 'qt', 'pint', 'pints', 'pt', 'gallon', 'gallons', 'bunch', 'bunches', 'sprig',
  'sprigs', 'handful', 'handfuls', 'piece', 'pieces', 'jar', 'jars', 'head', 'heads', 'stalk', 'stalks', 'sheet', 'sheets',
]);

// Fractions are tried before whole numbers, or "1/2 cup" reads as "1" and "/2 cup".
const AMOUNT = /^((?:\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?|[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])(?:\s*[¼½¾⅓⅔⅛⅜⅝⅞]|\s+\d+\s*\/\s*\d+)?(?:\s*(?:-|–|to)\s*(?:\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?|[¼½¾⅓⅔⅛]))?)\s*(.*)$/i;

/** "1 1/2 cups plain flour" → { quantity: "1 1/2", unit: "cups", name: "plain flour" }. Best effort, never loses text. */
export function parseIngredientLine(line: string): NormalizedIngredient | null {
  const text = plainText(line, LINK_RECIPE_LIMITS.ingredientLine).replace(/^[-•*·]\s*/, '');
  if (!text) return null;
  const amount = AMOUNT.exec(text);
  if (!amount) return { name: text.slice(0, LINK_RECIPE_LIMITS.ingredientName), quantity: '', unit: '' };
  const quantity = amount[1].replace(/\s+/g, ' ').trim();
  let rest = amount[2].trim();
  let unit = '';
  const two = /^(fl\.?\s*oz\.?)\s+(.*)$/i.exec(rest);
  const one = /^([a-zA-Z]+)\.?\s+(.*)$/.exec(rest);
  if (two) { unit = 'fl oz'; rest = two[2]; }
  else if (one && UNITS.has(one[1].toLowerCase()) && one[2].trim()) { unit = one[1]; rest = one[2]; }
  rest = rest.replace(/^of\s+/i, '').trim();
  if (!rest) return { name: text.slice(0, LINK_RECIPE_LIMITS.ingredientName), quantity: '', unit: '' };
  return {
    name: rest.slice(0, LINK_RECIPE_LIMITS.ingredientName),
    quantity: quantity.slice(0, LINK_RECIPE_LIMITS.quantity),
    unit: unit.slice(0, LINK_RECIPE_LIMITS.unit),
  };
}

/** Pasted ingredient lines (the fallback when a page has no recipe block). */
export function parseIngredientText(text: string): NormalizedIngredient[] {
  return (typeof text === 'string' ? text : '')
    .split(/\r?\n/)
    .map(parseIngredientLine)
    .filter((i): i is NormalizedIngredient => i !== null)
    .slice(0, LINK_RECIPE_LIMITS.ingredients);
}

// ── JSON-LD ─────────────────────────────────────────────────────────────────

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every parseable `application/ld+json` block in the page, in order. */
export function jsonLdBlocks(html: string): unknown[] {
  const blocks: unknown[] = [];
  const pattern = /<script\b[^>]*\btype\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (const match of html.matchAll(pattern)) {
    if (blocks.length >= 25) break;
    const body = match[1]
      .replace(/^\s*(?:\/\/\s*)?<!\[CDATA\[/, '').replace(/(?:\/\/\s*)?\]\]>\s*$/, '')
      .replace(/^\s*<!--/, '').replace(/-->\s*$/, '')
      .trim();
    if (!body || body.length > 1_000_000) continue;
    try { blocks.push(JSON.parse(body)); } catch {
      // A stray raw newline inside a string is the most common way sites break
      // their own JSON; one retry with those flattened, then give up on the block.
      try { blocks.push(JSON.parse(body.replace(/[\r\n\t]+/g, ' '))); } catch { /* not readable: skip */ }
    }
  }
  return blocks;
}

function typesOf(node: Node): string[] {
  const type = node['@type'];
  const list = Array.isArray(type) ? type : [type];
  return list.filter((t): t is string => typeof t === 'string').map((t) => t.replace(/^(?:https?:\/\/schema\.org\/|schema:)/i, '').toLowerCase());
}

/** The first schema.org Recipe anywhere in the blocks: top level, in an array, in `@graph`, or under `mainEntity`. */
export function findRecipeNode(blocks: unknown[]): Node | null {
  let visited = 0;
  const walk = (value: unknown, depth: number): Node | null => {
    if (depth > 8 || ++visited > 5_000) return null;
    if (Array.isArray(value)) {
      for (const item of value) { const found = walk(item, depth + 1); if (found) return found; }
      return null;
    }
    if (!isNode(value)) return null;
    if (typesOf(value).includes('recipe')) return value;
    for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart']) {
      if (key in value) { const found = walk(value[key], depth + 1); if (found) return found; }
    }
    return null;
  };
  for (const block of blocks) { const found = walk(block, 0); if (found) return found; }
  return null;
}

function firstText(value: unknown, max: number): string {
  if (Array.isArray(value)) {
    for (const item of value) { const text = firstText(item, max); if (text) return text; }
    return '';
  }
  if (isNode(value)) return plainText(value.name ?? value.text ?? value['@value'], max);
  return plainText(value, max);
}

function pickImage(value: unknown, base: string, depth = 0): string | null {
  if (depth > 3) return null;
  if (Array.isArray(value)) {
    for (const item of value) { const found = pickImage(item, base, depth + 1); if (found) return found; }
    return null;
  }
  if (isNode(value)) return imageLink(value.url, base) ?? imageLink(value.contentUrl, base) ?? null;
  return imageLink(value, base);
}

function ingredientLines(node: Node): string[] {
  const raw = node.recipeIngredient ?? node.ingredients;
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/\r?\n/) : [];
  return list.flatMap((item) => (typeof item === 'string' ? [item] : isNode(item) ? [String(item.text ?? item.name ?? '')] : []));
}

/** `recipeInstructions` in every shape sites use → numbered plain-text steps. */
export function instructionSteps(value: unknown): NormalizedStep[] {
  const texts: string[] = [];
  const push = (text: string) => { if (text && texts.length < LINK_RECIPE_LIMITS.steps) texts.push(text); };
  const fromString = (raw: string) => {
    // A single string may be HTML with <li>/<p>/<br>, or newline-separated.
    const split = raw
      .replace(/<\s*(?:br|\/p|\/li|\/div|\/h[1-6])\b[^>]*>/gi, '\n')
      .split(/\r?\n+/)
      .map((part) => plainText(part, LINK_RECIPE_LIMITS.step).replace(/^(?:step\s*)?\d+[).:-]\s*/i, '').trim())
      .filter(Boolean);
    if (split.length === 1 && split[0].length > 240) {
      for (const sentence of split[0].split(/(?<=[.!?])\s+(?=[A-Z0-9])/)) push(sentence.trim());
    } else split.forEach(push);
  };
  const walk = (item: unknown, depth: number): void => {
    if (depth > 6 || texts.length >= LINK_RECIPE_LIMITS.steps) return;
    if (typeof item === 'string') { fromString(item); return; }
    if (Array.isArray(item)) { item.forEach((child) => walk(child, depth + 1)); return; }
    if (!isNode(item)) return;
    const types = typesOf(item);
    if (types.includes('howtosection') || (types.includes('itemlist') && item.itemListElement)) {
      const name = plainText(item.name, 120);
      const before = texts.length;
      walk(item.itemListElement, depth + 1);
      // The section's heading ("For the sauce") leads its first step, so it is not lost.
      if (name && texts.length > before && !texts[before].startsWith(name)) {
        texts[before] = plainText(`${name}: ${texts[before]}`, LINK_RECIPE_LIMITS.step);
      }
      return;
    }
    if (item.itemListElement && !item.text) { walk(item.itemListElement, depth + 1); return; }
    const text = typeof item.text === 'string' ? item.text : typeof item.name === 'string' ? item.name : typeof item.description === 'string' ? item.description : '';
    if (text) fromString(text);
  };
  walk(value, 0);
  return texts.map((text, i) => ({ step: i + 1, text }));
}

const CATEGORY_WORDS: [LinkRecipeCategory, RegExp][] = [
  ['breakfast', /breakfast|brunch/i],
  ['dessert', /dessert|cake|cookie|baking|sweet|pie\b|pudding/i],
  ['drink', /drink|beverage|cocktail|smoothie|juice/i],
  ['appetizer', /appetizer|appetiser|starter|snack.*party|canap/i],
  ['side', /side/i],
  ['snack', /snack/i],
  ['lunch', /lunch|sandwich|salad/i],
  ['dinner', /dinner|main|entr[eé]e|supper/i],
];

function categoryFrom(value: unknown): LinkRecipeCategory {
  const words = (Array.isArray(value) ? value : [value]).map((v) => plainText(v, 80)).join(' ');
  for (const [category, pattern] of CATEGORY_WORDS) if (pattern.test(words)) return category;
  return 'dinner';
}

function tagsFrom(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of list) {
    const tag = plainText(item, LINK_RECIPE_LIMITS.tag);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    tags.push(tag);
    if (tags.length >= LINK_RECIPE_LIMITS.tags) break;
  }
  return tags;
}

/**
 * The recipe on a page, or null when the page carries no readable schema.org
 * Recipe (the caller then offers "paste the ingredients instead"). A recipe
 * needs a title and at least one ingredient or step to count as read.
 */
export function extractRecipeFromHtml(html: string, pageUrl: string): LinkRecipe | null {
  const sourceUrl = canonicalRecipeUrl(pageUrl);
  if (!sourceUrl || typeof html !== 'string') return null;
  const node = findRecipeNode(jsonLdBlocks(html));
  if (!node) return null;

  const title = firstText(node.name ?? node.headline, LINK_RECIPE_LIMITS.title);
  const ingredients = ingredientLines(node)
    .map(parseIngredientLine)
    .filter((i): i is NormalizedIngredient => i !== null)
    .slice(0, LINK_RECIPE_LIMITS.ingredients);
  const steps = instructionSteps(node.recipeInstructions);
  if (!title || (ingredients.length === 0 && steps.length === 0)) return null;

  const prep = parseIsoDurationMinutes(node.prepTime);
  const cook = parseIsoDurationMinutes(node.cookTime);
  const total = parseIsoDurationMinutes(node.totalTime) ?? (prep || cook ? (prep ?? 0) + (cook ?? 0) : null);
  return {
    title,
    description: plainText(node.description, LINK_RECIPE_LIMITS.description) || null,
    ingredients,
    steps,
    servings: parseServings(node.recipeYield ?? node.yield),
    prepMins: prep,
    // A page with only a total time: keep it as the cook time, so the card's
    // "prep + cook" total is still the page's total.
    cookMins: cook ?? (prep === null ? total : total !== null && total > prep ? total - prep : null),
    totalMins: total,
    imageUrl: pickImage(node.image ?? node.thumbnailUrl, sourceUrl),
    sourceUrl,
    category: categoryFrom(node.recipeCategory),
    cuisine: firstText(node.recipeCuisine, LINK_RECIPE_LIMITS.cuisine) || null,
    tags: tagsFrom(node.keywords),
  };
}

/** A recipe a parent typed in after the page could not be read: a title and pasted ingredient lines. */
export function pastedRecipe(input: { title: string; ingredientsText: string; stepsText?: string; sourceUrl: string }): LinkRecipe | null {
  const sourceUrl = canonicalRecipeUrl(input.sourceUrl);
  const title = plainText(input.title, LINK_RECIPE_LIMITS.title);
  const ingredients = parseIngredientText(input.ingredientsText);
  if (!sourceUrl || !title || ingredients.length === 0) return null;
  return {
    title, description: null, ingredients, steps: instructionSteps(input.stepsText ?? ''),
    servings: null, prepMins: null, cookMins: null, totalMins: null, imageUrl: null, sourceUrl,
    category: 'dinner', cuisine: null, tags: [],
  };
}

/** Into the provider shape the vault already stores (lib/recipes/providers/types.ts). */
export function linkRecipeToNormalized(recipe: LinkRecipe): NormalizedRecipe {
  const host = recipeSourceHost(recipe.sourceUrl);
  return {
    sourceProvider: 'web',
    sourceRecipeId: recipe.sourceUrl,
    sourceUrl: recipe.sourceUrl,
    attribution: host ? `Saved from ${host}` : 'Saved from a web page',
    licenseNotes: 'Saved from a public web page for this family’s own use. The original page holds the full recipe and its rights.',
    name: recipe.title,
    description: recipe.description,
    category: recipe.category,
    cuisine: recipe.cuisine,
    photoUrl: recipe.imageUrl,
    tags: recipe.tags,
    ingredients: recipe.ingredients,
    instructions: recipe.steps,
    // Only what was kept, never the page: the page is someone else's content.
    raw: { source: 'link', servings: recipe.servings, prepMins: recipe.prepMins, cookMins: recipe.cookMins, totalMins: recipe.totalMins },
  };
}

// ── A preview coming back to be saved ──────────────────────────────────────

const L = LINK_RECIPE_LIMITS;
const minutesField = z.number().int().min(1).max(L.minutes).nullable();
const linkRecipeInput = z.object({
  title: z.string().max(L.title * 2),
  description: z.string().max(L.description * 2).nullable(),
  ingredients: z.array(z.object({
    name: z.string().max(L.ingredientName * 2),
    quantity: z.string().max(L.quantity * 2),
    unit: z.string().max(L.unit * 2),
  }).strict()).max(L.ingredients),
  steps: z.array(z.object({ step: z.number().int().min(1).max(L.steps), text: z.string().max(L.step * 2) }).strict()).max(L.steps),
  servings: z.number().int().min(1).max(L.servings).nullable(),
  prepMins: minutesField,
  cookMins: minutesField,
  totalMins: minutesField,
  imageUrl: z.string().max(L.url).nullable(),
  sourceUrl: z.string().max(L.url),
  category: z.enum(LINK_RECIPE_CATEGORIES),
  cuisine: z.string().max(L.cuisine * 2).nullable(),
  tags: z.array(z.string().max(L.tag * 2)).max(L.tags),
}).strict();

/**
 * A preview the browser sends back to be saved, checked as if a stranger wrote
 * it. It came from our own parser a moment ago, but the browser holds it in
 * between, so every string is cleaned again and every link re-checked: what is
 * saved is exactly as safe as what was previewed, whoever edited it.
 */
export function sanitizeLinkRecipe(input: unknown): LinkRecipe | null {
  const parsed = linkRecipeInput.safeParse(input);
  if (!parsed.success) return null;
  const value = parsed.data;
  const sourceUrl = canonicalRecipeUrl(value.sourceUrl);
  const title = plainText(value.title, L.title);
  if (!sourceUrl || !title) return null;
  const ingredients = value.ingredients
    .map((i) => ({ name: plainText(i.name, L.ingredientName), quantity: plainText(i.quantity, L.quantity), unit: plainText(i.unit, L.unit) }))
    .filter((i) => i.name);
  const steps = value.steps.map((s) => plainText(s.text, L.step)).filter(Boolean).map((text, i) => ({ step: i + 1, text }));
  if (ingredients.length === 0 && steps.length === 0) return null;
  return {
    title,
    description: plainText(value.description, L.description) || null,
    ingredients,
    steps,
    servings: value.servings,
    prepMins: value.prepMins,
    cookMins: value.cookMins,
    totalMins: value.totalMins,
    imageUrl: value.imageUrl ? imageLink(value.imageUrl, sourceUrl) : null,
    sourceUrl,
    category: value.category,
    cuisine: plainText(value.cuisine, L.cuisine) || null,
    tags: tagsFrom(value.tags),
  };
}
