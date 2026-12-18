// The pure parts of the bot studio (components/member-bots/bot-editor.tsx):
// the colors each bot can wear, the "Surprise me" shuffle, name ideas, and
// the arithmetic behind cropping a member's own picture.
//
// Nothing here touches the DOM or the network, so tests/member-bots-studio.test.ts
// can check every rule directly.

import {
  BOT_AVATARS, BOT_COLORS, BOT_SHAPES, BOT_TONES,
  type BotAvatar, type BotColor, type BotShape, type BotTone,
} from './options';
import { cleanBotName } from './policy';
import { BOT_IMAGE_MIN_SIDE } from './image';

// ── Colors ──────────────────────────────────────────────────────────────────

/**
 * Each color as the character wears it: `tint` is the light body, `accent`
 * the arms, antenna and picture frame, and `deep` the stage the bot stands
 * on. White text is written on `deep` (the bot's name, the stage's buttons),
 * so every `deep` reads at 4.5:1 or better under white in both themes: the
 * stage keeps its own colors whatever the app's theme is.
 */
export const BOT_COLOR_PALETTE: Record<BotColor, { tint: string; accent: string; deep: string }> = {
  violet: { tint: '#ece2ff', accent: '#a982f5', deep: '#3b1f6e' },
  teal: { tint: '#d4f5ec', accent: '#3fc7ac', deep: '#0f4a44' },
  amber: { tint: '#fff0cc', accent: '#f4b13f', deep: '#5a3a0a' },
  blue: { tint: '#dfeaff', accent: '#6f9ef5', deep: '#18326b' },
  pink: { tint: '#ffe1ef', accent: '#f17db2', deep: '#5e1a3d' },
  green: { tint: '#e0f5d5', accent: '#6dc95b', deep: '#1f4a1a' },
  coral: { tint: '#ffe3da', accent: '#ff8b6c', deep: '#5f2417' },
  midnight: { tint: '#e0e4f6', accent: '#8089cc', deep: '#151a3a' },
};

/** WCAG relative luminance of a #rrggbb color. */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two #rrggbb colors. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ── Surprise me ─────────────────────────────────────────────────────────────

/** Everything "Surprise me" may change. */
export type StudioLook = {
  displayName: string;
  shape: BotShape;
  color: BotColor;
  avatar: BotAvatar;
  tone: BotTone;
};

/** One of `list`, never `current` when there is any other choice. */
export function pickOther<T>(list: readonly T[], current: T, random: () => number = Math.random): T {
  const others = list.filter((item) => item !== current);
  const pool = others.length > 0 ? others : list;
  const index = Math.min(pool.length - 1, Math.floor(Math.max(0, random()) * pool.length));
  return pool[index] as T;
}

/**
 * The name ideas, from one translated line ("Pip, Sunny, Fern"). Each must
 * pass the same check the server puts on a name, so an idea can always be
 * saved; anything else is dropped, and so is a repeat.
 */
