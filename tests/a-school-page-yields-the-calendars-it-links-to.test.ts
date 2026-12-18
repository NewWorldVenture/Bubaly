// A parent gives Bubaly the school's website; Bubaly reads that page and lists
// the calendars it links to, each as an address a feed subscription can fetch.
// These are the shapes school websites actually publish calendars in — a
// website builder's .ics export, a webcal:// button, a Google Calendar embed
// or share link, a published Outlook calendar — and the shapes that only look
// like one.
import { describe, expect, it } from 'vitest';
import {
  MAX_CALENDAR_CANDIDATES, countUpcomingEvents, decodeHtmlEntities, findCalendarLinks, looksLikeIcs, readCalendarName,
  subscribableCalendarUrl, suggestedCalendarName,
} from '@/lib/school/find-calendar-links';

const PAGE = 'https://www.lincoln-elementary.example.org/families/calendar';
const urls = (html: string, page = PAGE) => findCalendarLinks(html, page).map((l) => l.url);

describe('a school page yields the calendars it links to', () => {
  it('turns a relative .ics download link into an absolute address on the school site', () => {
    expect(urls('<a href="/calendar/district-calendar.ics">Download the district calendar</a>'))
      .toEqual(['https://www.lincoln-elementary.example.org/calendar/district-calendar.ics']);
  });

  it('turns a webcal:// subscribe button into an https address', () => {
    expect(urls('<a class="btn" href="webcal://www.lincoln-elementary.example.org/cal/feed?id=12">Subscribe</a>'))
      .toEqual(['https://www.lincoln-elementary.example.org/cal/feed?id=12']);
  });

  it('keeps the words a link says on the page as its label', () => {
    const [link] = findCalendarLinks('<a href="/events.ics"><span class="icon"></span> Athletics &amp; Activities</a>', PAGE);
    expect(link).toMatchObject({ kind: 'ics', label: 'Athletics & Activities' });
  });

  it('finds a WordPress events export marked with ?ical=1', () => {
    expect(urls('<a href="https://school.example.org/events/?ical=1" title="Export Events">+ Export Events</a>'))
      .toEqual(['https://school.example.org/events/?ical=1']);
  });

  it('finds a district site handler that serves an iCal feed', () => {
    expect(urls('<a href="/site/handlers/icalfeed.ashx?MIID=1234">iCal feed</a>'))
      .toEqual(['https://www.lincoln-elementary.example.org/site/handlers/icalfeed.ashx?MIID=1234']);
  });

  it('finds an events app path with an /ical/ segment', () => {
    expect(urls('<a href="/apps/events/ical/?id=0">Subscribe to calendar</a>'))
      .toEqual(['https://www.lincoln-elementary.example.org/apps/events/ical/?id=0']);
  });

  it('finds an export link that asks for format=ical', () => {
    expect(urls('<a href="https://cms.example.net/calendar/export?format=ical&amp;cal=42">Add to my calendar</a>'))
      .toEqual(['https://cms.example.net/calendar/export?format=ical&cal=42']);
  });

  it('turns a Google Calendar embed into the public iCal address of each calendar it shows', () => {
    const html = '<iframe title="School year" src="https://calendar.google.com/calendar/embed?src=lincoln.pta%40gmail.com&amp;src=en.usa%23holiday%40group.v.calendar.google.com&amp;ctz=America%2FChicago" width="800"></iframe>';
    const found = findCalendarLinks(html, PAGE);
    expect(found.map((l) => l.url)).toEqual([
      'https://calendar.google.com/calendar/ical/lincoln.pta%40gmail.com/public/basic.ics',
      'https://calendar.google.com/calendar/ical/en.usa%23holiday%40group.v.calendar.google.com/public/basic.ics',
    ]);
    expect(found.every((l) => l.kind === 'google' && l.label === 'School year')).toBe(true);
  });

  it('reads the older www.google.com embed and the /u/0/ embed the same way', () => {
    expect(urls('<iframe src="https://www.google.com/calendar/embed?src=c_abc123%40group.calendar.google.com"></iframe>'))
      .toEqual(['https://calendar.google.com/calendar/ical/c_abc123%40group.calendar.google.com/public/basic.ics']);
    expect(urls('<iframe src="https://calendar.google.com/calendar/u/0/embed?src=lunch.menu@gmail.com"></iframe>'))
      .toEqual(['https://calendar.google.com/calendar/ical/lunch.menu%40gmail.com/public/basic.ics']);
  });

  it('decodes a Google share link whose cid is the calendar id in base64', () => {
    // base64("lincolnparents@gmail.com")
    expect(urls('<a href="https://calendar.google.com/calendar/u/0?cid=bGluY29sbnBhcmVudHNAZ21haWwuY29t">Add the PTA calendar</a>'))
      .toEqual(['https://calendar.google.com/calendar/ical/lincolnparents%40gmail.com/public/basic.ics']);
  });

  it('accepts a Google share link whose cid is the plain calendar id', () => {
    expect(urls('<a href="https://calendar.google.com/calendar/r?cid=band.boosters@gmail.com">Band</a>'))
      .toEqual(['https://calendar.google.com/calendar/ical/band.boosters%40gmail.com/public/basic.ics']);
  });

  it('keeps a Google iCal address the school already published', () => {
    expect(urls('<a href="https://calendar.google.com/calendar/ical/sports%40school.example.org/public/basic.ics">iCal</a>'))
      .toEqual(['https://calendar.google.com/calendar/ical/sports%40school.example.org/public/basic.ics']);
  });

  it('turns a published Outlook calendar page into its .ics twin', () => {
    expect(urls('<a href="https://outlook.office365.com/owa/calendar/0a1b2c@lincoln.example.org/3d4e5f/calendar.html">Board meetings</a>'))
      .toEqual(['https://outlook.office365.com/owa/calendar/0a1b2c@lincoln.example.org/3d4e5f/calendar.ics']);
    // A personal Outlook.com calendar publishes under three segments.
    expect(urls('<a href="https://outlook.live.com/owa/calendar/00000000-0000-0000-0000-000000000000/abcd/cid-1234/calendar.html">Family</a>'))
      .toEqual(['https://outlook.live.com/owa/calendar/00000000-0000-0000-0000-000000000000/abcd/cid-1234/calendar.ics']);
    expect(urls('<a href="https://outlook.office.com/owa/calendar/aa@school.example.org/bb/reachcalendar.html">Events</a>'))
      .toEqual(['https://outlook.office.com/owa/calendar/aa@school.example.org/bb/reachcalendar.ics']);
  });

  it('finds a calendar address written into a script with escaped slashes', () => {
    expect(urls('<script>window.cfg = {"feed":"https:\\/\\/feeds.example.net\\/lincoln\\/all.ics"};</script>'))
      .toEqual(['https://feeds.example.net/lincoln/all.ics']);
  });

  it('finds a calendar address shown in a copy-this-link box', () => {
    expect(urls('<input readonly value="webcal://calendars.example.net/school/42.ics">'))
      .toEqual(['https://calendars.example.net/school/42.ics']);
  });

  it('decodes entities inside an address', () => {
    expect(urls('<a href="https:&#x2F;&#x2F;cal.example.net&#47;feed.ics">Feed</a>')).toEqual(['https://cal.example.net/feed.ics']);
    expect(decodeHtmlEntities('a &amp; b &lt;c&gt; &#39;d&#39;')).toBe("a & b <c> 'd'");
  });

  it('resolves relative links against the page’s base href', () => {
    expect(urls('<head><base href="https://cdn.example.net/site/"></head><a href="cal/term.ics">Term dates</a>'))
      .toEqual(['https://cdn.example.net/site/cal/term.ics']);
  });

  it('lists a calendar once however many times the page links it', () => {
    const html = '<a href="/a.ics">Top</a><a href="/a.ics">Bottom</a><a href="webcal://www.lincoln-elementary.example.org/a.ics">Subscribe</a>';
    expect(urls(html)).toEqual(['https://www.lincoln-elementary.example.org/a.ics']);
  });

  it('stops at the most calendars one page may yield', () => {
    const html = Array.from({ length: 20 }, (_, i) => `<a href="/cal-${i}.ics">Cal ${i}</a>`).join('');
    expect(findCalendarLinks(html, PAGE)).toHaveLength(MAX_CALENDAR_CANDIDATES);
  });

  it('ignores ordinary pages, files and other Google and Microsoft links', () => {
    const html = [
      '<a href="/about">About us</a>', '<a href="/calendar">Calendar</a>', '<a href="/files/calendar-2026.pdf">Calendar PDF</a>',
      '<img src="/images/calendar.png">', '<a href="mailto:office@school.example.org">Email</a>', '<a href="javascript:void(0)">Menu</a>',
      '<a href="https://maps.google.com/?q=Lincoln+Elementary">Map</a>', '<a href="https://www.google.com/search?q=ical">Search</a>',
      '<a href="https://outlook.office365.com/mail/inbox">Staff mail</a>', '<a href="https://calendar.google.com/calendar/embed">Empty embed</a>',
      '<a href="tel:+15555550100">Call</a>', '<link rel="stylesheet" href="/css/calendar.css">',
    ].join('\n');
    expect(urls(html)).toEqual([]);
  });

  it('ignores a calendar link that points at a private or local host', () => {
    const html = '<a href="http://192.168.1.20/cal.ics">LAN</a><a href="http://localhost:8080/cal.ics">Local</a><a href="webcal://intranet/cal.ics">Intranet</a><a href="http://169.254.169.254/latest.ics">Meta</a>';
    expect(urls(html)).toEqual([]);
  });

  it('ignores a calendar link that carries a user name or password', () => {
    expect(urls('<a href="https://admin:secret@cal.example.net/feed.ics">Feed</a>')).toEqual([]);
  });

  it('returns nothing for an empty or non-HTML page', () => {
    expect(findCalendarLinks('', PAGE)).toEqual([]);
    expect(findCalendarLinks('just some words about the school year', PAGE)).toEqual([]);
    expect(findCalendarLinks(undefined as unknown as string, PAGE)).toEqual([]);
  });
});

