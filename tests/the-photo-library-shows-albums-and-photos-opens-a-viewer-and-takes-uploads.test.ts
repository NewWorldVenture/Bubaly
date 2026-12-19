// The Photos module, control by control, through the REAL component.
//
// Every button, field, tab, tile and dialog in components/modules/
// photos-module.tsx is driven the way a person would drive it — clicked, typed
// into, submitted — against an in-memory database and bucket, and the test
// reads what the SCREEN then shows: the row that was written, and the grid,
// dialog or toast that follows it.
//
// Mocked: the module boundaries only (the database client, the realtime hook,
// the app context, toasts, the translator fed the real en-US catalogue, the UI
// kit as plain host elements, URL signing, the dialog focus trap) and the three
// browser globals this suite has no DOM for (window, confirm, DataTransfer).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
/** Whether the viewer's session can sign a URL for a stored reference. */
const signing = vi.hoisted(() => ({ on: true }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).fetchedQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/badge', async () => (await import('./helpers/module-harness')).ui);
// The REAL ErrorState, so its "Try again" button is the one that is pressed.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await import('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/media/family-media-img', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/lib/storage/use-family-media', () => ({
  useFamilyMediaUrls: () => (ref: string | null | undefined) => (signing.on && ref ? `signed:${ref}` : null),
}));
vi.mock('@/lib/a11y/use-dialog-behavior', () => ({ useDialogBehavior: () => {} }));

const { PhotosModule } = await import('@/components/modules/photos-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const BUCKET = 'family-media';
let db: InMemorySupabase;
let confirmSpy: ReturnType<typeof vi.fn<(message?: string) => boolean>>;

const photo = (id: string, createdAt: string, extra: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, album_id: null, uploaded_by: 'user-1', storage_path: `${FAMILY}/photos/${id}.jpg`,
  url: `https://media.invalid/${id}.jpg`, thumbnail_url: null, caption: null, taken_at: null, tags: [], member_tags: [],
  is_favorite: false, media_type: 'image', size_bytes: 1024, created_at: createdAt, ...extra,
});
const album = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, name, description: null, cover_url: null, kind: 'general', is_shared: true, photo_count: 0,
  created_by: 'user-1', created_at: '2025-01-01T00:00:00Z', ...extra,
});

/** Newest first: p-a, p-b, p-c. Only p-b is a favourite; only p-c is a video, and has no caption. */
function seedLibrary() {
  db.seed('family_albums', [
    album('album-trip', 'Lisbon trip', { kind: 'vacation', photo_count: 2, created_at: '2025-03-01T00:00:00Z' }),
    album('album-empty', 'Empty shelf', { created_at: '2025-02-01T00:00:00Z' }),
  ]);
  db.seed('family_photos', [
    photo('p-a', '2025-03-03T10:00:00Z', { album_id: 'album-trip', caption: 'Tram 28' }),
    photo('p-b', '2025-03-02T10:00:00Z', { album_id: 'album-trip', caption: 'Pastel de nata', is_favorite: true }),
    photo('p-c', '2025-03-01T10:00:00Z', { media_type: 'video', tags: ['beach'], storage_path: `${FAMILY}/videos/p-c.mp4`, url: 'https://media.invalid/p-c.mp4' }),
  ]);
  h.storage.objects.set(BUCKET, new Set([`${FAMILY}/photos/p-a.jpg`, `${FAMILY}/photos/p-b.jpg`, `${FAMILY}/videos/p-c.mp4`]));
}

class FakeDataTransfer {
  files: File[] = [];
  items = { add: (file: File) => { this.files.push(file); } };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null; h.realtime = {};
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.storage = { objects: new Map(), refused: new Set() };
  signing.on = true;
  seedLibrary();
  confirmSpy = vi.fn<(message?: string) => boolean>(() => true);
  vi.stubGlobal('confirm', confirmSpy);
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('DataTransfer', FakeDataTransfer);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// ── reading the screen ───────────────────────────────────────────────────────

const draw = () => render(h.hooks, createElement(PhotosModule));
/** The page once every read and write in flight has landed. */
async function screen(): Promise<ReactNode> {
  let tree = draw();
  for (let i = 0; i < 6; i++) { await settle(); tree = draw(); }
  return tree;
}
function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`not on screen: ${what}`);
  return value;
}
const inside = (node: Node) => node.props.children as ReactNode;
const cls = (node: Node) => String(node.props.className ?? '');
const maybeDialog = (tree: ReactNode, title: string) => nodes(tree).find((n) => n.props.role === 'dialog' && n.props['aria-label'] === title);
const dialog = (tree: ReactNode, title: string) => must(maybeDialog(tree, title), `the "${title}" dialog`);
const tab = (tree: ReactNode, key: string) => must(nodes(tree).find((n) => n.type === 'button' && cls(n).includes('tab-item') && text(n).startsWith(t(key))), `the ${key} tab`);
const tiles = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'div' && cls(n).includes('break-inside-avoid'));
const tile = (tree: ReactNode, id: string) => must(tiles(tree).find((n) => n.key === id), `grid tile ${id}`);
const rows = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'div' && cls(n).includes('cursor-pointer items-center gap-4'));
const row = (tree: ReactNode, id: string) => must(rows(tree).find((n) => n.key === id), `list row ${id}`);
const keys = (list: Node[]) => list.map((n) => n.key);
const albumCard = (tree: ReactNode, name: string) => nodes(tree).find((n) => n.type === 'button' && cls(n).includes('group text-left') && has(inside(n), name));
const searchBox = (tree: ReactNode) => must(nodes(tree).find((n) => n.type === 'input' && n.props.placeholder === t('photos.searchPhotos')), 'the search box');
/** The control a Field labels: found by the label's words, as a person finds it. */
function field(scope: ReactNode, label: string): Node {
  const wrapper = must(nodes(scope).find((n) => n.type === 'label' && text(n).startsWith(label)), `a field labelled "${label}"`);
  return must(nodes(inside(wrapper)).find((n) => n.type === 'input' || n.type === 'textarea'), `the control of "${label}"`);
}
const fileInput = (scope: ReactNode) => must(nodes(scope).find((n) => n.type === 'input' && n.props.type === 'file'), 'the file input');
const dbPhoto = (id: string) => must(db.table('family_photos').find((r) => r.id === id), `photo row ${id}`);
const dbError = (message: string) => describeDbError({ code: 'XX000', message, details: null, hint: null });
const image = (name = 'beach-day.jpg') => new File(['12345'], name, { type: 'image/jpeg' });

