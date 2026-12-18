// A picture a member brings for their bot.
//
// The browser crops it square and re-draws it onto a canvas before upload,
// which throws away everything but the pixels (camera make, time and the
// photo's location among them). The server does not take that on trust: it
// only accepts a small WebP, checks the bytes really are one, and refuses
// any file that still carries EXIF or XMP data.
//
// Pictures live in the private 'member-bot-avatars' bucket under
// {family_id}/{member_id}/{random}.webp. Only members of that family can read
// them (storage policy in 20261218174500), and only the server writes.

export const BOT_IMAGE_BUCKET = 'member-bot-avatars';
// Under the 1 MB body limit Next.js puts on server actions, with room for the form.
export const BOT_IMAGE_MAX_BYTES = 512 * 1024;
export const BOT_IMAGE_MAX_SIDE = 1024;
export const BOT_IMAGE_MIN_SIDE = 64;
export const BOT_IMAGE_SIGNED_URL_SECONDS = 60 * 60;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATH = new RegExp(`^(${UUID})/(${UUID})/[0-9a-z-]{8,64}\\.webp$`);

/** Is this a stored picture path that belongs to this family's member? */
export function isBotImagePath(value: unknown, familyId: string, memberId: string): boolean {
  if (typeof value !== 'string') return false;
  const m = PATH.exec(value);
  return !!m && m[1] === familyId.toLowerCase() && m[2] === memberId.toLowerCase();
}

export function botImagePath(familyId: string, memberId: string, token: string): string {
  return `${familyId.toLowerCase()}/${memberId.toLowerCase()}/${token}.webp`;
}

export type ImageRefusal = 'too_big' | 'not_webp' | 'bad_size' | 'has_metadata';
export type ImageCheck = { ok: true; width: number; height: number } | { ok: false; reason: ImageRefusal };

function ascii(b: Uint8Array, at: number, len: number): string {
  let s = '';
  for (let i = 0; i < len; i += 1) s += String.fromCharCode(b[at + i] ?? 0);
  return s;
}
function u32le(b: Uint8Array, at: number): number {
  return ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16) | ((b[at + 3] ?? 0) << 24)) >>> 0;
}
function u24le(b: Uint8Array, at: number): number {
  return (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16);
}

/**
 * Check uploaded bytes: a WebP of at most 512 KB, between 64 and 1024 pixels a
 * side, with no EXIF or XMP chunk. Walks every RIFF chunk, so metadata hidden
 * after the image data is still found.
 */
export function checkBotImage(bytes: Uint8Array): ImageCheck {
  if (bytes.length > BOT_IMAGE_MAX_BYTES) return { ok: false, reason: 'too_big' };
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') {
    return { ok: false, reason: 'not_webp' };
  }
  const riffEnd = Math.min(bytes.length, 8 + u32le(bytes, 4));
  let width = 0;
  let height = 0;
  let at = 12;
  while (at + 8 <= riffEnd) {
    const id = ascii(bytes, at, 4);
    const size = u32le(bytes, at + 4);
    const body = at + 8;
    if (body + size > riffEnd) return { ok: false, reason: 'not_webp' };
    if (id === 'EXIF' || id === 'XMP ') return { ok: false, reason: 'has_metadata' };
    if (id === 'VP8X' && size >= 10) {
      // Flag bits 3 (EXIF) and 2 (XMP) promise metadata chunks.
      if ((bytes[body] ?? 0) & 0x0c) return { ok: false, reason: 'has_metadata' };
      width = u24le(bytes, body + 4) + 1;
      height = u24le(bytes, body + 7) + 1;
    } else if (id === 'VP8 ' && size >= 10 && !width) {
      if (bytes[body + 3] !== 0x9d || bytes[body + 4] !== 0x01 || bytes[body + 5] !== 0x2a) return { ok: false, reason: 'not_webp' };
      width = ((bytes[body + 6] ?? 0) | ((bytes[body + 7] ?? 0) << 8)) & 0x3fff;
      height = ((bytes[body + 8] ?? 0) | ((bytes[body + 9] ?? 0) << 8)) & 0x3fff;
    } else if (id === 'VP8L' && size >= 5 && !width) {
      if (bytes[body] !== 0x2f) return { ok: false, reason: 'not_webp' };
      const bits = u32le(bytes, body + 1);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    }
    at = body + size + (size % 2);
  }
  if (!width || !height) return { ok: false, reason: 'not_webp' };
  if (width > BOT_IMAGE_MAX_SIDE || height > BOT_IMAGE_MAX_SIDE || width < BOT_IMAGE_MIN_SIDE || height < BOT_IMAGE_MIN_SIDE) {
    return { ok: false, reason: 'bad_size' };
  }
  return { ok: true, width, height };
}
