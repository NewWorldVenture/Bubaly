// components/home/maintenance-client.tsx — the Home maintenance page
// (/dashboard/home/maintenance). It has two controls: "Forecast my home", which
// posts the family's assets to /api/ai/home/forecast and shows the outlook the
// route returns, and, on each asset with a preset cadence, "Schedule recommended
// maintenance", which calls scheduleRecommendedTasksAction for that asset. The
// page offers the schedule button only to a parent or adult (`canSchedule`),
// the same rule the action enforces.
//
// The REAL MaintenanceClient, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server action, the network (fetch)
// and the locale provider (the real en-US catalogue).
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, click, has, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { AssetView } from '@/components/home/maintenance-client';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ schedule: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/dashboard/home/actions', () => ({ scheduleRecommendedTasksAction: action.schedule }));

const { MaintenanceClient } = await import('@/components/home/maintenance-client');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FORECAST = t('maintenanceClient.forecastMyHome');
const SCHEDULE = t('maintenanceClient.scheduleRecommendedMaintenance');

const FURNACE: AssetView = {
  id: 'asset-furnace', name: 'Basement furnace', category: 'hvac', ageYears: 14, expectedLife: 18,
  lastServiced: '2026-03-02', hasCadence: true, life: { percentUsed: 78, tone: 'warning', label: '4 yrs left' },
};
const ROOF: AssetView = {
  id: 'asset-roof', name: 'Slate roof', category: 'roof', ageYears: 0, expectedLife: null,
  lastServiced: null, hasCadence: false, life: null,
};
const HEATER: AssetView = {
  id: 'asset-heater', name: 'Water heater', category: 'water_heater', ageYears: 9, expectedLife: 12,
  lastServiced: null, hasCadence: true, life: { percentUsed: 75, tone: 'warning', label: '3 yrs left' },
};

type Reply = { ok: boolean; body: unknown };
let fetchCalls: { url: string; init: RequestInit }[];
let reply: Reply | Error | Promise<Reply>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  action.schedule.mockReset();
  fetchCalls = [];
  reply = { ok: true, body: { text: '' } };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    fetchCalls.push({ url, init });
    const r = await reply;
    if (r instanceof Error) throw r;
    return { ok: r.ok, json: async () => r.body };
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = (assets: AssetView[], canSchedule = true) => render(h.hooks, createElement(MaintenanceClient, {
  assets, season: 'winter', seasonTasks: ['Test the sump pump', 'Bleed the radiators'], canSchedule,
}));

