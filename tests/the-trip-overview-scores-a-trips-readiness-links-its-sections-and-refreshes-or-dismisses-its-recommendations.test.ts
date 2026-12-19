// components/vacations/trip-overview.tsx — TripOverview, a trip's Overview tab
// (app/(app)/dashboard/vacations/[id]/overview/page.tsx). It scores the trip's
// readiness, links to the trip's Lodging, Travel, Activities, Documents, Budget
// and Weather tabs with a count or summary on each, refreshes the trip's AI
// recommendations through /api/vacations/ai, dismisses one recommendation, and
// shows a retry when any of its reads failed. Each control is driven here the
// way a user would, and the outcome is read back from the screen, the database,
// the request sent and the toasts.
//
// The REAL TripOverview (and the real ErrorState it shows), rendered with
// tests/helpers/module-harness.tsx against an InMemorySupabase. Only module
// boundaries are replaced: the realtime hook, the Supabase client, app context,
// toast, the locale provider, next/link, next/navigation, the network (fetch)
// and the UI primitives (plain host elements).
import { existsSync, readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { pluralize, translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { dollars } from '@/lib/vacations/meta';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/button-link', async () => ({ ButtonLink: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const { TripOverview } = await import('@/components/vacations/trip-overview');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const TRIP = 'trip-1';
const BASE = `/dashboard/vacations/${TRIP}`;
const fail = { code: 'XX000', message: 'database unavailable' };
const TABLES = [
  'vacations', 'vacation_members', 'vacation_lodging', 'vacation_flights', 'vacation_transportation',
  'vacation_activities', 'vacation_reservations', 'vacation_budgets', 'vacation_expenses',
  'vacation_packing_items', 'vacation_documents', 'vacation_emergency_contacts',
  'vacation_itinerary_days', 'vacation_itinerary_items', 'vacation_weather_snapshots',
  'vacation_ai_recommendations',
];
let db: ReturnType<typeof createInMemorySupabase>;

const view = () => render(h.hooks, createElement(TripOverview, { vacationId: TRIP }));
const links = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'a');
const linkTo = (tree: ReactNode, href: string): Node => {
  const found = links(tree).filter((n) => n.props.href === href);
  expect(found).toHaveLength(1);
  return found[0];
};
const recoRow = (tree: ReactNode, title: string) => nodes(tree).find((n) => n.type === 'li' && text(n).includes(title));
const rows = (table: string) => db.table(table).filter((r) => r.vacation_id === TRIP);
const recoTitles = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'li' && allByName(n, t('tripOverview.dismiss'), 'button').length === 1).map((n) => text(n));

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const refused = (status: number, body: unknown) => ({ ok: false, status, json: async () => body });

