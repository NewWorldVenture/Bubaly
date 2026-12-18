/**
 * The bot studio's pure rules (lib/member-bots/studio.ts) and its fallback
 * WebP writer (lib/member-bots/webp-lossless.ts): the colors a bot can wear,
 * "Surprise me", name ideas, the checks on a picked photo, the crop arithmetic,
 * and that a picture written without the browser's own WebP support is one the
 * server's own check (checkBotImage) accepts.
 */
import { describe, expect, it } from 'vitest';
import { BOT_AVATARS, BOT_COLORS, BOT_SHAPES, BOT_TONES } from '@/lib/member-bots/options';
import { BOT_IMAGE_MAX_BYTES, checkBotImage } from '@/lib/member-bots/image';
import {
  BOT_COLOR_PALETTE, CENTERED_CROP, CROP_MAX_ZOOM, PICTURE_FALLBACK_SIDE, PICTURE_ORIGINAL_MAX_BYTES,
  checkPickedFile, checkPictureSize, clampCrop, contrastRatio, cropSquare, panCrop, parseNameIdeas,
  pickNameIdea, pickOther, surpriseLook, zoomCrop, type StudioLook,
} from '@/lib/member-bots/studio';
import { encodeLosslessWebp, losslessWebpSize } from '@/lib/member-bots/webp-lossless';

