// components/marketplace/quick-post.tsx — "Post in 60 seconds". A member types
// one sentence, presses Draft it, and the drafting engine fills a whole
// listing: title, kind, category, condition, price and description, each still
// editable, plus a photo and a price suggestion from the family's own
// comparable listings. Post now inserts the listing into marketplace_listings;
// Start over throws the draft (and an uploaded photo) away.
//
// The REAL QuickPost and its REAL PhotoUpload, rendered with
// tests/helpers/module-harness.tsx against an InMemorySupabase. Only module
// boundaries are replaced: the Supabase client (database and storage), app
// context, toast and the locale provider. Every control is driven the way a
// user drives it — type, pick, click, submit — and the outcome is read back
// from the database, the storage bucket, the screen and the toasts.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { MARKETPLACE_PHOTOS_BUCKET } from '@/lib/storage/marketplace-photos';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
const router = vi.hoisted(() => ({ refresh: (() => {}) as () => void, refreshed: 0, listingsAtRefresh: -1 }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const { QuickPost } = await import('@/components/marketplace/quick-post');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };

const FAMILY_ID = '0f0f0f0f-0000-4000-8000-000000000001';
const USER_ID = '1a1a1a1a-0000-4000-8000-000000000001';
const OTHER_FAMILY = '0f0f0f0f-0000-4000-8000-000000000002';
// A good-condition toy at $30. The family sold two good-condition toys at $40,
// so the engine suggests $40 — not the typed price, so the suggestion shows.
const SENTENCE = "Selling Emma's balance bike, good condition, $30, pickup in the garage";
const COMPARABLES = [
  { id: 'comp-1', family_id: FAMILY_ID, created_by: 'someone-else', kind: 'sell', category: 'toys', condition: 'good', price_cents: 4000, title: 'Trike' },
  { id: 'comp-2', family_id: FAMILY_ID, created_by: 'someone-else', kind: 'sell', category: 'toys', condition: 'good', price_cents: 4000, title: 'Scooter' },
  // Another family's sale is not a comparable: it would drag the median down.
  { id: 'comp-3', family_id: OTHER_FAMILY, created_by: 'stranger', kind: 'sell', category: 'toys', condition: 'good', price_cents: 500, title: 'Elsewhere' },
  { id: 'comp-4', family_id: OTHER_FAMILY, created_by: 'stranger', kind: 'sell', category: 'toys', condition: 'good', price_cents: 500, title: 'Elsewhere too' },
];

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  db.seed('marketplace_listings', COMPARABLES.map((row) => ({ ...row })));
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.storage = { objects: new Map(), refused: new Set() };
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  router.refreshed = 0; router.listingsAtRefresh = -1;
  router.refresh = () => { router.refreshed += 1; router.listingsAtRefresh = posted().length; };
  h.app.familyId = FAMILY_ID;
  h.app.userId = USER_ID;
  h.app.selfMember = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(QuickPost));
const posted = () => db.table('marketplace_listings').filter((row) => row.created_by === USER_ID);
const photos = () => [...(h.storage.objects.get(MARKETPLACE_PHOTOS_BUCKET) ?? [])];

function composer(tree: ReactNode): Node {
  const found = nodes(tree).filter((node) => node.type === 'input' && String(node.props.placeholder ?? '').startsWith('e.g.'));
  expect(found).toHaveLength(1);
  return found[0];
}

/** The draft's editable field the user reads by its label. */
function field(tree: ReactNode, label: string, type: 'input' | 'select' | 'textarea'): Node {
  const found = allByName(tree, label, type);
  expect(found, `one ${type} labelled ${label}`).toHaveLength(1);
  return found[0];
}

/** Type the sentence and press Draft it; then let the comparables read land. */
async function drafted(sentence = SENTENCE): Promise<ReactNode> {
  let tree = screen();
  change(composer(tree), sentence);
  tree = screen();
  const draftIt = byName(tree, 'Draft it', 'button');
  expect(draftIt.props.type).toBe('submit');
  expect(nodes(form(tree)).includes(draftIt)).toBe(true);
  await submit(form(tree));
  screen();          // the draft; its effect starts the comparables read
  await settle();    // the read lands in state
  return screen();
}

