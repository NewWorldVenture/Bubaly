'use client';

// <SnapButton> — one tap opens the rear camera; the photo is shrunk, sent, read
// and taken care of; the family sees one short line with Undo.
//
// Mobile first: a native <input capture="environment"> opens the rear camera
// straight away on iPhone and Android browsers (and in the home-screen app),
// with no camera permission prompt of our own. On a computer the same tap
// opens the file picker. "Choose photos or a PDF" takes several pages at once.

import Link from 'next/link';
import { useCallback, useRef, useState } from 'react';
import { Camera, Check, FileUp, Loader2, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { useOptionalApp } from '@/components/app/app-context';
import { useTranslations } from '@/components/i18n/locale-provider';
import { cn } from '@/lib/utils/cn';
import { SNAP_REQUEST_BUDGET, shrinkForSnap } from '@/lib/snap/shrink';

const MAX_FILES = 6;

type SnapAnswer = {
  id: string;
  kindLabel: string;
  title: string;
  message: string;
  done: string[];
  asked: string[];
  failed: string[];
  undoable: boolean;
};

type State =
  | { phase: 'idle' }
  | { phase: 'working'; pages: number }
  | { phase: 'done'; answer: SnapAnswer; undone?: boolean; undoing?: boolean }
  | { phase: 'error'; message: string };

export type SnapButtonProps = {
  /** hero: a big button for a page; fab: a round floating button; inline: fits in a toolbar or chat composer. */
  variant?: 'hero' | 'fab' | 'inline';
  className?: string;
  onDone?: (answer: SnapAnswer) => void;
};

export function SnapButton({ variant = 'hero', className, onDone }: SnapButtonProps) {
  const app = useOptionalApp();
  const t = useTranslations();
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<State>({ phase: 'idle' });

  const send = useCallback(async (list: FileList | null) => {
    const picked = Array.from(list ?? []).slice(0, MAX_FILES);
    if (camera.current) camera.current.value = '';
    if (picker.current) picker.current.value = '';
    if (picked.length === 0) return;
    setState({ phase: 'working', pages: picked.length });
    try {
      const files = await Promise.all(picked.map((f) => shrinkForSnap(f).catch(() => f)));
      const total = files.reduce((n, f) => n + f.size, 0);
      if (total > SNAP_REQUEST_BUDGET) {
        setState({ phase: 'error', message: t('snap.tooBig') });
        return;
      }
      const body = new FormData();
      body.set('captureId', crypto.randomUUID());
      body.set('expectedFamilyId', app?.familyId ?? '');
      body.set('expectedUserId', app?.userId ?? '');
      for (const f of files) body.append('file', f, f.name);
      const res = await fetch('/api/snap', { method: 'POST', body });
      const json = await res.json().catch(() => null) as { ok?: boolean; data?: SnapAnswer; message?: string; stepUp?: string } | null;
      if (json?.stepUp) { window.location.assign(json.stepUp); return; }
      if (!res.ok || !json?.ok || !json.data) {
        setState({ phase: 'error', message: json?.message ?? t('snap.couldNotTake') });
        return;
      }
      setState({ phase: 'done', answer: json.data });
      onDone?.(json.data);
    } catch {
      setState({ phase: 'error', message: t('snap.noConnection') });
    }
  }, [app?.familyId, app?.userId, onDone, t]);

  const undo = useCallback(async () => {
    if (state.phase !== 'done') return;
    setState({ ...state, undoing: true });
    try {
      const res = await fetch('/api/snap/undo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: state.answer.id }) });
      const json = await res.json().catch(() => null) as { ok?: boolean } | null;
      setState({ ...state, undoing: false, undone: Boolean(res.ok && json?.ok) });
    } catch {
      setState({ ...state, undoing: false });
    }
  }, [state]);

  const busy = state.phase === 'working';
  const inputs = (
    <>
      <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1}
        aria-hidden="true" onChange={(e) => void send(e.currentTarget.files)} />
      <input ref={picker} type="file" accept="image/*,application/pdf" multiple className="sr-only" tabIndex={-1}
        aria-hidden="true" onChange={(e) => void send(e.currentTarget.files)} />
    </>
  );

  const result = state.phase === 'done' || state.phase === 'error' ? (
    <div role="status" aria-live="polite"
      className={cn('rounded-2xl border p-3 text-sm', state.phase === 'error' ? 'border-red-500/30 bg-red-500/5' : 'border-brand/30 bg-brand/5',
        variant === 'fab' && 'fixed inset-x-3 bottom-[calc(9rem+var(--safe-bottom))] z-50 bg-bg shadow-lg sm:left-auto sm:right-6 sm:w-96 lg:bottom-24')}>
      {state.phase === 'error' ? (
        <div className="flex items-start gap-2">
          <X className="mt-0.5 h-4 w-4 shrink-0 text-red-500" aria-hidden="true" />
          <p className="flex-1">{state.message}</p>
          <button type="button" className="min-h-11 px-2 text-xs font-semibold" onClick={() => setState({ phase: 'idle' })}>{t('snap.close')}</button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-start gap-2">
            {state.undone
              ? <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
              : <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-text" aria-hidden="true" />}
            <p className="flex-1">
              <span className="font-semibold">{state.answer.kindLabel}:</span>{' '}
              {state.undone ? t('snap.undone') : state.answer.message}
            </p>
          </div>
          {!state.undone && state.answer.asked.length > 0 ? (
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {t('snap.neverPays')}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {state.answer.undoable && !state.undone ? (
              <button type="button" disabled={state.undoing} onClick={() => void undo()}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border px-3 text-xs font-semibold disabled:opacity-50">
                {state.undoing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
                {t('snap.undo')}
              </button>
            ) : null}
            <Link href="/dashboard/paperwork" className="inline-flex min-h-11 items-center px-2 text-xs font-semibold text-brand-text">{t('snap.seeInPaperwork')}</Link>
            <button type="button" className="ml-auto inline-flex min-h-11 items-center px-2 text-xs text-muted" onClick={() => setState({ phase: 'idle' })}>{t('snap.done')}</button>
          </div>
        </div>
      )}
    </div>
  ) : null;

  const label = busy ? (state.pages > 1 ? t('snap.readingPages', { count: state.pages }) : t('snap.readingPhoto')) : t('snap.button');

  if (variant === 'fab') {
    return (
      <>
        {inputs}
        <button type="button" disabled={busy} onClick={() => camera.current?.click()} aria-label={busy ? label : t('snap.fabLabel')}
          className={cn('fixed bottom-[calc(5rem+var(--safe-bottom))] left-[calc(1rem+var(--safe-left))] z-40 inline-flex h-14 w-14 items-center justify-center rounded-full bg-brand text-white shadow-glow transition active:scale-95 disabled:opacity-80 lg:bottom-6 lg:left-auto lg:right-24', className)}>
          {busy ? <Loader2 className="h-7 w-7 animate-spin" aria-hidden="true" /> : <Camera className="h-7 w-7" aria-hidden="true" />}
        </button>
        {result}
      </>
    );
  }

  if (variant === 'inline') {
    return (
      <span className={cn('inline-flex flex-col gap-2', className)}>
        {inputs}
        <button type="button" disabled={busy} onClick={() => camera.current?.click()} aria-label={busy ? label : t('snap.inlineLabel')}
          className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface text-fg transition active:scale-95 disabled:opacity-60">
          {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Camera className="h-5 w-5" aria-hidden="true" />}
        </button>
        {result}
      </span>
    );
  }

  return (
    <section className={cn('space-y-3', className)}>
      {inputs}
      <button type="button" disabled={busy} onClick={() => camera.current?.click()}
        className="flex min-h-[4.5rem] w-full items-center justify-center gap-3 rounded-2xl bg-brand px-5 text-lg font-semibold text-white shadow-md transition active:scale-[0.99] disabled:opacity-80">
        {busy ? <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" /> : <Camera className="h-6 w-6" aria-hidden="true" />}
        {label}
      </button>
      <div className="flex items-center justify-between gap-2 text-xs text-muted">
        <span>{t('snap.examples')}</span>
        <button type="button" disabled={busy} onClick={() => picker.current?.click()}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 font-semibold text-brand-text disabled:opacity-50">
          <FileUp className="h-4 w-4" aria-hidden="true" />{t('snap.photosOrPdf')}
        </button>
      </div>
      {result}
    </section>
  );
}
