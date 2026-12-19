'use client';

import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { formatDistanceToNow, parseISO } from 'date-fns'; // instant: formatDistanceToNow measures a duration between two instants, which no zone changes
import { de, enUS, es, fr, it, nl, pt } from 'date-fns/locale';
import {
  Image as ImageIcon, Plus, Upload, X, Star, StarOff, Trash2,
  ChevronLeft, ChevronRight, ZoomIn, Edit2, Grid3X3, List,
  Camera, Heart, Mountain, GraduationCap, Trophy, Calendar,
  Download, Share2, Search, Tag, MoreHorizontal, Film, Play, Loader2,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { settleAll } from '@/lib/supabase/settle';
import { escapeOrValue } from '@/lib/supabase/escape-like';
import { FAMILY_MEDIA_MAX_LABEL, partitionBySize, familyMediaPath, removeFamilyMedia } from '@/lib/storage/family-media';
import { useFamilyMediaUrls } from '@/lib/storage/use-family-media';
import { FamilyMediaImg } from '@/components/media/family-media-img';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Textarea } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import { progressBarA11y } from '@/lib/ui/a11y';
import { useDialogBehavior } from '@/lib/a11y/use-dialog-behavior';
import { galleryStep } from '@/lib/ui/gallery';
import { openOnKey } from '@/lib/ui/a11y';
import type { Tables } from '@/lib/database.types';
import type { SupabaseBrowser } from '@/lib/supabase/types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';

type Album = Tables<'family_albums'>;
type Photo = Tables<'family_photos'>;
/** An album with the newest photo it holds, read from the database for its cover. */
type AlbumRow = Album & { cover: string | null };

/**
 * Photos the grid holds per page. The library used to be ONE unpaged read, which
 * PostgREST cuts at 1,000 rows without an error: past that, album counts read 0,
 * covers went blank, the favourites badge and "All Photos" stopped at the
 * newest 1,000 and search could not find an older photo. Now the grid pages
 * ("Load more"), and every number on screen is counted by the database.
 *
 * EVERY request is one page. "Load more" once re-read the whole prefix as a
 * single `.range(0, shown - 1)`, and that request is the one the cap cuts: from
 * the ninth press on it came back with the same 1,000 rows, the page said
 * "Showing 1000 of 1100" and the button did nothing, so photo 1,001 could not
 * be reached at all. A press now reads the NEXT page and appends it; a re-read
 * (after a favourite, a caption, an upload) reads what is loaded a page per
 * request, side by side.
 */
const PHOTO_PAGE = 120;

/** What the grid is showing: a tab, an album, a search. */
type PhotoView = { familyId: string; tab: string; albumId: string | null; filter: string | null };

/** Rows `from`..`to` of a view, newest first and `id` last, so a page boundary cannot move inside a tie. */
function photoRange(sb: SupabaseBrowser, view: PhotoView, from: number, to: number) {
  let q = sb.from('family_photos').select('*').eq('family_id', view.familyId);
  if (view.tab === 'favorites') q = q.eq('is_favorite', true);
  if (view.albumId) q = q.eq('album_id', view.albumId);
  if (view.filter) q = q.or(view.filter);
  return q.order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to);
}

/** Rows in order, each once: two pages read moments apart can share a row when a photo lands between them. */
function distinctById<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
}

/**
 * The search, applied by the DATABASE: the caption contains the words, or the
 * photo carries them as a tag. Built for `.or()`, so its grammar characters
 * cannot leave the pattern (escapeOrValue), and the tag is kept to what an
 * array literal can hold. Null when there is nothing to search for.
 *
 * A tag is matched whole, as typed AND lower-cased: tags are stored lower-case
 * (the only writer, scripts/seed-core-platform.mjs), so "Outdoor" finds a photo
 * tagged "outdoor" as the browser's filter once did. Each element is quoted,
 * so a tag that reads NULL is the word, not a null element. Matching part of a
 * tag, or a tag stored in capitals, needs the database's help (a lower-cased
 * tags column or a search function), which is a migration.
 */
