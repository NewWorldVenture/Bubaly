// components/home/time-of-day-focus.tsx — the "Focus now" strip on Home
// (app/(app)/home/page.tsx mounts it as
// `<TimeOfDayFocus role={me.role} timezone={tz} />`). It is a server render:
// a heading for the reader's role, a line for the family's hour, and a row of
// chips. Each chip is the one control here: a link to the page that matters at
// this time of day (morning: schedule, weather, school, tasks; midday: tasks,
// messages, shopping, dinner; evening: dinner, tomorrow, school, tasks; night:
// tomorrow, get ready, reflect). Nothing is written, so there is no role to
// refuse: every role reads the strip, and none of the nine pages is withheld
// from a guest (lib/auth/guest-scope.ts).
//
// The REAL TimeOfDayFocus with the real phase engine (lib/home/time-of-day.ts)
// and role surface (lib/ui/role-surface.ts), rendered with
// tests/helpers/module-harness.tsx against the real catalogues. Only module
// boundaries are replaced: next/link (a plain <a>) and the request's locale.
import { existsSync } from 'node:fs';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BookOpen, CalendarClock, CalendarDays, CloudSun, GraduationCap, ListChecks, MessageCircle,
  Moon, ShoppingCart, Sparkles, Sun, Sunrise, Sunset, UtensilsCrossed,
} from 'lucide-react';
import { isWithheldFromGuest } from '@/lib/auth/guest-scope';
import type { MemberRole } from '@/lib/constants/roles';
import { allByName, byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
/** The language the request resolved to, as lib/i18n/server would answer. */
const request = vi.hoisted(() => ({ locale: 'en-US' }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/i18n/server', async () => {
  const { getRawMessages, translate } = await import('@/lib/i18n/messages');
  return {
    getTranslations: async () => (key: string, params?: Record<string, string | number>) =>
      translate(getRawMessages(request.locale as never), key, params),
  };
});

const { TimeOfDayFocus } = await import('@/components/home/time-of-day-focus');

type Props = Parameters<typeof TimeOfDayFocus>[0];
async function strip(props: Props): Promise<ReactNode> {
  return render(h.hooks, await TimeOfDayFocus(props));
}

const links = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.type === 'a');
/** Each chip as the reader meets it: its name and where it goes, in order. */
const chips = (tree: ReactNode) => links(tree).map((link) => [text(link).trim(), link.props.href]);
/** The icon a chip draws before its label. */
const iconOf = (link: Node) => nodes(link.props.children as ReactNode)[0];
/** The line above the chips: the heading and the hour's sentence. */
const heading = (tree: ReactNode) => text(nodes(tree).filter((node) => node.type === 'p')[0]);
/** The round badge beside the heading. */
const phaseIcon = (tree: ReactNode) => nodes(nodes(tree).filter((node) => node.type === 'span')[0].props.children as ReactNode)[0];

/** The App Router page a chip's href lands on, so a chip to nowhere fails. */
const routeExists = (href: string) => existsSync(`app/(app)${href}/page.tsx`);

// One instant, four family clocks: 03:30 in UTC (night), 05:30 in Berlin
// (morning), 12:30 in Tokyo (midday) and 20:30 the evening before in Los
// Angeles. The zone is the family's, handed in by the page, so the answers do
// not depend on the zone this suite runs in.
const INSTANT = new Date('2026-06-15T03:30:00Z');
const NIGHT = { now: INSTANT, timezone: 'UTC' };
const MORNING = { now: INSTANT, timezone: 'Europe/Berlin' };
const MIDDAY = { now: INSTANT, timezone: 'Asia/Tokyo' };
const EVENING = { now: INSTANT, timezone: 'America/Los_Angeles' };

/** Tokyo has no summer time: local hour `hour` is nine hours ahead of UTC. */
const tokyo = (hour: number, minute: number) => ({ now: new Date(Date.UTC(2026, 5, 15, hour - 9, minute)), timezone: 'Asia/Tokyo' });

beforeEach(() => {
  resetHookSlots(h.hooks);
  request.locale = 'en-US';
});
afterEach(() => {
  vi.useRealTimers();
  resetHookSlots(h.hooks);
});