function seedTrip() {
  const own = (rs: Record<string, unknown>[]) => rs.map((r) => ({ family_id: FAMILY, vacation_id: TRIP, ...r }));
  db.seed('vacations', [{ id: TRIP, family_id: FAMILY, title: 'Lisbon week', kind: 'domestic', is_international: true, start_date: '2026-10-20', end_date: '2026-10-24', timezone: 'Europe/Lisbon' }]);
  db.seed('vacation_members', own([{ id: 'm-1', member_id: 'member-1' }, { id: 'm-2', member_id: 'member-2' }]));
  db.seed('vacation_lodging', own([{ id: 'l-1', name: 'Hotel A', booked: true }, { id: 'l-2', name: 'Hotel B', booked: false }]));
  db.seed('vacation_flights', own([{ id: 'f-1', booked: true }]));
  db.seed('vacation_transportation', own([{ id: 'tr-1', booked: false }, { id: 'tr-2', booked: true }]));
  db.seed('vacation_activities', own([{ id: 'a-1', name: 'Tram 28', booked: false }]));
  db.seed('vacation_documents', own([{ id: 'd-1' }, { id: 'd-2' }, { id: 'd-3' }, { id: 'd-4' }, { id: 'd-5' }]));
  db.seed('vacation_budgets', own([{ id: 'b-1', category: 'lodging', planned_cents: 120000 }, { id: 'b-2', category: 'food', planned_cents: 10000 }]));
  db.seed('vacation_expenses', own([{ id: 'e-1', category: 'lodging', amount_cents: 140000 }, { id: 'e-2', category: 'food', amount_cents: 5000 }]));
  db.seed('vacation_weather_snapshots', own([
    { id: 'w-in', forecast_date: '2026-10-21', temp_high_c: 22, temp_low_c: 14, precip_prob: 80, weather_code: 63 },
    // Outside the trip: its heat must not reach the card.
    { id: 'w-out', forecast_date: '2026-11-02', temp_high_c: 38, temp_low_c: 25, precip_prob: 0, weather_code: 0 },
  ]));
  db.seed('vacation_ai_recommendations', own([
    { id: 'r-low', kind: 'restaurant', title: 'Book dinner in Alfama', detail: 'Fills up on weekends', severity: 1, status: 'open', source: 'rules' },
    { id: 'r-high', kind: 'document_missing', title: 'Upload passports', detail: null, severity: 3, status: 'open', source: 'rules' },
    { id: 'r-old', kind: 'packing', title: 'Pack sandals', detail: null, severity: 2, status: 'dismissed', source: 'rules' },
  ]));
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  seedTrip();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the trip overview', () => {
  it('shows the trip’s readiness heading with its traveller count and a factor bar per readiness factor', () => {
    const tree = view();
    expect(has(tree, t('tripOverview.vacationReadiness'))).toBe(true);
    expect(has(tree, t('tripCountdown.travelersMany', { count: 2 }))).toBe(true);
    expect(nodes(tree).filter((n) => n.type === 'svg')).toHaveLength(1);
  });

  it('CONTROL-0A962D025F24 a failed read shows the error with a Try again that re-reads every trip table and then shows the overview', async () => {
    h.readErrors.vacation_lodging = 'network down';

    const broken = view();
    expect(has(broken, t('tripOverview.couldNotLoadThisTrip'))).toBe(true);
    expect(links(broken)).toHaveLength(0);
    const retry = byName(broken, t('states.tryAgain'), 'button');
    expect(nodes(broken).filter((n) => n.type === 'button')).toEqual([retry]);

    await click(retry);

    expect(new Set(h.refreshes)).toEqual(new Set(TABLES));
    const healed = view();
    expect(has(healed, t('tripOverview.couldNotLoadThisTrip'))).toBe(false);
    expect(text(linkTo(healed, `${BASE}/lodging`))).toContain(t('tripOverview.lodging'));
  });

  it('a retry that fails again keeps the error on screen', async () => {
    h.readErrors.vacation_lodging = 'network down';
    h.fault = (table) => (table === 'vacation_lodging' ? fail : null);
    await click(byName(view(), t('states.tryAgain'), 'button'));
    expect(has(view(), t('tripOverview.couldNotLoadThisTrip'))).toBe(true);
  });

  it('CONTROL-A10B70A9CF95 the Lodging card links to the trip’s Lodging tab and shows its lodging count', () => {
    const lodging = linkTo(view(), `${BASE}/lodging`);
    expect(text(lodging)).toBe(`${t('tripOverview.lodging')} 2`);
    expect(existsSync('app/(app)/dashboard/vacations/[id]/lodging/page.tsx')).toBe(true);
  });

  it('CONTROL-9A369C444B42 the Travel card links to the trip’s Travel tab and counts flights plus ground transport', () => {
    const travel = linkTo(view(), `${BASE}/travel`);
    expect(text(travel)).toBe(`${t('tripOverview.travel')} 3`);
    expect(existsSync('app/(app)/dashboard/vacations/[id]/travel/page.tsx')).toBe(true);
  });

  it('CONTROL-4C9E5F67BF7D the Activities card links to the trip’s Activities tab and shows its activity count', () => {
    const activities = linkTo(view(), `${BASE}/activities`);
    expect(text(activities)).toBe(`${t('tripOverview.activities')} 1`);
    expect(existsSync('app/(app)/dashboard/vacations/[id]/activities/page.tsx')).toBe(true);
  });

  it('CONTROL-13C4CF6F6FC1 the Documents card links to the trip’s Documents tab and shows its document count', () => {
    const documents = linkTo(view(), `${BASE}/documents`);
    expect(text(documents)).toBe(`${t('tripOverview.documents')} 5`);
    expect(existsSync('app/(app)/dashboard/vacations/[id]/documents/page.tsx')).toBe(true);
  });

  it('CONTROL-5CA021348C8F Refresh asks the trip AI for recommendations, is pending meanwhile, and shows the new ones', async () => {
    let answer: (value: unknown) => void = () => {};
    const fetchMock = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    vi.stubGlobal('fetch', fetchMock);

    const tree = view();
    const refresh = byName(tree, t('tripOverview.refresh'), 'button');
    expect(refresh.props.type).toBe('button');
    expect(refresh.props.disabled).toBe(false);

    const running = (refresh.props.onClick as () => Promise<void>)();
    expect(byName(view(), t('tripOverview.refresh'), 'button').props.disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/vacations/ai');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ action: 'recommendations', vacationId: TRIP });

    // The server writes two new rule recommendations, then answers.
    db.seed('vacation_ai_recommendations', [
      { id: 'r-new-1', family_id: FAMILY, vacation_id: TRIP, kind: 'weather_warning', title: 'Rain on Wednesday', detail: null, severity: 2, status: 'open', source: 'rules' },
      { id: 'r-new-2', family_id: FAMILY, vacation_id: TRIP, kind: 'packing', title: 'Pack an umbrella', detail: null, severity: 1, status: 'open', source: 'rules' },
    ]);
    answer(ok({ count: 2 }));
    await running;
    await settle();

    expect(h.toasts.success).toEqual(['2 recommendations']);
    expect(h.toasts.error).toEqual([]);
    const after = view();
    expect(has(after, 'Rain on Wednesday')).toBe(true);
    expect(has(after, 'Pack an umbrella')).toBe(true);
    expect(byName(after, t('tripOverview.refresh'), 'button').props.disabled).toBe(false);
  });

  it('Refresh that finds one recommendation says “1 recommendation”, in the singular, in every translated catalogue', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ count: 1 })));
    await click(byName(view(), t('tripOverview.refresh'), 'button'));
    expect(h.toasts.success).toEqual(['1 recommendation']);

    for (const code of ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT']) {
      const catalogue = JSON.parse(readFileSync(`lib/i18n/messages/${code}.json`, 'utf8')) as Record<string, string>;
      const one = pluralize(catalogue, code, 'tripOverview.recommendationsCount', 1);
      const many = pluralize(catalogue, code, 'tripOverview.recommendationsCount', 3);
      expect(one, code).toMatch(/^1 /);
      expect(many, code).toMatch(/^3 /);
      expect(one.slice(2), code).not.toBe(many.slice(2));
    }
  });

  it('Refresh shows the server’s own refusal and leaves the list as it was', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => refused(429, { error: 'Too many trip AI requests — try again shortly.' })));
    await click(byName(view(), t('tripOverview.refresh'), 'button'));
    expect(h.toasts.error).toEqual(['Too many trip AI requests — try again shortly.']);
    expect(h.toasts.success).toEqual([]);
    expect(h.refreshes).not.toContain('vacation_ai_recommendations');
    expect(byName(view(), t('tripOverview.refresh'), 'button').props.disabled).toBe(false);
  });

  it('Refresh that cannot reach the server says so and is usable again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await click(byName(view(), t('tripOverview.refresh'), 'button'));
    expect(h.toasts.error).toEqual([t('tripOverview.networkError')]);
    expect(byName(view(), t('tripOverview.refresh'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-8CCD966C777F Dismiss on a recommendation marks that one dismissed and takes it off the screen', async () => {
    const tree = view();
    // Open ones only, the most severe first; the dismissed one is not shown.
    expect(recoTitles(tree)).toEqual([
      expect.stringContaining('Upload passports'),
      expect.stringContaining('Book dinner in Alfama'),
    ]);
    expect(has(tree, 'Pack sandals')).toBe(false);

    const row = recoRow(tree, 'Upload passports');
    expect(row).toBeDefined();
    const dismiss = byName(row!, t('tripOverview.dismiss'), 'button');
    await click(dismiss);

    expect(rows('vacation_ai_recommendations').find((r) => r.id === 'r-high')?.status).toBe('dismissed');
    expect(rows('vacation_ai_recommendations').find((r) => r.id === 'r-low')?.status).toBe('open');
    expect(h.toasts.error).toEqual([]);
    const after = view();
    expect(has(after, 'Upload passports')).toBe(false);
    expect(has(after, 'Book dinner in Alfama')).toBe(true);
  });

  it('Dismiss that the database rejects shows the error and keeps the recommendation', async () => {
    h.fault = (table, calls) => (table === 'vacation_ai_recommendations' && calls.includes('update') ? fail : null);
    await click(byName(recoRow(view(), 'Book dinner in Alfama')!, t('tripOverview.dismiss'), 'button'));
    expect(h.toasts.error).toEqual([describeDbError(fail)]);
    expect(rows('vacation_ai_recommendations').find((r) => r.id === 'r-low')?.status).toBe('open');
    expect(has(view(), 'Book dinner in Alfama')).toBe(true);
  });

  it('Dismiss that writes no row (refused under RLS) says it was not saved', async () => {
    const tree = view();
    db.replace('vacation_ai_recommendations', db.table('vacation_ai_recommendations').filter((r) => r.id !== 'r-low'));
    await click(byName(recoRow(tree, 'Book dinner in Alfama')!, t('tripOverview.dismiss'), 'button'));
    expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
  });

  it('CONTROL-DB368405069E the Budget card links to the trip’s Budget tab with spent over planned and the over-budget note', () => {
    const budget = linkTo(view(), `${BASE}/budget`);
    expect(existsSync('app/(app)/dashboard/vacations/[id]/budget/page.tsx')).toBe(true);
    const shown = text(budget);
    expect(shown).toContain(t('tripOverview.budget'));
    expect(shown).toContain(`${dollars(145000, 'en-US')} / ${dollars(130000, 'en-US')}`);
    // The trip is over in total; lodging (1,400 of 1,200) is the over category, food is not.
    expect(shown).toContain(`${t('tripOverview.overBudgetIn')} 1 category`);
    expect(nodes(budget).some((n) => String(n.props.className ?? '').includes('bg-rose-500'))).toBe(true);
  });

  it('CONTROL-DFFAF79F16A5 the Weather card links to the trip’s Weather tab and gives advice from the trip’s own days only', () => {
    const weather = linkTo(view(), `${BASE}/weather`);
    expect(existsSync('app/(app)/dashboard/vacations/[id]/weather/page.tsx')).toBe(true);
    const shown = text(weather);
    expect(shown).toContain(t('tripOverview.weather'));
    expect(shown).toContain('Rain likely');
    expect(shown).not.toContain('Extreme heat');
    expect(shown).not.toContain(t('tripOverview.noForecastYetFetchOneOn'));
  });
});
