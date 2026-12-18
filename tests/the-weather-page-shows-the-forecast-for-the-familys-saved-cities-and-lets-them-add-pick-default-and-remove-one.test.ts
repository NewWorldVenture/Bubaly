// components/modules/weather-module.tsx — the Weather page. It lists the
// family's saved cities (weather_locations) as chips, plus "where you are" when
// the browser shares a position; picks one; and shows its current conditions
// and a Today / 5 / 10 / 14-day forecast. A member adds a city through a
// search panel, makes one city the family default, or removes one.
//
// The REAL WeatherModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// Supabase client, app context, toast, the locale provider, the UI primitives
// (plain host elements), and the network — Open-Meteo's forecast and geocoding
// calls and the browser's geolocation.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import type { Forecast, GeoResult } from '@/lib/weather/open-meteo';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

const net = vi.hoisted(() => ({
  fetchForecast: null as unknown as (lat: number, lon: number, days?: number) => Promise<unknown>,
  geocodeCity: null as unknown as (query: string) => Promise<unknown>,
  reverseGeocode: null as unknown as (lat: number, lon: number) => Promise<unknown>,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The confirm dialog, recording what it asked; it answers `h.confirmAnswer`.
const asked = vi.hoisted(() => [] as Array<{ title: string; body?: string }>);
vi.mock('@/components/ui/confirm', async () => ({
  ...(await import('./helpers/module-harness')).confirmModule(h),
  useConfirm: () => async (request: { title: string; body?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The network: Open-Meteo and BigDataCloud. `weatherInfo` is a pure table and stays real.
vi.mock('@/lib/weather/open-meteo', async (original) => ({
  ...(await original<object>()),
  fetchForecast: (lat: number, lon: number, days?: number) => net.fetchForecast(lat, lon, days),
  geocodeCity: (query: string) => net.geocodeCity(query),
  reverseGeocode: (lat: number, lon: number) => net.reverseGeocode(lat, lon),
}));

const { WeatherModule } = await import('@/components/modules/weather-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

const PARIS = { id: 'loc-paris', family_id: h.app.familyId, created_by: 'user-1', name: 'Paris', admin1: 'Île-de-France', country: 'France', latitude: 48.85, longitude: 2.35, is_default: true, sort_order: 0, created_at: '2026-09-01T00:00:00Z' };
const TOKYO = { id: 'loc-tokyo', family_id: h.app.familyId, created_by: 'user-1', name: 'Tokyo', admin1: 'Tokyo', country: 'Japan', latitude: 35.68, longitude: 139.69, is_default: false, sort_order: 1, created_at: '2026-09-02T00:00:00Z' };

/** A forecast whose numbers say which place it is for: Paris 61°, Tokyo 77°, anywhere else 50°. */
function forecastFor(lat: number): Forecast {
  const base = lat === PARIS.latitude ? 61 : lat === TOKYO.latitude ? 77 : 50;
  const daily = Array.from({ length: 14 }, (_, i) => ({
    date: `2026-10-${String(10 + i).padStart(2, '0')}`,
    code: i === 0 ? 3 : 61,
    tempMax: base + i,
    tempMin: base - 10,
    precipProb: i === 0 ? 40 : 0,
    windMax: 12,
    sunrise: null,
    sunset: null,
  }));
  return { current: { temp: base, feelsLike: base - 2, code: 0, isDay: true, humidity: 55, wind: 8 }, daily, timezone: 'Europe/Paris' };
}

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let forecastCalls: Array<[number, number]>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { weather_locations: { family_id: h.app.familyId, is_default: false, sort_order: 0, created_at: '2026-10-10T15:00:00Z' } } });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  forecastCalls = [];
  asked.length = 0;
  net.fetchForecast = async (lat, lon) => { forecastCalls.push([lat, lon]); return forecastFor(lat); };
  net.geocodeCity = async () => [];
  net.reverseGeocode = async () => null;
  // Node has no geolocation, so by default the page falls back to the family's default city.
  vi.stubGlobal('navigator', {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const screen = () => render(h.hooks, createElement(WeatherModule));
/** Render, let the reads it started answer, and render again, until it is still. */
async function shown(): Promise<ReactNode> {
  for (let i = 0; i < 4; i++) { screen(); await settle(); }
  return screen();
}
async function press(tree: ReactNode, name: string | RegExp): Promise<ReactNode> {
  await click(byName(tree, name, 'button'));
  return shown();
}
const searchBox = (tree: ReactNode): Node => {
  const found = nodes(tree).find((node) => node.type === 'input' && node.props.placeholder === t('weather.searchForACity'));
  if (!found) throw new Error('no city search box');
  return found;
};
const searchPanelOpen = (tree: ReactNode) => nodes(tree).some((node) => node.type === 'input' && node.props.placeholder === t('weather.searchForACity'));
const chip = (tree: ReactNode, name: string) => byName(tree, name, 'button');
const isActiveChip = (node: Node) => String(node.props.className).includes('bg-brand/15');
const forecastRows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li' && String(node.props.className).includes('px-4 py-3'));
const row = (id: string) => db.table('weather_locations').find((r) => r.id === id);

describe('the weather page', () => {
  it('CONTROL-F451262A5F17 a location chip switches the forecast to that place and back', async () => {
    db.seed('weather_locations', [PARIS, TOKYO]);
    let tree = await shown();
    // The default city opens first.
    expect(isActiveChip(chip(tree, 'Paris'))).toBe(true);
    expect(isActiveChip(chip(tree, 'Tokyo'))).toBe(false);
    expect(has(tree, '61°')).toBe(true);
    expect(has(tree, 'Paris, Île-de-France')).toBe(true);

    tree = await press(tree, 'Tokyo');
    expect(forecastCalls.at(-1)).toEqual([TOKYO.latitude, TOKYO.longitude]);
    expect(isActiveChip(chip(tree, 'Tokyo'))).toBe(true);
    expect(isActiveChip(chip(tree, 'Paris'))).toBe(false);
    expect(has(tree, '77°')).toBe(true);
    expect(has(tree, 'Tokyo, Tokyo')).toBe(true);
    expect(has(tree, 'Paris, Île-de-France')).toBe(false);

    tree = await press(tree, 'Paris');
    expect(forecastCalls.at(-1)).toEqual([PARIS.latitude, PARIS.longitude]);
    expect(isActiveChip(chip(tree, 'Paris'))).toBe(true);
    expect(has(tree, 'Paris, Île-de-France')).toBe(true);
  });

  it('a shared position adds a "where you are" chip that opens first, beside the saved cities', async () => {
    db.seed('weather_locations', [PARIS]);
    net.reverseGeocode = async (lat, lon) => ({ name: 'Lyon', admin1: 'Auvergne-Rhône-Alpes', country: 'France', latitude: lat, longitude: lon }) satisfies GeoResult;
    vi.stubGlobal('navigator', {
      geolocation: { getCurrentPosition: (ok: (pos: unknown) => void) => { ok({ coords: { latitude: 45.76, longitude: 4.84 } }); } },
    });
    let tree = await shown();
    expect(isActiveChip(chip(tree, 'Lyon'))).toBe(true);
    expect(forecastCalls.at(-1)).toEqual([45.76, 4.84]);
    expect(has(tree, '50°')).toBe(true);
    // Where-you-are is not a saved city: it offers neither set-default nor remove.
    expect(allByName(tree, t('weather.remove'), 'button')).toHaveLength(0);

    tree = await press(tree, 'Paris');
    expect(has(tree, '61°')).toBe(true);
    expect(allByName(tree, t('weather.remove'), 'button')).toHaveLength(1);
  });

  it('CONTROL-FA3CD1D093C0 the Add city button opens the city search and closes it again', async () => {
    db.seed('weather_locations', [PARIS]);
    let tree = await shown();
    expect(searchPanelOpen(tree)).toBe(false);
    tree = await press(tree, t('weather.addCity'));
    expect(searchPanelOpen(tree)).toBe(true);
    expect(searchBox(tree).props.autoFocus).toBe(true);
    tree = await press(tree, t('weather.addCity'));
    expect(searchPanelOpen(tree)).toBe(false);
  });

  it('CONTROL-96F4D33BC987 CONTROL-93BD30D24EA9 typing a city and submitting the search form lists what the geocoder found', async () => {
    db.seed('weather_locations', [PARIS]);
    const asked: string[] = [];
    net.geocodeCity = async (query) => {
      asked.push(query);
      return [
        { name: 'Springfield', admin1: 'Illinois', country: 'United States', latitude: 39.8, longitude: -89.64 },
        { name: 'Springfield', admin1: null, country: 'Australia', latitude: -33.2, longitude: 151.3 },
      ] satisfies GeoResult[];
    };
    let tree = await press(await shown(), t('weather.addCity'));

    // A blank search does not reach the geocoder.
    await submit(form(tree));
    expect(asked).toEqual([]);

    const box = searchBox(tree);
    expect(box.props).toMatchObject({ inputMode: 'search', enterKeyHint: 'search' });
    change(box, 'Springfield');
    tree = await shown();
    expect(searchBox(tree).props.value).toBe('Springfield');
    // Typed but not yet searched: the hint says what to do.
    expect(has(tree, t('weather.searchToFindACityTo'))).toBe(true);

    await submit(form(tree));
    tree = await shown();
    expect(asked).toEqual(['Springfield']);
    expect(allByName(tree, 'Springfield, Illinois, United States', 'button')).toHaveLength(1);
    expect(allByName(tree, 'Springfield, Australia', 'button')).toHaveLength(1);
    expect(has(tree, t('weather.searchToFindACityTo'))).toBe(false);
  });

  it('CONTROL-F26F7935EB9A the Search button submits the form and shows it is busy while the geocoder answers', async () => {
    db.seed('weather_locations', [PARIS]);
    let answer: (rows: GeoResult[]) => void = () => {};
    net.geocodeCity = () => new Promise((resolve) => { answer = resolve; });
    let tree = await press(await shown(), t('weather.addCity'));
    change(searchBox(tree), 'Oslo');
    tree = await shown();

    const button = byName(tree, t('weather.search'), 'button');
    expect(button.props.type).toBe('submit');
    expect(nodes(form(tree)).includes(button)).toBe(true);
    expect(button.props.disabled).toBe(false);

    const running = submit(form(tree));
    const busy = screen();
    expect(byName(busy, t('weather.search'), 'button').props).toMatchObject({ disabled: true, 'data-loading': true });

    answer([{ name: 'Oslo', admin1: 'Oslo', country: 'Norway', latitude: 59.91, longitude: 10.75 }]);
    await running;
    tree = await shown();
    expect(byName(tree, t('weather.search'), 'button').props).toMatchObject({ disabled: false, 'data-loading': false });
    expect(allByName(tree, 'Oslo, Oslo, Norway', 'button')).toHaveLength(1);
  });

  it('CONTROL-80DD328BE811 the close button shuts the search and forgets the query and results', async () => {
    db.seed('weather_locations', [PARIS]);
    net.geocodeCity = async () => [{ name: 'Rome', admin1: 'Lazio', country: 'Italy', latitude: 41.9, longitude: 12.5 }];
    let tree = await press(await shown(), t('weather.addCity'));
    change(searchBox(tree), 'Rome');
    await submit(form(await shown()));
    tree = await shown();
    expect(allByName(tree, 'Rome, Lazio, Italy', 'button')).toHaveLength(1);

    const close = byName(tree, t('a11y.close'), 'button');
    expect(close.props.type).toBe('button');
    tree = await press(tree, t('a11y.close'));
    expect(searchPanelOpen(tree)).toBe(false);

    tree = await press(tree, t('weather.addCity'));
    expect(searchBox(tree).props.value).toBe('');
    expect(allByName(tree, 'Rome, Lazio, Italy', 'button')).toHaveLength(0);
  });

  it('CONTROL-419EC35A4012 a search result adds that city, shows it as the chosen place, and reports a failed save', async () => {
    db.seed('weather_locations', [PARIS]);
    net.geocodeCity = async () => [{ name: 'Lisbon', admin1: 'Lisbon', country: 'Portugal', latitude: 38.72, longitude: -9.14 }];
    let tree = await press(await shown(), t('weather.addCity'));
    change(searchBox(tree), 'Lisbon');
    await submit(form(await shown()));
    tree = await shown();

    // A save the database refuses keeps the panel open and says so.
    faultOn = (table, calls) => (table === 'weather_locations' && calls.some((c) => c.method === 'insert') ? fail : null);
    tree = await press(tree, 'Lisbon, Lisbon, Portugal');
    expect(h.toasts.error).toEqual([describeDbError(fail, t('weatherModule.couldNotAddCity'))]);
    expect(h.toasts.error).toEqual([t('weatherModule.couldNotAddCity')]);
    expect(db.table('weather_locations')).toHaveLength(1);
    expect(searchPanelOpen(tree)).toBe(true);
    expect(allByName(tree, 'Lisbon', 'button')).toHaveLength(0);
    faultOn = null;

    tree = await press(tree, 'Lisbon, Lisbon, Portugal');
    const added = db.table('weather_locations').find((r) => r.name === 'Lisbon');
    expect(added).toMatchObject({
      family_id: h.app.familyId, created_by: h.app.userId, admin1: 'Lisbon', country: 'Portugal',
      latitude: 38.72, longitude: -9.14, sort_order: 1,
    });
    expect(h.toasts.success).toEqual([t('modules.addedNamed', { name: 'Lisbon' })]);
    expect(searchPanelOpen(tree)).toBe(false);
    // The new chip is on screen, chosen, and its forecast is the one shown.
    expect(isActiveChip(chip(tree, 'Lisbon'))).toBe(true);
    expect(isActiveChip(chip(tree, 'Paris'))).toBe(false);
    expect(forecastCalls.at(-1)).toEqual([38.72, -9.14]);
    expect(has(tree, 'Lisbon, Lisbon')).toBe(true);
  });

  it('CONTROL-0931F2DB062D the view tabs switch between today’s figures and a 5, 10 or 14-day list', async () => {
    db.seed('weather_locations', [PARIS]);
    let tree = await shown();
    // 5-Day is the opening view.
    expect(String(byName(tree, '5-Day', 'button').props.className)).toContain('tab-item-active');
    expect(forecastRows(tree)).toHaveLength(5);
    expect(text(forecastRows(tree)[0])).toContain('Today');
    expect(text(forecastRows(tree)[1])).toContain('Tomorrow');
    expect(text(forecastRows(tree)[2])).toContain('Mon, Oct 12');

    tree = await press(tree, 'Today');
    expect(String(byName(tree, 'Today', 'button').props.className)).toContain('tab-item-active');
    expect(String(byName(tree, '5-Day', 'button').props.className)).toContain('tab-item-inactive');
    expect(forecastRows(tree)).toHaveLength(0);
    expect(has(tree, 'High / Low')).toBe(true);
    expect(has(tree, '61° / 51°')).toBe(true);
    expect(has(tree, '40%')).toBe(true);
    expect(has(tree, '12 mph')).toBe(true);

    tree = await press(tree, '10-Day');
    expect(forecastRows(tree)).toHaveLength(10);
    expect(has(tree, 'High / Low')).toBe(false);

    tree = await press(tree, '14-Day');
    expect(forecastRows(tree)).toHaveLength(14);
    expect(text(forecastRows(tree)[13])).toContain('74°');
  });

  it('CONTROL-FE0079C4702B Set default makes the chosen city the only default and moves the star', async () => {
    db.seed('weather_locations', [PARIS, TOKYO]);
    let tree = await shown();
    // The default city offers no Set default.
    expect(allByName(tree, t('weather.setDefault'), 'button')).toHaveLength(0);
    tree = await press(tree, 'Tokyo');

    // A set that matched nothing (the city went away meanwhile) is not reported as done.
    const tokyo = db.table('weather_locations').find((r) => r.id === TOKYO.id)!;
    db.replace('weather_locations', db.table('weather_locations').filter((r) => r.id !== TOKYO.id));
    tree = await press(tree, t('weather.setDefault'));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
    expect(row(PARIS.id)?.is_default).toBe(true);
    db.replace('weather_locations', [...db.table('weather_locations'), tokyo]);

    tree = await press(tree, t('weather.setDefault'));
    expect(row(TOKYO.id)?.is_default).toBe(true);
    expect(row(PARIS.id)?.is_default).toBe(false);
    expect(h.toasts.success).toEqual([t('weatherModule.defaultCitySet')]);
    // The screen agrees: Tokyo no longer offers Set default, Paris does.
    expect(allByName(tree, t('weather.setDefault'), 'button')).toHaveLength(0);
    tree = await press(tree, 'Paris');
    expect(allByName(tree, t('weather.setDefault'), 'button')).toHaveLength(1);
  });

  it('CONTROL-944F6627C742 Remove deletes the chosen city, drops its chip and moves to the next place', async () => {
    db.seed('weather_locations', [PARIS, TOKYO]);
    let tree = await press(await shown(), 'Tokyo');
    expect(isActiveChip(chip(tree, 'Tokyo'))).toBe(true);

    // A delete the database refuses leaves the city where it is.
    faultOn = (table, calls) => (table === 'weather_locations' && calls.some((c) => c.method === 'delete') ? fail : null);
    tree = await press(tree, t('weather.remove'));
    expect(h.toasts.error).toEqual([failed]);
    expect(row(TOKYO.id)).toBeDefined();
    expect(allByName(tree, 'Tokyo', 'button')).toHaveLength(1);
    faultOn = null;

    tree = await press(tree, t('weather.remove'));
    expect(row(TOKYO.id)).toBeUndefined();
    expect(row(PARIS.id)).toBeDefined();
    expect(allByName(tree, 'Tokyo', 'button')).toHaveLength(0);
    expect(isActiveChip(chip(tree, 'Paris'))).toBe(true);
    expect(has(tree, 'Paris, Île-de-France')).toBe(true);
    expect(forecastCalls.at(-1)).toEqual([PARIS.latitude, PARIS.longitude]);
  });

  it('CONTROL-944F6627C742 Remove asks first, naming the city, and a declined question deletes nothing', async () => {
    db.seed('weather_locations', [PARIS, TOKYO]);
    let sawDelete = false;
    faultOn = (table, calls) => { if (table === 'weather_locations' && calls.some((c) => c.method === 'delete')) sawDelete = true; return null; };
    let tree = await press(await shown(), 'Tokyo');

    h.confirmAnswer = false;
    tree = await press(tree, t('weather.remove'));
    expect(asked).toEqual([{ title: t('confirm.removeNamed', { name: 'Tokyo' }), body: t('confirm.cannotBeUndone') }]);
    expect(sawDelete).toBe(false);
    expect(row(TOKYO.id)).toBeDefined();
    expect(isActiveChip(chip(tree, 'Tokyo'))).toBe(true);

    h.confirmAnswer = true;
    tree = await press(tree, t('weather.remove'));
    expect(asked).toHaveLength(2);
    expect(sawDelete).toBe(true);
    expect(row(TOKYO.id)).toBeUndefined();
    expect(allByName(tree, 'Tokyo', 'button')).toHaveLength(0);
  });

  it('a city search that cannot reach the geocoder says so and leaves the search usable', async () => {
    db.seed('weather_locations', [PARIS]);
    let reachable = false;
    net.geocodeCity = async () => {
      if (!reachable) throw new TypeError('fetch failed');
      return [{ name: 'Oslo', admin1: 'Oslo', country: 'Norway', latitude: 59.91, longitude: 10.75 }];
    };
    let tree = await press(await shown(), t('weather.addCity'));
    change(searchBox(tree), 'Oslo');
    await submit(form(await shown()));
    tree = await shown();
    expect(h.toasts.error).toEqual([t('weatherModule.couldNotSearchForCities')]);
    expect(h.toasts.error[0]).not.toBe('weatherModule.couldNotSearchForCities');
    expect(searchPanelOpen(tree)).toBe(true);
    expect(searchBox(tree).props.value).toBe('Oslo');
    expect(byName(tree, t('weather.search'), 'button').props.disabled).toBe(false);

    reachable = true;
    await submit(form(tree));
    tree = await shown();
    expect(allByName(tree, 'Oslo, Oslo, Norway', 'button')).toHaveLength(1);
    expect(h.toasts.error).toHaveLength(1);
  });

  it('removing the last city leaves the empty state, not a stale forecast', async () => {
    db.seed('weather_locations', [PARIS]);
    let tree = await shown();
    tree = await press(tree, t('weather.remove'));
    expect(db.table('weather_locations')).toEqual([]);
    expect(allByName(tree, 'Paris', 'button')).toHaveLength(0);
    expect(has(tree, t('weather.noLocationYet'))).toBe(true);
    expect(has(tree, '61°')).toBe(false);
  });

  it('an unreadable saved-city list says so with a retry, instead of "No location yet"', async () => {
    db.seed('weather_locations', [PARIS]);
    faultOn = (table, calls) => (table === 'weather_locations' && calls.some((c) => c.method === 'select') && !calls.some((c) => c.method === 'delete') ? fail : null);
    let tree = await shown();
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(text(alert)).toContain(failed);
    faultOn = null;
    tree = await press(tree, t('states.tryAgain'));
    expect(nodes(tree).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(allByName(tree, 'Paris', 'button')).toHaveLength(1);
  });
});
