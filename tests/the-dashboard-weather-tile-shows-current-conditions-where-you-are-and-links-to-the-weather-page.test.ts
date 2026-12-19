// components/dashboard/dashboard-weather.tsx — the compact weather tile in the
// family and personal dashboard headers. It asks the browser for a position,
// fetches a one-day forecast and a place name for it, and shows the current
// temperature, conditions and today's high and low as one link to the full
// Weather page. With no position (no geolocation, refused, or no forecast) it
// shows a plain "Weather" link to the same page instead. It writes nothing.
//
// The REAL DashboardWeather, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: React's hooks (slots), the locale
// provider, next/link, the network (Open-Meteo / BigDataCloud) and the
// browser's geolocation. `weatherInfo` is a pure table and stays real.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Forecast, GeoResult } from '@/lib/weather/open-meteo';
import { byName, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

const net = vi.hoisted(() => ({
  fetchForecast: null as unknown as (lat: number, lon: number, days?: number) => Promise<unknown>,
  reverseGeocode: null as unknown as (lat: number, lon: number) => Promise<unknown>,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/weather/open-meteo', async (original) => ({
  ...(await original<object>()),
  fetchForecast: (lat: number, lon: number, days?: number) => net.fetchForecast(lat, lon, days),
  reverseGeocode: (lat: number, lon: number) => net.reverseGeocode(lat, lon),
}));

const { DashboardWeather } = await import('@/components/dashboard/dashboard-weather');

const LYON = { latitude: 45.76, longitude: 4.84 };

/** Current 63.6° (shows 64), overcast by day, today's high 70.4 (70) and low 51.5 (52). */
const FORECAST: Forecast = {
  current: { temp: 63.6, feelsLike: 62, code: 3, isDay: true, humidity: 55, wind: 8 },
  daily: [{ date: '2026-10-10', code: 3, tempMax: 70.4, tempMin: 51.5, precipProb: 10, windMax: 12, sunrise: null, sunset: null }],
  timezone: 'Europe/Paris',
};
const PLACE: GeoResult = { name: 'Lyon', admin1: 'Auvergne-Rhône-Alpes', country: 'France', ...LYON };

let forecastCalls: Array<[number, number, number | undefined]>;
let geocodeCalls: Array<[number, number]>;
let positionOptions: unknown;

function shareLyon() {
  vi.stubGlobal('navigator', {
    geolocation: {
      getCurrentPosition: (ok: (pos: unknown) => void, _err: unknown, options: unknown) => {
        positionOptions = options;
        ok({ coords: LYON });
      },
    },
  });
}

const tile = () => render(h.hooks, createElement(DashboardWeather));
const links = (tree: ReturnType<typeof tile>) => nodes(tree).filter((node) => node.type === 'a');

beforeEach(() => {
  resetHookSlots(h.hooks);
  forecastCalls = [];
  geocodeCalls = [];
  positionOptions = undefined;
  net.fetchForecast = async (lat, lon, days) => { forecastCalls.push([lat, lon, days]); return FORECAST; };
  net.reverseGeocode = async (lat, lon) => { geocodeCalls.push([lat, lon]); return PLACE; };
  vi.stubGlobal('navigator', {});
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the dashboard weather tile', () => {
  it('shows a placeholder and no link while the browser has not answered for a position', () => {
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: () => {} } });
    const tree = tile();
    expect(links(tree)).toHaveLength(0);
    expect(String((tree as { props: { className: string } }).props.className)).toContain('animate-pulse');
    expect(forecastCalls).toHaveLength(0);
  });

  it('CONTROL-116D7FCCDBAC with no geolocation, the tile is one "Weather" link to the Weather page', async () => {
    const tree = tile();
    await settle();
    const all = links(tree);
    expect(all).toHaveLength(1);
    const weather = byName(tree, 'Weather', 'a');
    expect(weather).toBe(all[0]);
    expect(weather.props.href).toBe('/dashboard/weather');
    expect(existsSync('app/(app)/dashboard/weather/page.tsx')).toBe(true);
    expect(forecastCalls).toHaveLength(0);
  });

  it('CONTROL-116D7FCCDBAC when the member refuses location, the tile is the "Weather" link to the Weather page', async () => {
    vi.stubGlobal('navigator', {
      geolocation: { getCurrentPosition: (_ok: unknown, refuse: (err: unknown) => void) => { refuse({ code: 1 }); } },
    });
    const tree = tile();
    expect(links(tree)).toHaveLength(1);
    expect(byName(tree, 'Weather', 'a').props.href).toBe('/dashboard/weather');
    expect(forecastCalls).toHaveLength(0);
  });

  it('CONTROL-116D7FCCDBAC when no forecast comes back for the position, the tile falls back to the "Weather" link', async () => {
    shareLyon();
    net.fetchForecast = async (lat, lon, days) => { forecastCalls.push([lat, lon, days]); return null; };
    tile();
    await settle();
    const tree = tile();
    expect(forecastCalls).toEqual([[LYON.latitude, LYON.longitude, 1]]);
    expect(links(tree)).toHaveLength(1);
    expect(byName(tree, 'Weather', 'a').props.href).toBe('/dashboard/weather');
    expect(text(tree)).not.toContain('°');
  });

  it('CONTROL-116D7FCCDBAC when the forecast request fails outright, the tile stops loading and shows the "Weather" link', async () => {
    shareLyon();
    net.fetchForecast = async (lat, lon, days) => { forecastCalls.push([lat, lon, days]); throw new TypeError('Failed to fetch'); };
    const before = tile();
    expect(links(before)).toHaveLength(0);
    await settle();
    const tree = tile();
    expect(forecastCalls).toEqual([[LYON.latitude, LYON.longitude, 1]]);
    expect(links(tree)).toHaveLength(1);
    expect(byName(tree, 'Weather', 'a').props.href).toBe('/dashboard/weather');
    expect(nodes(tree).some((node) => String(node.props.className ?? '').includes('animate-pulse'))).toBe(false);
  });

  it('CONTROL-19C73EC0DBBF when only the place lookup fails, the tile still shows the temperature as a link to the Weather page', async () => {
    shareLyon();
    net.reverseGeocode = async (lat, lon) => { geocodeCalls.push([lat, lon]); throw new TypeError('Failed to fetch'); };
    tile();
    await settle();
    const tree = tile();
    expect(geocodeCalls).toEqual([[LYON.latitude, LYON.longitude]]);
    expect(links(tree)).toHaveLength(1);
    const link = byName(tree, /64°.*Overcast.*H 70° · L 52°/, 'a');
    expect(link.props.href).toBe('/dashboard/weather');
  });

  it('CONTROL-19C73EC0DBBF with a position, the tile links to the Weather page showing the rounded temperature, place, conditions and today\'s high and low', async () => {
    shareLyon();
    const before = tile();
    expect(links(before)).toHaveLength(0);
    await settle();
    const tree = tile();

    expect(forecastCalls).toEqual([[LYON.latitude, LYON.longitude, 1]]);
    expect(geocodeCalls).toEqual([[LYON.latitude, LYON.longitude]]);
    expect(positionOptions).toEqual({ timeout: 8000, maximumAge: 600_000 });

    const all = links(tree);
    expect(all).toHaveLength(1);
    const link = byName(tree, /64°.*Lyon.*Overcast.*H 70° · L 52°/, 'a');
    expect(link).toBe(all[0]);
    expect(link.props.href).toBe('/dashboard/weather');
    const shown = text(link);
    expect(shown).toContain('☁️');
    expect(shown).toContain('64°');
    expect(shown).toContain('Lyon');
    expect(shown).toContain('Overcast');
    expect(shown).toContain('H 70° · L 52°');
    expect(shown).not.toContain('Weather');
  });
});
