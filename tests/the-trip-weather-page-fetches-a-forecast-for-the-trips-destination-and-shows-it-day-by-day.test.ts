// components/vacations/trip-weather.tsx — the Weather tab of a trip
// (app/(app)/dashboard/vacations/[id]/weather/page.tsx). It lists the cached
// Open-Meteo snapshots that fall inside the trip, one card per day, with the
// packing advice they imply. Its controls: the location box (defaults to the
// trip's destination), the Fetch button that POSTs to /api/vacations/weather
// and re-reads the snapshots, and the retry on the read-error state.
//
// The REAL TripWeather, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// app context, toast, the locale provider, the UI primitives and the network
// (`fetch`, standing in for the API route: on success it writes the rows the
// route would upsert, so the component's own re-read is what brings them on
// screen).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as
// the user sees it (as tests/contacts-current-read-state.test.ts does).
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    LoadingBlock: () => el('div', { role: 'status' }, 'Loading'),
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { TripWeather } = await import('@/components/vacations/trip-weather');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const TRIP_ID = '7a7a7a7a-0000-4000-8000-000000000001';
const TRIP = { id: TRIP_ID, family_id: FAMILY, title: 'Autumn break', destination: 'Paris', start_date: '2026-10-12', end_date: '2026-10-13' };

type Day = { forecast_date: string; weather_code: number; temp_high_c: number; temp_low_c: number; precip_prob: number };
const snapshot = (n: number, label: string, day: Day, fetchedAt: string) => ({
  id: `5e5e5e5e-0000-4000-8000-${String(n).padStart(12, '0')}`,
  family_id: FAMILY, vacation_id: TRIP_ID, location_label: label, latitude: 0, longitude: 0,
  precip_mm: null, wind_kph: null, summary: null, fetched_at: fetchedAt, ...day,
});

// Paris: a rainy Monday, a clear Tuesday. Lyon: overcast, then storms.
const PARIS_DAYS: Day[] = [
  { forecast_date: '2026-10-12', weather_code: 61, temp_high_c: 18, temp_low_c: 10, precip_prob: 70 },
  { forecast_date: '2026-10-13', weather_code: 0, temp_high_c: 20, temp_low_c: 12, precip_prob: 10 },
];
const LYON_DAYS: Day[] = [
  { forecast_date: '2026-10-12', weather_code: 3, temp_high_c: 15, temp_low_c: 8, precip_prob: 20 },
  { forecast_date: '2026-10-13', weather_code: 95, temp_high_c: 17, temp_low_c: 9, precip_prob: 40 },
];

let db: ReturnType<typeof createInMemorySupabase>;
let nextId = 100;

type Reply = { ok: boolean; body: Record<string, unknown> };
let reply: (location: string) => Reply | Promise<Reply>;
const fetchMock = vi.fn(async (_url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
  const { location } = JSON.parse(init.body) as { location: string };
  const r = await reply(location);
  return { ok: r.ok, json: async () => r.body };
});

/** What the route does for a found place: upsert that place's days. */
function routeWrites(label: string, days: Day[]): Reply {
  db.seed('vacation_weather_snapshots', days.map((day) => snapshot(nextId++, label, day, '2026-10-10T15:00:00Z')));
  return { ok: true, body: { snapshots: days.length, location: label } };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  nextId = 100;
  reply = (location) => ({ ok: false, body: { error: `unexpected ${location}` } });
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(TripWeather, { vacationId: TRIP_ID }));
const inputs = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'input');
/** The location box: the screen's one text field, next to the map pin. */
function locationBox(tree: ReactNode): Node {
  const all = inputs(tree);
  expect(all).toHaveLength(1);
  return all[0];
}
const fetchButton = (tree: ReactNode) => byName(tree, t('tripWeather.fetch'), 'button');
/** The day cards, as the user reads them: date, emoji, label, temperatures. */
const cards = (tree: ReactNode) => nodes(tree)
  .filter((node) => node.type === 'div' && String(node.props.className).includes('rounded-2xl border border-border bg-surface/40'))
  .map((node) => text(node));
