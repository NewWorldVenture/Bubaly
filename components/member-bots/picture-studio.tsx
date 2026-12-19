'use client';

// "Use my own picture" for a member's bot.
//
// Everything happens in the browser until the last step: the photo is opened,
// the member lines up a square (drag, pinch, the zoom slider or the arrow
// keys), and the square is drawn onto a fresh 512 x 512 canvas. Drawing it
// again keeps only the pixels, so the photo's location, time and camera data
// never leave the device. The canvas is written as a small WebP
// (canvas.toBlob, at falling quality until it fits under BOT_IMAGE_MAX_BYTES);
// a browser that cannot write WebP gets lib/member-bots/webp-lossless.ts
// instead. The result is checked with the server's own checkBotImage before it
// is sent, and the server checks it again (uploadMemberBotImageAction).

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Crosshair, ImagePlus, ShieldCheck, Trash2 } from 'lucide-react';
import { uploadMemberBotImageAction, type MemberBotView } from '@/app/(app)/family/bot-actions';
import { BOT_IMAGE_MAX_BYTES, checkBotImage } from '@/lib/member-bots/image';
import {
  CENTERED_CROP, CROP_MAX_ZOOM, PICTURE_FALLBACK_SIDE, PICTURE_OUTPUT_SIDE, PICTURE_QUALITIES,
  checkPickedFile, checkPictureSize, cropSquare, panCrop, zoomCrop, type Crop, type PictureRefusal,
} from '@/lib/member-bots/studio';
import { encodeLosslessWebp } from '@/lib/member-bots/webp-lossless';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';

type Opened = { image: CanvasImageSource; width: number; height: number; close: () => void };

const REFUSAL_KEYS: Record<PictureRefusal, string> = {
  notAPicture: 'memberBots.image.notAPicture',
  tooBig: 'memberBots.studio.photo.tooBigOriginal',
  badSize: 'memberBots.image.badSize',
};

/** Open a picked file as something a canvas can draw, the right way up. */
async function openPicture(file: File): Promise<Opened> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Some browsers open more kinds of picture through an <img>; try that.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** canvas.toBlob as a promise: a Blob, or null when the canvas cannot write one. */
function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Draw the crop onto a new square canvas, over the bot's color in case the picture has see-through parts. */
function drawSquare(picture: Opened, crop: Crop, side: number, background: string) {
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('canvas unavailable');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, side, side);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const { sx, sy, size } = cropSquare(picture.width, picture.height, crop);
  ctx.drawImage(picture.image, sx, sy, size, size, 0, 0, side, side);
  return { canvas, ctx };
}

/** The picture as a WebP the server will take, or an error. */
async function makeWebp(picture: Opened, crop: Crop, background: string): Promise<Blob> {
  const { canvas } = drawSquare(picture, crop, PICTURE_OUTPUT_SIDE, background);
  for (const quality of PICTURE_QUALITIES) {
    const blob = await toBlob(canvas, 'image/webp', quality);
    // No blob, or a PNG in its place: this browser cannot write WebP.
    if (!blob || blob.type !== 'image/webp') break;
    if (blob.size > BOT_IMAGE_MAX_BYTES) continue;
    if (checkBotImage(new Uint8Array(await blob.arrayBuffer())).ok) return blob;
    break;
  }
  const side = PICTURE_FALLBACK_SIDE;
  const { ctx } = drawSquare(picture, crop, side, background);
  const bytes = encodeLosslessWebp(ctx.getImageData(0, 0, side, side).data, side, side);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'image/webp' });
}