/** A repeatable stand-in for Math.random. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const look: StudioLook = { displayName: 'Pip', shape: 'bot', color: 'violet', avatar: '🤖', tone: 'warm' };
const ideas = ['Pip', 'Sunny', 'Fern', 'Pixel'];

describe('bot colors', () => {
  it('has a palette for every color the server accepts', () => {
    expect(Object.keys(BOT_COLOR_PALETTE).sort()).toEqual([...BOT_COLORS].sort());
  });

  it('writes white on every stage at 4.5:1 or better', () => {
    for (const color of BOT_COLORS) {
      expect(contrastRatio('#ffffff', BOT_COLOR_PALETTE[color].deep), color).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the body and the stage apart, so the character stands out', () => {
    for (const color of BOT_COLORS) {
      const { tint, deep } = BOT_COLOR_PALETTE[color];
      expect(contrastRatio(tint, deep), color).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('measures a known ratio', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
  });
});

describe('Surprise me', () => {
  it('pickOther never repeats the current choice when there is another', () => {
    const random = seeded(7);
    for (let i = 0; i < 200; i += 1) expect(pickOther(BOT_SHAPES, 'orbit', random)).not.toBe('orbit');
    expect(pickOther(['only'], 'only', random)).toBe('only');
  });

  it('pickOther stays in range for any random value', () => {
    for (const r of [0, 0.5, 0.999999, 1, -1]) expect(BOT_COLORS).toContain(pickOther(BOT_COLORS, 'teal', () => r));
  });

  it('changes every field the viewer may change, each to a new allowed value', () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const next = surpriseLook(look, { look: true, personal: true, nameIdeas: ideas, random: seeded(seed) });
      expect(next.shape).not.toBe(look.shape);
      expect(next.color).not.toBe(look.color);
      expect(next.avatar).not.toBe(look.avatar);
      expect(next.tone).not.toBe(look.tone);
      expect(next.displayName).not.toBe(look.displayName);
      expect(BOT_SHAPES).toContain(next.shape);
      expect(BOT_COLORS).toContain(next.color);
      expect(BOT_AVATARS).toContain(next.avatar);
      expect(BOT_TONES).toContain(next.tone);
      expect(ideas).toContain(next.displayName);
    }
  });

  it('leaves the name and tone alone for a locked child, who may only change the look', () => {
    const next = surpriseLook(look, { look: true, personal: false, nameIdeas: ideas, random: seeded(3) });
    expect(next.displayName).toBe(look.displayName);
    expect(next.tone).toBe(look.tone);
    expect(next.shape).not.toBe(look.shape);
  });

  it('leaves the look alone when the viewer may not change it', () => {
    const next = surpriseLook(look, { look: false, personal: true, nameIdeas: ideas, random: seeded(3) });
    expect([next.shape, next.color, next.avatar]).toEqual([look.shape, look.color, look.avatar]);
    expect(next.tone).not.toBe(look.tone);
  });

  it('keeps the name when there is no other idea', () => {
    const next = surpriseLook(look, { look: false, personal: true, nameIdeas: ['pip'], random: seeded(3) });
    expect(next.displayName).toBe('Pip');
  });
});

describe('name ideas', () => {
  it('reads a translated list, keeping only names the server would save', () => {
    expect(parseNameIdeas(' Pip, Sunny ,, Fern,Pip, <b>, ' + 'x'.repeat(41) + ', Señor Bot')).toEqual(['Pip', 'Sunny', 'Fern', 'Señor Bot']);
  });

  it('suggests a name other than the one showing, whatever its case', () => {
    const random = seeded(11);
    for (let i = 0; i < 50; i += 1) expect(pickNameIdea(ideas, '  pIP ', random)).not.toBe('Pip');
    expect(pickNameIdea(['Pip'], 'pip')).toBeNull();
    expect(pickNameIdea([], 'Pip')).toBeNull();
  });
});

describe('a picked photo', () => {
  it('turns away what is not a picture, and originals over 15 MB', () => {
    expect(checkPickedFile({ type: 'application/pdf', size: 1000 })).toBe('notAPicture');
    expect(checkPickedFile({ type: 'image/jpeg', size: 0 })).toBe('notAPicture');
    expect(checkPickedFile({ type: 'image/jpeg', size: PICTURE_ORIGINAL_MAX_BYTES + 1 })).toBe('tooBig');
    expect(checkPickedFile({ type: 'image/heic', size: 3_000_000 })).toBeNull();
    // Some phones give no type at all; the browser's decoder decides.
    expect(checkPickedFile({ type: '', size: 3_000_000 })).toBeNull();
  });

  it('turns away a picture too small to crop, or too many pixels to draw', () => {
    expect(checkPictureSize(40, 400)).toBe('badSize');
    expect(checkPictureSize(10_000, 10_000)).toBe('tooBig');
    expect(checkPictureSize(0, 100)).toBe('notAPicture');
    expect(checkPictureSize(4032, 3024)).toBeNull();
  });
});

describe('the square crop', () => {
  it('starts as the largest centered square', () => {
    expect(cropSquare(400, 200, CENTERED_CROP)).toEqual({ sx: 100, sy: 0, size: 200 });
    expect(cropSquare(200, 400, CENTERED_CROP)).toEqual({ sx: 0, sy: 100, size: 200 });
  });

  it('never leaves the picture, whatever it is asked', () => {
    for (const crop of [
      { zoom: 1, cx: -5, cy: 9 }, { zoom: 99, cx: 1, cy: 0 }, { zoom: 0, cx: 0.5, cy: 0.5 },
      { zoom: Number.NaN, cx: Number.NaN, cy: Number.POSITIVE_INFINITY },
    ]) {
      const { sx, sy, size } = cropSquare(640, 480, crop);
      expect(sx).toBeGreaterThanOrEqual(0);
      expect(sy).toBeGreaterThanOrEqual(0);
      expect(sx + size).toBeLessThanOrEqual(640 + 1e-9);
      expect(sy + size).toBeLessThanOrEqual(480 + 1e-9);
      expect(size).toBeGreaterThanOrEqual(480 / CROP_MAX_ZOOM - 1e-9);
      expect(size).toBeLessThanOrEqual(480 + 1e-9);
    }
  });

  it('moves the picture with the finger: a drag to the right shows more of the left', () => {
    const zoomed = zoomCrop(400, 200, CENTERED_CROP, 2); // a 100 px square
    const before = cropSquare(400, 200, zoomed);
    // Dragging 50 screen px in a 100 px frame moves 50 picture px at this zoom.
    const after = cropSquare(400, 200, panCrop(400, 200, zoomed, 50, 0, 100));
    expect(after.sx).toBeCloseTo(before.sx - 50, 6);
    expect(after.sy).toBeCloseTo(before.sy, 6);
  });

  it('stops at the edge', () => {
    const moved = panCrop(400, 200, CENTERED_CROP, 10_000, 10_000, 100);
    expect(cropSquare(400, 200, moved)).toEqual({ sx: 0, sy: 0, size: 200 });
  });

  it('zooms around where the crop is, and keeps the zoom in range', () => {
    const off = clampCrop(1000, 1000, { zoom: 2, cx: 0.3, cy: 0.6 });
    const closer = zoomCrop(1000, 1000, off, 3);
    expect(closer.cx).toBeCloseTo(0.3, 6);
    expect(closer.cy).toBeCloseTo(0.6, 6);
    expect(zoomCrop(1000, 1000, off, 50).zoom).toBe(CROP_MAX_ZOOM);
    expect(zoomCrop(1000, 1000, off, 0.1).zoom).toBe(1);
  });
});

describe('the fallback WebP writer', () => {
  const picture = (side: number, seed = 0) => {
    const px = new Uint8ClampedArray(side * side * 4);
    for (let i = 0; i < side * side; i += 1) {
      px[i * 4] = (i * 7 + seed) & 255;
      px[i * 4 + 1] = (i * 13) & 255;
      px[i * 4 + 2] = (i >> 3) & 255;
      px[i * 4 + 3] = 255;
    }
    return px;
  };

  it("writes a WebP the server's own check accepts, at the size it promised", () => {
    const side = PICTURE_FALLBACK_SIDE;
    const bytes = encodeLosslessWebp(picture(side), side, side);
    expect(bytes.length).toBe(losslessWebpSize(side, side));
    expect(bytes.length).toBeLessThanOrEqual(BOT_IMAGE_MAX_BYTES);
    expect(checkBotImage(bytes)).toEqual({ ok: true, width: side, height: side });
  });

  it('writes the pixels it is given (two pictures one pixel apart differ)', () => {
    const a = encodeLosslessWebp(picture(64), 64, 64);
    const b = encodeLosslessWebp(picture(64, 1), 64, 64);
    expect(a.length).toBe(b.length);
    expect(a.some((byte, i) => byte !== b[i])).toBe(true);
  });

  it('refuses a size it cannot write', () => {
    expect(() => encodeLosslessWebp(new Uint8ClampedArray(0), 0, 0)).toThrow(RangeError);
    expect(() => encodeLosslessWebp(new Uint8ClampedArray(4), 2, 2)).toThrow(RangeError);
  });
});
