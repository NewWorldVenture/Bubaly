// lib/school/find-calendar-links.ts — find a school's calendars on its own page.
//
// A parent gives Bubaly the address of the school's website (or pastes a
// calendar link). The server fetches that one page and this module reads it:
// which links on it are calendars a family can subscribe to, and what the
// subscribable (.ics) address of each one is. Pure — no network, no Supabase —
// so every rule here is a unit test (tests/a-school-page-*.test.ts).
//
// What counts as a calendar link:
//   • any webcal:// link (the subscription scheme itself);
//   • a link whose path ends in .ics / .ical, or that a school website builder
//     marks as an iCal export (`?ical=1`, `format=ical`, a `/ical/` segment, an
//     `icalfeed` handler);
//   • a public Google Calendar — the embed (`embed?src=…`, one calendar per
//     `src`), a share link (`?cid=…`, the id plain or base64), or its own
//     `/ical/…/basic.ics` address — turned into
//     https://calendar.google.com/calendar/ical/<id>/public/basic.ics;
//   • a published Outlook calendar (`/owa/calendar/…/calendar.html`) turned into
//     its `.ics` twin on the same host.
//
// Nothing here invents a calendar: a page with none of those links yields an
// empty list, and the caller says so.

/** The most calendar links one page may yield; each one is fetched once to preview it. */
export const MAX_CALENDAR_CANDIDATES = 6;
/** Longest address kept; matches the feed subscription's own limit. */
export const MAX_CALENDAR_URL_LENGTH = 2048;

export type CalendarLinkKind = 'ics' | 'google' | 'outlook';

export type FoundCalendarLink = {
  /** The https:// (or http://) address a feed subscription fetches. */
  url: string;
  kind: CalendarLinkKind;
  /** The link's own words on the page (anchor text, a title attribute), when it had any. */
  label: string | null;
};

const GOOGLE_HOSTS = new Set(['calendar.google.com', 'www.google.com', 'google.com']);
const OUTLOOK_HOSTS = new Set(['outlook.office365.com', 'outlook.office.com', 'outlook.live.com']);

function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.$/, '');
}

/**
 * The address a parent typed, as a page to fetch: a bare `school.org` gains
 * https://, webcal:// becomes https://, and anything that is not http(s) after
 * that (javascript:, file:, data:, ftp:) is refused. User names and passwords
 * in the address are refused too — a school's public page needs neither, and a
 * credential in a URL is how one gets sent somewhere it should not go.
 *
 * This is the shape check only. Whether the host is PUBLIC is decided after DNS
 * by the shared guard (lib/server/public-calendar-fetch.ts), which also checks
 * every redirect; `looksPrivateHost` below refuses the obvious cases early.
 */
export function normalizeSchoolPageUrl(raw: string): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed.length > MAX_CALENDAR_URL_LENGTH) return null;
  let candidate = trimmed.replace(/^webcal:\/\//i, 'https://');
  // A bare host ("lincoln-elementary.org/calendar") — no scheme at all.
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) candidate = `https://${candidate.replace(/^\/+/, '')}`;
  let url: URL;
  try { url = new URL(candidate); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (!url.hostname || looksPrivateHost(url.hostname)) return null;
  url.hash = '';
  return url.toString();
}

/**
 * Hosts that are never a school's public website: localhost and its kin,
 * internal names, single-label names, and IP literals in private, loopback,
 * link-local and similar ranges. An early, DNS-free refusal; the real guard
 * still resolves the name and checks every address it gets.
 */
export function looksPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')
    || host.endsWith('.lan') || host.endsWith('.home.arpa') || host.endsWith('.corp')) return true;
  if (host.includes(':')) {
    // IPv6 literal: only ordinary global unicast (2000::/3) is worth asking DNS-free about.
    return !/^[23][0-9a-f]{0,3}:/.test(host) || /^2001:db8:/.test(host) || /^2002:/.test(host) || /^::ffff:/.test(host);
  }
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/.test(host)) return true; // decimal / hex single-number IPv4
  const parts = host.split('.');
  if (parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p))) {
    const [a, b] = parts.map(Number);
    if (parts.some((p) => Number(p) > 255)) return true;
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (parts.some((p) => /^0\d/.test(p) && /^\d+$/.test(p))) return true; // octal-looking parts
  return parts.length < 2;
}

/** The calendar id Google embeds in a share link's `cid`: plain, or base64 of the id. */
function googleCalendarIdFromCid(cid: string): string | null {
  const plain = cid.trim();
  if (!plain) return null;
  if (plain.includes('@')) return plain;
  try {
    const padded = plain.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(decoded)) return decoded;
  } catch { /* not base64 — not a calendar id */ }
  return null;
}