describe('a pasted calendar link', () => {
  it('becomes the address a subscription fetches', () => {
    expect(subscribableCalendarUrl('webcal://p12-caldav.example.net/published/2/abc')).toEqual({ url: 'https://p12-caldav.example.net/published/2/abc', kind: 'ics' });
    expect(subscribableCalendarUrl('https://calendar.google.com/calendar/embed?src=c_99%40group.calendar.google.com&ctz=Europe%2FLondon'))
      .toEqual({ url: 'https://calendar.google.com/calendar/ical/c_99%40group.calendar.google.com/public/basic.ics', kind: 'google' });
    expect(subscribableCalendarUrl('  https://school.example.org/term.ics  ')).toEqual({ url: 'https://school.example.org/term.ics', kind: 'ics' });
  });

  it('is refused when it is not a calendar or not a public web address', () => {
    expect(subscribableCalendarUrl('https://school.example.org/about')).toBeNull();
    expect(subscribableCalendarUrl('file:///etc/calendar.ics')).toBeNull();
    expect(subscribableCalendarUrl('http://127.0.0.1/cal.ics')).toBeNull();
    expect(subscribableCalendarUrl('')).toBeNull();
  });
});

describe('a calendar file is read for the preview', () => {
  const ICS = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Lincoln Elementary\\, District Calendar', 'BEGIN:VEVENT', 'UID:1', 'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');

  it('tells an iCalendar file from a web page', () => {
    expect(looksLikeIcs(ICS)).toBe(true);
    expect(looksLikeIcs('\uFEFF  BEGIN:VCALENDAR\nEND:VCALENDAR')).toBe(true);
    expect(looksLikeIcs('<!doctype html><html>BEGIN:VCALENDAR</html>')).toBe(false);
  });

  it('reads the calendar’s own name, unescaped', () => {
    expect(readCalendarName(ICS)).toBe('Lincoln Elementary, District Calendar');
    expect(readCalendarName('BEGIN:VCALENDAR\nEND:VCALENDAR')).toBeNull();
  });

  it('counts the events still ahead, a series once, and nothing cancelled', () => {
    const now = new Date('2026-12-18T12:00:00Z');
    expect(countUpcomingEvents([
      { startsAt: '2026-11-01T09:00:00Z' },
      { startsAt: '2027-01-06T09:00:00Z' },
      { startsAt: '2026-12-18T08:00:00Z', endsAt: '2026-12-18T15:00:00Z' },
      { startsAt: '2026-09-01T09:00:00Z', recurrenceRule: 'FREQ=WEEKLY' },
      { startsAt: '2027-02-01T09:00:00Z', status: 'cancelled' },
    ], now)).toBe(3);
  });

  it('names a subscription by the calendar, then the link, then the school site', () => {
    expect(suggestedCalendarName({ calendarName: 'District', label: 'Subscribe', pageUrl: PAGE, fallback: 'School calendar' })).toBe('District');
    expect(suggestedCalendarName({ calendarName: null, label: 'Athletics', pageUrl: PAGE, fallback: 'School calendar' })).toBe('Athletics');
    expect(suggestedCalendarName({ calendarName: null, label: null, pageUrl: PAGE, fallback: 'School calendar' })).toBe('lincoln-elementary.example.org');
    expect(suggestedCalendarName({ calendarName: null, label: null, pageUrl: null, fallback: 'School calendar' })).toBe('School calendar');
  });
});
