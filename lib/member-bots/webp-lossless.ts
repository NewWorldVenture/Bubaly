// A tiny lossless WebP writer, for browsers whose canvas cannot write WebP.
//
// The server takes a bot's picture only as a WebP (lib/member-bots/image.ts).
// Most browsers write one with canvas.toBlob(..., 'image/webp'), but some
// (Safari among them) quietly hand back a PNG instead. Rather than turn those
// members away, the studio writes the WebP itself with this.
//
// It is the simplest picture the format allows (the VP8L bitstream, see the
// WebP lossless specification): no transforms, no color cache, one fixed
// 8-bit prefix code for each of green, red and blue, and alpha always 255.
// Every pixel then costs exactly three bytes, so the size is known before a
// byte is written: 384 x 384 is about 432 KB, under the 512 KB the server takes.
// Like the canvas route, it writes the pixels and nothing else: no location,
// no camera data.

/** Bytes of the WebP for a picture of this size, known in advance. */
export function losslessWebpSize(width: number, height: number): number {
  return 12 + 8 + paddedPayload(width, height);
}

function payloadBits(width: number, height: number): number {
  // header (8 + 14 + 14 + 1 + 3) + no transform (1) + no color cache (1) + no meta codes (1)
  const header = 40 + 3;
  // A normal code: 1 + 4 + 12 x 3 + 1, then one bit per symbol.
  const green = 1 + 4 + 36 + 1 + 280;
  const redOrBlue = 1 + 4 + 36 + 1 + 256;
  const alpha = 1 + 1 + 1 + 8;
  const distance = 1 + 1 + 1 + 1;
  return header + green + 2 * redOrBlue + alpha + distance + width * height * 24;
}
const paddedPayload = (width: number, height: number) => {
  const bytes = Math.ceil(payloadBits(width, height) / 8);
  return bytes + (bytes % 2);
};

/** Writes bits least significant first, as VP8L reads them. */
class BitWriter {
  private readonly out: Uint8Array;
  private at = 0;
  private acc = 0;
  private used = 0;
  constructor(size: number) { this.out = new Uint8Array(size); }
  bits(value: number, count: number) {
    for (let i = 0; i < count; i += 1) {
      this.acc |= ((value >>> i) & 1) << this.used;
      this.used += 1;
      if (this.used === 8) { this.out[this.at++] = this.acc; this.acc = 0; this.used = 0; }
    }
  }
  /** A prefix code is read one bit at a time from its first (most significant) bit. */
  code(value: number, length: number) {
    for (let i = length - 1; i >= 0; i -= 1) this.bits((value >>> i) & 1, 1);
  }
  /** Eight bits of a fixed code, written as code(value, 8), in one step. */
  byte(value: number) {
    // Reversing the byte turns "first bit most significant" into "least significant first".
    let v = value & 0xff;
    v = ((v & 0xf0) >>> 4) | ((v & 0x0f) << 4);
    v = ((v & 0xcc) >>> 2) | ((v & 0x33) << 2);
    v = ((v & 0xaa) >>> 1) | ((v & 0x55) << 1);
    this.bits(v, 8);
  }
  finish(): Uint8Array {
    if (this.used > 0) { this.out[this.at++] = this.acc; this.acc = 0; this.used = 0; }
    return this.out;
  }
}

/**
 * A normal prefix code whose first `used` symbols are all 8 bits long and the
 * rest of `alphabet` unused. Its code lengths are themselves written with a
 * two-symbol code-length code: "0" means length 0, "1" means length 8.
 */
function writeEightBitCode(w: BitWriter, alphabet: number, used: number) {
  w.bits(0, 1); // a normal code, not a simple one
  // The code-length code's lengths come in the order 17, 18, 0, 1, 2, 3, 4, 5,
  // 16, 6, 7, 8, ...; only 0 and 8 are used, and 8 is the twelfth.
  w.bits(12 - 4, 4);
  const order = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8];
  for (const symbol of order) w.bits(symbol === 0 || symbol === 8 ? 1 : 0, 3);
  w.bits(0, 1); // every symbol of the alphabet has its length written
  // Canonical code-length code: symbol 0 is "0", symbol 8 is "1".
  for (let s = 0; s < alphabet; s += 1) w.code(s < used ? 1 : 0, 1);
}

/** A simple prefix code with one symbol, which costs nothing per pixel. */
function writeSingleSymbol(w: BitWriter, symbol: number) {
  w.bits(1, 1); // simple code
  w.bits(0, 1); // one symbol
  if (symbol < 2) { w.bits(0, 1); w.bits(symbol, 1); } else { w.bits(1, 1); w.bits(symbol, 8); }
}

/**
 * Encode RGBA pixels (as ImageData.data holds them) as a lossless WebP. Alpha
 * is dropped: the picture is drawn on an opaque canvas.
 */
export function encodeLosslessWebp(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 16384 || height > 16384) {
    throw new RangeError('bad picture size');
  }
  if (rgba.length < width * height * 4) throw new RangeError('not enough pixels');
  const payload = paddedPayload(width, height);
  const total = 12 + 8 + payload;
  const w = new BitWriter(payload);

  w.bits(0x2f, 8); // VP8L signature
  w.bits(width - 1, 14);
  w.bits(height - 1, 14);
  w.bits(0, 1); // alpha is not used
  w.bits(0, 3); // version 0
  w.bits(0, 1); // no transform
  w.bits(0, 1); // no color cache
  w.bits(0, 1); // one set of prefix codes for the whole picture

  writeEightBitCode(w, 256 + 24, 256); // green, plus the 24 back-reference lengths it never uses
  writeEightBitCode(w, 256, 256); // red
  writeEightBitCode(w, 256, 256); // blue
  writeSingleSymbol(w, 255); // alpha
  writeSingleSymbol(w, 0); // distance, never used

  for (let i = 0, n = width * height * 4; i < n; i += 4) {
    w.byte(rgba[i + 1] ?? 0); // green first
    w.byte(rgba[i] ?? 0); // red
    w.byte(rgba[i + 2] ?? 0); // blue
  }
  const body = w.finish();

  const out = new Uint8Array(total);
  const ascii = (at: number, text: string) => { for (let i = 0; i < text.length; i += 1) out[at + i] = text.charCodeAt(i); };
  const u32 = (at: number, value: number) => { out[at] = value & 0xff; out[at + 1] = (value >>> 8) & 0xff; out[at + 2] = (value >>> 16) & 0xff; out[at + 3] = (value >>> 24) & 0xff; };
  ascii(0, 'RIFF');
  u32(4, total - 8);
  ascii(8, 'WEBP');
  ascii(12, 'VP8L');
  // The chunk's size leaves out its padding byte, if it has one.
  u32(16, Math.ceil(payloadBits(width, height) / 8));
  out.set(body, 20);
  return out;
}
