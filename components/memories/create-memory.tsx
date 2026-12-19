'use client';

// Screens 9–10 of the mockups: "Create Memory" (photos + title + note) and the
// "Memory Created" confirmation. A memory is stored as one or more favorited,
// captioned rows in family_photos (uploaded to the family-media bucket) so it
// shows up on the Memories timeline alongside milestones and trips. Same storage
// pattern as the Photos module.
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Image as ImageIcon, Plus, X, Check, Sparkles, Loader2, ArrowLeft, Camera } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { progressBarA11y } from '@/lib/ui/a11y';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Button } from '@/components/ui/button';
import { Input, Field, Textarea } from '@/components/ui/input';
import { CameraCapture } from '@/components/ui/camera-capture';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useJourney } from '@/lib/analytics/use-journey';
import { partitionBySize, oversizeMessage, familyMediaPath } from '@/lib/storage/family-media';
import { useTranslations } from '@/components/i18n/locale-provider';

type Pick = { file: File; preview: string };

export function CreateMemory() {
  const t = useTranslations();
  const router = useRouter();
  const { familyId, userId } = useApp();
  const { error: toastError, success } = useToast();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const journey = useJourney('add_memory');

  // Telemetry: the "add a memory" journey starts on arrival (Experience
  // Scorecard); completion is recorded on a successful save below.
  useEffect(() => {
    journey.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [picks, setPicks] = useState<Pick[]>([]);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // `pick` is the index into `picks` the row came from, so the confirmation
  // shows a photo that was actually saved.
  const [created, setCreated] = useState<{ id: string; path: string; pick: number }[]>([]);
  // Picks that did not save (upload or row refused), by index: the done screen
  // says how many and offers to try exactly those again.
  const [failed, setFailed] = useState<number[]>([]);
  const [undoing, setUndoing] = useState(false);
  const [done, setDone] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);

  // Revoke object URLs on unmount / when replaced to avoid leaks.
  useEffect(() => () => { picks.forEach((p) => URL.revokeObjectURL(p.preview)); }, [picks]);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const images = Array.from(list).filter((f) => f.type.startsWith('image/'));
    if (!images.length) { toastError(t('createMemory.pleaseChooseImageFiles')); return; }
    // Drop anything over the family-media bucket limit before it can fail mid-upload.
    const { ok, tooBig } = partitionBySize(images);
    const msg = oversizeMessage(tooBig.length);
    if (msg) toastError(msg);
    if (!ok.length) return;
    setPicks((prev) => [...prev, ...ok.map((file) => ({ file, preview: URL.createObjectURL(file) }))]);
  }

  // A photo captured from the live camera (already a JPEG File).
  function addCaptured(file: File) {
    setPicks((prev) => [...prev, { file, preview: URL.createObjectURL(file) }]);
  }

  function removeAt(i: number) {
    setPicks((prev) => {
      URL.revokeObjectURL(prev[i].preview);
      return prev.filter((_, idx) => idx !== i);
    });
  }

  const canSave = title.trim().length > 0 && picks.length > 0 && !saving;

  /**
   * Save every pick, or — `only` — the ones a first attempt could not.
   *
   * A file whose upload or row failed used to get a toast and be skipped, and
   * the confirmation then said "saved (5 photos)" from the number PICKED, with
   * the first pick's thumbnail whether or not it was saved, and the journey was
   * recorded as a success. The count and the picture now come from what was
   * saved, and a partial save says so and offers a retry for the rest.
   */
  async function save(only?: number[]) {
    if (only ? saving : !canSave) return;
    const indexes = only ?? picks.map((_, i) => i);
    setSaving(true);
    setProgress({ done: 0, total: indexes.length });
    const supabase = createClient();
    const trimmedNote = note.trim();
    // Fold the note into the caption: the Memories timeline surfaces any captioned
    // (or favorited) photo, and uses the caption as the memory's title/blurb.
    const caption = trimmedNote ? `${title.trim()} — ${trimmedNote}` : title.trim();
    const takenAt = new Date().toISOString();
    const createdRows: { id: string; path: string; pick: number }[] = [];
    const failedPicks: number[] = [];
    let saved = 0;
    for (let n = 0; n < indexes.length; n++) {
      const i = indexes[n];
      const { file } = picks[i];
      const path = familyMediaPath(familyId, 'photos', file.name);
      const { data: stored, error: upErr } = await supabase.storage
        .from('family-media')
        .upload(path, file, { upsert: false, cacheControl: '31536000' });
      if (upErr) {
        toastError(t('memories.couldNotUploadFile', { name: file.name }));
        failedPicks.push(i);
      } else {
        const { data: { publicUrl } } = supabase.storage.from('family-media').getPublicUrl(stored.path);
        const { data: row, error: insErr } = await supabase.from('family_photos').insert({
          family_id: familyId,
          uploaded_by: userId,
          storage_path: stored.path,
          url: publicUrl,
          caption,
          taken_at: takenAt,
          size_bytes: file.size,
          media_type: 'image',
        }).select('id').single();
        if (insErr || !row) {
          toastError(describeDbError(insErr ?? { message: t('createMemory.couldNotSaveMemory') }));
          const { error: cleanupError } = await supabase.storage.from('family-media').remove([stored.path]);
          if (cleanupError) toastError(t('createMemory.theUploadedPhotoCouldNot'));
          failedPicks.push(i);
        } else {
          // Mark it a favorite so it also shows in the Photos "Favorites" tab.
          // A refused update is no error and zero rows, the same outcome as a
          // failed one, and it said nothing. Audit C1-S9-83.
          const { data: favorited, error: favoriteError } = await supabase.from('family_photos').update({ is_favorite: true }).eq('id', row.id).select('id');
          if (favoriteError || wroteNoRows(favorited)) toastError(t('createMemory.theMemoryWasSavedBut'));
          createdRows.push({ id: row.id, path: stored.path, pick: i });
          saved++;
        }
      }
      // Advance the visible progress after each file (success or skip).
      setProgress({ done: n + 1, total: indexes.length });
    }
    setSaving(false);
    setProgress(null);
    if (saved === 0) return; // errors already surfaced; nothing new was saved
    setCreated((prev) => (only ? [...prev, ...createdRows] : createdRows));
    setFailed(failedPicks);
    // A success only when every photo is in: a partial save is not one.
    if (failedPicks.length === 0) journey.complete();
    setDone(true);
  }

  const saveAll = () => save();
  const retryMissing = () => save(failed);

  // Reverse the just-created memory: delete its photo rows + storage objects,
  // then return to the form (picks/title/note are still in state) so nothing is lost.
  async function undo() {
    if (undoing) return;
    // It deletes what was just saved — rows and files — so it asks first.
    if (!(await confirm({ title: t('confirm.deleteNamed', { name: title.trim() }), body: t('confirm.cannotBeUndone'), confirmLabel: t('a11y.delete') }))) return;
    setUndoing(true);
    const supabase = createClient();
    const ids = created.map((c) => c.id);
    // Delete the DB rows first — they're the source of truth for what shows on the
    // Memories/Photos timeline. If this fails (RLS/network), the memory is still
    // live, so DON'T claim it was undone; surface the error and keep the "Created"
    // screen so the user can retry (created state is preserved).
    //
    // Under RLS a refused row is not an error: it is simply not among the rows
    // deleted. This used to treat "no error" as "every row is gone", then remove
    // EVERY file, orphaning the rows that survived (a timeline entry pointing at
    // a deleted image) and saying "undone". Only the files whose rows are
    // confirmed gone are removed now; any survivors stay on this screen to retry.
    // Audit C1-S9-83.
    let gone = new Set<string>();
    if (ids.length) {
      const { data: deleted, error: delErr } = await supabase.from('family_photos').delete().in('id', ids).select('id');
      if (delErr) {
        toastError(describeDbError(delErr));
        setUndoing(false);
        return;
      }
      gone = new Set((deleted ?? []).map((r) => r.id));
    }
    const paths = created.filter((c) => gone.has(c.id)).map((c) => c.path);
    const survivors = created.filter((c) => !gone.has(c.id));
    if (survivors.length) {
      // Best-effort removal of the files that ARE orphaned, then stop: part of
      // the memory is still live, so it is not "undone".
      if (paths.length) {
        const { error: rmErr } = await supabase.storage.from('family-media').remove(paths);
        if (rmErr) console.error('[memories] undo left files behind', { count: paths.length, error: rmErr });
      }
      setCreated(survivors);
      toastError(t('errors.thatChangeWasNotSaved'));
      setUndoing(false);
      return;
    }
    // Rows are gone; best-effort remove the now-orphaned storage objects.
    if (paths.length) {
      const { error: rmErr } = await supabase.storage.from('family-media').remove(paths);
      if (rmErr) toastError(t('createMemory.theMemoryWasUndoneBut'));
    }
    setCreated([]);
    setFailed([]);
    setUndoing(false);
    setDone(false);
    success(t('createMemory.memoryUndoneNothingWasSaved'));
  }

  // ── Memory Created (screen 10) ───────────────────────────────
  if (done) {
    const shown = created[0] ? picks[created[0].pick] : undefined;
    return (
      <div className="mx-auto w-full max-w-md px-4 py-10 text-center">
        <div className="relative mx-auto h-24 w-24">
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shown.preview} alt="" className="h-24 w-24 rounded-2xl object-cover" />
          ) : (
            <div className="grid h-24 w-24 place-items-center rounded-2xl bg-brand/15 text-brand-text"><ImageIcon className="h-10 w-10" /></div>
          )}
          <span className="absolute -bottom-1 -right-1 grid h-8 w-8 place-items-center rounded-full bg-emerald-500 text-white ring-4 ring-bg">
            <Check className="h-4 w-4" />
          </span>
        </div>
        <h1 className="mt-5 text-2xl font-bold">{t('createMemory.memoryCreated')}</h1>
        <p className="mx-auto mt-2 max-w-xs text-sm text-muted">
          “{title.trim()}{t('createMemory.isSavedToYourFamilyMemories')}{created.length > 1 ? ` (${created.length} photos)` : ''}.
        </p>
        {failed.length > 0 && (
          <div role="alert" className="mx-auto mt-4 max-w-xs rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
            <p>{t('createMemory.someOfThePhotosWereNotSaved', { saved: created.length, total: created.length + failed.length, failed: failed.length })}</p>
            <Button variant="outline" className="mt-2 w-full" disabled={saving} onClick={retryMissing}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {t('createMemory.tryTheMissingPhotosAgain')}
            </Button>
          </div>
        )}
        <div className="mt-8 space-y-3">
          <Button className="w-full" onClick={() => { router.push('/dashboard/memories'); router.refresh(); }}>
            {t('createMemory.viewMemories')}
          </Button>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => { setPicks([]); setTitle(''); setNote(''); setCreated([]); setFailed([]); setDone(false); }}
          >
            <Plus className="h-4 w-4" /> {t('createMemory.createAnother')}
          </Button>
          {created.length > 0 && (
            <button
              onClick={undo}
              disabled={undoing}
              className="mx-auto flex items-center gap-1.5 text-sm font-medium text-muted underline underline-offset-2 hover:text-danger disabled:opacity-50"
            >
              {undoing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {undoing ? 'Undoing…' : 'Undo — remove this memory'}
            </button>
          )}
        </div>
      </div>
    );
  }

  // ── Create Memory (screen 9) ─────────────────────────────────
  return (
    <div className="mx-auto w-full max-w-lg px-4 py-6 sm:py-8">
      <div className="mb-6 flex items-center gap-3">
        <Link href="/dashboard/memories" className="grid h-9 w-9 place-items-center rounded-lg text-muted transition hover:bg-elevated hover:text-fg coarse:min-h-11 coarse:min-w-11" aria-label={t('createMemory.backToMemories')}>
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('createMemory.createMemory')}</h1>
          <p className="text-sm text-muted">{t('createMemory.addPhotosATitleAndA')}</p>
        </div>
      </div>

      {/* Photo picker */}
      <div className="grid grid-cols-3 gap-3">
        {picks.map((p, i) => (
          <div key={i} className="group relative aspect-square overflow-hidden rounded-2xl border border-border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.preview} alt="" className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => removeAt(i)}
              className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full bg-black/60 text-white transition hover:bg-black/80 coarse:min-h-11 coarse:min-w-11"
              aria-label={t('createMemory.removePhoto')}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setCameraOpen(true)}
          className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-border text-muted transition hover:border-brand/50 hover:bg-brand/5 hover:text-brand-text"
        >
          <Camera className="h-7 w-7" />
          <span className="text-xs font-medium">{t('createMemory.takePhoto')}</span>
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-border text-muted transition hover:border-brand/50 hover:bg-brand/5 hover:text-brand-text"
        >
          <Plus className="h-7 w-7" />
          <span className="text-xs font-medium">{t('createMemory.upload')}</span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" multiple className="hidden"
          onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      </div>

      {cameraOpen && (
        <CameraCapture onCapture={addCaptured} onClose={() => setCameraOpen(false)} />
      )}

      {/* Details */}
      <div className="mt-6 space-y-4">
        <Field label={t('createMemory.title')} required>
          {(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('createMemory.beachDayFirstStepsGrandma')} maxLength={120} />}
        </Field>
        <Field label={t('createMemory.noteOptional')}>
          {(id) => <Textarea id={id} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('createMemory.whatMadeThisMomentSpecial')} className="min-h-[96px]" maxLength={1000} />}
        </Field>
      </div>

      <Button className="mt-7 w-full" disabled={!canSave} onClick={saveAll}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
        {saving
          ? progress && progress.total > 1
            ? t('createMemory.uploadingNOfTotal', { n: Math.min(progress.done + 1, progress.total), total: progress.total })
            : t('createMemory.saving')
          : picks.length > 1 ? t('createMemory.saveMemoryPhotos', { n: picks.length }) : t('createMemory.saveMemory')}
      </Button>

      {/* Upload progress — honest per-file bar so multi-photo saves aren't a blind wait. */}
      {saving && progress && (
        <div className="mt-3" aria-live="polite">
          <div
            className="h-1.5 overflow-hidden rounded-full bg-border"
            {...progressBarA11y((progress.done / Math.max(progress.total, 1)) * 100, `Uploading: ${progress.done} of ${progress.total}`)}
          >
            <div
              className="h-full rounded-full bg-brand transition-[width] duration-300"
              style={{ width: `${Math.round((progress.done / Math.max(progress.total, 1)) * 100)}%` }}
            />
          </div>
          <p className="mt-1.5 text-center text-xs text-muted">
            {progress.done} of {progress.total} uploaded
          </p>
        </div>
      )}

      {picks.length === 0 && (
        <p className="mt-2 text-center text-xs text-muted">{t('createMemory.addAtLeastOnePhotoTo')}</p>
      )}
    </div>
  );
}
