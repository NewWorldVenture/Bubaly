import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { createInMemorySupabase, withFaults, type InMemorySupabase } from './helpers/in-memory-supabase';

/**
 * R3: when a graph surface loads, `scheduleGraphAutoRefresh` re-projects the
 * family's twin in the background, but only when that family was marked dirty
 * and the last refresh has cooled down; then it clears the flag. It runs on
 * every graph read, so it must never throw. It had no test.
 */
const h = vi.hoisted(() => ({
  db: null as unknown,
  service: null as unknown,
  after: [] as (() => Promise<unknown>)[],
  projections: [] as unknown[][],
  project: async (..._args: unknown[]): Promise<{ ok: boolean }> => ({ ok: true }),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => Promise<unknown>) => { h.after.push(task); },
}));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => h.service ?? h.db }));
vi.mock('@/lib/twin/project-server', () => ({
  runTwinProjection: (...args: unknown[]) => { h.projections.push(args); return h.project(...args); },
}));

import { scheduleGraphAutoRefresh } from '@/lib/reasoning/auto-refresh';

const NOW = new Date('2026-12-19T15:00:00.000Z');
const A = 'family-a';
const B = 'family-b';
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

type DB = SupabaseClient<Database>;
let db: InMemorySupabase;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  db = createInMemorySupabase();
  h.db = db;
  h.service = null;
  h.after = [];
  h.projections = [];
  h.project = async () => ({ ok: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The flag columns only; the fake adds id and timestamps of its own. */
const flags = () => db.table('family_model_dirty').map(({ family_id, dirty, refreshed_at }) => ({ family_id, dirty, refreshed_at }));

async function runScheduled() {
  for (const task of h.after) await task();
}

describe('the graph refreshes itself only when the family changed', () => {
  it('a dirty family whose last refresh cooled down is re-projected after the response, then marked clean', async () => {
    db.seed('family_model_dirty', [{ family_id: A, dirty: true, refreshed_at: minutesAgo(60) }]);
    await scheduleGraphAutoRefresh(db as unknown as DB, A);

    // Scheduled with after(), not run inline: the page is not slowed.
    expect(h.after).toHaveLength(1);
    expect(h.projections).toHaveLength(0);

    await runScheduled();
    expect(h.projections).toHaveLength(1);
    expect(h.projections[0][1]).toBe(A);
    expect(h.projections[0][2]).toBeNull();
    expect(flags()).toEqual([{ family_id: A, dirty: false, refreshed_at: NOW.toISOString() }]);
  });

  it('a dirty family never refreshed before is re-projected', async () => {
    db.seed('family_model_dirty', [{ family_id: A, dirty: true, refreshed_at: null }]);
    await scheduleGraphAutoRefresh(db as unknown as DB, A);
    await runScheduled();
    expect(h.projections).toHaveLength(1);
  });

  it('a clean family schedules nothing', async () => {
    db.seed('family_model_dirty', [{ family_id: A, dirty: false, refreshed_at: minutesAgo(600) }]);
    await scheduleGraphAutoRefresh(db as unknown as DB, A);
    expect(h.after).toHaveLength(0);
  });

  it('a family with no dirty row schedules nothing', async () => {
    await scheduleGraphAutoRefresh(db as unknown as DB, A);
    expect(h.after).toHaveLength(0);
  });

  it('opening several graph surfaces right after a refresh does not stampede the projector', async () => {
    db.seed('family_model_dirty', [{ family_id: A, dirty: true, refreshed_at: minutesAgo(2) }]);
    await scheduleGraphAutoRefresh(db as unknown as DB, A);
    await scheduleGraphAutoRefresh(db as unknown as DB, A);
    expect(h.after).toHaveLength(0);
  });

  it("another family's dirty flag does not refresh this family", async () => {
    db.seed('family_model_dirty', [
      { family_id: A, dirty: false, refreshed_at: minutesAgo(600) },
      { family_id: B, dirty: true, refreshed_at: null },
    ]);
    await scheduleGraphAutoRefresh(db as unknown as DB, A);
    expect(h.after).toHaveLength(0);

    await scheduleGraphAutoRefresh(db as unknown as DB, B);
    await runScheduled();
    expect(h.projections.map((p) => p[1])).toEqual([B]);
    const rows = db.table('family_model_dirty');
    expect(rows.find((r) => r.family_id === A)).toMatchObject({ dirty: false, refreshed_at: minutesAgo(600) });
    expect(rows.find((r) => r.family_id === B)).toMatchObject({ dirty: false, refreshed_at: NOW.toISOString() });
  });

  it('a projection that did not succeed leaves the family dirty for the cron to retry', async () => {
    db.seed('family_model_dirty', [{ family_id: A, dirty: true, refreshed_at: minutesAgo(60) }]);
    h.project = async () => ({ ok: false });
    await scheduleGraphAutoRefresh(db as unknown as DB, A);
    await runScheduled();
    expect(flags()).toEqual([{ family_id: A, dirty: true, refreshed_at: minutesAgo(60) }]);
  });

  it('a projection that throws is contained in the background task', async () => {
    db.seed('family_model_dirty', [{ family_id: A, dirty: true, refreshed_at: null }]);
    h.project = async () => { throw new Error('projector crashed'); };
    await scheduleGraphAutoRefresh(db as unknown as DB, A);
    await expect(runScheduled()).resolves.toBeUndefined();
    expect(db.table('family_model_dirty')[0]).toMatchObject({ dirty: true });
  });

  it('a clean-flag write that is refused is logged, not raised', async () => {
    db.seed('family_model_dirty', [{ family_id: A, dirty: true, refreshed_at: null }]);
    h.service = withFaults(db, (table, calls) =>
      table === 'family_model_dirty' && calls.some((c) => c.method === 'upsert') ? { code: '42501', message: 'permission denied' } : null);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await scheduleGraphAutoRefresh(db as unknown as DB, A);
    await expect(runScheduled()).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalledWith('[auto-refresh] family_model_dirty upsert failed', expect.objectContaining({ code: '42501' }));
  });

  it('a dirty-flag read that fails schedules nothing and does not break the graph read', async () => {
    db.seed('family_model_dirty', [{ family_id: A, dirty: true, refreshed_at: null }]);
    const failing = withFaults(db, (table) => (table === 'family_model_dirty' ? { message: 'timeout' } : null));
    await expect(scheduleGraphAutoRefresh(failing as unknown as DB, A)).resolves.toBeUndefined();
    expect(h.after).toHaveLength(0);
  });

  it('a client that throws outright does not break the graph read', async () => {
    const broken = { from: () => { throw new Error('client not ready'); } };
    await expect(scheduleGraphAutoRefresh(broken as unknown as DB, A)).resolves.toBeUndefined();
    expect(h.after).toHaveLength(0);
  });
});
