// The school calendar finder fetches a URL a parent typed, on our server. That
// is the shape of a server-side request forgery, so it goes through the shared
// public-fetch guard and adds its own limits: only http(s), never a private or
// internal host (before DNS and after it), never a redirect into one, a size
// cap, and nothing fetched but the page itself and the calendar links on it.
// Who may ask is a parent or adult, and a family gets a bounded number of
// lookups.
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { FINDER_LIMIT, findSchoolCalendars, gateSchoolCalendarLookup } from '@/lib/school/calendar-finder';
import { looksPrivateHost, normalizeSchoolPageUrl } from '@/lib/school/find-calendar-links';
import { getTool } from '@/lib/ai/tools/registry';
import type { ServiceScope } from '@/lib/services/types';

const PUBLIC = '93.184.216.34';
const ICS = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Term dates', 'BEGIN:VEVENT', 'UID:a@x', 'DTSTART:20270111T090000Z', 'DTEND:20270111T100000Z', 'SUMMARY:First day', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');

/** DNS: every host is public unless named private here. */
function dns(privateHosts: Record<string, string> = {}) {
  return async (host: string) => [{ address: privateHosts[host] ?? PUBLIC, family: (privateHosts[host] ?? PUBLIC).includes(':') ? 6 : 4 }];
}

/** A fake web: each URL answers what it is given; every request is recorded. */
function web(pages: Record<string, { status?: number; body?: string; headers?: Record<string, string> }>) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const page = pages[url];
    if (!page) return new Response('not found', { status: 404 });
    return new Response(page.body ?? '', { status: page.status ?? 200, headers: page.headers ?? {} });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe('the address a parent types', () => {
  it('gains https:// when typed bare, and becomes https when typed as webcal://', () => {
    expect(normalizeSchoolPageUrl('lincoln-elementary.example.org/calendar')).toBe('https://lincoln-elementary.example.org/calendar');
    expect(normalizeSchoolPageUrl('webcal://school.example.org/cal.ics')).toBe('https://school.example.org/cal.ics');
    expect(normalizeSchoolPageUrl('  http://school.example.org  ')).toBe('http://school.example.org/');
  });

  it('is refused when it is not http(s)', () => {
    for (const raw of ['javascript:alert(1)', 'file:///etc/passwd', 'ftp://school.example.org/cal.ics', 'data:text/html,hi', 'gopher://school.example.org/']) {
      expect(normalizeSchoolPageUrl(raw), raw).toBeNull();
    }
  });

  it('is refused when it carries a user name or password', () => {
    expect(normalizeSchoolPageUrl('https://admin:pw@school.example.org/')).toBeNull();
    expect(normalizeSchoolPageUrl('mailto:office@school.example.org')).toBeNull();
  });

  it('is refused when it names a private, local or internal host, however it is spelled', () => {
    for (const raw of [
      'http://localhost/', 'localhost:3000', 'http://127.0.0.1/', 'http://10.1.2.3/', 'http://172.20.0.1/', 'http://192.168.0.10/',
      'http://169.254.169.254/latest/meta-data', 'http://100.64.0.1/', 'http://0.0.0.0/', 'http://2130706433/', 'http://0x7f000001/',
      'http://0177.0.0.1/', 'http://[::1]/', 'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/', 'http://printer.local/', 'http://metadata.google.internal/',
      'https://intranet/', 'http://router.lan/', '',
    ]) {
      expect(normalizeSchoolPageUrl(raw), raw).toBeNull();
    }
  });

  it('lets an ordinary public school domain through the DNS-free check', () => {
    expect(looksPrivateHost('www.lincoln-elementary.example.org')).toBe(false);
    expect(looksPrivateHost('calendar.google.com')).toBe(false);
    expect(looksPrivateHost('8.8.8.8')).toBe(false);
  });
});

