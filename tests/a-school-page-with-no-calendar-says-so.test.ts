// When the school's page has no calendar, Bubaly says so and offers the
// paste-a-link box. It never invents one: a link only becomes a calendar once
// its address answered with a real iCalendar file.
import { describe, expect, it } from 'vitest';
import { findSchoolCalendars } from '@/lib/school/calendar-finder';

const PUBLIC = async () => [{ address: '93.184.216.34', family: 4 }];
const NOW = new Date('2026-12-18T00:00:00Z');
const ICS = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:b@x', 'DTSTART;VALUE=DATE:20270120', 'SUMMARY:No school', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');

function web(pages: Record<string, { status?: number; body?: string }>) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const page = pages[url];
    return page ? new Response(page.body ?? '', { status: page.status ?? 200 }) : new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe('a school page with no calendar says so', () => {
  it('answers none, with the page it read, when the page links to no calendar', async () => {
    const { fetchImpl, calls } = web({ 'https://school.example.org/': { body: '<h1>Welcome</h1><a href="/calendar">Calendar</a><a href="/lunch.pdf">Lunch menu</a>' } });
    expect(await findSchoolCalendars('https://school.example.org/', { fetchImpl, lookupImpl: PUBLIC, now: NOW }))
      .toEqual({ status: 'none', pageUrl: 'https://school.example.org/' });
    expect(calls).toEqual(['https://school.example.org/']);
  });

  it('answers none when every calendar-looking link turns out to be a web page', async () => {
    const { fetchImpl } = web({
      'https://school.example.org/': { body: '<a href="/events/?ical=1">Export</a><a href="/feed.ics">Feed</a>' },
      'https://school.example.org/events/?ical=1': { body: '<!doctype html><html><body>Please sign in</body></html>' },
      'https://school.example.org/feed.ics': { body: 'Sorry, this calendar has moved.' },
    });
    expect(await findSchoolCalendars('https://school.example.org/', { fetchImpl, lookupImpl: PUBLIC, now: NOW }))
      .toEqual({ status: 'none', pageUrl: 'https://school.example.org/' });
  });

  it('answers none when the calendar links on the page do not answer', async () => {
    const { fetchImpl } = web({
      'https://school.example.org/': { body: '<a href="/gone.ics">Old calendar</a><a href="/broken.ics">Broken</a>' },
      'https://school.example.org/broken.ics': { status: 500, body: 'error' },
    });
    expect(await findSchoolCalendars('https://school.example.org/', { fetchImpl, lookupImpl: PUBLIC, now: NOW }))
      .toEqual({ status: 'none', pageUrl: 'https://school.example.org/' });
  });

  it('lists only the links that really are calendars when some are and some are not', async () => {
    const { fetchImpl } = web({
      'https://school.example.org/': { body: '<a href="/real.ics">Real</a><a href="/fake.ics">Fake</a>' },
      'https://school.example.org/real.ics': { body: ICS },
      'https://school.example.org/fake.ics': { body: '<html>nope</html>' },
    });
    const result = await findSchoolCalendars('https://school.example.org/', { fetchImpl, lookupImpl: PUBLIC, now: NOW });
    expect(result.status).toBe('found');
    if (result.status === 'found') expect(result.calendars.map((c) => c.url)).toEqual(['https://school.example.org/real.ics']);
  });

  it('answers none for a pasted calendar link that is not a calendar', async () => {
    const { fetchImpl } = web({ 'https://school.example.org/term.ics': { body: '<html>Not here any more</html>' } });
    expect(await findSchoolCalendars('webcal://school.example.org/term.ics', { fetchImpl, lookupImpl: PUBLIC, now: NOW }))
      .toEqual({ status: 'none', pageUrl: null });
  });

  it('answers unreachable when the school page itself does not answer', async () => {
    const { fetchImpl } = web({ 'https://school.example.org/': { status: 503, body: 'down' } });
    expect(await findSchoolCalendars('https://school.example.org/', { fetchImpl, lookupImpl: PUBLIC, now: NOW })).toEqual({ status: 'unreachable' });
  });

  it('answers invalid_url for something that is not a web address at all', async () => {
    const { fetchImpl, calls } = web({});
    expect(await findSchoolCalendars('   ', { fetchImpl, lookupImpl: PUBLIC })).toEqual({ status: 'invalid_url' });
    expect(await findSchoolCalendars('javascript:alert(1)', { fetchImpl, lookupImpl: PUBLIC })).toEqual({ status: 'invalid_url' });
    expect(calls).toEqual([]);
  });

  it('takes a page that is itself a calendar file as that calendar', async () => {
    const { fetchImpl } = web({ 'https://school.example.org/calendar/export': { body: ICS } });
    const result = await findSchoolCalendars('school.example.org/calendar/export', { fetchImpl, lookupImpl: PUBLIC, now: NOW });
    expect(result).toEqual({
      status: 'found', pageUrl: null,
      calendars: [{ url: 'https://school.example.org/calendar/export', kind: 'ics', name: null, label: null, upcoming: 1 }],
    });
  });
});