async function uploadPhoto(tree: ReactNode): Promise<ReactNode> {
  const picker = nodes(tree).find((node) => node.type === 'input' && node.props.type === 'file');
  if (!picker) throw new Error('no photo picker');
  expect(String(picker.props.accept)).toContain('image/png');
  const file = new File([new Uint8Array([137, 80, 78, 71])], 'Bike.PNG', { type: 'image/png' });
  (picker.props.onChange as (event: unknown) => void)({ target: { files: [file] }, currentTarget: { value: 'C:\\fakepath\\Bike.PNG' } });
  await settle();
  return screen();
}

describe('the quick-post box', () => {
  it('CONTROL-5FA3FE7EB277 CONTROL-56F78D9A9362 CONTROL-C2D0CB60C3EA typing one sentence and pressing Draft it fills the whole listing', async () => {
    let tree = screen();
    expect(has(tree, 'Post in 60 seconds')).toBe(true);
    // Nothing typed: Draft it refuses and says why; no draft opens.
    await submit(form(tree));
    expect(h.toasts.error).toEqual([t('quickPost.describeTheItemFirstOne')]);
    tree = screen();
    expect(allByName(tree, 'Title', 'input')).toHaveLength(0);
    // Only spaces is still nothing.
    change(composer(tree), '    ');
    tree = screen();
    await submit(form(tree));
    expect(h.toasts.error).toHaveLength(2);

    const input = composer(screen());
    expect(input.props.maxLength).toBe(300);
    change(input, SENTENCE);
    tree = screen();
    expect(composer(tree).props.value).toBe(SENTENCE);
    const draftIt = byName(tree, 'Draft it', 'button');
    expect(draftIt.props.type).toBe('submit');
    expect(nodes(form(tree)).includes(draftIt)).toBe(true);
    await submit(form(tree));
    tree = screen();

    // The form is gone; the draft is on screen with what the engine read.
    expect(nodes(tree).some((node) => node.type === 'form')).toBe(false);
    expect(field(tree, 'Title', 'input').props.value).toBe("Emma's balance bike");
    expect(field(tree, 'Listing type', 'select').props.value).toBe('sell');
    expect(field(tree, 'Category', 'select').props.value).toBe('toys');
    expect(field(tree, 'Condition', 'select').props.value).toBe('good');
    expect(field(tree, 'Price', 'input').props.value).toBe('30');
    expect(String(field(tree, 'Description', 'textarea').props.value)).toContain('Pickup: in the garage.');
    expect(has(tree, 'AI filled:')).toBe(true);
    // The stopwatch started on Draft.
    expect(has(tree, '0:00')).toBe(true);
    vi.advanceTimersByTime(7000);
    expect(has(screen(), '0:07')).toBe(true);
    expect(posted()).toHaveLength(0);
  });

  it('CONTROL-BC3235E79002 the Title box renames the listing, and a blank title is refused', async () => {
    let tree: ReactNode = await drafted();
    const title = field(tree, 'Title', 'input');
    expect(title.props.maxLength).toBe(80);
    change(title, '   ');
    tree = screen();
    await click(byName(tree, 'Post now', 'button'));
    expect(h.toasts.error).toEqual([t('quickPost.giveItATitle')]);
    expect(posted()).toHaveLength(0);

    change(field(screen(), 'Title', 'input'), '  Red 12-inch balance bike  ');
    tree = screen();
    expect(field(tree, 'Title', 'input').props.value).toBe('  Red 12-inch balance bike  ');
    await click(byName(tree, 'Post now', 'button'));
    expect(posted()).toHaveLength(1);
    expect(posted()[0].title).toBe('Red 12-inch balance bike');
  });

  it('CONTROL-62089641522A the photo picker uploads a picture, shows it, and the listing is posted with it', async () => {
    let tree: ReactNode = await drafted();
    expect(has(tree, t('photoUpload.addAPhoto'))).toBe(true);
    tree = await uploadPhoto(tree);
    const stored = photos();
    expect(stored).toHaveLength(1);
    expect(stored[0].startsWith(`${USER_ID}/`)).toBe(true);
    const img = nodes(tree).find((node) => node.type === 'img');
    expect(img?.props.src).toBe(`https://project.supabase.invalid/storage/v1/object/public/${MARKETPLACE_PHOTOS_BUCKET}/${stored[0]}`);

    await click(byName(tree, 'Post now', 'button'));
    expect(posted()[0].photo_url).toBe(img?.props.src);
    // Posting keeps the photo: it is the listing's now.
    expect(photos()).toEqual(stored);
  });

  it('CONTROL-ABE9D22FB2D6 the Listing type picker turns a sale into a free listing with no price', async () => {
    let tree: ReactNode = await drafted();
    const kind = field(tree, 'Listing type', 'select');
    expect(nodes(kind).filter((node) => node.type === 'option').map((node) => node.props.value))
      .toEqual(['sell', 'rent', 'borrow', 'free', 'wanted', 'swap', 'donate']);
    change(kind, 'free');
    tree = screen();
    expect(field(tree, 'Listing type', 'select').props.value).toBe('free');
    expect(allByName(tree, 'Price', 'input')).toHaveLength(0);
    expect(has(tree, 'No price')).toBe(true);
    // No price, so no price suggestion either.
    expect(has(tree, 'AI suggests')).toBe(false);

    await click(byName(tree, 'Post now', 'button'));
    expect(posted()[0]).toMatchObject({ kind: 'free', price_cents: 0 });
  });

  it('CONTROL-9FC67104E332 the Category picker files the listing under another category', async () => {
    let tree: ReactNode = await drafted();
    const category = field(tree, 'Category', 'select');
    expect(nodes(category).some((node) => node.type === 'option' && node.props.value === 'sports')).toBe(true);
    change(category, 'sports');
    tree = screen();
    expect(field(tree, 'Category', 'select').props.value).toBe('sports');
    // The suggestion followed the category: the family has no sports comparables.
    expect(has(tree, 'AI suggests')).toBe(false);
    await click(byName(tree, 'Post now', 'button'));
    expect(posted()[0].category).toBe('sports');
  });

  it('CONTROL-2A8A914C8C6F the Condition picker changes the condition, and its empty choice posts none', async () => {
    let tree: ReactNode = await drafted();
    const condition = field(tree, 'Condition', 'select');
    expect(nodes(condition).filter((node) => node.type === 'option').map((node) => node.props.value))
      .toEqual(['', 'new', 'like_new', 'good', 'fair', 'worn']);
    change(condition, 'fair');
    tree = screen();
    expect(field(tree, 'Condition', 'select').props.value).toBe('fair');
    await click(byName(tree, 'Post now', 'button'));
    expect(posted()[0].condition).toBe('fair');

    resetHookSlots(h.hooks);
    tree = await drafted('Selling a red wagon, $15, like new');
    change(field(tree, 'Condition', 'select'), '');
    tree = screen();
    expect(field(tree, 'Condition', 'select').props.value).toBe('');
    await click(byName(tree, 'Post now', 'button'));
    expect(posted().find((row) => row.title === 'A red wagon')?.condition).toBeNull();
  });

  it('CONTROL-FF7806662FF6 the Price box takes a typed price and the listing is posted at it', async () => {
    let tree: ReactNode = await drafted();
    const price = field(tree, 'Price', 'input');
    expect(price.props.inputMode).toBe('decimal');
    expect(has(tree, '$')).toBe(true);
    change(price, '55.25');
    tree = screen();
    expect(field(tree, 'Price', 'input').props.value).toBe('55.25');
    await click(byName(tree, 'Post now', 'button'));
    expect(posted()[0].price_cents).toBe(5525);
  });

  it('CONTROL-000F85EB3379 the price suggestion puts the family\'s comparable price in the Price box', async () => {
    let tree: ReactNode = await drafted();
    const suggestion = byName(tree, 'AI suggests $40 from your family’s comparable listings', 'button');
    expect(suggestion.props.type).toBe('button');
    expect(field(tree, 'Price', 'input').props.value).toBe('30');
    await click(suggestion);
    tree = screen();
    expect(field(tree, 'Price', 'input').props.value).toBe('40');
    // The suggestion is taken, so it is no longer offered.
    expect(has(tree, 'AI suggests')).toBe(false);
    await click(byName(tree, 'Post now', 'button'));
    expect(posted()[0].price_cents).toBe(4000);
  });

  it('CONTROL-BDAB1136A39F the Description box rewrites the description, and an empty one posts none', async () => {
    let tree: ReactNode = await drafted();
    const description = field(tree, 'Description', 'textarea');
    expect(description.props.maxLength).toBe(500);
    change(description, 'Blue frame, new grips. Fits ages 2 to 4.');
    tree = screen();
    expect(field(tree, 'Description', 'textarea').props.value).toBe('Blue frame, new grips. Fits ages 2 to 4.');
    await click(byName(tree, 'Post now', 'button'));
    expect(posted()[0].description).toBe('Blue frame, new grips. Fits ages 2 to 4.');

    resetHookSlots(h.hooks);
    tree = await drafted('Selling a red wagon, $15');
    change(field(tree, 'Description', 'textarea'), '   ');
    await click(byName(screen(), 'Post now', 'button'));
    expect(posted().find((row) => row.title === 'A red wagon')?.description).toBeNull();
  });

  it('CONTROL-B2ACAFF06B06 Post now inserts the listing, waits while it saves, says how fast it was and clears the box', async () => {
    let tree: ReactNode = await drafted();
    vi.advanceTimersByTime(12_000);
    const postNow = byName(tree, 'Post now', 'button');
    expect(postNow.props.type).toBe('button');
    expect(postNow.props.disabled).toBe(false);

    const pending = (postNow.props.onClick as () => Promise<void>)();
    tree = screen();
    expect(byName(tree, 'Post now', 'button').props.disabled).toBe(true);
    expect(byName(tree, 'Start over', 'button').props.disabled).toBe(true);
    await pending;
    await settle();

    expect(posted()).toHaveLength(1);
    expect(posted()[0]).toMatchObject({
      family_id: FAMILY_ID, member_id: 'member-1', created_by: USER_ID,
      title: "Emma's balance bike", kind: 'sell', category: 'toys', condition: 'good',
      price_cents: 3000, location: 'In the garage', photo_url: null,
    });
    expect(h.toasts.success).toEqual([t('quickPost.postedInSeconds', { s: 12 })]);
    tree = screen();
    // The box is empty again, ready for the next item; the stopwatch is gone.
    expect(composer(tree).props.value).toBe('');
    expect(allByName(tree, 'Post now', 'button')).toHaveLength(0);
    expect(has(tree, '0:12')).toBe(false);
  });

  it('CONTROL-B2ACAFF06B06 Post now refreshes the marketplace page once the listing is saved, so it shows there', async () => {
    const tree = await drafted();
    expect(router.refreshed).toBe(0);
    await click(byName(tree, 'Post now', 'button'));
    expect(posted()).toHaveLength(1);
    // The page around the box is a server page: it re-reads only on refresh.
    expect(router.refreshed).toBe(1);
    expect(router.listingsAtRefresh).toBe(1);
  });

  it('CONTROL-B2ACAFF06B06 a failed post does not refresh the page', async () => {
    const tree = await drafted();
    faultOn = (table, calls) => (table === 'marketplace_listings' && calls.some((c) => c.method === 'insert') ? fail : null);
    await click(byName(tree, 'Post now', 'button'));
    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    expect(router.refreshed).toBe(0);
  });

  it('CONTROL-B2ACAFF06B06 CONTROL-62089641522A a failed post that deletes the uploaded photo takes it off the draft, so a retry never saves a dead link', async () => {
    let tree: ReactNode = await drafted();
    tree = await uploadPhoto(tree);
    const [stored] = photos();
    const deadUrl = `https://project.supabase.invalid/storage/v1/object/public/${MARKETPLACE_PHOTOS_BUCKET}/${stored}`;
    expect(nodes(tree).find((node) => node.type === 'img')?.props.src).toBe(deadUrl);

    faultOn = (table, calls) => (table === 'marketplace_listings' && calls.some((c) => c.method === 'insert') ? fail : null);
    await click(byName(tree, 'Post now', 'button'));
    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    // The object is gone from storage…
    expect(photos()).toEqual([]);
    // …so the draft no longer shows it: the picker is back to Add a photo.
    tree = screen();
    expect(nodes(tree).some((node) => node.type === 'img')).toBe(false);
    expect(has(tree, t('photoUpload.addAPhoto'))).toBe(true);
    expect(field(tree, 'Title', 'input').props.value).toBe("Emma's balance bike");

    faultOn = null;
    await click(byName(tree, 'Post now', 'button'));
    expect(posted()).toHaveLength(1);
    expect(posted()[0].photo_url).toBeNull();
  });

  it('CONTROL-B2ACAFF06B06 CONTROL-62089641522A a photo the failed post could not delete stays on the draft and is posted on retry', async () => {
    let tree: ReactNode = await drafted();
    tree = await uploadPhoto(tree);
    const [stored] = photos();
    h.storage.refused.add(stored);
    faultOn = (table, calls) => (table === 'marketplace_listings' && calls.some((c) => c.method === 'insert') ? fail : null);
    await click(byName(tree, 'Post now', 'button'));
    expect(h.toasts.error).toEqual([t('quickPost.theUploadedPhotoCouldNot'), describeDbError(fail)]);
    expect(photos()).toEqual([stored]);
    tree = screen();
    const src = nodes(tree).find((node) => node.type === 'img')?.props.src;
    expect(src).toBe(`https://project.supabase.invalid/storage/v1/object/public/${MARKETPLACE_PHOTOS_BUCKET}/${stored}`);

    faultOn = null;
    await click(byName(tree, 'Post now', 'button'));
    expect(posted()[0].photo_url).toBe(src);
  });

  it('CONTROL-B2ACAFF06B06 Post now says what went wrong when the save fails, and keeps the draft to try again', async () => {
    let tree: ReactNode = await drafted();
    change(field(tree, 'Title', 'input'), 'Kept title');
    faultOn = (table, calls) => (table === 'marketplace_listings' && calls.some((c) => c.method === 'insert') ? fail : null);
    await click(byName(screen(), 'Post now', 'button'));
    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    expect(h.toasts.success).toEqual([]);
    expect(posted()).toHaveLength(0);
    tree = screen();
    expect(field(tree, 'Title', 'input').props.value).toBe('Kept title');
    expect(byName(tree, 'Post now', 'button').props.disabled).toBe(false);

    faultOn = null;
    await click(byName(tree, 'Post now', 'button'));
    expect(posted().map((row) => row.title)).toEqual(['Kept title']);
  });

  it('CONTROL-84068094B85F Start over throws the draft away, deletes the uploaded photo and posts nothing', async () => {
    let tree: ReactNode = await drafted();
    tree = await uploadPhoto(tree);
    expect(photos()).toHaveLength(1);
    const startOver = byName(tree, 'Start over', 'button');
    expect(startOver.props.type).toBe('button');
    expect(text(startOver).trim()).toBe('Start over');
    await click(startOver);
    tree = screen();

    expect(photos()).toEqual([]);
    expect(posted()).toHaveLength(0);
    expect(composer(tree).props.value).toBe('');
    expect(allByName(tree, 'Title', 'input')).toHaveLength(0);
    expect(has(tree, '0:0')).toBe(false);
    expect(h.toasts.error).toEqual([]);
  });
});