describe('the home focus strip', () => {
  it('CONTROL-CFB8E9DC0349 each focus chip is a link named for its shortcut that opens that shortcut’s page', async () => {
    const morning = await strip({ ...MORNING, role: 'parent' });
    expect(chips(morning)).toEqual([
      ['Today’s schedule', '/dashboard/calendar'],
      ['Weather', '/dashboard/weather'],
      ['School & activities', '/dashboard/school'],
      ['Open tasks', '/dashboard/todos'],
    ]);
    const midday = await strip({ ...MIDDAY, role: 'parent' });
    expect(chips(midday)).toEqual([
      ['Open tasks', '/dashboard/todos'],
      ['Family messages', '/dashboard/messages'],
      ['Shopping list', '/dashboard/grocery'],
      ['Dinner plan', '/dashboard/meals'],
    ]);
    const evening = await strip({ ...EVENING, role: 'parent' });
    expect(chips(evening)).toEqual([
      ['Dinner plan', '/dashboard/meals'],
      ['Tomorrow’s plan', '/dashboard/calendar'],
      ['School & activities', '/dashboard/school'],
      ['Open tasks', '/dashboard/todos'],
    ]);
    const night = await strip({ ...NIGHT, role: 'parent' });
    expect(chips(night)).toEqual([
      ['Tomorrow’s plan', '/dashboard/calendar'],
      ['Get ready', '/dashboard/moments'],
      ['Reflect', '/dashboard/journal'],
    ]);

    // Every chip is found by its accessible name, once, and is a plain link:
    // no button inside it, no handler of its own, nothing but its href.
    const weather = byName(morning, 'Weather', 'a');
    expect(weather).toBe(links(morning)[1]);
    expect(allByName(morning, 'Weather')).toHaveLength(1);
    expect(weather.props.href).toBe('/dashboard/weather');
    expect(weather.props.onClick).toBeUndefined();
    const everyLink = [...links(morning), ...links(midday), ...links(evening), ...links(night)];
    expect(everyLink).toHaveLength(15);
    expect(nodes([morning, midday, evening, night]).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(everyLink.filter((link) => nodes(link.props.children as ReactNode).some((node) => node.type === 'a' || node.type === 'button'))).toHaveLength(0);
    expect(everyLink.filter((link) => !text(link).trim())).toHaveLength(0);

    // The nine places the chips go are all real pages, and none is one a guest
    // is sent away from, so no reader is handed a chip that bounces.
    const destinations = [...new Set(everyLink.map((link) => String(link.props.href)))].sort();
    expect(destinations).toEqual([
      '/dashboard/calendar', '/dashboard/grocery', '/dashboard/journal', '/dashboard/meals', '/dashboard/messages',
      '/dashboard/moments', '/dashboard/school', '/dashboard/todos', '/dashboard/weather',
    ]);
    expect(destinations.filter(routeExists)).toEqual(destinations);
    expect(destinations.filter(isWithheldFromGuest)).toEqual([]);

    // Each chip carries its own icon, not the fallback sparkle.
    expect(links(morning).map((link) => iconOf(link).type)).toEqual([CalendarClock, CloudSun, GraduationCap, ListChecks]);
    expect(links(midday).map((link) => iconOf(link).type)).toEqual([ListChecks, MessageCircle, ShoppingCart, UtensilsCrossed]);
    expect(links(evening).map((link) => iconOf(link).type)).toEqual([UtensilsCrossed, CalendarDays, GraduationCap, ListChecks]);
    expect(links(night).map((link) => iconOf(link).type)).toEqual([CalendarDays, Sparkles, BookOpen]);
  });

  it('the chips follow the family’s clock, not the server’s, when the page gives no time', async () => {
    // Exactly as Home mounts it: a role and the family's zone, no `now`.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(INSTANT);
    const losAngeles = await strip({ role: 'adult', timezone: 'America/Los_Angeles' });
    expect(chips(losAngeles).map(([name]) => name)).toEqual(['Dinner plan', 'Tomorrow’s plan', 'School & activities', 'Open tasks']);
    expect(heading(losAngeles)).toBe('Your focus · Wind down and get a head start on tomorrow.');
    const berlin = await strip({ role: 'adult', timezone: 'Europe/Berlin' });
    expect(chips(berlin).map(([name]) => name)).toEqual(['Today’s schedule', 'Weather', 'School & activities', 'Open tasks']);
    expect(heading(berlin)).toBe('Your focus · Here’s the day ahead — get everyone out the door.');

    // The clock moves on and the next render moves with it: 12:30 in Berlin.
    vi.setSystemTime(new Date('2026-06-15T10:30:00Z'));
    const later = await strip({ role: 'adult', timezone: 'Europe/Berlin' });
    expect(chips(later).map(([name]) => name)).toEqual(['Open tasks', 'Family messages', 'Shopping list', 'Dinner plan']);
  });

  it('the strip changes on the hour: morning from 5, midday from 11, evening from 17, night from 21', async () => {
    const first = async (hour: number, minute: number) => chips(await strip({ ...tokyo(hour, minute), role: 'parent' }))[0][0];
    expect(await first(4, 59)).toBe('Tomorrow’s plan');
    expect(await first(5, 0)).toBe('Today’s schedule');
    expect(await first(10, 59)).toBe('Today’s schedule');
    expect(await first(11, 0)).toBe('Open tasks');
    expect(await first(16, 59)).toBe('Open tasks');
    expect(await first(17, 0)).toBe('Dinner plan');
    expect(await first(20, 59)).toBe('Dinner plan');
    expect(await first(21, 0)).toBe('Tomorrow’s plan');
    expect(await first(0, 0)).toBe('Tomorrow’s plan');
  });

  it('the heading names the hour for the reader: its sentence and its sun or moon', async () => {
    const morning = await strip({ ...MORNING, role: 'parent' });
    expect(heading(morning)).toBe('Focus now · Here’s the day ahead — get everyone out the door.');
    expect(phaseIcon(morning).type).toBe(Sunrise);
    const midday = await strip({ ...MIDDAY, role: 'parent' });
    expect(heading(midday)).toBe('Focus now · Keep the day moving — knock out what’s open.');
    expect(phaseIcon(midday).type).toBe(Sun);
    const evening = await strip({ ...EVENING, role: 'parent' });
    expect(heading(evening)).toBe('Focus now · Wind down and get a head start on tomorrow.');
    expect(phaseIcon(evening).type).toBe(Sunset);
    const night = await strip({ ...NIGHT, role: 'parent' });
    expect(heading(night)).toBe('Focus now · Set up tomorrow, then rest.');
    expect(phaseIcon(night).type).toBe(Moon);
  });

  it('every role reads the same chips under a heading in its own voice, and a child’s are bigger to tap', async () => {
    const headingFor = async (role: MemberRole | null) => heading(await strip({ ...MORNING, role })).split(' · ')[0];
    expect(await headingFor('parent')).toBe('Focus now');
    expect(await headingFor('adult')).toBe('Your focus');
    expect(await headingFor('caregiver')).toBe('Your focus');
    expect(await headingFor('teen')).toBe('Your focus');
    expect(await headingFor('guest')).toBe('Your focus');
    // Either apostrophe: the catalogue writes this one straight.
    expect(await headingFor('child')).toMatch(/^Let[’']s go$/);
    // A member whose role this build does not know reads the adult's wording.
    expect(await headingFor(null)).toBe('Your focus');

    const parent = await strip({ ...MORNING, role: 'parent' });
    const teen = await strip({ ...MORNING, role: 'teen' });
    const child = await strip({ ...MORNING, role: 'child' });
    const guest = await strip({ ...MORNING, role: 'guest' });
    expect(chips(child)).toEqual(chips(parent));
    expect(chips(teen)).toEqual(chips(parent));
    expect(chips(guest)).toEqual(chips(parent));
    expect(chips(parent)).toHaveLength(4);

    const look = (tree: ReactNode) => ({ chip: String(links(tree)[0].props.className), icon: String(iconOf(links(tree)[0]).props.className) });
    expect(look(parent).chip).toContain('gap-1.5 rounded-xl px-3 py-2 text-sm');
    expect(look(parent).icon).toContain('h-4 w-4');
    expect(look(teen).chip).toContain('gap-2 rounded-xl px-3.5 py-2.5 text-sm');
    expect(look(guest).chip).toContain('gap-2 rounded-xl px-3.5 py-2.5 text-sm');
    expect(look(child).chip).toContain('gap-2 rounded-2xl px-4 py-3 text-base');
    expect(look(child).icon).toContain('h-5 w-5');
  });

  it('the heading and the chips are written in the reader’s language', async () => {
    request.locale = 'de-DE';
    const morning = await strip({ ...MORNING, role: 'parent' });
    expect(heading(morning)).toBe('Jetzt wichtig · Das steht heute an — bring alle gut aus dem Haus.');
    expect(chips(morning)).toEqual([
      ['Heutiger Zeitplan', '/dashboard/calendar'],
      ['Wetter', '/dashboard/weather'],
      ['Schule & Aktivitäten', '/dashboard/school'],
      ['Offene Aufgaben', '/dashboard/todos'],
    ]);
    expect(byName(morning, 'Wetter', 'a').props.href).toBe('/dashboard/weather');

    request.locale = 'fr-FR';
    const night = await strip({ ...NIGHT, role: 'child' });
    expect(heading(night)).toBe('C’est parti · Préparez demain, puis reposez-vous.');
    expect(chips(night)).toEqual([
      ['Programme de demain', '/dashboard/calendar'],
      ['Se préparer', '/dashboard/moments'],
      ['Réfléchir', '/dashboard/journal'],
    ]);
  });
});