export function PictureStudio({ view, background, disabled, removing, onUploaded, onRemove }: {
  view: MemberBotView;
  /** The bot color's light shade, drawn under the picture. */
  background: string;
  /** Another save is running. */
  disabled: boolean;
  removing: boolean;
  onUploaded: (view: MemberBotView) => void;
  onRemove: () => Promise<boolean>;
}) {
  const t = useTranslations();
  const { success, error: toastError } = useToast();
  const ids = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pictureRef = useRef<Opened | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const [phase, setPhase] = useState<'idle' | 'opening' | 'cropping' | 'saving'>('idle');
  const [picture, setPicture] = useState<Opened | null>(null);
  const [crop, setCrop] = useState<Crop>(CENTERED_CROP);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const hasPicture = !!view.bot.imagePath;

  const forget = useCallback(() => {
    pictureRef.current?.close();
    pictureRef.current = null;
    setPicture(null);
    pointers.current.clear();
  }, []);
  // Let go of the opened photo when the screen goes away.
  useEffect(() => () => { pictureRef.current?.close(); pictureRef.current = null; }, []);

  // Redraw the crop preview whenever the crop moves.
  useEffect(() => {
    const canvas = canvasRef.current;
    const frame = frameRef.current;
    if (!canvas || !frame || !picture) return;
    const raf = requestAnimationFrame(() => {
      const side = Math.max(1, Math.round(frame.clientWidth * Math.min(2, window.devicePixelRatio || 1)));
      if (canvas.width !== side) { canvas.width = side; canvas.height = side; }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, side, side);
      const { sx, sy, size } = cropSquare(picture.width, picture.height, crop);
      ctx.drawImage(picture.image, sx, sy, size, size, 0, 0, side, side);
    });
    return () => cancelAnimationFrame(raf);
  }, [picture, crop, background]);

  async function pick(file: File | undefined) {
    setProblem(null);
    if (!file) return;
    const refusal = checkPickedFile(file);
    if (refusal) { setProblem(t(REFUSAL_KEYS[refusal])); return; }
    setPhase('opening');
    const opened = await openPicture(file).catch(() => null);
    if (!opened) { setProblem(t('memberBots.image.notAPicture')); setPhase('idle'); return; }
    const sizeRefusal = checkPictureSize(opened.width, opened.height);
    if (sizeRefusal) { opened.close(); setProblem(t(REFUSAL_KEYS[sizeRefusal])); setPhase('idle'); return; }
    pictureRef.current?.close();
    pictureRef.current = opened;
    setPicture(opened);
    setCrop(CENTERED_CROP);
    setPhase('cropping');
  }

  function cancel() {
    forget();
    setProblem(null);
    setPhase('idle');
  }

  async function save() {
    const current = pictureRef.current;
    if (!current || phase !== 'cropping') return;
    setPhase('saving');
    setProblem(null);
    const blob = await makeWebp(current, crop, background).catch(() => null);
    if (!blob) { setProblem(t('memberBots.studio.photo.couldNotPrepare')); setPhase('cropping'); return; }
    const form = new FormData();
    form.set('memberId', view.member.id);
    form.set('expectedUpdatedAt', view.bot.updatedAt ?? '');
    form.set('file', blob, 'bot.webp');
    const res = await uploadMemberBotImageAction(form).catch(() => null);
    if (!res) { setProblem(t('memberBots.image.couldNotSave')); setPhase('cropping'); return; }
    if (!res.ok) {
      setProblem(res.error);
      setPhase('cropping');
      if (res.reason === 'changed') toastError(res.error, { label: t('memberBots.reload'), onClick: () => window.location.reload() });
      return;
    }
    forget();
    setPhase('idle');
    success(t('memberBots.studio.photo.saved'));
    onUploaded(res.view);
  }

  async function remove() {
    const ok = await onRemove();
    if (ok) setConfirmRemove(false);
  }

  // ── Moving the picture ────────────────────────────────────────────────────

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (phase !== 'cropping') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const map = pointers.current;
    const last = map.get(e.pointerId);
    if (!last || !picture) return;
    const frame = e.currentTarget.clientWidth;
    if (map.size === 1) {
      setCrop((c) => panCrop(picture.width, picture.height, c, e.clientX - last.x, e.clientY - last.y, frame));
    } else if (map.size === 2) {
      // Pinch: the change in the distance between two fingers is the zoom.
      const other = [...map.entries()].find(([id]) => id !== e.pointerId)?.[1];
      if (other) {
        const before = Math.hypot(last.x - other.x, last.y - other.y);
        const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        if (before > 0) setCrop((c) => zoomCrop(picture.width, picture.height, c, c.zoom * (after / before)));
      }
    }
    map.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId);
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!picture || phase !== 'cropping') return;
    const step = (frameRef.current?.clientWidth ?? 240) * 0.05;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      setCrop((c) => panCrop(picture.width, picture.height, c, move[0], move[1], frameRef.current?.clientWidth ?? 240));
    } else if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
      e.preventDefault();
      const factor = e.key === '-' || e.key === '_' ? 1 / 1.1 : 1.1;
      setCrop((c) => zoomCrop(picture.width, picture.height, c, c.zoom * factor));
    }
  }

  const cropping = phase === 'cropping' || phase === 'saving';
  const busy = disabled || removing || phase === 'opening' || phase === 'saving';

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface/40 p-4" aria-labelledby={`${ids}title`}>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-text" aria-hidden>
          <ImagePlus className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h3 id={`${ids}title`} className="text-sm font-semibold">{t('memberBots.studio.photo.title')}</h3>
          <p className="mt-0.5 text-xs text-muted">{t('memberBots.studio.photo.hint')}</p>
        </div>
      </div>

      <input ref={inputRef} type="file" accept="image/*" className="hidden" tabIndex={-1} aria-hidden
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; void pick(file); }} />

      {cropping && picture ? (
        <div className="space-y-3">
          <p className="text-sm font-medium">{t('memberBots.studio.photo.cropTitle')}</p>
          <div ref={frameRef} tabIndex={0} role="group"
            aria-label={t('memberBots.studio.photo.frameLabel')} aria-describedby={`${ids}crophint`}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
            onKeyDown={onKeyDown}
            className="relative mx-auto aspect-square w-full max-w-[18rem] cursor-grab touch-none overflow-hidden rounded-[28%] border-2 border-brand bg-elevated focus-ring active:cursor-grabbing">
            <canvas ref={canvasRef} className="block h-full w-full" aria-hidden />
            <Crosshair className="pointer-events-none absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 text-white drop-shadow" aria-hidden />
          </div>
          <p id={`${ids}crophint`} className="text-center text-xs text-muted">{t('memberBots.studio.photo.cropHint')}</p>
          <div className="mx-auto flex max-w-[18rem] items-center gap-3">
            <label htmlFor={`${ids}zoom`} className="shrink-0 text-sm font-medium">{t('memberBots.studio.photo.zoom')}</label>
            <input id={`${ids}zoom`} type="range" min={1} max={CROP_MAX_ZOOM} step={0.01} value={crop.zoom}
              disabled={phase === 'saving'}
              onChange={(e) => { const z = Number(e.target.value); setCrop((c) => zoomCrop(picture.width, picture.height, c, z)); }}
              className="h-2 w-full min-w-0 cursor-pointer accent-brand focus-ring" />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={phase === 'saving'} onClick={() => setCrop(CENTERED_CROP)}>
              {t('memberBots.studio.photo.recenter')}
            </Button>
            <Button type="button" variant="secondary" size="sm" disabled={phase === 'saving'} onClick={cancel}>
              {t('memberBots.studio.photo.cancel')}
            </Button>
            <Button type="button" size="sm" loading={phase === 'saving'} disabled={busy} onClick={() => void save()}>
              {phase === 'saving' ? t('memberBots.studio.photo.saving') : t('memberBots.studio.photo.use')}
            </Button>
          </div>
        </div>
      ) : confirmRemove ? (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={`${ids}confirm`}>
          <p id={`${ids}confirm`} className="w-full text-sm font-medium">{t('memberBots.studio.photo.removeConfirm')}</p>
          <Button type="button" variant="danger" size="sm" loading={removing} disabled={busy} onClick={() => void remove()}>
            <Trash2 className="h-4 w-4" aria-hidden /> {t('memberBots.studio.photo.removeYes')}
          </Button>
          <Button type="button" variant="secondary" size="sm" disabled={removing} onClick={() => setConfirmRemove(false)}>
            {t('memberBots.studio.photo.keep')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" loading={phase === 'opening'} disabled={busy}
            onClick={() => inputRef.current?.click()}>
            {phase !== 'opening' && <ImagePlus className="h-4 w-4" aria-hidden />}
            {phase === 'opening' ? t('memberBots.studio.photo.opening') : hasPicture ? t('memberBots.studio.photo.change') : t('memberBots.studio.photo.choose')}
          </Button>
          {hasPicture && (
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmRemove(true)}>
              <Trash2 className="h-4 w-4" aria-hidden /> {t('memberBots.studio.photo.remove')}
            </Button>
          )}
        </div>
      )}

      <p className="flex items-start gap-1.5 text-xs text-muted">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden /> {t('memberBots.studio.photo.privacy')}
      </p>
      {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
      <span className="sr-only" role="status" aria-live="polite">
        {phase === 'saving' ? t('memberBots.studio.photo.saving') : phase === 'opening' ? t('memberBots.studio.photo.opening') : ''}
      </span>
    </section>
  );
}