const VIEWER = t('photosModule.photoViewer');
const NEW_ALBUM = t('photos.newAlbum');
const UPLOAD_DIALOG = t('photos.uploadPhotosVideos');
const EDIT_DIALOG = t('photos.editPhoto');

async function openTab(key: string): Promise<ReactNode> {
  await click(tab(await screen(), key));
  return screen();
}
/** All Photos, with the viewer open on one photo. */
async function openViewer(id: string): Promise<ReactNode> {
  await click(tile(await openTab('photosModule.allPhotos'), id));
  return screen();
}
async function openNewAlbum(): Promise<ReactNode> {
  await click(byName(await screen(), t('photos.album'), 'button'));
  return screen();
}
/** All Photos, with the upload dialog open. */
async function openUpload(): Promise<ReactNode> {
  await click(byName(await openTab('photosModule.allPhotos'), t('photos.upload'), 'button'));
  return screen();
}
/** All Photos, with the caption editor open on one photo. */
async function openEditor(id: string): Promise<ReactNode> {
  await click(byName(inside(tile(await openTab('photosModule.allPhotos'), id)), t('photos.editPhotoDetails'), 'button'));
  return screen();
}
/** The upload dialog while its one file is still being sent. */
async function midUpload(): Promise<ReactNode> {
  change(fileInput(await openUpload()), [image()]);
  const send = byName(inside(dialog(draw(), UPLOAD_DIALOG)), t('photosModule.uploadFile', { count: 1 }), 'button');
  (send.props.onClick as () => void)();
  return draw();
}

