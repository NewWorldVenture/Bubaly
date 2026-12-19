// lib/snap/shrink.ts — make a phone photo small enough to send (browser only).
//
// A phone photo is 3 to 12 MB and a Vercel function takes 4.5 MB per request,
// so every photo is redrawn as a JPEG no wider than 2000 px before it leaves
// the phone. That is plenty for reading a flyer and keeps six pages under the
// limit. PDFs are sent as they are.

export const SNAP_MAX_EDGE = 2000;
export const SNAP_REQUEST_BUDGET = 3_900_000;

/** The size to draw at, keeping the shape. Pure; exported for tests. */
export function fitWithin(width: number, height: number, maxEdge = SNAP_MAX_EDGE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge || longest <= 0) return { width, height };
  const scale = maxEdge / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch { /* fall back to <img>, which Safari decodes HEIC with */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** A JPEG of the photo, at most SNAP_MAX_EDGE on its longest side. PDFs and text pass through. */
export async function shrinkForSnap(file: File, quality = 0.82): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  const image = await decode(file);
  try {
    const size = fitWithin(image.width, image.height);
    if (file.type === 'image/jpeg' && size.width === image.width && file.size < 1_500_000) return file;
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(image.source, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) return file;
    const base = (file.name || 'snap').replace(/\.[^.]+$/, '');
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg' });
  } finally {
    image.close();
  }
}