function searchFilter(text: string): string | null {
  const term = escapeOrValue(text);
  if (!term) return null;
  const tag = text.replace(/[{}",()\\]/g, ' ').trim();
  const tags = [...new Set([tag, tag.toLowerCase()])].filter(Boolean).map((t) => `tags.cs.{"${t}"}`);
  return [`caption.ilike.%${term}%`, ...tags].join(',');
}

const ALBUM_KINDS = [
  { id: 'general', labelKey: 'photosModule.kindGeneral', icon: Camera, color: '#7c5dfa' },
  { id: 'vacation', labelKey: 'photosModule.kindVacation', icon: Mountain, color: '#f4996e' },
  { id: 'school', labelKey: 'photosModule.kindSchool', icon: GraduationCap, color: '#22c55e' },
  { id: 'sports', labelKey: 'photosModule.kindSports', icon: Trophy, color: '#f59e0b' },
  { id: 'milestones', labelKey: 'photosModule.kindMilestones', icon: Star, color: '#ec4899' },
  { id: 'holiday', labelKey: 'photosModule.kindHoliday', icon: Calendar, color: '#3b82f6' },
  { id: 'birthday', labelKey: 'photosModule.kindBirthday', icon: Heart, color: '#ef4444' },
  { id: 'other', labelKey: 'photosModule.kindOther', icon: ImageIcon, color: '#6b7280' },
] as const;
const DATE_LOCALES = { de, en: enUS, es, fr, it, nl, pt };

export function PhotosModule() {
  const tr = useTranslations();
  const { code: locale } = useLocale();
  const { familyId, userId } = useApp();
  const { success, error: toastError } = useToast();

  // Preserve fmtRelative's local Today/Tomorrow/distance semantics and tolerant
  // timestamp parsing while formatting words and clocks in the chosen locale.
  const clock = useFamilyClock();
  const format = useFormat();
  function relativeDate(value: string | null | undefined): string {
    if (!value) return '';
    const parsed = parseISO(value);
    const date = Number.isNaN(parsed.getTime()) ? new Date(value) : parsed;
    if (Number.isNaN(date.getTime())) return '';
    // Today and Tomorrow are the FAMILY's, and so is the clock (TIME-003).
    const day = clock.dayKeyOf(date);
    const tomorrow = clock.wallKey(clock.addDays(clock.wallToday(), 1));
    if (day === clock.todayKey() || day === tomorrow) return tr(day === tomorrow ? 'photosModule.tomorrowAt' : 'photosModule.todayAt', {
      time: format.fmtTime(date),
    });
    const language = locale.split('-')[0] as keyof typeof DATE_LOCALES;
    return formatDistanceToNow(date, { addSuffix: true, locale: DATE_LOCALES[language] ?? enUS });
  }

  const [activeAlbum, setActiveAlbum] = useState<Album | null>(null);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [newAlbumOpen, setNewAlbumOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [editPhoto, setEditPhoto] = useState<Photo | null>(null);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'albums' | 'all' | 'favorites' | 'recents'>('albums');
  const [loadingMore, setLoadingMore] = useState(false);
  const dropRef = useRef<HTMLDivElement>(null);
  const albumId = activeAlbum?.id ?? null;
  const filter = searchFilter(useDeferredValue(search.trim()));
  const photoView: PhotoView = { familyId, tab, albumId, filter };
  // One key per view: the count's and the extent's. A new tab, album or search
  // starts again at one page.
  const viewKey = `${tab}|${albumId ?? ''}|${filter ?? ''}`;
  // How many photos this view has loaded. A re-read keeps all of them — a
  // favourite marked on photo 300 must not shrink the grid back to its first
  // page and close the lightbox — and "Load more" raises it.
  const loaded = useRef<{ view: string; rows: number }>({ view: viewKey, rows: PHOTO_PAGE });

  const { data: albums, loading: albumsLoading, error: albumsError, refresh: refreshAlbums } = useRealtimeQuery<AlbumRow>({
    table: 'family_albums', familyId, deps: [familyId],
    // The count is the album's own `photo_count` (kept by the
    // sync_album_photo_count trigger); the cover is the newest photo the
    // database holds for the album, asked per album — never worked out from
    // whichever photos the grid happens to have loaded.
    fetcher: async (sb) => {
      const read = await sb.from('family_albums').select('*').eq('family_id', familyId).order('created_at', { ascending: false });
      if (read.error) return { data: null, error: read.error };
      const rows = read.data ?? [];
      const covers = await settleAll(rows.map((a) => sb.from('family_photos').select('url')
        .eq('family_id', familyId).eq('album_id', a.id)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1)));
      const failed = covers.find((c) => c.error);
      // A cover is decoration: one that could not be read shows the album's
      // placeholder, and is logged, rather than taking the albums down.
      if (failed) console.error('[photos] an album cover read failed', failed.error);
      return {
        data: rows.map((a, i) => ({ ...a, cover: (covers[i].data as { url: string | null }[] | null)?.[0]?.url ?? a.cover_url ?? null })),
        error: null,
      };
    },
  });

  // Every read of the grid, so "Load more" can tell whether the grid it is
  // about to extend is still the one the database holds. `running` counts reads
  // in flight; `generation` moves whenever one starts or ends. Counted in the
  // fetcher, not around this module's own re-reads: the hook re-reads on its
  // own too (a realtime event, coming back online), and an append supersedes a
  // read in flight — another member's upload or caption edit was dropped, and
  // a shifted grid kept its old rows while "Load more" went away.
  const photoReads = useRef({ running: 0, generation: 0 });

  // How many pages are loaded is NOT in deps: a new key is a new read, and the
  // first render of a new key is a loading one, so "Load more" used to blank
  // the page to a skeleton. Load more appends instead (below).
  const { data: allPhotos, loading: photosLoading, error: photosError, refresh: reloadPhotos, setData: setPhotos } = useRealtimeQuery<Photo>({
    table: 'family_photos', familyId, deps: [familyId, albumId, tab, filter],
    fetcher: async (sb) => {
      const reads = photoReads.current;
      reads.running += 1; reads.generation += 1;
      try {
        const want = loaded.current.view === viewKey ? loaded.current.rows : PHOTO_PAGE;
        const pages = await settleAll(Array.from({ length: Math.max(1, Math.ceil(want / PHOTO_PAGE)) },
          (_, i) => photoRange(sb, photoView, i * PHOTO_PAGE, (i + 1) * PHOTO_PAGE - 1)));
        const failed = pages.find((page) => page.error);
        if (failed) return { data: null, error: failed.error };
        return { data: distinctById(pages.flatMap((page) => (page.data ?? []) as Photo[])), error: null };
      } finally {
        reads.running -= 1; reads.generation += 1;
      }
    },
  });
  // The rows the hook holds now: "Load more" extends exactly these, or reads
  // the grid again — never an updater that may find another list and give up.
  const heldPhotos = useRef(allPhotos);
  heldPhotos.current = allPhotos;

  // How many photos the current view holds, and how many are favourites —
  // counted by the database, re-asked whenever the loaded photos change. Null
  // while unknown or unreadable, in which case no number is shown at all.
  const [counted, setCounted] = useState<{ key: string; total: number; favorites: number } | null>(null);
  const countKey = viewKey;
  // A total counted for another tab, album or search is not this view's.
  const counts = counted && counted.key === countKey ? counted : null;
  useEffect(() => {
    let live = true;
    const sb = createClient();
    let total = sb.from('family_photos').select('id', { count: 'exact', head: true }).eq('family_id', familyId);
    if (tab === 'favorites') total = total.eq('is_favorite', true);
    if (albumId) total = total.eq('album_id', albumId);
    if (filter) total = total.or(filter);
    void settleAll([
      total,
      sb.from('family_photos').select('id', { count: 'exact', head: true }).eq('family_id', familyId).eq('is_favorite', true),
    ]).then(([inView, favorites]) => {
      if (!live) return;
      if (inView.error || favorites.error) {
        console.error('[photos] photo count failed', inView.error ?? favorites.error);
        setCounted(null);
        return;
      }
      setCounted({ key: countKey, total: inView.count ?? 0, favorites: favorites.count ?? 0 });
    });
    return () => { live = false; };
  }, [familyId, tab, albumId, filter, countKey, allPhotos]);

  // The grid this page last showed, and for which tab or album. The full-page
  // skeleton is for the FIRST load only. A search is a new read (the database
  // applies it), and the first render of a new read is a loading one, so each
  // keystroke used to swap the whole page — the search box with it — for a
  // skeleton: the box unmounted and lost focus mid-word. Now the header stays,
  // and while a new search loads the grid keeps what it showed.
  const [lastGrid, setLastGrid] = useState<{ place: string; rows: Photo[] } | null>(null);
  const place = `${tab}|${albumId ?? ''}`;
  useEffect(() => {
    if (!photosLoading && !photosError) setLastGrid({ place, rows: allPhotos });
  }, [photosLoading, photosError, allPhotos, place]);
  const firstLoad = lastGrid === null;

  // The search is the database's now (see searchFilter), so what loaded IS the
  // view — or, while a search of this same tab or album loads, what it was.
  const photos = !photosLoading ? allPhotos : lastGrid?.place === place ? lastGrid.rows : [];
  const extent = loaded.current.view === viewKey ? loaded.current.rows : PHOTO_PAGE;
  const morePhotos = !photosLoading && (counts ? photos.length < counts.total : photos.length >= extent);

  // SEC-001: every photo, video, cover and download below is read through a URL
  // signed with this viewer's session. `url` stays the stored reference.
  const media = useFamilyMediaUrls(photos.map((p) => p.url));

  /**
   * The next page, appended. It is read from the last photo shown, one row of
   * overlap, and that row is the proof the grid has not moved since it was
   * read: a photo added or removed above it shifts every offset. When it has
   * moved — or any read of the grid ran meanwhile, which the append would
   * otherwise overwrite — the grid is read again, a page longer. Either way
   * the extent grows with what is shown, so the button stays while photos do.
   */
  async function loadMore() {
    const last = photos.at(-1);
    if (!last || loadingMore || photosLoading) return;
    const from = photos.length;
    const view = viewKey;
    const reads = photoReads.current;
    const before = reads.running === 0 ? reads.generation : -1;
    setLoadingMore(true);
    const [page] = await settleAll([photoRange(createClient(), photoView, from - 1, from + PHOTO_PAGE - 1)]);
    setLoadingMore(false);
    if (page.error) {
      console.error('[photos] the next page could not be read', page.error);
      toastError(tr('photosModule.couldNotLoadFamilyPhotos'));
      return;
    }
    const rows = (page.data ?? []) as Photo[];
    // What was ASKED for: a grid shorter than this has reached the end, which
    // is how the button knows to go when the count could not be read.
    loaded.current = { view, rows: from + PHOTO_PAGE };
    const current = heldPhotos.current;
    if (rows[0]?.id === last.id && reads.generation === before && current.at(-1)?.id === last.id) {
      setPhotos(distinctById([...current, ...rows.slice(1)]));
      return;
    }
    void reloadPhotos();
  }

  // Left/Right walk the gallery while the lightbox is open. The two chevrons
  // are the only way to move between photos and they unmount at each end, so
  // without this a keyboard user could reach the first photo and then had to
  // close and reopen to see the next one. Clamped rather than wrapped: the
  // buttons do not wrap either, and the counter ("3 / 20") says where you are.
  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (galleryStep(0, e.key, 1) === null) return;
      setLightboxIdx((i) => (i === null ? i : galleryStep(i, e.key, photos.length) ?? i));
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIdx, photos.length]);

  // ── Upload handler ────────────────────────────────────────
  async function uploadFiles(files: FileList | null) {
    if (!files || !files.length) return;
    const media = Array.from(files).filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
    if (!media.length) { toastError(tr('photosModule.chooseImageOrVideoFiles')); return; }
    // Skip anything over the family-media bucket limit before it fails mid-upload.
    const { ok: valid, tooBig } = partitionBySize(media);
    if (tooBig.length) toastError(tr(tooBig.length === 1 ? 'photosModule.skippedFile' : 'photosModule.skippedFiles', { count: tooBig.length, limit: FAMILY_MEDIA_MAX_LABEL }));
    if (!valid.length) return;
    const supabase = createClient();
    setUploadProgress({ done: 0, total: valid.length });
    let uploaded = 0;
    for (let i = 0; i < valid.length; i++) {
      const file = valid[i];
      const isVideo = file.type.startsWith('video/');
      const path = familyMediaPath(familyId, isVideo ? 'videos' : 'photos', file.name);
      const { data: stored, error: upErr } = await supabase.storage
        .from('family-media')
        .upload(path, file, { upsert: false, cacheControl: '31536000' });
      if (upErr) {
        toastError(tr('photosModule.uploadFailed', { name: file.name }));
      } else {
        const { data: { publicUrl } } = supabase.storage.from('family-media').getPublicUrl(stored.path);
        const { data: photo, error: insertError } = await supabase.from('family_photos').insert({
          family_id: familyId,
          album_id: activeAlbum?.id ?? null,
          uploaded_by: userId,
          storage_path: stored.path,
          url: publicUrl,
          size_bytes: file.size,
          media_type: isVideo ? 'video' : 'image',
        }).select('id').single();
        if (insertError || !photo) {
          toastError(tr('photosModule.theFileUploadedButIts'));
          const { error: cleanupError } = await supabase.storage.from('family-media').remove([stored.path]);
          if (cleanupError) toastError(tr('photosModule.theUploadedFileCouldNot'));
        } else {
          uploaded++;
        }
      }
      setUploadProgress({ done: i + 1, total: valid.length });
    }
    setUploadProgress(null);
    if (uploaded > 0) {
      success(tr(uploaded === 1 ? 'photosModule.uploadedFile' : 'photosModule.uploadedFiles', { count: uploaded }));
      void reloadPhotos();
      void refreshAlbums();
    }
    setUploadOpen(false);
  }

  // ── Lightbox dialog behaviour ─────────────────────────────
  // The lightbox covers the screen and had no key handling at all, so a keyboard
  // user who reached it could not leave it: Escape did nothing and the only way
  // out was clicking the backdrop. WCAG 2.1.2 No Keyboard Trap. It matters more
  // now that the grid and list tiles that open it are themselves operable.
  //
  // Escape, the Tab trap, the scroll lock and focus restore are all the shared
  // dialog behaviour, so they come from the one helper that implements them —
  // the same one components/ui/modal.tsx and every bespoke overlay delegates to
  // — rather than a window listener that handled the first and none of the rest.
  // `lightboxIdx !== null` is the real open condition, not a literal `true`: the
  // element is only rendered while it is open.
  //
  // It declares aria-modal, which tells assistive technology the rest of the
  // page is inert, and that claim is true only because the hook below makes it
  // so. The licence is the contract, not a name: a component may say
  // aria-modal when it takes useDialogBehavior and attaches the ref
  // (tests/consent-preference-centre-focus.test.ts, hasDialogContract). A photo
  // viewer cannot take the shared Modal's chrome — a title bar and a max-w-lg
  // panel over a full-bleed image — so it takes the behaviour instead.
  const lightboxRef = useRef<HTMLDivElement>(null);
  const closeLightbox = useCallback(() => setLightboxIdx(null), []);
  useDialogBehavior(lightboxRef, lightboxIdx !== null, { onClose: closeLightbox });

  // ── Drag & drop ───────────────────────────────────────────
  useEffect(() => {
    const el = dropRef.current;
    if (!el) return;
    function onDrop(e: DragEvent) {
      e.preventDefault(); e.stopPropagation();
      el!.classList.remove('border-brand', 'bg-brand/5');
      if (e.dataTransfer?.files) void uploadFiles(e.dataTransfer.files);
    }
    function onDragOver(e: DragEvent) { e.preventDefault(); el!.classList.add('border-brand', 'bg-brand/5'); }
    function onDragLeave() { el!.classList.remove('border-brand', 'bg-brand/5'); }
    el.addEventListener('dragover', onDragOver);
    el.addEventListener('dragleave', onDragLeave);
    el.addEventListener('drop', onDrop);
    return () => { el.removeEventListener('dragover', onDragOver); el.removeEventListener('dragleave', onDragLeave); el.removeEventListener('drop', onDrop); };
  }, [activeAlbum, tr]); // eslint-disable-line react-hooks/exhaustive-deps

  async function toggleFavorite(photo: Photo) {
    const supabase = createClient();
    // Under RLS a refused row comes back with no error and zero rows. Audit C1-S9-82.
    const { data: favorited, error } = await supabase.from('family_photos').update({ is_favorite: !photo.is_favorite }).eq('id', photo.id).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(favorited)) toastError(tr('errors.thatChangeWasNotSaved'));
    void reloadPhotos();
  }

  async function deletePhoto(photo: Photo) {
    const supabase = createClient();
    // Delete the DB row (the source of truth) FIRST and surface any failure —
    // dropping this error showed a false "Photo deleted" while the photo remained.
    // Only remove the storage object after the row is gone, so a failed delete can
    // never orphan a library row that points at an already-removed image.
    // "Only after the row is gone" needs the row to be gone: under RLS a refused
    // delete comes back with no error and zero rows, and this went on to remove
    // the file and say "Photo deleted" about a photo still in the library.
    // Zero rows now stops before storage is touched. Audit C1-S9-82.
    const { data: removedRow, error } = await supabase.from('family_photos').delete().eq('id', photo.id).select('id');
    if (error) { toastError(describeDbError(error)); return; }
    if (wroteNoRows(removedRow)) { toastError(tr('errors.thatChangeWasNotSaved')); void reloadPhotos(); return; }
    // This module deletes the ROW first, deliberately — the comment above says
    // why. What it did not do was read the storage result: a file that survives
    // after its row is gone is referenced by nothing, and "Photo deleted" was
    // said either way. The row really is gone, so this cannot refuse; it can
    // stop claiming. And storage answers a refused delete and a delete of
    // something absent identically — `error: null`, `data: []` — so the
    // returned list, read by removeFamilyMedia, is what says the file is gone
    // (SEC-015). Audit C1-S6-01.
    const removal = await removeFamilyMedia(supabase, photo.storage_path);
    if (removal.error) {
      console.error('[photos] storage object survived its deleted row', { path: photo.storage_path }, removal.error);
      toastError(tr('photosModule.theFileCouldNotBe'));
      void reloadPhotos();
      if (lightboxIdx !== null) setLightboxIdx(null);
      return;
    }
    success(tr('photosModule.photoDeleted'));
    void reloadPhotos();
    void refreshAlbums();
    if (lightboxIdx !== null) setLightboxIdx(null);
  }

  async function updateCaption(photo: Photo, caption: string) {
    const supabase = createClient();
    const { data: captioned, error } = await supabase.from('family_photos').update({ caption }).eq('id', photo.id).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(captioned)) toastError(tr('errors.thatChangeWasNotSaved'));
    void reloadPhotos();
    setEditPhoto(null);
  }

  // Before anything has loaded there is no page to keep; after, a photos read
  // that is loading or failed shows in the grid, under a header that stays.
  const loading = albumsLoading || (photosLoading && firstLoad);
  const error = albumsError || (firstLoad ? photosError : null);
  const refresh = () => { void refreshAlbums(); void reloadPhotos(); };

  // ── Album stats ───────────────────────────────────────────
  const albumStats = albums.map((a) => ({
    ...a,
    count: a.photo_count ?? 0,
    cover: a.cover ?? undefined,
  }));

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={tr('photosModule.couldNotLoadFamilyPhotos')} onRetry={refresh} />;

  return (
    <div ref={dropRef} className="module-page transition-colors border-2 border-transparent rounded-2xl">
      {/* Header */}
      <PageHeader
        title={tr('photos.familyPhotosVideos')}
        description={tr('photosModule.memoriesYourFamilyWillTreasure')}
        action={
          <div className="flex items-center gap-2">
            <AiInsight kind="photos" iconOnly />
            <div className="flex items-center gap-1 rounded-xl border border-border bg-surface/60 px-3 py-1.5 focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 focus-within:ring-offset-bg">
              <Search className="h-3.5 w-3.5 text-muted" />
              <input value={search} inputMode="search" enterKeyHint="search" onChange={(e) => setSearch(e.target.value)}
                placeholder={tr('photos.searchPhotos')}
                className="w-28 bg-transparent text-sm placeholder:text-muted outline-none sm:w-40" />
            </div>
            <Button variant="outline" size="sm" aria-label={tr(view === 'grid' ? 'photosModule.showList' : 'photosModule.showGrid')} onClick={() => setView(v => v === 'grid' ? 'list' : 'grid')}>
              {view === 'grid' ? <List className="h-4 w-4" /> : <Grid3X3 className="h-4 w-4" />}
            </Button>
            <Button onClick={() => setUploadOpen(true)}>
              <Upload className="h-4 w-4" /> {tr('photos.upload')}
            </Button>
            <Button variant="outline" onClick={() => setNewAlbumOpen(true)}>
              <Plus className="h-4 w-4" /> {tr('photos.album')}
            </Button>
          </div>
        }
      />

      {/* Tabs */}
      <div className="tab-bar">
        {([['albums', 'photos.albums'], ['all', 'photosModule.allPhotos'], ['favorites', 'photosModule.favorites'], ['recents', 'photosModule.recents']] as const).map(([key, labelKey]) => (
          <button key={key} onClick={() => { setTab(key); setActiveAlbum(null); }}
            className={cn('tab-item', tab === key ? 'tab-item-active' : 'tab-item-inactive')}>
            {tr(labelKey)}
            {key === 'favorites' && <span className="ml-1 text-[10px]">
              {counts?.favorites ?? ''}
            </span>}
          </button>
        ))}
      </div>

      {/* Albums tab */}
      {tab === 'albums' && !activeAlbum && (
        <div>
          {albumStats.length === 0 ? (
            <EmptyState icon={ImageIcon} title={tr('photos.noAlbumsYet')}
              description={tr('photosModule.createYourFirstFamilyAlbum')}
              action={<Button onClick={() => setNewAlbumOpen(true)}><Plus className="h-4 w-4" /> {tr('photos.createAlbum')}</Button>} />
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {albumStats.map((album) => {
                const kind = ALBUM_KINDS.find((k) => k.id === album.kind) ?? ALBUM_KINDS[0];
                return (
                  <button key={album.id} onClick={() => { setActiveAlbum(album); setTab('all'); }}
                    className="group text-left">
                    <div className="relative aspect-square overflow-hidden rounded-2xl border border-border/60 bg-elevated">
                      {album.cover ? (
                        <FamilyMediaImg src={album.cover} alt={album.name} loading="lazy" decoding="async" className="h-full w-full object-cover transition group-hover:scale-105" />
                      ) : (
                        <div className="flex h-full items-center justify-center text-5xl opacity-30">
                          <kind.icon className="h-12 w-12" style={{ color: kind.color }} />
                        </div>
                      )}
                      {/* Overlay */}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent" />
                      <div className="absolute bottom-0 left-0 right-0 p-3">
                        <p className="truncate text-sm font-bold text-white">{album.name}</p>
                        <p className="text-[11px] text-white/70">{tr(album.count === 1 ? 'photosModule.photoCount' : 'photosModule.photosCount', { count: album.count })}</p>
                      </div>
                      {/* Kind badge */}
                      <div className="absolute right-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                        style={{ background: kind.color + 'cc' }}>
                        {tr(kind.labelKey)}
                      </div>
                    </div>
                  </button>
                );
              })}

              {/* Create album card */}
              <button onClick={() => setNewAlbumOpen(true)}
                className="group flex aspect-square items-center justify-center rounded-2xl border-2 border-dashed border-border hover:border-brand/50 hover:bg-brand/5 transition">
                <div className="flex flex-col items-center gap-2 text-muted group-hover:text-brand-text transition">
                  <Plus className="h-8 w-8" />
                  <span className="text-xs font-medium">{tr('photos.newAlbum')}</span>
                </div>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Photos grid (all / favorites / recents / album detail) */}
      {(tab !== 'albums' || activeAlbum) && (
        <>
        {/* While a search loads, the grid it replaces stays on screen at full
            strength — faded, its captions read below 4.5:1 (tests/informative-
            text-is-not-faded.test.ts) — and inert, which takes it out of reach
            of the mouse, the keyboard and a screen reader alike.
            pointer-events-none stopped only the mouse: Enter on a focused tile
            opened the viewer at an index the new results then gave to another
            photo. The busy state is said in words, from a live region that is
            always there and sits outside the aria-busy wrapper, which would
            hold back its announcement until the read was over. */}
        <div role="status">
          {photosLoading && photos.length > 0 && !photosError && (
            <p className="mb-3 flex items-center gap-2 text-xs text-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> {tr('photosModule.searching')}
            </p>
          )}
        </div>
        <div aria-busy={photosLoading || loadingMore || undefined}>
          {/* Album breadcrumb */}
          {activeAlbum && (
            <div className="mb-3 flex items-center gap-2 text-sm">
              <button onClick={() => { setActiveAlbum(null); setTab('albums'); }}
                className="flex items-center gap-1 text-muted hover:text-brand-text transition">
                <ChevronLeft className="h-4 w-4" /> {tr('photos.albums')}
              </button>
              <span className="text-muted">/</span>
              <span className="font-semibold">{activeAlbum.name}</span>
              {counts && <Badge tone="neutral" className="ml-1">{tr(counts.total === 1 ? 'photosModule.photoCount' : 'photosModule.photosCount', { count: counts.total })}</Badge>}
            </div>
          )}

          {photosError ? (
            <ErrorState message={tr('photosModule.couldNotLoadFamilyPhotos')} onRetry={() => { void reloadPhotos(); }} />
          ) : photos.length === 0 && photosLoading ? (
            <SkeletonList />
          ) : photos.length === 0 ? (
            <EmptyState icon={Camera} title={tr('photos.noPhotosYet')}
              description={tr(activeAlbum ? 'photosModule.emptyAlbum' : 'photosModule.emptyPhotos')}
              action={<Button onClick={() => setUploadOpen(true)}><Upload className="h-4 w-4" /> {tr('photos.uploadPhotos')}</Button>} />
          ) : view === 'grid' ? (
            /* Grid */
            <div className="columns-2 gap-3 sm:columns-3 lg:columns-4 xl:columns-5" inert={photosLoading}>
              {photos.map((photo, idx) => {
                const isVideo = photo.media_type === 'video';
                return (
                // The nested button below is the keyboard's way in (tests/every-click-can-be-made-with-a-keyboard.test.ts).
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                <div key={photo.id} className="group relative mb-3 break-inside-avoid overflow-hidden rounded-xl border border-border/40"
                  onClick={() => setLightboxIdx(idx)}>
                  {/* The tile's onClick stays for the mouse — the hover overlay sits
                      above this button and swallows the click, which then bubbles to
                      the tile as before. This button is what a keyboard reaches and
                      what a screen reader announces. It wraps only the media, so the
                      overlay's favourite and edit buttons stay siblings rather than
                      descendants of a role with presentational children. It carries
                      an explicit name because a photo has no visible text label. */}
                  <button type="button" onClick={() => setLightboxIdx(idx)}
                    aria-label={tr('photosModule.openMedia', { name: photo.caption ?? tr(isVideo ? 'photos.video' : 'photosModule.photo') })}
                    className="focus-ring block w-full">
                  {isVideo ? (
                    <div className="flex aspect-video w-full cursor-pointer items-center justify-center bg-black/80">
                      <Play className="h-10 w-10 text-white/70" />
                    </div>
                  ) : (
                    <FamilyMediaImg src={photo.url} alt={photo.caption ?? tr('photosModule.photo')}
                      className="w-full cursor-pointer object-cover transition group-hover:scale-105"
                      loading="lazy" decoding="async"
                      fallback={<div className="aspect-square w-full bg-surface/40" />} />
                  )}
                  </button>
                  {/* Video badge */}
                  {isVideo && (
                    <div className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white">
                      <Film className="h-3 w-3" /> {tr('photos.video')}
                    </div>
                  )}
                  {/* Hover overlay */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 coarse:opacity-100 transition-opacity">
                    <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between">
                      {photo.caption && <p className="truncate text-[11px] text-white">{photo.caption}</p>}
                      <div className="ml-auto flex gap-1.5">
                        <button onClick={(e) => { e.stopPropagation(); toggleFavorite(photo); }}
                          aria-label={tr(photo.is_favorite ? 'photosModule.removeFavorite' : 'photosModule.addFavorite')}
                          className="rounded-full bg-black/40 p-1.5 text-white hover:bg-black/60">
                          {photo.is_favorite ? <Heart className="h-3.5 w-3.5 fill-red-400 text-red-400" /> : <Heart className="h-3.5 w-3.5" />}
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); setEditPhoto(photo); }}
                          aria-label={tr('photos.editPhotoDetails')}
                          className="rounded-full bg-black/40 p-1.5 text-white hover:bg-black/60">
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                  {photo.is_favorite && (
                    <div className={`absolute ${isVideo ? 'right-2 bottom-2' : 'right-2 top-2'}`}>
                      <Heart className="h-4 w-4 fill-red-400 text-red-400 drop-shadow" />
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          ) : (
            /* List */
            <div className="overflow-hidden rounded-2xl border border-border" inert={photosLoading}>
              {photos.map((photo, idx) => (
                // The nested button below is the keyboard's way in, as in the grid.
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                <div key={photo.id} onClick={() => setLightboxIdx(idx)}
                  className="group flex cursor-pointer items-center gap-4 border-b border-border/50 px-4 py-3 hover:bg-elevated/30 transition last:border-0">
                  {/* Same split as the grid tile; here the row already shows the
                      caption or the media type as text, so the button takes its name
                      from its contents and needs no aria-label. */}
                  <button type="button" onClick={(e) => { e.stopPropagation(); setLightboxIdx(idx); }}
                    className="focus-ring flex min-w-0 flex-1 items-center gap-4 rounded-lg text-left">
                  {photo.media_type === 'video' ? (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-black/80">
                      <Play className="h-5 w-5 text-white/70" />
                    </div>
                  ) : (
                    <FamilyMediaImg src={photo.url} alt="" loading="lazy" decoding="async" className="h-12 w-12 shrink-0 rounded-xl object-cover" />
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="truncate text-sm font-medium">{photo.caption ?? tr(photo.media_type === 'video' ? 'photos.video' : 'photosModule.photo')}</p>
                    <p suppressHydrationWarning className="text-xs text-muted">{relativeDate(photo.created_at)}</p>
                  </div>
                  </button>
                  {photo.tags?.map((t) => <Badge key={t} tone="neutral">{t}</Badge>)}
                  <button onClick={(e) => { e.stopPropagation(); toggleFavorite(photo); }}
                    aria-label={tr(photo.is_favorite ? 'photosModule.removeFavorite' : 'photosModule.addFavorite')}>
                    {photo.is_favorite ? <Heart className="h-4 w-4 fill-red-400 text-red-400" /> : <Heart className="h-4 w-4 text-muted" />}
                  </button>
                </div>
              ))}
            </div>
          )}
          {!photosError && photos.length > 0 && morePhotos && (
            <div className="mt-4 flex flex-col items-center gap-2">
              {counts && <p className="text-xs text-muted">{tr('photosModule.showingNOfTotal', { shown: photos.length, total: counts.total })}</p>}
              <Button variant="outline" size="sm" loading={loadingMore} onClick={() => { void loadMore(); }}>{tr('photosModule.loadMore')}</Button>
            </div>
          )}
        </div>
        </>
      )}

      {/* ── Lightbox ──────────────────────────────────────────── */}
      {lightboxIdx !== null && photos[lightboxIdx] && (
        <div className="fixed inset-0 z-50 pt-[var(--safe-top)] pb-[var(--safe-bottom)]">
          {/* The backdrop is its own element, aria-hidden, the way components/ui/
              modal.tsx writes one. Clicking it closes the viewer as a mouse
              convenience; it is not a tab stop and announces nothing, because
              the keyboard's way out is Escape, which the dialog hook handles. */}
          <div className="absolute inset-0 bg-black/95" onClick={closeLightbox} aria-hidden />
          <div ref={lightboxRef} tabIndex={-1}
            role="dialog" aria-modal="true" aria-label={tr('photosModule.photoViewer')}
            className="relative flex h-full w-full items-center justify-center outline-none">
            {/* Nav */}
            {lightboxIdx > 0 && (
              <button onClick={() => setLightboxIdx((i) => (i ?? 0) - 1)}
                aria-label={tr('photos.previousPhoto')}
                className="absolute left-4 flex h-12 w-12 items-center justify-center rounded-full bg-elevated text-fg hover:bg-elevated transition">
                <ChevronLeft className="h-6 w-6" />
              </button>
            )}
            {lightboxIdx < photos.length - 1 && (
              <button onClick={() => setLightboxIdx((i) => (i ?? 0) + 1)}
                aria-label={tr('photos.nextPhoto')}
                className="absolute right-4 flex h-12 w-12 items-center justify-center rounded-full bg-elevated text-fg hover:bg-elevated transition">
                <ChevronRight className="h-6 w-6" />
              </button>
            )}

            {/* Media */}
            <div className="relative flex max-h-[90vh] max-w-[90vw] flex-col items-center">
              {photos[lightboxIdx].media_type === 'video' ? (
                <video
                  src={media(photos[lightboxIdx].url) ?? undefined}
                  controls
                  autoPlay
                  playsInline
                  className="max-h-[80vh] max-w-full rounded-2xl shadow-2xl"
                />
              ) : (
                <FamilyMediaImg src={photos[lightboxIdx].url} alt={photos[lightboxIdx].caption ?? ''}
                  className="max-h-[80vh] max-w-full rounded-2xl object-contain shadow-2xl"
                  fallback={<div className="h-[50vh] w-[60vw] max-w-full rounded-2xl bg-white/10" />} />
              )}
              {/* Controls */}
              <div className="mt-4 flex items-center gap-3 text-white">
                <span className="text-sm text-white/70">{lightboxIdx + 1} / {photos.length}</span>
                {photos[lightboxIdx].caption && <p className="text-sm">{photos[lightboxIdx].caption}</p>}
                <div className="ml-auto flex gap-2">
                  <a href={media(photos[lightboxIdx].url) ?? undefined} download target="_blank" rel="noreferrer" aria-label={tr('photosModule.download')}
                    aria-disabled={media(photos[lightboxIdx].url) ? undefined : true}
                    onClick={(e) => { if (!media(photos[lightboxIdx].url)) e.preventDefault(); }}
                    className="rounded-lg bg-elevated p-2 hover:bg-elevated transition">
                    <Download className="h-4 w-4" />
                  </a>
                  <button onClick={() => toggleFavorite(photos[lightboxIdx])}
                    aria-label={tr(photos[lightboxIdx].is_favorite ? 'photosModule.removeFavorite' : 'photosModule.addFavorite')}
                    className="rounded-lg bg-elevated p-2 hover:bg-elevated transition">
                    <Heart className={cn('h-4 w-4', photos[lightboxIdx].is_favorite && 'fill-red-400 text-red-400')} />
                  </button>
                  <button onClick={() => { if (confirm(tr('photosModule.deleteThisPhoto'))) deletePhoto(photos[lightboxIdx]); }}
                    aria-label={tr('photos.deletePhoto')}
                    className="rounded-lg bg-red-500/20 p-2 text-red-400 hover:bg-red-500/30 transition">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Close */}
            <button onClick={closeLightbox}
              aria-label={tr('photos.close')}
              className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-elevated text-fg hover:bg-elevated transition coarse:min-h-11 coarse:min-w-11">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      {/* New Album Modal */}
      {newAlbumOpen && (
        <NewAlbumModal familyId={familyId} userId={userId}
          onClose={() => setNewAlbumOpen(false)}
          onCreated={() => { setNewAlbumOpen(false); void refreshAlbums(); }} />
      )}

      {/* Upload Modal */}
      {uploadOpen && (
        <UploadModal
          onClose={() => setUploadOpen(false)}
          onUpload={uploadFiles}
          progress={uploadProgress} />
      )}

      {/* Edit caption modal */}
      {editPhoto && (
        <EditPhotoModal photo={editPhoto}
          onClose={() => setEditPhoto(null)}
          onSave={(caption) => updateCaption(editPhoto, caption)} />
      )}
    </div>
  );
}

function NewAlbumModal({ familyId, userId, onClose, onCreated }: {
  familyId: string; userId: string; onClose: () => void; onCreated: () => void;
}) {
  const tr = useTranslations();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('general');
  const [description, setDescription] = useState('');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setLoading(true);
    const supabase = createClient();
    const { error } = await supabase.from('family_albums').insert({
      family_id: familyId, name: name.trim(), kind, description: description.trim() || null, created_by: userId,
    });
    setLoading(false);
    if (error) { toastError(describeDbError(error)); return; }
    onCreated();
  }

  return (
    <Modal open onClose={onClose} title={tr('photos.newAlbum')}>
      <form onSubmit={create} className="space-y-4">
        <Field label={tr('photos.albumName')} required>
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('photosModule.summer2025EmmaSBirthday')} autoFocus />}
        </Field>
        <Field label={tr('photos.category')}>
          {(id) => (
            <div className="grid grid-cols-4 gap-2">
              {ALBUM_KINDS.map((k) => (
                <button key={k.id} type="button" onClick={() => setKind(k.id)}
                  className={cn('flex flex-col items-center gap-1.5 rounded-xl border p-2 text-xs transition',
                    kind === k.id ? 'border-brand/60 bg-brand/10' : 'border-border hover:bg-elevated')}>
                  <k.icon className="h-5 w-5" style={{ color: k.color }} />
                  {tr(k.labelKey)}
                </button>
              ))}
            </div>
          )}
        </Field>
        <Field label={tr('photos.descriptionOptional')}>
          {(id) => <Textarea id={id} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={tr('photos.whatIsThisAlbumAbout')} className="min-h-[80px]" />}
        </Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{tr('photos.cancel')}</Button>
          <Button type="submit" loading={loading}>{tr('photos.createAlbum')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function UploadModal({ onClose, onUpload, progress }: {
  onClose: () => void; onUpload: (f: FileList) => void; progress?: { done: number; total: number } | null;
}) {
  const tr = useTranslations();
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [selected, setSelected] = useState<File[]>([]);
  const busy = !!progress;

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files) setSelected(Array.from(e.target.files));
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault(); setDragging(false);
    if (busy) return;
    if (e.dataTransfer.files) setSelected(Array.from(e.dataTransfer.files));
  }

  return (
    <Modal open onClose={() => { if (!busy) onClose(); }} title={tr('photos.uploadPhotosVideos')}>
      <div className="space-y-4">
        <div onDragOver={(e) => { e.preventDefault(); if (!busy) setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => { if (!busy) fileRef.current?.click(); }}
          onKeyDown={(e) => { if (!busy && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fileRef.current?.click(); } }}
          role="button"
          tabIndex={busy ? -1 : 0}
          aria-label={tr('photos.uploadPhotosOrVideos')}
          aria-disabled={busy}
          className={cn(
            'flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed p-10 text-center transition',
            'focus:outline-none focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/40',
            'aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
                busy ? 'border-border' : 'cursor-pointer',
            dragging ? 'border-brand bg-brand/10' : !busy && 'border-border hover:border-brand/50 hover:bg-brand/5',
          )}>
          <Upload className="h-10 w-10 text-muted" />
          <div>
            <p className="font-semibold">{tr('photos.dropPhotosOrVideosHereOr')}</p>
            <p className="mt-1 text-sm text-muted">{tr('photos.supportsJpegPngHeicWebpMp4')}</p>
          </div>
          <input ref={fileRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={handleChange} />
        </div>

        {selected.length > 0 && (
          <div>
            <p className="mb-2 text-sm text-muted">{tr(selected.length === 1 ? 'photosModule.selectedFile' : 'photosModule.selectedFiles', { count: selected.length })}</p>
            <div className="flex flex-wrap gap-2">
              {selected.slice(0, 8).map((f, i) => (
                <div key={i} className="h-14 w-14 overflow-hidden rounded-xl border border-border bg-elevated">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={URL.createObjectURL(f)} alt={f.name} className="h-full w-full object-cover" />
                </div>
              ))}
              {selected.length > 8 && <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-border bg-elevated text-xs text-muted">+{selected.length - 8}</div>}
            </div>
          </div>
        )}

        {/* Live upload progress — honest per-file bar so multi-file uploads aren't a blind wait. */}
        {busy && progress && (
          <div aria-live="polite">
            <div className="h-1.5 overflow-hidden rounded-full bg-border"
              {...progressBarA11y((progress.done / Math.max(progress.total, 1)) * 100, tr('photosModule.uploadProgress', { done: progress.done, total: progress.total }))}>
              <div className="h-full rounded-full bg-brand transition-[width] duration-300"
                style={{ width: `${Math.round((progress.done / Math.max(progress.total, 1)) * 100)}%` }} />
            </div>
            <p className="mt-1.5 text-center text-xs text-muted">{tr('photosModule.processedProgress', { done: progress.done, total: progress.total })}</p>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose} disabled={busy}>{tr('photos.cancel')}</Button>
          <Button disabled={!selected.length || busy} onClick={() => {
            const dt = new DataTransfer();
            selected.forEach((f) => dt.items.add(f));
            onUpload(dt.files);
          }}>
            {busy && progress
              ? <><Loader2 className="h-4 w-4 animate-spin" /> {tr('photosModule.uploadingFile', { current: Math.min(progress.done + 1, progress.total), total: progress.total })}</>
              : <><Upload className="h-4 w-4" /> {selected.length > 0 ? tr(selected.length === 1 ? 'photosModule.uploadFile' : 'photosModule.uploadFiles', { count: selected.length }) : tr('photos.upload')}</>}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function EditPhotoModal({ photo, onClose, onSave }: { photo: Photo; onClose: () => void; onSave: (caption: string) => void }) {
  const tr = useTranslations();
  const [caption, setCaption] = useState(photo.caption ?? '');
  return (
    <Modal open onClose={onClose} title={tr('photos.editPhoto')}>
      <div className="space-y-4">
        <FamilyMediaImg src={photo.url} alt="" className="max-h-48 w-full rounded-xl object-cover"
          fallback={<div className="h-48 w-full rounded-xl bg-surface/40" />} />
        <Field label={tr('photos.caption')}>
          {(id) => <Input id={id} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder={tr('photos.addACaption')} autoFocus />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr('photos.cancel')}</Button>
          <Button onClick={() => onSave(caption)}>{tr('photos.save')}</Button>
        </div>
      </div>
    </Modal>
  );
}
