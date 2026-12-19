/**
 * A member's own picture for their bot (lib/member-bots/image.ts). The
 * browser re-draws it as a small WebP, which drops where and when the photo
 * was taken; the server checks the bytes again and refuses anything that is
 * not a small WebP or still carries EXIF or XMP data.
 */
import { describe, expect, it } from 'vitest';
import { BOT_IMAGE_MAX_BYTES, botImagePath, checkBotImage, isBotImagePath } from '@/lib/member-bots/image';

const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const le24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const chunk = (id: string, body: number[]) => [...Buffer.from(id), ...le32(body.length), ...body, ...(body.length % 2 ? [0] : [])];
const riff = (...chunks: number[][]) => {
  const inner = [...Buffer.from('WEBP'), ...chunks.flat()];
  return new Uint8Array([...Buffer.from('RIFF'), ...le32(inner.length), ...inner]);
};
// A lossless frame header: signature 0x2f, then 14-bit width-1 and height-1.
const vp8l = (w: number, h: number) => chunk('VP8L', [0x2f, ...le32(((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14)), 0, 0, 0]);
// A lossy frame header: 3 bytes frame tag, start code 9d 01 2a, then 14-bit width and height.
const vp8 = (w: number, h: number) => chunk('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, w & 255, w >> 8, h & 255, h >> 8]);
const vp8x = (flags: number, w: number, h: number) => chunk('VP8X', [flags, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

describe('the server checks every uploaded picture', () => {
  it('accepts a plain square WebP, lossless or lossy', () => {
    expect(checkBotImage(riff(vp8l(512, 512)))).toEqual({ ok: true, width: 512, height: 512 });
    expect(checkBotImage(riff(vp8(384, 384)))).toEqual({ ok: true, width: 384, height: 384 });
    expect(checkBotImage(riff(vp8x(0, 512, 512), vp8l(512, 512)))).toEqual({ ok: true, width: 512, height: 512 });
  });

  it('refuses a picture that still carries location or other camera data', () => {
    expect(checkBotImage(riff(vp8x(0x08, 512, 512), vp8l(512, 512), chunk('EXIF', [1, 2, 3, 4])))).toEqual({ ok: false, reason: 'has_metadata' });
    expect(checkBotImage(riff(vp8l(512, 512), chunk('EXIF', [1, 2, 3, 4])))).toEqual({ ok: false, reason: 'has_metadata' });
    expect(checkBotImage(riff(vp8l(512, 512), chunk('XMP ', [60, 120])))).toEqual({ ok: false, reason: 'has_metadata' });
    expect(checkBotImage(riff(vp8x(0x04, 512, 512), vp8l(512, 512)))).toEqual({ ok: false, reason: 'has_metadata' });
  });

  it('refuses anything that is not a WebP', () => {
    expect(checkBotImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(0)]))).toEqual({ ok: false, reason: 'not_webp' });
    expect(checkBotImage(new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')))).toEqual({ ok: false, reason: 'not_webp' });
    expect(checkBotImage(riff(chunk('ICCP', [1, 2])))).toEqual({ ok: false, reason: 'not_webp' });
    const truncated = riff(vp8l(512, 512)).slice(0, 22);
    expect(checkBotImage(truncated).ok).toBe(false);
  });

  it('refuses pictures that are too big, too large or too small', () => {
    const big = new Uint8Array(BOT_IMAGE_MAX_BYTES + 1);
    big.set(riff(vp8l(512, 512)));
    expect(checkBotImage(big)).toEqual({ ok: false, reason: 'too_big' });
    expect(checkBotImage(riff(vp8l(4000, 4000)))).toEqual({ ok: false, reason: 'bad_size' });
    expect(checkBotImage(riff(vp8l(16, 16)))).toEqual({ ok: false, reason: 'bad_size' });
  });
});

describe('pictures are filed under their own family and member', () => {
  const family = '00000000-0000-4000-8000-00000000000f';
  const member = '00000000-0000-4000-8000-0000000000a1';
  const other = '00000000-0000-4000-8000-0000000000b2';

  it('a path names the family, then the member', () => {
    const path = botImagePath(family, member, 'abcdef12-3456');
    expect(path).toBe(`${family}/${member}/abcdef12-3456.webp`);
    expect(isBotImagePath(path, family, member)).toBe(true);
  });

  it('a path from another family or member, or one that climbs out, is never ours', () => {
    expect(isBotImagePath(`${other}/${member}/abcdef1234.webp`, family, member)).toBe(false);
    expect(isBotImagePath(`${family}/${other}/abcdef1234.webp`, family, member)).toBe(false);
    expect(isBotImagePath(`${family}/${member}/../x.webp`, family, member)).toBe(false);
    expect(isBotImagePath(`${family}/${member}/abcdef1234.png`, family, member)).toBe(false);
    expect(isBotImagePath(null, family, member)).toBe(false);
  });
});
