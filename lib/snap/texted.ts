// lib/snap/texted.ts — which photos a text message carried, read from the
// signed Twilio callback. Pure, so it is tested without a network.
//
// A picture message arrives as NumMedia plus MediaUrl0..N and
// MediaContentType0..N. Only a URL on Twilio's own API host, under THIS
// account and THIS message, is accepted: the media is fetched with the
// account's credentials, so any other address would hand them to a stranger.
import { createHash } from 'node:crypto';

export const MAX_TEXTED_PHOTOS = 6;
const TEXTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']);

export type TextedMedia = { url: string; contentType: string };

export function textedMedia(params: Record<string, string>, accountSid: string, messageSid: string): TextedMedia[] {
  const count = Math.min(Number.parseInt(params.NumMedia ?? '0', 10) || 0, MAX_TEXTED_PHOTOS);
  if (!/^AC[0-9a-f]{32}$/i.test(accountSid) || !/^(SM|MM)[0-9a-f]{32}$/i.test(messageSid)) return [];
  const prefix = `/2010-04-01/Accounts/${accountSid}/Messages/${messageSid}/Media/`;
  const out: TextedMedia[] = [];
  for (let i = 0; i < count; i += 1) {
    const raw = params[`MediaUrl${i}`];
    const contentType = (params[`MediaContentType${i}`] ?? '').toLowerCase().split(';')[0].trim();
    if (!raw || !TEXTED_TYPES.has(contentType)) continue;
    let url: URL;
    try { url = new URL(raw); } catch { continue; }
    if (url.protocol !== 'https:' || url.hostname !== 'api.twilio.com' || url.port !== '' || url.username || url.password) continue;
    if (!url.pathname.startsWith(prefix) || !/^ME[0-9a-f]{32}$/i.test(url.pathname.slice(prefix.length))) continue;
    out.push({ url: `https://api.twilio.com${url.pathname}`, contentType });
  }
  return out;
}

/** One capture id per family and message, so a redelivered callback replays instead of acting twice. */
export function textedCaptureId(familyId: string, messageSid: string): string {
  const h = createHash('sha256').update(JSON.stringify(['texted-snap', familyId, messageSid])).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
