// lib/school/calendar-finder.ts — read a school's website and list its calendars.
//
// The parent names the page; nothing here searches the web. The server fetches
// exactly that one page through the shared public-fetch guard
// (lib/server/public-calendar-fetch.ts: http(s) only, every resolved address
// and every redirect checked against the one address policy, the connection
// pinned to the checked address, a size cap and a timeout), reads the calendar
// links on it (lib/school/find-calendar-links.ts), and fetches each of those —
// at most MAX_CALENDAR_CANDIDATES — through the same guard to preview it. No
// other address is ever fetched: not the links' targets' links, not images,
// not scripts.
//
// A link only becomes a "calendar" once its address answered with a real
// iCalendar file. Nothing found is said as nothing found.
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { isManager } from '@/lib/constants/roles';
import { rateLimit } from '@/lib/server/rate-limit';
import { rateLimitDb } from '@/lib/server/rate-limit-db';
import { fetchPublicCalendarText, fetchPublicText, type PublicUrlLookup } from '@/lib/server/public-calendar-fetch';
import { parseICS } from '@/lib/sync/ics';
import {
  countUpcomingEvents, findCalendarLinks, looksLikeIcs, normalizeSchoolPageUrl, readCalendarName, subscribableCalendarUrls,
  type CalendarLinkKind, type FoundCalendarLink,
} from '@/lib/school/find-calendar-links';

/** A school's home page is rarely past a megabyte; two leaves room and still bounds memory. */
export const MAX_SCHOOL_PAGE_BYTES = 2 * 1024 * 1024;
/** Lookups per family per window. Each one is up to seven outbound fetches. */
export const FINDER_LIMIT = { limit: 10, windowMs: 10 * 60_000 } as const;

export type FoundSchoolCalendar = {
  url: string;
  kind: CalendarLinkKind;
  /** The calendar's own name (X-WR-CALNAME), when it has one. */
  name: string | null;
  /** The link's words on the school's page, when it had any. */
  label: string | null;
  /** Events still ahead; null when the file could not be read event by event. */
  upcoming: number | null;
};

export type SchoolCalendarSearch =
  | { status: 'found'; pageUrl: string | null; calendars: FoundSchoolCalendar[] }
  /** The page was read and links to no calendar that answered as one (pageUrl null: a pasted link that is not a calendar). */
  | { status: 'none'; pageUrl: string | null }
  /** Not an address we may fetch: malformed, not http(s), or a private / internal host. */
  | { status: 'invalid_url' }
  /** The page (or the pasted calendar link) did not answer. */
  | { status: 'unreachable' };

export type FinderDeps = { fetchImpl?: typeof fetch; lookupImpl?: PublicUrlLookup; now?: Date };

async function preview(link: FoundCalendarLink, deps: FinderDeps, text?: string): Promise<FoundSchoolCalendar | null> {
  let body = text;
  if (body === undefined) {
    const res = await fetchPublicCalendarText(link.url, deps.fetchImpl, deps.lookupImpl);
    if (!res.ok) return null;
    body = res.text;
  }
  if (!looksLikeIcs(body)) return null;
  let upcoming: number | null = null;
  try {
    upcoming = countUpcomingEvents(parseICS(body), deps.now ?? new Date());
  } catch {
    // A file the strict parser refuses (an unknown time zone, say) is still a
    // calendar the school publishes; the count is what we cannot give.
    upcoming = null;
  }
  return { url: link.url, kind: link.kind, name: readCalendarName(body), label: link.label, upcoming };
}

/**
 * The calendars behind what a parent typed: a pasted calendar link is checked
 * on its own; anything else is read as the school's web page.
 */
export async function findSchoolCalendars(input: string, deps: FinderDeps = {}): Promise<SchoolCalendarSearch> {
  const typed = (input ?? '').trim();
  // A pasted calendar link, with or without its scheme ("calendar.google.com/calendar/embed?src=…").
  const direct = subscribableCalendarUrls(typed).length || /^[a-z][a-z0-9+.-]*:\/\//i.test(typed)
    ? subscribableCalendarUrls(typed)
    : subscribableCalendarUrls(`https://${typed}`);
  if (direct.length) {
    const calendars = (await Promise.all(direct.map((link) => preview({ ...link, label: null }, deps)))).filter((c): c is FoundSchoolCalendar => c !== null);
    return calendars.length ? { status: 'found', pageUrl: null, calendars } : { status: 'none', pageUrl: null };
  }

  const pageUrl = normalizeSchoolPageUrl(typed);
  if (!pageUrl) return { status: 'invalid_url' };
  const options = {
    maxBytes: MAX_SCHOOL_PAGE_BYTES,
    headers: { 'User-Agent': 'Bubaly-School-Calendar-Finder/1.0', Accept: 'text/html, application/xhtml+xml, text/calendar;q=0.9, */*;q=0.5' },
    label: 'School page',
  };
  const page = await fetchPublicText(pageUrl, options, deps.fetchImpl, deps.lookupImpl);
  if (!page.ok) return page.status === 400 ? { status: 'invalid_url' } : { status: 'unreachable' };

  // The parent gave the calendar file's own address without an .ics ending.
  if (looksLikeIcs(page.text)) {
    const own = await preview({ url: page.url, kind: 'ics', label: null }, deps, page.text);
    return own ? { status: 'found', pageUrl: null, calendars: [own] } : { status: 'none', pageUrl: page.url };
  }

  const links = findCalendarLinks(page.text, page.url);
  if (!links.length) return { status: 'none', pageUrl: page.url };
  const calendars = (await Promise.all(links.map((link) => preview(link, deps)))).filter((c): c is FoundSchoolCalendar => c !== null);
  return calendars.length ? { status: 'found', pageUrl: page.url, calendars } : { status: 'none', pageUrl: page.url };
}

export type FinderGate = 'ok' | 'denied' | 'rate_limited';

/**
 * Who may ask, and how often. A school calendar becomes a family-wide
 * subscription, so only a parent or adult looks one up; and each lookup is up
 * to seven outbound fetches, so each parent or adult gets FINDER_LIMIT of them per window —
 * counted in this instance first, then durably (the limiter's own outage
 * refuses rather than waves through).
 */
export async function gateSchoolCalendarLookup(
  db: SupabaseClient<Database>,
  familyId: string,
  userId: string,
  role: string | null | undefined,
): Promise<FinderGate> {
  if (!isManager(role)) return 'denied';
  // The durable limiter runs on the caller's own session, and rate_limit_hit
  // only counts a key that names that caller, so the window is per person.
  const key = `school-calendar-finder:${familyId}:${userId}`;
  if (!rateLimit(key, FINDER_LIMIT).ok) return 'rate_limited';
  const durable = await rateLimitDb(db, key, FINDER_LIMIT);
  return durable.ok ? 'ok' : 'rate_limited';
}