describe('the photo library shows albums and photos, opens a viewer and takes uploads', () => {
  // ── page ───────────────────────────────────────────────────────────────────

  it('Try again re-reads the library after a load that failed', async () => {
    h.fault = (table, calls) => (table === 'family_albums' && calls[0] === 'select' ? { message: 'connection reset' } : null);
    let tree: ReactNode = await screen();
    expect(text(must(nodes(tree).find((n) => n.props.role === 'alert' || cls(n).includes('border-danger')), 'the error')))
      .toContain(t('photosModule.couldNotLoadFamilyPhotos'));
    expect(albumCard(tree, 'Lisbon trip')).toBeUndefined();

    h.fault = null;
    await click(byName(tree, t('states.tryAgain'), 'button'));
    tree = await screen();
    expect(has(tree, t('photosModule.couldNotLoadFamilyPhotos'))).toBe(false);
    expect(albumCard(tree, 'Lisbon trip')).toBeDefined();
  });

  it('the search box narrows the photos to a caption or a tag', async () => {
    let tree: ReactNode = await openTab('photosModule.allPhotos');
    expect(keys(tiles(tree))).toEqual(['p-a', 'p-b', 'p-c']);

    change(searchBox(tree), 'nata');
    tree = await screen();
    expect(searchBox(tree).props.value).toBe('nata');
    expect(keys(tiles(tree))).toEqual(['p-b']);

    change(searchBox(tree), 'beach');
    tree = await screen();
    expect(keys(tiles(tree))).toEqual(['p-c']);

    change(searchBox(tree), 'zeppelin');
    tree = await screen();
    expect(tiles(tree)).toHaveLength(0);
    expect(has(tree, t('photos.noPhotosYet'))).toBe(true);
  });

  it('the view button switches between the grid and the list and renames itself', async () => {
    let tree: ReactNode = await openTab('photosModule.allPhotos');
    expect(tiles(tree)).toHaveLength(3);
    expect(rows(tree)).toHaveLength(0);

    await click(byName(tree, t('photosModule.showList'), 'button'));
    tree = await screen();
    expect(keys(rows(tree))).toEqual(['p-a', 'p-b', 'p-c']);
    expect(tiles(tree)).toHaveLength(0);
    expect(allByName(tree, t('photosModule.showList'), 'button')).toHaveLength(0);

    await click(byName(tree, t('photosModule.showGrid'), 'button'));
    tree = await screen();
    expect(tiles(tree)).toHaveLength(3);
    expect(rows(tree)).toHaveLength(0);
  });

  it('the header Upload button opens the upload dialog', async () => {
    let tree: ReactNode = await screen();
    expect(maybeDialog(tree, UPLOAD_DIALOG)).toBeUndefined();
    await click(byName(tree, t('photos.upload'), 'button'));
    tree = await screen();
    expect(has(inside(dialog(tree, UPLOAD_DIALOG)), t('photos.dropPhotosOrVideosHereOr'))).toBe(true);
  });

  it('the header Album button opens the new album dialog', async () => {
    let tree: ReactNode = await screen();
    expect(maybeDialog(tree, NEW_ALBUM)).toBeUndefined();
    await click(byName(tree, t('photos.album'), 'button'));
    tree = await screen();
    expect(field(inside(dialog(tree, NEW_ALBUM)), t('photos.albumName')).props.value).toBe('');
  });

  it('each tab becomes the active one and shows its own contents', async () => {
    let tree: ReactNode = await screen();
    expect(cls(tab(tree, 'photos.albums'))).toContain('tab-item-active');
    expect(text(tab(tree, 'photosModule.favorites'))).toBe(`${t('photosModule.favorites')}1`);

    tree = await openTab('photosModule.allPhotos');
    expect(cls(tab(tree, 'photosModule.allPhotos'))).toContain('tab-item-active');
    expect(cls(tab(tree, 'photos.albums'))).toContain('tab-item-inactive');
    expect(keys(tiles(tree))).toEqual(['p-a', 'p-b', 'p-c']);
    expect(albumCard(tree, 'Lisbon trip')).toBeUndefined();

    tree = await openTab('photosModule.favorites');
    expect(cls(tab(tree, 'photosModule.favorites'))).toContain('tab-item-active');
    expect(keys(tiles(tree))).toEqual(['p-b']);

    tree = await openTab('photosModule.recents');
    expect(cls(tab(tree, 'photosModule.recents'))).toContain('tab-item-active');
    expect(keys(tiles(tree))[0]).toBe('p-a');

    tree = await openTab('photos.albums');
    expect(cls(tab(tree, 'photos.albums'))).toContain('tab-item-active');
    expect(albumCard(tree, 'Lisbon trip')).toBeDefined();
    expect(tiles(tree)).toHaveLength(0);
  });

  it('a tab leaves the album that was open', async () => {
    await click(must(albumCard(await screen(), 'Lisbon trip'), 'the Lisbon album'));
    expect(keys(tiles(await screen()))).toEqual(['p-a', 'p-b']);

    const tree = await openTab('photosModule.allPhotos');
    expect(keys(tiles(tree))).toEqual(['p-a', 'p-b', 'p-c']);
    expect(has(tree, 'Lisbon trip')).toBe(false);
  });

  // ── albums ─────────────────────────────────────────────────────────────────

  it('with no albums, Create Album in the empty state opens the new album dialog', async () => {
    db.table('family_albums').length = 0;
    let tree: ReactNode = await screen();
    expect(has(tree, t('photos.noAlbumsYet'))).toBe(true);
    await click(byName(tree, t('photos.createAlbum'), 'button'));
    tree = await screen();
    expect(dialog(tree, NEW_ALBUM)).toBeDefined();
  });

  it('an album card names the album and opens its photos only', async () => {
    let tree: ReactNode = await screen();
    const card = must(albumCard(tree, 'Lisbon trip'), 'the Lisbon album');
    expect(text(card)).toContain(t('photosModule.photosCount', { count: 2 }));
    expect(text(card)).toContain(t('photosModule.kindVacation'));

    await click(card);
    tree = await screen();
    expect(keys(tiles(tree))).toEqual(['p-a', 'p-b']);
    expect(has(tree, 'Lisbon trip')).toBe(true);
    expect(has(tree, 'Empty shelf')).toBe(false);
  });

  it('the dashed New Album card opens the new album dialog', async () => {
    let tree: ReactNode = await screen();
    const card = must(nodes(tree).find((n) => n.type === 'button' && cls(n).includes('border-dashed')), 'the New Album card');
    expect(text(card)).toBe(NEW_ALBUM);
    await click(card);
    tree = await screen();
    expect(dialog(tree, NEW_ALBUM)).toBeDefined();
  });

  it('the Albums breadcrumb leaves the album for the album list', async () => {
    await click(must(albumCard(await screen(), 'Lisbon trip'), 'the Lisbon album'));
    let tree: ReactNode = await screen();
    const crumb = must(allByName(tree, t('photos.albums'), 'button').find((n) => !cls(n).includes('tab-item')), 'the breadcrumb');
    await click(crumb);
    tree = await screen();
    expect(cls(tab(tree, 'photos.albums'))).toContain('tab-item-active');
    expect(albumCard(tree, 'Lisbon trip')).toBeDefined();
    expect(albumCard(tree, 'Empty shelf')).toBeDefined();
    expect(tiles(tree)).toHaveLength(0);
  });

  it('Upload Photos in an empty album opens the upload dialog, and the upload lands in that album', async () => {
    await click(must(albumCard(await screen(), 'Empty shelf'), 'the empty album'));
    let tree: ReactNode = await screen();
    expect(has(tree, t('photosModule.emptyAlbum'))).toBe(true);

    await click(byName(tree, t('photos.uploadPhotos'), 'button'));
    tree = await screen();
    const clip = new File(['123456789'], 'first-steps.mp4', { type: 'video/mp4' });
    change(fileInput(inside(dialog(tree, UPLOAD_DIALOG))), [clip]);
    await click(byName(inside(dialog(draw(), UPLOAD_DIALOG)), t('photosModule.uploadFile', { count: 1 }), 'button'));
    tree = await screen();

    const added = must(db.table('family_photos').find((r) => r.album_id === 'album-empty'), 'the uploaded row');
    expect(added).toMatchObject({ family_id: FAMILY, uploaded_by: h.app.userId, media_type: 'video', size_bytes: 9 });
    expect(String(added.storage_path).startsWith(`${FAMILY}/videos/`)).toBe(true);
    expect(has(tree, t('photosModule.emptyAlbum'))).toBe(false);
    expect(keys(tiles(tree))).toEqual([added.id]);
    expect(byName(inside(tiles(tree)[0]), t('photosModule.openMedia', { name: t('photos.video') }), 'button')).toBeDefined();
  });

  // ── grid and list ──────────────────────────────────────────────────────────

  it('clicking a grid tile opens the viewer on that photo', async () => {
    let tree: ReactNode = await openTab('photosModule.allPhotos');
    expect(maybeDialog(tree, VIEWER)).toBeUndefined();
    await click(tile(tree, 'p-b'));
    tree = await screen();
    const viewer = dialog(tree, VIEWER);
    expect(has(inside(viewer), '2 / 3')).toBe(true);
    expect(has(inside(viewer), 'Pastel de nata')).toBe(true);
  });

  it('the heart on a grid tile marks the photo a favourite, and says so when that fails', async () => {
    let tree: ReactNode = await openTab('photosModule.allPhotos');
    await click(byName(inside(tile(tree, 'p-a')), t('photosModule.addFavorite'), 'button'));
    tree = await screen();
    expect(dbPhoto('p-a').is_favorite).toBe(true);
    expect(byName(inside(tile(tree, 'p-a')), t('photosModule.removeFavorite'), 'button')).toBeDefined();
    expect(text(tab(tree, 'photosModule.favorites'))).toBe(`${t('photosModule.favorites')}2`);
    expect(maybeDialog(tree, VIEWER)).toBeUndefined();
    expect(h.toasts.error).toEqual([]);

    h.fault = (table, calls) => (table === 'family_photos' && calls.includes('update') ? { message: 'disk full' } : null);
    await click(byName(inside(tile(tree, 'p-c')), t('photosModule.addFavorite'), 'button'));
    tree = await screen();
    expect(h.toasts.error).toEqual([dbError('disk full')]);
    expect(dbPhoto('p-c').is_favorite).toBe(false);
    expect(byName(inside(tile(tree, 'p-c')), t('photosModule.addFavorite'), 'button')).toBeDefined();
  });

  it('the pencil on a grid tile opens the caption editor for that photo', async () => {
    let tree: ReactNode = await openTab('photosModule.allPhotos');
    await click(byName(inside(tile(tree, 'p-b')), t('photos.editPhotoDetails'), 'button'));
    tree = await screen();
    const editor = dialog(tree, EDIT_DIALOG);
    expect(field(inside(editor), t('photos.caption')).props.value).toBe('Pastel de nata');
    expect(must(nodes(inside(editor)).find((n) => n.type === 'img'), 'the preview').props.src).toBe('https://media.invalid/p-b.jpg');
    expect(maybeDialog(tree, VIEWER)).toBeUndefined();
  });

  it('clicking a list row opens the viewer on that photo', async () => {
    await click(byName(await openTab('photosModule.allPhotos'), t('photosModule.showList'), 'button'));
    let tree: ReactNode = await screen();
    await click(row(tree, 'p-c'));
    tree = await screen();
    const viewer = dialog(tree, VIEWER);
    expect(has(inside(viewer), '3 / 3')).toBe(true);
    expect(must(nodes(inside(viewer)).find((n) => n.type === 'video'), 'the video').props.src).toBe('signed:https://media.invalid/p-c.mp4');
  });

  it('the heart on a list row removes a favourite, and says so when that fails', async () => {
    await click(byName(await openTab('photosModule.allPhotos'), t('photosModule.showList'), 'button'));
    let tree: ReactNode = await screen();
    await click(byName(inside(row(tree, 'p-b')), t('photosModule.removeFavorite'), 'button'));
    tree = await screen();
    expect(dbPhoto('p-b').is_favorite).toBe(false);
    expect(byName(inside(row(tree, 'p-b')), t('photosModule.addFavorite'), 'button')).toBeDefined();
    expect(text(tab(tree, 'photosModule.favorites'))).toBe(`${t('photosModule.favorites')}0`);
    expect(maybeDialog(tree, VIEWER)).toBeUndefined();

    h.fault = (table, calls) => (table === 'family_photos' && calls.includes('update') ? { message: 'disk full' } : null);
    await click(byName(inside(row(tree, 'p-a')), t('photosModule.addFavorite'), 'button'));
    tree = await screen();
    expect(h.toasts.error).toEqual([dbError('disk full')]);
    expect(dbPhoto('p-a').is_favorite).toBe(false);
  });

  // ── viewer ─────────────────────────────────────────────────────────────────

  it('clicking the viewer backdrop closes the viewer', async () => {
    let tree: ReactNode = await openViewer('p-b');
    const backdrop = must(nodes(tree).find((n) => n.type === 'div' && n.props['aria-hidden'] === true && cls(n).includes('bg-black/95')), 'the backdrop');
    await click(backdrop);
    tree = await screen();
    expect(maybeDialog(tree, VIEWER)).toBeUndefined();
    expect(tiles(tree)).toHaveLength(3);
  });

  it('Previous photo steps back one photo and is not offered on the first', async () => {
    let tree: ReactNode = await openViewer('p-b');
    await click(byName(inside(dialog(tree, VIEWER)), t('photos.previousPhoto'), 'button'));
    tree = await screen();
    const viewer = dialog(tree, VIEWER);
    expect(has(inside(viewer), '1 / 3')).toBe(true);
    expect(has(inside(viewer), 'Tram 28')).toBe(true);
    expect(allByName(inside(viewer), t('photos.previousPhoto'), 'button')).toHaveLength(0);
    expect(allByName(inside(viewer), t('photos.nextPhoto'), 'button')).toHaveLength(1);
  });

  it('Next photo steps forward one photo and is not offered on the last', async () => {
    let tree: ReactNode = await openViewer('p-b');
    await click(byName(inside(dialog(tree, VIEWER)), t('photos.nextPhoto'), 'button'));
    tree = await screen();
    const viewer = dialog(tree, VIEWER);
    expect(has(inside(viewer), '3 / 3')).toBe(true);
    expect(has(inside(viewer), 'Pastel de nata')).toBe(false);
    expect(nodes(inside(viewer)).some((n) => n.type === 'video')).toBe(true);
    expect(allByName(inside(viewer), t('photos.nextPhoto'), 'button')).toHaveLength(0);
    expect(allByName(inside(viewer), t('photos.previousPhoto'), 'button')).toHaveLength(1);
  });

  it('the viewer download link points at the signed file, and is inert while there is none', async () => {
    let link = byName(inside(dialog(await openViewer('p-b'), VIEWER)), t('photosModule.download'), 'a');
    expect(link.props.href).toBe('signed:https://media.invalid/p-b.jpg');
    expect(link.props.download).toBe(true);
    expect(link.props['aria-disabled']).toBeUndefined();
    const followed = { preventDefault: vi.fn() };
    (link.props.onClick as (event: unknown) => void)(followed);
    expect(followed.preventDefault).not.toHaveBeenCalled();

    signing.on = false;
    link = byName(inside(dialog(await screen(), VIEWER)), t('photosModule.download'), 'a');
    expect(link.props.href).toBeUndefined();
    expect(link.props['aria-disabled']).toBe(true);
    const blocked = { preventDefault: vi.fn() };
    (link.props.onClick as (event: unknown) => void)(blocked);
    expect(blocked.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('the viewer heart marks the open photo a favourite and keeps the viewer on it', async () => {
    let tree: ReactNode = await openViewer('p-a');
    await click(byName(inside(dialog(tree, VIEWER)), t('photosModule.addFavorite'), 'button'));
    tree = await screen();
    expect(dbPhoto('p-a').is_favorite).toBe(true);
    const viewer = dialog(tree, VIEWER);
    expect(has(inside(viewer), '1 / 3')).toBe(true);
    expect(byName(inside(viewer), t('photosModule.removeFavorite'), 'button')).toBeDefined();
    expect(text(tab(tree, 'photosModule.favorites'))).toBe(`${t('photosModule.favorites')}2`);
  });

  it('the viewer delete button asks first, then deletes the photo and its file and closes the viewer', async () => {
    confirmSpy.mockReturnValue(false);
    let tree: ReactNode = await openViewer('p-b');
    await click(byName(inside(dialog(tree, VIEWER)), t('photos.deletePhoto'), 'button'));
    tree = await screen();
    expect(confirmSpy).toHaveBeenLastCalledWith(t('photosModule.deleteThisPhoto'));
    expect(db.table('family_photos').map((r) => r.id).sort()).toEqual(['p-a', 'p-b', 'p-c']);
    expect(dialog(tree, VIEWER)).toBeDefined();

    confirmSpy.mockReturnValue(true);
    await click(byName(inside(dialog(tree, VIEWER)), t('photos.deletePhoto'), 'button'));
    tree = await screen();
    expect(db.table('family_photos').map((r) => r.id).sort()).toEqual(['p-a', 'p-c']);
    expect(h.storage.objects.get(BUCKET)?.has(`${FAMILY}/photos/p-b.jpg`)).toBe(false);
    expect(h.toasts.success).toEqual([t('photosModule.photoDeleted')]);
    expect(maybeDialog(tree, VIEWER)).toBeUndefined();
    expect(keys(tiles(tree))).toEqual(['p-a', 'p-c']);
  });

  it('a delete the database refuses is reported and the photo stays', async () => {
    h.fault = (table, calls) => (table === 'family_photos' && calls.includes('delete') ? { message: 'disk full' } : null);
    let tree: ReactNode = await openViewer('p-b');
    await click(byName(inside(dialog(tree, VIEWER)), t('photos.deletePhoto'), 'button'));
    tree = await screen();
    expect(h.toasts.error).toEqual([dbError('disk full')]);
    expect(h.toasts.success).toEqual([]);
    expect(dbPhoto('p-b')).toBeDefined();
    expect(h.storage.objects.get(BUCKET)?.has(`${FAMILY}/photos/p-b.jpg`)).toBe(true);
    expect(keys(tiles(tree))).toEqual(['p-a', 'p-b', 'p-c']);
  });

  it('the viewer Close button closes the viewer', async () => {
    let tree: ReactNode = await openViewer('p-a');
    await click(byName(inside(dialog(tree, VIEWER)), t('photos.close'), 'button'));
    tree = await screen();
    expect(maybeDialog(tree, VIEWER)).toBeUndefined();
    expect(tiles(tree)).toHaveLength(3);
  });

  // ── new album ──────────────────────────────────────────────────────────────

  it('the new album dialog closes from its own close control', async () => {
    let tree: ReactNode = await openNewAlbum();
    (dialog(tree, NEW_ALBUM).props.onClose as () => void)();
    tree = await screen();
    expect(maybeDialog(tree, NEW_ALBUM)).toBeUndefined();
    expect(db.table('family_albums')).toHaveLength(2);
  });

  it('submitting the new album form creates the album, closes the dialog and shows its card', async () => {
    let tree: ReactNode = await openNewAlbum();
    change(field(inside(dialog(tree, NEW_ALBUM)), t('photos.albumName')), 'Porto 2027');
    tree = draw();
    const albumForm = form(tree);
    expect(nodes(inside(dialog(tree, NEW_ALBUM)))).toContain(albumForm);
    await submit(albumForm);
    tree = await screen();

    expect(must(db.table('family_albums').find((r) => r.name === 'Porto 2027'), 'the new album'))
      .toMatchObject({ family_id: FAMILY, kind: 'general', description: null, created_by: h.app.userId });
    expect(maybeDialog(tree, NEW_ALBUM)).toBeUndefined();
    const card = must(albumCard(tree, 'Porto 2027'), 'the new album card');
    expect(text(card)).toContain(t('photosModule.photosCount', { count: 0 }));
    expect(h.toasts.error).toEqual([]);
  });

  it('the album name box takes the name, saves it trimmed, and a blank one creates nothing', async () => {
    let tree: ReactNode = await openNewAlbum();
    let name = field(inside(dialog(tree, NEW_ALBUM)), t('photos.albumName'));
    expect(name.type).toBe('input');
    expect(name.props.placeholder).toBe(t('photosModule.summer2025EmmaSBirthday'));

    change(name, '   ');
    await submit(form(draw()));
    tree = await screen();
    expect(db.table('family_albums')).toHaveLength(2);
    expect(dialog(tree, NEW_ALBUM)).toBeDefined();

    change(field(inside(dialog(tree, NEW_ALBUM)), t('photos.albumName')), '  Grandma at 90  ');
    tree = draw();
    name = field(inside(dialog(tree, NEW_ALBUM)), t('photos.albumName'));
    expect(name.props.value).toBe('  Grandma at 90  ');
    await submit(form(tree));
    tree = await screen();
    expect(db.table('family_albums').map((r) => r.name)).toContain('Grandma at 90');
    expect(albumCard(tree, 'Grandma at 90')).toBeDefined();
  });

  it('a category button picks the kind the album is saved with', async () => {
    let tree: ReactNode = await openNewAlbum();
    const kindButton = (scope: ReactNode, key: string) => byName(inside(dialog(scope, NEW_ALBUM)), t(key), 'button');
    expect(cls(kindButton(tree, 'photosModule.kindGeneral'))).toContain('border-brand/60');
    expect(kindButton(tree, 'photosModule.kindBirthday').props.type).toBe('button');

    await click(kindButton(tree, 'photosModule.kindBirthday'));
    tree = draw();
    expect(cls(kindButton(tree, 'photosModule.kindBirthday'))).toContain('border-brand/60');
    expect(cls(kindButton(tree, 'photosModule.kindGeneral'))).not.toContain('border-brand/60');

    change(field(inside(dialog(tree, NEW_ALBUM)), t('photos.albumName')), 'Noor turns six');
    await submit(form(draw()));
    tree = await screen();
    expect(must(db.table('family_albums').find((r) => r.name === 'Noor turns six'), 'the new album').kind).toBe('birthday');
    expect(text(must(albumCard(tree, 'Noor turns six'), 'the new album card'))).toContain(t('photosModule.kindBirthday'));
  });

  it('the description box is saved with the album, trimmed', async () => {
    let tree: ReactNode = await openNewAlbum();
    const description = field(inside(dialog(tree, NEW_ALBUM)), t('photos.descriptionOptional'));
    expect(description.type).toBe('textarea');
    change(description, '  Two weeks by the Douro.  ');
    change(field(inside(dialog(tree, NEW_ALBUM)), t('photos.albumName')), 'Douro');
    tree = draw();
    expect(field(inside(dialog(tree, NEW_ALBUM)), t('photos.descriptionOptional')).props.value).toBe('  Two weeks by the Douro.  ');
    await submit(form(tree));
    await screen();
    expect(must(db.table('family_albums').find((r) => r.name === 'Douro'), 'the new album').description).toBe('Two weeks by the Douro.');
  });

  it('Cancel in the new album dialog closes it without creating anything', async () => {
    let tree: ReactNode = await openNewAlbum();
    change(field(inside(dialog(tree, NEW_ALBUM)), t('photos.albumName')), 'Never mind');
    const cancel = byName(inside(dialog(draw(), NEW_ALBUM)), t('photos.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    tree = await screen();
    expect(maybeDialog(tree, NEW_ALBUM)).toBeUndefined();
    expect(db.table('family_albums')).toHaveLength(2);
  });

  it('Create Album is the form\'s submit button, is busy while saving, and keeps the dialog when the save fails', async () => {
    let tree: ReactNode = await openNewAlbum();
    change(field(inside(dialog(tree, NEW_ALBUM)), t('photos.albumName')), 'Sintra');
    tree = draw();
    const albumForm = form(tree);
    let create = byName(inside(albumForm), t('photos.createAlbum'), 'button');
    expect(create.props.type).toBe('submit');
    expect(create.props.disabled).toBe(false);

    h.fault = (table, calls) => (table === 'family_albums' && calls.includes('insert') ? { message: 'disk full' } : null);
    const saving = (albumForm.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    create = byName(inside(dialog(draw(), NEW_ALBUM)), t('photos.createAlbum'), 'button');
    expect(create.props.disabled).toBe(true);
    expect(create.props['data-loading']).toBe(true);
    await saving;
    tree = await screen();

    expect(h.toasts.error).toEqual([dbError('disk full')]);
    expect(db.table('family_albums')).toHaveLength(2);
    const open = dialog(tree, NEW_ALBUM);
    expect(field(inside(open), t('photos.albumName')).props.value).toBe('Sintra');
    expect(byName(inside(open), t('photos.createAlbum'), 'button').props.disabled).toBe(false);
    expect(albumCard(tree, 'Sintra')).toBeUndefined();
  });

  // ── upload ─────────────────────────────────────────────────────────────────

  it('the upload dialog closes from its own close control, but not while a file is being sent', async () => {
    let tree: ReactNode = await openUpload();
    (dialog(tree, UPLOAD_DIALOG).props.onClose as () => void)();
    tree = await screen();
    expect(maybeDialog(tree, UPLOAD_DIALOG)).toBeUndefined();

    resetHookSlots(h.hooks);
    tree = await midUpload();
    (dialog(tree, UPLOAD_DIALOG).props.onClose as () => void)();
    expect(dialog(draw(), UPLOAD_DIALOG)).toBeDefined();
    await screen();
  });

  it('the drop zone opens the file picker on click, lights up under a drag and takes dropped files', async () => {
    let tree: ReactNode = await openUpload();
    const zone = (scope: ReactNode) => byName(inside(dialog(scope, UPLOAD_DIALOG)), t('photos.uploadPhotosOrVideos'), 'div');
    expect(zone(tree).props.role).toBe('button');
    expect(zone(tree).props.tabIndex).toBe(0);

    const picker = { click: vi.fn() };
    (fileInput(inside(zone(tree))).props.ref as { current: unknown }).current = picker;
    await click(zone(tree));
    expect(picker.click).toHaveBeenCalledTimes(1);

    (zone(tree).props.onDragOver as (event: unknown) => void)({ preventDefault() {} });
    expect(cls(zone(draw()))).toContain('border-brand bg-brand/10');
    (zone(draw()).props.onDragLeave as () => void)();
    expect(cls(zone(draw()))).not.toContain('border-brand bg-brand/10');

    (zone(draw()).props.onDrop as (event: unknown) => void)({ preventDefault() {}, dataTransfer: { files: [image('one.jpg'), image('two.jpg')] } });
    tree = draw();
    expect(has(inside(dialog(tree, UPLOAD_DIALOG)), t('photosModule.selectedFiles', { count: 2 }))).toBe(true);
    expect(byName(inside(dialog(tree, UPLOAD_DIALOG)), t('photosModule.uploadFiles', { count: 2 }), 'button').props.disabled).toBe(false);
  });

  it('choosing files in the picker lists them for upload', async () => {
    let tree: ReactNode = await openUpload();
    const input = fileInput(inside(dialog(tree, UPLOAD_DIALOG)));
    expect(input.props.accept).toBe('image/*,video/*');
    expect(input.props.multiple).toBe(true);
    expect(has(inside(dialog(tree, UPLOAD_DIALOG)), t('photosModule.selectedFile', { count: 1 }))).toBe(false);

    change(input, [image('beach-day.jpg')]);
    tree = draw();
    const open = dialog(tree, UPLOAD_DIALOG);
    expect(has(inside(open), t('photosModule.selectedFile', { count: 1 }))).toBe(true);
    expect(nodes(inside(open)).filter((n) => n.type === 'img').map((n) => n.props.alt)).toEqual(['beach-day.jpg']);
  });

  it('Cancel in the upload dialog closes it without uploading, and is disabled while a file is being sent', async () => {
    let tree: ReactNode = await openUpload();
    change(fileInput(inside(dialog(tree, UPLOAD_DIALOG))), [image()]);
    const cancel = byName(inside(dialog(draw(), UPLOAD_DIALOG)), t('photos.cancel'), 'button');
    expect(cancel.props.disabled).toBe(false);
    await click(cancel);
    tree = await screen();
    expect(maybeDialog(tree, UPLOAD_DIALOG)).toBeUndefined();
    expect(db.table('family_photos')).toHaveLength(3);

    resetHookSlots(h.hooks);
    tree = await midUpload();
    expect(byName(inside(dialog(tree, UPLOAD_DIALOG)), t('photos.cancel'), 'button').props.disabled).toBe(true);
    await screen();
  });

  it('the dialog Upload button is disabled until a file is chosen, then sends it, shows progress and adds it to the grid', async () => {
    let tree: ReactNode = await openUpload();
    expect(byName(inside(dialog(tree, UPLOAD_DIALOG)), t('photos.upload'), 'button').props.disabled).toBe(true);

    const file = image('beach-day.jpg');
    change(fileInput(inside(dialog(tree, UPLOAD_DIALOG))), [file]);
    const send = byName(inside(dialog(draw(), UPLOAD_DIALOG)), t('photosModule.uploadFile', { count: 1 }), 'button');
    expect(send.props.disabled).toBe(false);
    (send.props.onClick as () => void)();

    tree = draw();
    const busy = dialog(tree, UPLOAD_DIALOG);
    const sending = byName(inside(busy), t('photosModule.uploadingFile', { current: 1, total: 1 }), 'button');
    expect(sending.props.disabled).toBe(true);
    expect(has(inside(busy), t('photosModule.processedProgress', { done: 0, total: 1 }))).toBe(true);
    expect(byName(inside(busy), t('photos.uploadPhotosOrVideos'), 'div').props['aria-disabled']).toBe(true);

    tree = await screen();
    const added = must(db.table('family_photos').find((r) => !['p-a', 'p-b', 'p-c'].includes(String(r.id))), 'the uploaded row');
    expect(added).toMatchObject({ family_id: FAMILY, album_id: null, uploaded_by: h.app.userId, media_type: 'image', size_bytes: file.size });
    expect(String(added.storage_path).startsWith(`${FAMILY}/photos/`)).toBe(true);
    expect(String(added.url).endsWith(String(added.storage_path))).toBe(true);
    expect(h.storage.objects.get(BUCKET)?.has(String(added.storage_path))).toBe(true);
    expect(h.toasts.success).toEqual([t('photosModule.uploadedFile', { count: 1 })]);
    expect(h.toasts.error).toEqual([]);
    expect(maybeDialog(tree, UPLOAD_DIALOG)).toBeUndefined();
    expect(tiles(tree)).toHaveLength(4);
    expect(keys(tiles(tree))).toContain(added.id);
  });

  it('a file whose library record cannot be saved is reported and removed from storage', async () => {
    const tree = await openUpload();
    // `.insert().select().single()` ends on a builder the harness's own fault hook does not wrap, so the database refuses.
    h.db = withFaults(db, (table, calls) => (table === 'family_photos' && calls.some((c) => c.method === 'insert') ? { message: 'disk full' } : null));
    change(fileInput(inside(dialog(tree, UPLOAD_DIALOG))), [image()]);
    await click(byName(inside(dialog(draw(), UPLOAD_DIALOG)), t('photosModule.uploadFile', { count: 1 }), 'button'));
    await screen();
    expect(h.toasts.error).toEqual([t('photosModule.theFileUploadedButIts')]);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('family_photos')).toHaveLength(3);
    expect(h.storage.objects.get(BUCKET)?.size).toBe(3);
  });

  it('a file that is neither a photo nor a video is refused with a message', async () => {
    const tree = await openUpload();
    change(fileInput(inside(dialog(tree, UPLOAD_DIALOG))), [new File(['%PDF'], 'lease.pdf', { type: 'application/pdf' })]);
    await click(byName(inside(dialog(draw(), UPLOAD_DIALOG)), t('photosModule.uploadFile', { count: 1 }), 'button'));
    await screen();
    expect(h.toasts.error).toEqual([t('photosModule.chooseImageOrVideoFiles')]);
    expect(db.table('family_photos')).toHaveLength(3);
    expect(h.storage.objects.get(BUCKET)?.size).toBe(3);
  });

  // ── caption editor ─────────────────────────────────────────────────────────

  it('the caption editor closes from its own close control', async () => {
    let tree: ReactNode = await openEditor('p-a');
    (dialog(tree, EDIT_DIALOG).props.onClose as () => void)();
    tree = await screen();
    expect(maybeDialog(tree, EDIT_DIALOG)).toBeUndefined();
    expect(dbPhoto('p-a').caption).toBe('Tram 28');
  });

  it('the caption box starts with the photo\'s caption and takes a new one', async () => {
    let tree: ReactNode = await openEditor('p-a');
    let caption = field(inside(dialog(tree, EDIT_DIALOG)), t('photos.caption'));
    expect(caption.type).toBe('input');
    expect(caption.props.value).toBe('Tram 28');
    expect(caption.props.placeholder).toBe(t('photos.addACaption'));

    change(caption, 'The yellow tram');
    tree = draw();
    caption = field(inside(dialog(tree, EDIT_DIALOG)), t('photos.caption'));
    expect(caption.props.value).toBe('The yellow tram');
    await click(byName(inside(dialog(tree, EDIT_DIALOG)), t('photos.save'), 'button'));
    await screen();
    expect(dbPhoto('p-a').caption).toBe('The yellow tram');
  });

  it('Cancel in the caption editor closes it without saving', async () => {
    let tree: ReactNode = await openEditor('p-a');
    change(field(inside(dialog(tree, EDIT_DIALOG)), t('photos.caption')), 'Never mind');
    await click(byName(inside(dialog(draw(), EDIT_DIALOG)), t('photos.cancel'), 'button'));
    tree = await screen();
    expect(maybeDialog(tree, EDIT_DIALOG)).toBeUndefined();
    expect(dbPhoto('p-a').caption).toBe('Tram 28');
    expect(has(inside(tile(tree, 'p-a')), 'Tram 28')).toBe(true);
  });

  it('Save writes the caption to that photo only, closes the editor and the grid shows it', async () => {
    let tree: ReactNode = await openEditor('p-c');
    change(field(inside(dialog(tree, EDIT_DIALOG)), t('photos.caption')), 'First swim');
    await click(byName(inside(dialog(draw(), EDIT_DIALOG)), t('photos.save'), 'button'));
    tree = await screen();
    expect(dbPhoto('p-c').caption).toBe('First swim');
    expect(dbPhoto('p-a').caption).toBe('Tram 28');
    expect(dbPhoto('p-b').caption).toBe('Pastel de nata');
    expect(maybeDialog(tree, EDIT_DIALOG)).toBeUndefined();
    expect(has(inside(tile(tree, 'p-c')), 'First swim')).toBe(true);
    expect(byName(inside(tile(tree, 'p-c')), t('photosModule.openMedia', { name: 'First swim' }), 'button')).toBeDefined();
    expect(h.toasts.error).toEqual([]);
  });

  it('a caption the database refuses is reported and the grid keeps the old one', async () => {
    let tree: ReactNode = await openEditor('p-a');
    h.fault = (table, calls) => (table === 'family_photos' && calls.includes('update') ? { message: 'disk full' } : null);
    change(field(inside(dialog(tree, EDIT_DIALOG)), t('photos.caption')), 'The yellow tram');
    await click(byName(inside(dialog(draw(), EDIT_DIALOG)), t('photos.save'), 'button'));
    tree = await screen();
    expect(h.toasts.error).toEqual([dbError('disk full')]);
    expect(dbPhoto('p-a').caption).toBe('Tram 28');
    expect(has(inside(tile(tree, 'p-a')), 'Tram 28')).toBe(true);
  });
});