export function parseNameIdeas(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const name = cleanBotName(part);
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** A name idea other than the one already showing, or null when there is none. */
export function pickNameIdea(ideas: readonly string[], current: string, random: () => number = Math.random): string | null {
  const others = ideas.filter((name) => name.trim().toLowerCase() !== current.trim().toLowerCase());
  return others.length > 0 ? pickOther(others, '', random) : null;
}

/**
 * A fresh look for "Surprise me". `look` (face, character, color) and
 * `personal` (name, tone) are what the viewer may change (editRights().avatar
 * and .personal); anything they may not change comes back as it was. Every
 * field that does change lands on a different value, so a press always shows
 * something new.
 */
export function surpriseLook(
  current: StudioLook,
  options: { look: boolean; personal: boolean; nameIdeas: readonly string[]; random?: () => number },
): StudioLook {
  const random = options.random ?? Math.random;
  const next: StudioLook = { ...current };
  if (options.look) {
    next.shape = pickOther(BOT_SHAPES, current.shape, random);
    next.color = pickOther(BOT_COLORS, current.color, random);
    next.avatar = pickOther(BOT_AVATARS, current.avatar, random);
  }
  if (options.personal) {
    next.tone = pickOther(BOT_TONES, current.tone, random);
    next.displayName = pickNameIdea(options.nameIdeas, current.displayName, random) ?? current.displayName;
  }
  return next;
}

// ── Picture ─────────────────────────────────────────────────────────────────

/** The largest photo the browser will open. It is shrunk to a small WebP before upload. */
export const PICTURE_ORIGINAL_MAX_BYTES = 15 * 1024 * 1024;
/** More pixels than this is a panorama or a scan, not a face: refused before it is drawn. */
export const PICTURE_ORIGINAL_MAX_PIXELS = 60_000_000;
/** The side of the square the browser draws and uploads. */
export const PICTURE_OUTPUT_SIDE = 512;
/**
 * The side used when the browser cannot write WebP itself (lib/member-bots/webp-lossless.ts
 * writes it instead, at three bytes a pixel): 384 x 384 x 3 stays under BOT_IMAGE_MAX_BYTES.
 */
export const PICTURE_FALLBACK_SIDE = 384;
/** WebP qualities tried in turn until the picture fits under BOT_IMAGE_MAX_BYTES. */
export const PICTURE_QUALITIES = [0.85, 0.75, 0.62, 0.5, 0.38] as const;
export const CROP_MAX_ZOOM = 4;

export type PictureRefusal = 'notAPicture' | 'tooBig' | 'badSize';

/** First look at a picked file, before it is opened. An empty type is left to the decoder. */
export function checkPickedFile(file: { type: string; size: number }): PictureRefusal | null {
  if (file.type && !file.type.startsWith('image/')) return 'notAPicture';
  if (file.size <= 0) return 'notAPicture';
  if (file.size > PICTURE_ORIGINAL_MAX_BYTES) return 'tooBig';
  return null;
}

/** Second look, once the picture is open and its size is known. */
export function checkPictureSize(width: number, height: number): PictureRefusal | null {
  if (!(width > 0 && height > 0)) return 'notAPicture';
  if (width * height > PICTURE_ORIGINAL_MAX_PIXELS) return 'tooBig';
  if (Math.min(width, height) < BOT_IMAGE_MIN_SIDE) return 'badSize';
  return null;
}

/**
 * Where the square crop sits: `zoom` 1 is the largest square the picture
 * holds, and `cx`, `cy` are its center as a fraction of the picture's width
 * and height (0.5, 0.5 is the middle).
 */
export type Crop = { zoom: number; cx: number; cy: number };
export const CENTERED_CROP: Crop = { zoom: 1, cx: 0.5, cy: 0.5 };

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
const zoomOf = (zoom: number) => clamp(Number.isFinite(zoom) ? zoom : 1, 1, CROP_MAX_ZOOM);

/** The crop as a square in the picture's own pixels, always wholly inside it. */
export function cropSquare(width: number, height: number, crop: Crop): { sx: number; sy: number; size: number } {
  const size = Math.min(width, height) / zoomOf(crop.zoom);
  const half = size / 2;
  const cx = clamp((Number.isFinite(crop.cx) ? crop.cx : 0.5) * width, half, width - half);
  const cy = clamp((Number.isFinite(crop.cy) ? crop.cy : 0.5) * height, half, height - half);
  return { sx: cx - half, sy: cy - half, size };
}

/** The same crop, pulled back inside the picture. */
export function clampCrop(width: number, height: number, crop: Crop): Crop {
  const { sx, sy, size } = cropSquare(width, height, crop);
  return { zoom: zoomOf(crop.zoom), cx: (sx + size / 2) / width, cy: (sy + size / 2) / height };
}

/**
 * Drag the picture by (dx, dy) screen pixels inside a frame `frame` pixels
 * wide. The picture follows the finger, so the crop moves the other way.
 */
export function panCrop(width: number, height: number, crop: Crop, dx: number, dy: number, frame: number): Crop {
  if (!(frame > 0)) return clampCrop(width, height, crop);
  const { size } = cropSquare(width, height, crop);
  const perPixel = size / frame;
  return clampCrop(width, height, { ...crop, cx: crop.cx - (dx * perPixel) / width, cy: crop.cy - (dy * perPixel) / height });
}

/** Zoom to `zoom`, keeping the crop's center where it is as far as the picture allows. */
export function zoomCrop(width: number, height: number, crop: Crop, zoom: number): Crop {
  return clampCrop(width, height, { ...crop, zoom: zoomOf(zoom) });
}