function googleIcsUrl(calendarId: string): string {
  return `https://calendar.google.com/calendar/ical/${encodeURIComponent(calendarId)}/public/basic.ics`;
}

/** Every subscribable Google calendar a Google Calendar address names (an embed may name several). */
function googleCalendars(url: URL): string[] {
  const path = url.pathname;
  if (!path.startsWith('/calendar')) return [];
  // Google's own iCal address — already subscribable; keep it, on https.
  const ical = path.match(/^\/calendar\/ical\/([^/]+)\/(public|private-[^/]+)\/[^/]+\.ics$/i);
  if (ical) {
    // A private-<token> address is the owner's secret link; a school publishing
    // it on its website made it public, but we still never rewrite it.
    return [`https://calendar.google.com${path}`];
  }
  const ids = url.searchParams.getAll('src').map((s) => s.trim()).filter(Boolean);
  for (const cid of url.searchParams.getAll('cid')) {
    const id = googleCalendarIdFromCid(cid);
    if (id) ids.push(id);
  }
  return [...new Set(ids)].filter((id) => /^[\w.+%#-]+@[\w.-]+$/.test(id)).map(googleIcsUrl);
}

/** A published Outlook calendar's .ics address, from its .html or .ics link. */
function outlookCalendar(url: URL): string | null {
  // Work accounts publish under two segments (<mailbox>/<id>/calendar.html);
  // personal Outlook.com accounts under three (<id>/<id>/cid-<hex>/calendar.html).
  const match = url.pathname.match(/^(\/owa\/calendar\/(?:[^/]+\/){2,3}(?:calendar|reachcalendar))\.(html|ics)$/i);
  if (!match) return null;
  return `https://${hostOf(url)}${match[1]}.ics`;
}

/** True for a generic iCalendar export link a school website builder produces. */
function looksLikeIcsLink(url: URL): boolean {
  const path = url.pathname.toLowerCase();
  if (/\.(ics|ical|ifb|icalendar)$/.test(path)) return true;
  if (/(^|\/)(ical|icalendar|ics)(\/|$)/.test(path)) return true;
  if (/icalfeed|ical-feed|icalexport|ical_export|ics-feed|calendarfeed\.ashx/.test(path)) return true;
  for (const [key, value] of url.searchParams) {
    const k = key.toLowerCase();
    const v = value.toLowerCase();
    if ((k === 'ical' || k === 'ics') && (v === '1' || v === 'true' || v === '')) return true;
    if ((k === 'format' || k === 'outputformat' || k === 'output' || k === 'type' || k === 'export') && (v === 'ical' || v === 'ics' || v === 'icalendar')) return true;
  }
  return false;
}

/**
 * Every subscribable calendar one address stands for, in the order it names
 * them. `base` resolves a relative link against the page it was found on.
 * Returns [] for anything that is not a calendar.
 */
export function subscribableCalendarUrls(raw: string, base?: string): Array<{ url: string; kind: CalendarLinkKind }> {
  const text = (raw ?? '').trim();
  if (!text || text.length > MAX_CALENDAR_URL_LENGTH) return [];
  const webcal = /^webcals?:\/\//i.test(text);
  const swapped = text.replace(/^webcals?:\/\//i, 'https://');
  let url: URL;
  try { url = base ? new URL(swapped, base) : new URL(swapped); } catch { return []; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return [];
  if (url.username || url.password || looksPrivateHost(url.hostname)) return [];
  url.hash = '';
  const host = hostOf(url);
  let found: Array<{ url: string; kind: CalendarLinkKind }> = [];
  if (GOOGLE_HOSTS.has(host)) {
    found = googleCalendars(url).map((u) => ({ url: u, kind: 'google' as const }));
  } else if (OUTLOOK_HOSTS.has(host)) {
    const ics = outlookCalendar(url);
    if (ics) found = [{ url: ics, kind: 'outlook' }];
  } else if (webcal || looksLikeIcsLink(url)) {
    found = [{ url: url.toString(), kind: 'ics' }];
  }
  return found.filter((f) => f.url.length <= MAX_CALENDAR_URL_LENGTH);
}

/** The first calendar a single address stands for, or null. For a pasted link. */
export function subscribableCalendarUrl(raw: string, base?: string): { url: string; kind: CalendarLinkKind } | null {
  return subscribableCalendarUrls(raw, base)[0] ?? null;
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', sol: '/', colon: ':', equals: '=', quest: '?', num: '#', period: '.' };

/** Decodes the HTML entities a URL or a label is likely to carry (`&amp;`, `&#47;`, `&#x2F;`). */
export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

function cleanLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = decodeHtmlEntities(raw.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  if (!text || /^(https?|webcal):\/\//i.test(text)) return null;
  return text.slice(0, 120);
}

const ATTRIBUTE = /\b(?:href|src|data-src|data-href|data-url|data-calendar|data-calendar-url|data-feed|data-ical|value|content)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const ANCHOR = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
const IFRAME = /<iframe\b([^>]*)>/gi;
const BARE_URL = /(?:https?|webcals?):\/\/[^\s"'<>()\\]+/gi;
const BASE_HREF = /<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

function attribute(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/**
 * The calendars a school's page links to, de-duplicated, in page order, at most
 * MAX_CALENDAR_CANDIDATES. `pageUrl` is the address the page was read at (after
 * redirects), so relative links resolve the way the browser would.
 */
export function findCalendarLinks(html: string, pageUrl: string): FoundCalendarLink[] {
  const source = typeof html === 'string' ? html.slice(0, 3_000_000) : '';
  let base = pageUrl;
  const baseMatch = BASE_HREF.exec(source);
  if (baseMatch) {
    try { base = new URL(decodeHtmlEntities(baseMatch[1] ?? baseMatch[2] ?? baseMatch[3] ?? ''), pageUrl).toString(); } catch { /* keep the page's own address */ }
  }

  // Labels first: what a link says on the page, by its raw href.
  const labels = new Map<string, string>();
  for (const m of source.matchAll(ANCHOR)) {
    const href = attribute(m[1], 'href');
    const label = cleanLabel(m[2]) ?? cleanLabel(attribute(m[1], 'title')) ?? cleanLabel(attribute(m[1], 'aria-label'));
    if (href && label && !labels.has(decodeHtmlEntities(href).trim())) labels.set(decodeHtmlEntities(href).trim(), label);
  }
  for (const m of source.matchAll(IFRAME)) {
    const src = attribute(m[1], 'src');
    const label = cleanLabel(attribute(m[1], 'title'));
    if (src && label && !labels.has(decodeHtmlEntities(src).trim())) labels.set(decodeHtmlEntities(src).trim(), label);
  }

  const candidates: string[] = [];
  for (const m of source.matchAll(ATTRIBUTE)) candidates.push(m[1] ?? m[2] ?? m[3] ?? '');
  // URLs written into text or a script (a "copy this link" box, a JSON blob).
  // Scripts often escape slashes ("https:\/\/…"); read them unescaped.
  for (const m of source.replace(/\\\//g, '/').matchAll(BARE_URL)) candidates.push(m[0]);

  const found: FoundCalendarLink[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    const value = decodeHtmlEntities(raw).trim().replace(/\\\//g, '/').replace(/[.,;]+$/, '');
    if (!value || /^(javascript|mailto|tel|data):/i.test(value)) continue;
    for (const link of subscribableCalendarUrls(value, base)) {
      if (seen.has(link.url)) continue;
      seen.add(link.url);
      found.push({ ...link, label: labels.get(raw.trim()) ?? labels.get(value) ?? null });
      if (found.length >= MAX_CALENDAR_CANDIDATES) return found;
    }
  }
  return found;
}

/** True when the text is an iCalendar file rather than a web page. */
export function looksLikeIcs(text: string): boolean {
  return /^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text ?? '');
}

/** The calendar's own name (X-WR-CALNAME), unescaped, or null. */
export function readCalendarName(ics: string): string | null {
  const unfolded = (ics ?? '').slice(0, 200_000).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const m = /^X-WR-CALNAME(?:;[^:\n]*)?:(.*)$/im.exec(unfolded);
  if (!m) return null;
  const name = m[1].replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ').replace(/\s+/g, ' ').trim();
  return name ? name.slice(0, 120) : null;
}

/** How many of the parsed events are still ahead of `now` — a series counts once, as upcoming. */
export function countUpcomingEvents(
  events: ReadonlyArray<{ startsAt: string; endsAt?: string | null; status?: string; recurrenceRule?: string | null }>,
  now: Date,
): number {
  const at = now.getTime();
  let count = 0;
  for (const event of events) {
    if (event.status === 'cancelled') continue;
    if (event.recurrenceRule) { count += 1; continue; }
    const end = Date.parse(event.endsAt ?? event.startsAt);
    const start = Date.parse(event.startsAt);
    if ((Number.isFinite(end) && end >= at) || (Number.isFinite(start) && start >= at)) count += 1;
  }
  return count;
}

/**
 * A name for the subscription: the calendar's own name, else the link's words
 * on the page, else the school site's host. Never empty.
 */
export function suggestedCalendarName(input: { calendarName: string | null; label: string | null; pageUrl: string | null; fallback: string }): string {
  const pick = input.calendarName ?? input.label;
  if (pick) return pick.slice(0, 80);
  if (input.pageUrl) {
    try { return new URL(input.pageUrl).hostname.replace(/^www\./, '').slice(0, 80); } catch { /* fall through */ }
  }
  return input.fallback;
}