describe('the fetch itself', () => {
  it('fetches nothing when the school’s host resolves to a private address', async () => {
    const { fetchImpl, calls } = web({});
    const result = await findSchoolCalendars('https://sneaky.example.org/', { fetchImpl, lookupImpl: dns({ 'sneaky.example.org': '10.0.0.7' }) });
    expect(result).toEqual({ status: 'invalid_url' });
    expect(calls).toEqual([]);
  });

  it('fetches nothing for the cloud metadata address, as a literal or behind a name', async () => {
    const { fetchImpl, calls } = web({});
    expect(await findSchoolCalendars('http://169.254.169.254/latest/meta-data/', { fetchImpl, lookupImpl: dns() })).toEqual({ status: 'invalid_url' });
    expect(await findSchoolCalendars('https://meta.example.org/', { fetchImpl, lookupImpl: dns({ 'meta.example.org': '169.254.169.254' }) })).toEqual({ status: 'invalid_url' });
    expect(await findSchoolCalendars('https://v6.example.org/', { fetchImpl, lookupImpl: dns({ 'v6.example.org': '::ffff:127.0.0.1' }) })).toEqual({ status: 'invalid_url' });
    expect(calls).toEqual([]);
  });

  it('does not follow the school page’s redirect into a private network', async () => {
    const { fetchImpl, calls } = web({
      'https://school.example.org/': { status: 302, headers: { location: 'http://127.0.0.1:8080/admin' } },
    });
    const result = await findSchoolCalendars('school.example.org', { fetchImpl, lookupImpl: dns() });
    expect(result).toEqual({ status: 'invalid_url' });
    expect(calls).toEqual(['https://school.example.org/']);
  });

  it('refuses a page larger than the cap rather than reading it', async () => {
    const { fetchImpl } = web({ 'https://school.example.org/': { body: '<html></html>', headers: { 'content-length': String(50 * 1024 * 1024) } } });
    expect(await findSchoolCalendars('https://school.example.org/', { fetchImpl, lookupImpl: dns() })).toEqual({ status: 'unreachable' });
  });

  it('fetches only the page it was given and the calendar links on that page', async () => {
    const page = [
      '<a href="/about">About</a>', '<a href="/news/1">News</a>', '<img src="/logo.png">', '<script src="/app.js"></script>',
      '<a href="/term.ics">Term dates</a>', '<a href="webcal://school.example.org/sports.ics">Sports</a>',
      '<a href="https://other.example.net/somewhere">Partner</a>',
    ].join('\n');
    const { fetchImpl, calls } = web({
      'https://school.example.org/': { body: page },
      'https://school.example.org/term.ics': { body: ICS },
      'https://school.example.org/sports.ics': { body: ICS.replace('Term dates', 'Sports') },
    });
    const result = await findSchoolCalendars('https://school.example.org/', { fetchImpl, lookupImpl: dns(), now: new Date('2026-12-18T00:00:00Z') });
    expect(result.status).toBe('found');
    expect([...calls].sort()).toEqual(['https://school.example.org/', 'https://school.example.org/sports.ics', 'https://school.example.org/term.ics']);
  });

  it('never fetches a calendar link on the page whose host is private', async () => {
    const page = '<a href="https://cal.internal-school.example.org/all.ics">Staff calendar</a><a href="/term.ics">Term</a>';
    const { fetchImpl, calls } = web({
      'https://school.example.org/': { body: page },
      'https://school.example.org/term.ics': { body: ICS },
    });
    const result = await findSchoolCalendars('https://school.example.org/', {
      fetchImpl, lookupImpl: dns({ 'cal.internal-school.example.org': '192.168.10.4' }), now: new Date('2026-12-18T00:00:00Z'),
    });
    expect(result).toMatchObject({ status: 'found', calendars: [{ url: 'https://school.example.org/term.ics' }] });
    expect(calls).not.toContain('https://cal.internal-school.example.org/all.ics');
  });

  it('previews each calendar with its name and upcoming event count', async () => {
    const { fetchImpl } = web({
      'https://school.example.org/': { body: '<a href="/term.ics">Download</a>' },
      'https://school.example.org/term.ics': { body: ICS },
    });
    const result = await findSchoolCalendars('https://school.example.org/', { fetchImpl, lookupImpl: dns(), now: new Date('2026-12-18T00:00:00Z') });
    expect(result).toEqual({
      status: 'found', pageUrl: 'https://school.example.org/',
      calendars: [{ url: 'https://school.example.org/term.ics', kind: 'ics', name: 'Term dates', label: 'Download', upcoming: 1 }],
    });
  });
});

describe('who may look a school calendar up, and how often', () => {
  function limiterDb(allowed: boolean) {
    const calls: string[] = [];
    const db = { rpc: async (_fn: string, args: { p_key: string }) => { calls.push(args.p_key); return { data: [{ allowed, retry_after: allowed ? 0 : 60 }], error: null }; } };
    return { db: db as unknown as SupabaseClient<Database>, calls };
  }

  it('refuses a teen, child, caregiver or guest before counting anything', async () => {
    for (const role of ['teen', 'child', 'caregiver', 'guest', null]) {
      const { db, calls } = limiterDb(true);
      expect(await gateSchoolCalendarLookup(db, `fam-role-${role}`, 'user-1', role), String(role)).toBe('denied');
      expect(calls).toEqual([]);
    }
  });

  it('lets a parent or adult through, counted per person in the family', async () => {
    for (const role of ['parent', 'adult']) {
      const { db, calls } = limiterDb(true);
      expect(await gateSchoolCalendarLookup(db, `fam-ok-${role}`, 'user-1', role)).toBe('ok');
      expect(calls).toEqual([`school-calendar-finder:fam-ok-${role}:user-1`]);
    }
  });

  it('stops a family that has used its lookups for the window', async () => {
    const { db } = limiterDb(true);
    for (let i = 0; i < FINDER_LIMIT.limit; i++) expect(await gateSchoolCalendarLookup(db, 'fam-busy', 'user-1', 'parent')).toBe('ok');
    expect(await gateSchoolCalendarLookup(db, 'fam-busy', 'user-1', 'parent')).toBe('rate_limited');
    // Another family is not affected.
    expect(await gateSchoolCalendarLookup(db, 'fam-quiet', 'user-1', 'parent')).toBe('ok');
  });

  it('stops a lookup when the durable limiter says so', async () => {
    const { db } = limiterDb(false);
    expect(await gateSchoolCalendarLookup(db, 'fam-durable', 'user-1', 'parent')).toBe('rate_limited');
  });
});

describe('the Bubaly Bot’s school calendar tool', () => {
  const tool = getTool('school.findCalendars');

  it('is registered as a read in the education domain that restricted roles cannot run', () => {
    expect(tool).not.toBeNull();
    expect(tool).toMatchObject({ domain: 'education', capability: 'view', readOnly: true, risk: 'low', sensitiveRead: true });
    expect(getTool('find_school_calendars')).toBe(tool);
  });

  it('refuses anyone who is not a parent or adult without fetching', async () => {
    const scope = { familyId: 'fam-tool', role: 'teen', db: {} } as unknown as ServiceScope;
    const result = await tool!.execute(scope, { url: 'https://school.example.org/' });
    expect(result).toMatchObject({ ok: false, code: 'denied' });
  });
});
