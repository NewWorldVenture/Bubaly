// components/vacations/vacations-reports.tsx — the Vacation reports page at
// /dashboard/vacations/reports. It reads four lists (trips, expenses, budgets,
// travel scores) and has two kinds of control: the retry on the error it shows
// when any read failed, and one link per trip to that trip's budget page.
// It writes nothing.
//
// The real VacationsReports with the real ErrorState, EmptyState, StatPill and
// Progress, rendered with tests/helpers/module-harness.tsx.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { VacationsReports } = await import('@/components/vacations/vacations-reports');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const OTHER_FAMILY = '0f0f0f0f-0000-4000-8000-000000000999';

let db: ReturnType<typeof createInMemorySupabase>;

const trip = (id: string, title: string, start: string, extra: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, title, kind: 'road_trip', status: 'planning', start_date: start, end_date: start, ...extra,
});

function seedTwoTrips() {
  db.seed('vacations', [
    trip('trip-lake', 'Lake weekend', '2026-11-20'),
    trip('trip-rome', 'Rome in spring', '2027-04-02', { kind: 'international' }),
    trip('trip-old', 'Last summer', '2026-07-01', { status: 'completed' }),
    { ...trip('trip-other', 'Not our trip', '2026-12-30'), family_id: OTHER_FAMILY },
  ]);
  db.seed('vacation_budgets', [
    { id: 'b1', family_id: FAMILY, vacation_id: 'trip-lake', planned_cents: 50_000 },
    { id: 'b2', family_id: FAMILY, vacation_id: 'trip-lake', planned_cents: 30_000 },
    { id: 'b3', family_id: FAMILY, vacation_id: 'trip-rome', planned_cents: 100_000 },
  ]);
  db.seed('vacation_expenses', [
    { id: 'e1', family_id: FAMILY, vacation_id: 'trip-lake', amount_cents: 90_000 },
    { id: 'e2', family_id: FAMILY, vacation_id: 'trip-rome', amount_cents: 25_000 },
  ]);
  db.seed('vacation_travel_scores', [
    { id: 's2', family_id: FAMILY, vacation_id: 'trip-rome', score: 82, computed_at: '2026-12-10T10:00:00Z' },
    { id: 's1', family_id: FAMILY, vacation_id: 'trip-rome', score: 40, computed_at: '2026-11-01T10:00:00Z' },
  ]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null; h.timeZone = 'UTC';
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(VacationsReports));
const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
const linkTo = (tree: ReactNode, href: string): Node => {
  const found = links(tree).filter((node) => node.props.href === href);
  expect(found).toHaveLength(1);
  return found[0];
};
const barWidths = (node: Node) => nodes(node)
  .filter((n) => typeof (n.props.style as { width?: string } | undefined)?.width === 'string')
  .map((n) => ({ width: (n.props.style as { width: string }).width, tone: String(n.props.className) }));

describe('the vacation reports page', () => {
  it('CONTROL-F00E0481B0B6 a failed read shows the error instead of partial totals, and Try again re-reads all four lists and shows the report', async () => {
    seedTwoTrips();
    h.readErrors = { vacation_expenses: 'network down' };
    const broken = screen();
    expect(has(broken, t('vacationsReports.couldNotLoadCompleteVacation'))).toBe(true);
    // Fails closed: no trip, no total, no link while one list is missing.
    expect(has(broken, 'Lake weekend')).toBe(false);
    expect(has(broken, t('vacationsReports.totalSpent'))).toBe(false);
    expect(links(broken)).toHaveLength(0);

    const buttons = nodes(broken).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const retry = byName(broken, t('states.tryAgain'), 'button');
    expect(retry).toBe(buttons[0]);
    expect(text(retry)).toBe('Try again');

    await click(retry);

    expect([...h.refreshes].sort()).toEqual(['vacation_budgets', 'vacation_expenses', 'vacation_travel_scores', 'vacations']);
    expect(h.readErrors).toEqual({});
    const healed = screen();
    expect(has(healed, t('vacationsReports.couldNotLoadCompleteVacation'))).toBe(false);
    expect(text(nodes(healed).find((node) => node.type === 'h1'))).toContain(t('vacationsReports.vacationReports'));
    expect(has(healed, 'Lake weekend')).toBe(true);
    expect(links(healed)).toHaveLength(3);
  });

  it('CONTROL-F00E0481B0B6 Try again keeps the error on screen when the re-read fails again', async () => {
    seedTwoTrips();
    h.readErrors = { vacation_travel_scores: 'network down' };
    h.fault = (table) => (table === 'vacation_travel_scores' ? { message: 'still down' } : null);
    const broken = screen();
    await click(byName(broken, 'Try again', 'button'));
    expect(h.refreshes).toHaveLength(4);
    const still = screen();
    expect(has(still, t('vacationsReports.couldNotLoadCompleteVacation'))).toBe(true);
    expect(has(still, 'Rome in spring')).toBe(false);
    expect(byName(still, 'Try again', 'button')).toBeTruthy();
  });

  it('CONTROL-AE2F8D1EECFE each trip is a link to its own budget page showing spent against planned and its latest travel score', () => {
    seedTwoTrips();
    const tree = screen();
    expect(has(tree, 'Not our trip')).toBe(false);
    expect(links(tree)).toHaveLength(3);

    // Two trips, two different destinations.
    const lake = linkTo(tree, '/dashboard/vacations/trip-lake/budget');
    const rome = linkTo(tree, '/dashboard/vacations/trip-rome/budget');
    expect(lake).not.toBe(rome);
    expect(existsSync('app/(app)/dashboard/vacations/[id]/budget/page.tsx')).toBe(true);

    // The link's own text is what a screen reader announces as its name.
    expect(text(lake)).toContain('Lake weekend');
    expect(text(lake)).toContain('$900 / $800');
    expect(text(lake)).not.toContain('%');
    expect(barWidths(lake)).toEqual([{ width: '100%', tone: expect.stringContaining('bg-rose-500') }]);

    expect(text(rome)).toContain('Rome in spring');
    expect(text(rome)).toContain('$250 / $1,000');
    // The LATEST score (82, computed in December), not the first one seeded.
    expect(text(rome)).toContain('82%');
    expect(text(rome)).not.toContain('40%');
    expect(barWidths(rome)).toEqual([{ width: '25%', tone: expect.stringContaining('bg-brand') }]);

    const old = linkTo(tree, '/dashboard/vacations/trip-old/budget');
    expect(text(old)).toContain('$0 / $0');
    expect(allByName(tree, /Last summer/, 'a')).toEqual([old]);
  });

  it('totals the family trips, counts only upcoming uncancelled ones, and groups trips by type', () => {
    seedTwoTrips();
    db.seed('vacations', [trip('trip-cancel', 'Called off', '2026-12-01', { status: 'cancelled' })]);
    const tree = screen();
    const pill = (label: string) => {
      const p = nodes(tree).find((node) => node.type === 'p' && text(node) === label);
      expect(p).toBeTruthy();
      return text(nodes(tree).find((node) => node.type === 'div' && Array.isArray(node.props.children) && node.props.children[0] === p));
    };
    expect(pill(t('vacationsReports.totalTrips'))).toContain('4');
    expect(pill(t('vacationsReports.upcoming'))).toContain('2');
    expect(pill(t('vacationsReports.plannedBudget'))).toContain('$1,800');
    expect(pill(t('vacationsReports.totalSpent'))).toContain('$1,150');
    expect(has(tree, 'Road trip')).toBe(true);
    expect(has(tree, 'International')).toBe(true);
  });

  it('keeps its heading and says there is nothing to report when the family has no trips', () => {
    const tree = screen();
    expect(text(nodes(tree).find((node) => node.type === 'h1'))).toContain(t('vacationsReports.vacationReports'));
    expect(has(tree, t('vacationsReports.noTripsToReportOnYet'))).toBe(true);
    expect(links(tree)).toHaveLength(0);
  });
});
