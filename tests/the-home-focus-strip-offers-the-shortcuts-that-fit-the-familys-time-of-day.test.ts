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
// A chip to a feature the site has switched Off in Tier & Features is left
// out, as the sidebar leaves it out (components/app/nav-shared.tsx): its page
// answers 404 (requireFeature).
//
// The REAL TimeOfDayFocus with the real phase engine (lib/home/time-of-day.ts),
// role surface (lib/ui/role-surface.ts) and tier reader
// (lib/server/feature-tiers.ts), rendered with tests/helpers/module-harness.tsx
// against the real catalogues. Only module boundaries are replaced: next/link
// (a plain <a>), the request's locale and the request's Supabase client (an
// InMemorySupabase holding the app_settings row).
import { existsSync } from 'node:fs';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BookOpen, CalendarClock, CalendarDays, CloudSun, GraduationCap, ListChecks, MessageCircle,
  Moon, ShoppingCart, Sparkles, Sun, Sunrise, Sunset, UtensilsCrossed,
} from 'lucide-react';
import { isWithheldFromGuest } from '@/lib/auth/guest-scope';
import type { MemberRole } from '@/lib/constants/roles';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
/** The language the request resolved to, as lib/i18n/server would answer. */
const request = vi.hoisted(() => ({ locale: 'en-US', client: null as unknown, outside: null as Error | null }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/i18n/server', async () => {
  const { getRawMessages, translate } = await import('@/lib/i18n/messages');
  return {
    getTranslations: async () => (key: string, params?: Record<string, string | number>) =>
      translate(getRawMessages(request.locale as never), key, params),
  };
});

vi.mock('@/lib/supabase/server', () => ({
  // `outside` is what next/headers throws when there is no request to read.
  createServer: async () => { if (request.outside) throw request.outside; return request.client; },
}));

const { TimeOfDayFocus } = await import('@/components/home/time-of-day-focus');

type Props = Parameters<typeof TimeOfDayFocus>[0];
/** What the strip puts on Home: its tree, or null when it draws nothing. */
async function strip(props: Props): Promise<ReactNode> {
  const element = await TimeOfDayFocus(props);
  return element === null ? null : render(h.hooks, element);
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

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;
const logged = vi.spyOn(console, 'error');

/** What a site admin saved on /admin/tier-features: catalogue key → tier. */
function switches(overrides: Record<string, 'off' | 'free' | 'basic' | 'plus'>) {
  db.seed('app_settings', [{ key: 'feature_tiers', value: overrides }]);
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  request.locale = 'en-US';
  request.outside = null;
  db = createInMemorySupabase();
  faultOn = null;
  request.client = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  logged.mockReset().mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  resetHookSlots(h.hooks);
  logged.mockReset();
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

  it('CONTROL-CFB8E9DC0349 a chip to a feature the site has switched off is not offered, and the others stay', async () => {
    // Journal is Off: /dashboard/journal answers 404 (requireFeature), so the
    // night strip does not send anyone there.
    switches({ journal: 'off' });
    const night = await strip({ ...NIGHT, role: 'parent' });
    expect(chips(night)).toEqual([
      ['Tomorrow’s plan', '/dashboard/calendar'],
      ['Get ready', '/dashboard/moments'],
    ]);
    expect(allByName(night, 'Reflect')).toHaveLength(0);
    expect(heading(night)).toBe('Focus now · Set up tomorrow, then rest.');
    // The read that decided it: the one settings row, by its key.
    expect(db.log.map((entry) => entry.table)).toEqual(['app_settings']);

    // Meals and School are Off too: the evening keeps the two that are left,
    // in their order, for a child as for a parent.
    db.table('app_settings')[0].value = { journal: 'off', meals: 'off', school: 'off' };
    const evening = await strip({ ...EVENING, role: 'child' });
    expect(chips(evening)).toEqual([
      ['Tomorrow’s plan', '/dashboard/calendar'],
      ['Open tasks', '/dashboard/todos'],
    ]);
    // Midday loses only Dinner plan; a feature that is on is untouched.
    const midday = await strip({ ...MIDDAY, role: 'guest' });
    expect(chips(midday)).toEqual([
      ['Open tasks', '/dashboard/todos'],
      ['Family messages', '/dashboard/messages'],
      ['Shopping list', '/dashboard/grocery'],
    ]);
    expect(logged).not.toHaveBeenCalled();
  });

  it('the strip is not drawn when every shortcut of the hour is switched off', async () => {
    switches({ calendar: 'off', weather: 'off', school: 'off', 'todo-lists': 'off' });
    const morning = await strip({ ...MORNING, role: 'parent' });
    expect(morning).toBeNull();
    // The same switches leave midday three chips, so the strip is back.
    const midday = await strip({ ...MIDDAY, role: 'parent' });
    expect(chips(midday)).toEqual([
      ['Family messages', '/dashboard/messages'],
      ['Shopping list', '/dashboard/grocery'],
      ['Dinner plan', '/dashboard/meals'],
    ]);
    expect(heading(midday)).toBe('Focus now · Keep the day moving — knock out what’s open.');
  });

  it('a feature moved to a paid plan keeps its chip, and a failed settings read keeps them all', async () => {
    // Plus-only School is still a link: its page sends a family below the plan
    // to the upgrade screen, which is the answer, not a dead end.
    switches({ school: 'plus', weather: 'basic' });
    const paid = await strip({ ...MORNING, role: 'parent' });
    expect(chips(paid)).toEqual([
      ['Today’s schedule', '/dashboard/calendar'],
      ['Weather', '/dashboard/weather'],
      ['School & activities', '/dashboard/school'],
      ['Open tasks', '/dashboard/todos'],
    ]);

    // The settings row says Journal is Off, but it cannot be read: the strip
    // shows the catalogue's defaults rather than nothing, and does not throw.
    db.table('app_settings')[0].value = { journal: 'off' };
    const asked: string[] = [];
    faultOn = (table) => { asked.push(table); return { code: '57014', message: 'canceling statement due to statement timeout' }; };
    const night = await strip({ ...NIGHT, role: 'parent' });
    expect(asked).toEqual(['app_settings']);
    expect(chips(night)).toEqual([
      ['Tomorrow’s plan', '/dashboard/calendar'],
      ['Get ready', '/dashboard/moments'],
      ['Reflect', '/dashboard/journal'],
    ]);
    // The failure is on the record, once, with the database's own words.
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith('[feature-tiers] override read failed', expect.objectContaining({ message: 'canceling statement due to statement timeout' }));
  });

  it('a strip rendered with no request to read the switches from keeps every chip and says so in the log', async () => {
    switches({ journal: 'off' });
    request.outside = new Error('`cookies` was called outside a request scope.');
    const night = await strip({ ...NIGHT, role: 'parent' });
    expect(chips(night)).toEqual([
      ['Tomorrow’s plan', '/dashboard/calendar'],
      ['Get ready', '/dashboard/moments'],
      ['Reflect', '/dashboard/journal'],
    ]);
    expect(db.log).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith('[time-of-day-focus] feature switches could not be read; showing every shortcut', request.outside);

    // With the request back, the same switch takes Reflect away again.
    request.outside = null;
    expect(chips(await strip({ ...NIGHT, role: 'parent' })).map(([name]) => name)).toEqual(['Tomorrow’s plan', 'Get ready']);
  });
});