describe('the Home maintenance page', () => {
  it('CONTROL-AE2149913E9E the Forecast my home button posts every asset to the forecast route and shows the outlook it returns', async () => {
    reply = { ok: true, body: { text: 'PLAN & BUDGET: save for a new furnace within 4 years.' } };
    const before = screen([FURNACE, ROOF]);
    expect(has(before, 'Test the sump pump')).toBe(true);
    const buttons = allByName(before, FORECAST, 'button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].props.disabled).toBe(false);
    expect(has(before, 'save for a new furnace')).toBe(false);

    await click(buttons[0]);

    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe('/api/ai/home/forecast');
    expect(fetchCalls[0].init.method).toBe('POST');
    expect(JSON.parse(String(fetchCalls[0].init.body))).toEqual({
      assets: [
        { name: 'Basement furnace', category: 'hvac', ageYears: 14, expectedLife: 18, lastServiced: '2026-03-02' },
        { name: 'Slate roof', category: 'roof', ageYears: 0, expectedLife: null, lastServiced: null },
      ],
    });
    const after = screen([FURNACE, ROOF]);
    expect(has(after, 'PLAN & BUDGET: save for a new furnace within 4 years.')).toBe(true);
    expect(byName(after, FORECAST, 'button').props.disabled).toBe(false);
  });

  it('CONTROL-AE2149913E9E the Forecast my home button is disabled while the forecast runs, so a second tap cannot send a second request', async () => {
    let answer!: (r: Reply) => void;
    reply = new Promise<Reply>((resolve) => { answer = resolve; });
    const button = byName(screen([FURNACE]), FORECAST, 'button');
    const running = (button.props.onClick as () => Promise<void>)();
    await settle();

    const busy = byName(screen([FURNACE]), FORECAST, 'button');
    expect(busy.props.disabled).toBe(true);
    expect(fetchCalls).toHaveLength(1);

    answer({ ok: true, body: { text: 'NEXT 90 DAYS: replace the furnace filter.' } });
    await running;
    await settle();
    const done = screen([FURNACE]);
    expect(byName(done, FORECAST, 'button').props.disabled).toBe(false);
    expect(has(done, 'NEXT 90 DAYS: replace the furnace filter.')).toBe(true);
  });

  it('CONTROL-AE2149913E9E the Forecast my home button shows the route\'s own refusal, and clears it on the next successful run', async () => {
    reply = { ok: false, body: { error: 'Too many maintenance forecast requests. Try again later.' } };
    await click(byName(screen([FURNACE]), FORECAST, 'button'));
    const refused = screen([FURNACE]);
    expect(has(refused, 'Too many maintenance forecast requests. Try again later.')).toBe(true);
    const shown = nodes(refused).find((node) => node.type === 'p' && text(node) === 'Too many maintenance forecast requests. Try again later.');
    expect(String(shown?.props.className)).toContain('text-danger');

    reply = { ok: true, body: { text: 'WATCH: the roof flashing.' } };
    await click(byName(refused, FORECAST, 'button'));
    const fine = screen([FURNACE]);
    expect(has(fine, 'Too many maintenance forecast requests')).toBe(false);
    expect(has(fine, 'WATCH: the roof flashing.')).toBe(true);
  });

  it('CONTROL-AE2149913E9E the Forecast my home button says so when the request never reaches the server', async () => {
    reply = new Error('offline');
    await click(byName(screen([FURNACE]), FORECAST, 'button'));
    const after = screen([FURNACE]);
    expect(has(after, 'Network error.')).toBe(true);
    expect(byName(after, FORECAST, 'button').props.disabled).toBe(false);
  });

  it('CONTROL-AE2149913E9E the Forecast my home button is disabled with a hint when the home has no assets yet', async () => {
    const tree = screen([]);
    const button = byName(tree, FORECAST, 'button');
    expect(button.props.disabled).toBe(true);
    expect(has(tree, t('maintenanceClient.addAssetsInOverviewFirst'))).toBe(true);
    expect(has(tree, t('maintenanceClient.noAssetsYetAddHvacWater'))).toBe(true);
    expect(allByName(tree, SCHEDULE, 'button')).toHaveLength(0);
  });

  it('CONTROL-CC3EFA1EA6E6 the Schedule recommended maintenance button schedules that asset\'s tasks and says how many it added', async () => {
    action.schedule.mockResolvedValue({ ok: true, created: 3 });
    const tree = screen([FURNACE, ROOF, HEATER]);
    // One per asset with a preset cadence; the roof says it has none.
    const buttons = allByName(tree, SCHEDULE, 'button');
    expect(buttons).toHaveLength(2);
    expect(has(tree, t('maintenanceClient.noPresetScheduleForThisType'))).toBe(true);
    expect(buttons.every((b) => b.props.disabled === false)).toBe(true);

    // The second button belongs to the water heater, not the furnace.
    await click(buttons[1]);
    expect(action.schedule).toHaveBeenCalledTimes(1);
    expect(action.schedule).toHaveBeenCalledWith('asset-heater');
    const after = screen([FURNACE, ROOF, HEATER]);
    expect(has(after, 'Scheduled 3 tasks.')).toBe(true);
    // Only the heater's row reports it.
    expect(text(after).split('Scheduled 3 tasks.')).toHaveLength(2);

    action.schedule.mockResolvedValue({ ok: true, created: 0 });
    await click(allByName(after, SCHEDULE, 'button')[0]);
    expect(action.schedule).toHaveBeenLastCalledWith('asset-furnace');
    expect(has(screen([FURNACE, ROOF, HEATER]), 'Already scheduled.')).toBe(true);
  });

  it('CONTROL-CC3EFA1EA6E6 the Schedule recommended maintenance button shows the action\'s refusal', async () => {
    action.schedule.mockResolvedValue({ ok: false, created: 0, error: t('actions.couldNotAddThatTask') });
    await click(byName(screen([FURNACE]), SCHEDULE, 'button'));
    expect(action.schedule).toHaveBeenCalledWith('asset-furnace');
    const after = screen([FURNACE]);
    expect(has(after, t('actions.couldNotAddThatTask'))).toBe(true);
    expect(has(after, 'Scheduled')).toBe(false);
  });

  it('CONTROL-CC3EFA1EA6E6 the Schedule recommended maintenance button shows a refusal as an error, not in the success colour', async () => {
    action.schedule.mockResolvedValue({ ok: false, created: 0, error: t('actions.couldNotAddThatTask') });
    await click(byName(screen([FURNACE]), SCHEDULE, 'button'));
    const refusal = nodes(screen([FURNACE])).find((node) => node.type === 'span' && text(node) === t('actions.couldNotAddThatTask'));
    expect(refusal).toBeDefined();
    expect(String(refusal?.props.className)).toContain('text-danger');
    expect(String(refusal?.props.className)).not.toContain('text-success');
    expect(refusal?.props.role).toBe('alert');

    // A later success goes back to the success style.
    action.schedule.mockResolvedValue({ ok: true, created: 1 });
    await click(byName(screen([FURNACE]), SCHEDULE, 'button'));
    const done = nodes(screen([FURNACE])).find((node) => node.type === 'span' && text(node) === 'Scheduled 1 task.');
    expect(String(done?.props.className)).toContain('text-success');
    expect(done?.props.role).toBeUndefined();
    expect(has(screen([FURNACE]), t('actions.couldNotAddThatTask'))).toBe(false);
  });

  it('CONTROL-CC3EFA1EA6E6 the Schedule recommended maintenance button is not offered to a member the action would refuse', () => {
    const tree = screen([FURNACE, HEATER], false);
    expect(allByName(tree, SCHEDULE, 'button')).toHaveLength(0);
    expect(has(tree, 'Basement furnace')).toBe(true);
    expect(byName(tree, FORECAST, 'button').props.disabled).toBe(false);
    expect(action.schedule).not.toHaveBeenCalled();
  });
});