const sentBodies = () => fetchMock.mock.calls.map(([url, init]) => ({ url, method: init.method, body: JSON.parse(init.body) as unknown }));

function seedParis() {
  db.seed('vacations', [TRIP]);
  db.seed('vacation_weather_snapshots', PARIS_DAYS.map((day, i) => snapshot(i + 1, 'Paris', day, '2026-10-09T08:00:00Z')));
}

describe('the trip weather page', () => {
  it('shows the cached forecast for the trip, one card per day, with its advice', () => {
    seedParis();
    const tree = screen();
    expect(text(nodes(tree).find((node) => node.type === 'h2'))).toContain(t('tripWeather.weatherIntelligence'));
    const shown = cards(tree);
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain('Rain');
    expect(shown[0]).toContain('64°'); // 18 °C
    expect(shown[0]).toContain('💧 70%');
    expect(shown[1]).toContain('Clear');
    expect(has(tree, 'Rain likely — pack umbrellas and rain jackets.')).toBe(true);
    expect(has(tree, `${t('tripWeather.forecastFor')} Paris`)).toBe(true);
  });

  it('CONTROL-8451F923F467 a failed read shows the error with a retry that re-reads the trip and its snapshots', async () => {
    seedParis();
    h.readErrors = { vacation_weather_snapshots: 'network down' };
    const broken = screen();
    const alert = nodes(broken).find((node) => node.props.role === 'alert');
    expect(alert).toBeTruthy();
    expect(text(alert)).toContain(t('tripWeather.couldNotLoadTripWeather'));
    // Fails closed: no stale cards and no Fetch while the read is broken.
    expect(cards(broken)).toHaveLength(0);
    expect(inputs(broken)).toHaveLength(0);

    await click(byName(broken, 'Try again', 'button'));

    expect([...h.refreshes].sort()).toEqual(['vacation_weather_snapshots', 'vacations']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(cards(healed)).toHaveLength(2);
  });

  it('CONTROL-9866275D1929 the location box offers the trip destination and fetches the place the user types instead', async () => {
    seedParis();
    let tree = screen();
    const box = locationBox(tree);
    // Empty until typed, with the trip's destination as the hint.
    expect(box.props.value).toBe('');
    expect(box.props.placeholder).toBe('Paris');

    change(box, '  Lyon, France  ');
    tree = screen();
    expect(locationBox(tree).props.value).toBe('  Lyon, France  ');

    reply = (location) => routeWrites('Lyon', location === 'Lyon, France' ? LYON_DAYS : []);
    await click(fetchButton(tree));

    // The typed place, trimmed, not the destination the trip carries.
    expect(sentBodies()).toEqual([{ url: '/api/vacations/weather', method: 'POST', body: { vacationId: TRIP_ID, location: 'Lyon, France' } }]);
    expect(h.toasts.success).toEqual([t('tripWeather.updatedFor', { location: 'Lyon' })]);
    tree = screen();
    expect(cards(tree).some((card) => card.includes('Thunderstorm'))).toBe(true);
    // What the user typed stays in the box.
    expect(locationBox(tree).props.value).toBe('  Lyon, France  ');
  });

  it('CONTROL-9866275D1929 fetching a different place replaces the old place\'s forecast on screen instead of mixing the two', async () => {
    seedParis();
    let tree = screen();
    expect(cards(tree)).toHaveLength(2);
    change(locationBox(tree), 'Lyon');
    tree = screen();
    reply = (location) => routeWrites(location, LYON_DAYS);
    await click(fetchButton(tree));
    expect(h.toasts.success).toEqual([t('tripWeather.updatedFor', { location: 'Lyon' })]);

    tree = screen();
    // One card per trip day, and they are Lyon's: overcast, then storms.
    const shown = cards(tree);
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain('Overcast');
    expect(shown[1]).toContain('Thunderstorm');
    expect(shown.some((card) => card.includes('Rain') || card.includes('Clear'))).toBe(false);
    // Paris's rain advice is not Lyon's, and the footer names the place fetched.
    expect(has(tree, 'Rain likely — pack umbrellas and rain jackets.')).toBe(false);
    expect(has(tree, 'Thunderstorms expected — keep an indoor backup plan.')).toBe(true);
    expect(has(tree, `${t('tripWeather.forecastFor')} Lyon`)).toBe(true);
    expect(has(tree, `${t('tripWeather.forecastFor')} Paris`)).toBe(false);
  });

  it('CONTROL-9866275D1929 a blank location box on a trip with no destination asks for one and sends nothing', async () => {
    db.seed('vacations', [{ ...TRIP, destination: null }]);
    let tree = screen();
    expect(locationBox(tree).props.placeholder).toBe('Destination');
    change(locationBox(tree), '   ');
    tree = screen();
    await click(fetchButton(tree));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('tripWeather.enterADestinationToFetch')]);
    tree = screen();
    expect(has(tree, t('tripWeather.noForecastYet'))).toBe(true);
    expect(fetchButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-F3C85A9C10CB the Fetch button pulls the destination forecast, shows it pending, and puts the new days on screen', async () => {
    db.seed('vacations', [TRIP]);
    let tree = screen();
    expect(has(tree, t('tripWeather.noForecastYet'))).toBe(true);
    const button = fetchButton(tree);
    expect(button.props.type).toBe('button');
    expect(text(button).trim()).toBe('Fetch');
    expect(button.props.disabled).toBe(false);

    let release: () => void = () => {};
    reply = (location) => new Promise<Reply>((resolve) => { release = () => resolve(routeWrites(location, PARIS_DAYS)); });
    const pending = click(button);
    await settle();
    tree = screen();
    // While the request runs the button is busy and cannot be pressed again.
    expect(fetchButton(tree).props.disabled).toBe(true);
    expect(fetchButton(tree).props['data-loading']).toBe(true);

    release();
    await pending;

    // The box was left blank, so the trip's destination is what was asked for.
    expect(sentBodies()).toEqual([{ url: '/api/vacations/weather', method: 'POST', body: { vacationId: TRIP_ID, location: 'Paris' } }]);
    expect(h.toasts.success).toEqual([t('tripWeather.updatedFor', { location: 'Paris' })]);
    expect(h.refreshes).toEqual(['vacation_weather_snapshots']);
    tree = screen();
    expect(fetchButton(tree).props.disabled).toBe(false);
    expect(has(tree, t('tripWeather.noForecastYet'))).toBe(false);
    expect(cards(tree)).toHaveLength(2);
    expect(has(tree, `${t('tripWeather.forecastFor')} Paris`)).toBe(true);
  });

  it('CONTROL-F3C85A9C10CB a refused fetch shows the route error, a network failure says so, and the screen keeps its forecast', async () => {
    seedParis();
    let tree = screen();
    reply = () => ({ ok: false, body: { error: t('weather.weatherServiceIsTemporarilyUnavailable') } });
    await click(fetchButton(tree));
    expect(h.toasts.error).toEqual([t('weather.weatherServiceIsTemporarilyUnavailable')]);
    expect(h.toasts.success).toEqual([]);
    expect(h.refreshes).toEqual([]);

    tree = screen();
    expect(fetchButton(tree).props.disabled).toBe(false);
    reply = () => { throw new TypeError('Failed to fetch'); };
    await click(fetchButton(tree));
    expect(h.toasts.error).toEqual([t('weather.weatherServiceIsTemporarilyUnavailable'), t('tripWeather.networkError')]);

    tree = screen();
    expect(fetchButton(tree).props.disabled).toBe(false);
    expect(cards(tree)).toHaveLength(2);
    expect(cards(tree)[0]).toContain('Rain');
  });
});
