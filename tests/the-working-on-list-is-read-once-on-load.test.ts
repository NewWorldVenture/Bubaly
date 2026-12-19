// PERF-001 — the home page's "Bubaly is working on" list read itself twice on
// every load.
//
// WorkingOn kept the list live from two tables (runs change when a run parks or
// finishes; steps change as the executor works) with one `useRealtimeQuery`
// per table. Each query runs its fetcher on mount, and both fetchers were the
// same two-statement read, so every home load ran four statements for one list.
//
// Now one query reads the list and a plain channel on the steps table asks that
// same query to refresh. This mounts the REAL component (hooks driven as slots,
// no DOM) with the hook and the browser client stubbed, and checks:
//   1. one render asks `useRealtimeQuery` for one list, keyed on the runs table;
//   2. a change on the steps table, for this family only, re-runs that read;
//   3. the list on screen is the query's answer, and unmounting closes the
//      channel.
// Negative control: on the old component (1) sees two queries and (2) finds no
// steps channel.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isValidElement, type ReactNode } from 'react';

const h = await vi.hoisted(async () => ({
  hooks: (await import('./helpers/hook-slots')).createHookSlots(),
  queries: [] as { table: string; deps: unknown[] }[],
  refreshes: 0,
  data: [] as unknown[],
  channels: [] as { name: string; table?: string; filter?: string; onChange?: () => void; removed: boolean }[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/hooks/use-realtime-query', () => ({
  useRealtimeQuery: ({ table, deps }: { table: string; deps: unknown[] }) => {
    h.queries.push({ table, deps });
    return { data: h.data, loading: false, error: null, stale: false, updatedAt: 1, refresh: refresh, refreshAndConfirm: vi.fn(), setData: vi.fn() };
  },
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    channel: (name: string) => {
      const record: (typeof h.channels)[number] = { name, removed: false };
      h.channels.push(record);
      const channel = {
        record,
        on: (_kind: string, config: { table: string; filter: string }, onChange: () => void) => {
          record.table = config.table;
          record.filter = config.filter;
          record.onChange = onChange;
          return channel;
        },
        subscribe: () => channel,
      };
      return channel;
    },
    removeChannel: (channel: { record: (typeof h.channels)[number] }) => { channel.record.removed = true; return Promise.resolve('ok'); },
  }),
}));

// A stable function, as the real hook's useCallback gives one per scope.
function refresh() { h.refreshes += 1; return Promise.resolve(); }

const { WorkingOn } = await import('@/components/concierge/working-on');
const { resetHookSlots } = await import('./helpers/hook-slots');

const RUN = { id: 'run-1', title: "Planning next week's meals", detail: '7 of 9 steps complete', state: 'running', href: '/dashboard/concierge/runs/run-1' };

function text(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join(' ');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    if (typeof node.type === 'function') return text((node.type as (p: unknown) => ReactNode)(node.props));
    return text(node.props.children);
  }
  return '';
}

/** One render, then the effects it scheduled; returns the cleanups. */
function render(props: Parameters<typeof WorkingOn>[0]) {
  h.hooks.slots = h.hooks.byPath.get('root') ?? [];
  h.hooks.cursor = 0;
  const tree = WorkingOn(props);
  h.hooks.byPath.set('root', h.hooks.slots);
  const effects = h.hooks.pending.splice(0);
  const cleanups = effects.map((run) => run()).filter((c): c is () => void => typeof c === 'function');
  return { tree, cleanups };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.queries = [];
  h.refreshes = 0;
  h.data = [];
  h.channels = [];
});

describe('the working-on list is read once on load', () => {
  it('asks for one live list, keyed on the runs table', () => {
    render({ familyId: 'fam-1', initial: [] });
    expect(h.queries).toEqual([{ table: 'family_automation_runs', deps: ['fam-1', 'working'] }]);
  });

  it('re-runs that same read when a step changes for this family', () => {
    render({ familyId: 'fam-1', initial: [] });
    const steps = h.channels.filter((c) => c.table === 'ai_plan_steps');
    expect(steps).toHaveLength(1);
    expect(steps[0].filter).toBe('family_id=eq.fam-1');
    expect(h.refreshes).toBe(0);
    steps[0].onChange?.();
    expect(h.refreshes).toBe(1);
  });

  it("shows the query's list and closes the steps channel on unmount", () => {
    h.data = [RUN];
    const first = render({ familyId: 'fam-1', initial: [] });
    // The effect copied the query's answer into state; the next render draws it.
    const second = render({ familyId: 'fam-1', initial: [] });
    expect(text(second.tree)).toContain("Planning next week's meals");
    expect(text(second.tree)).toContain('7 of 9 steps complete');
    for (const cleanup of first.cleanups) cleanup();
    expect(h.channels.filter((c) => c.table === 'ai_plan_steps').every((c) => c.removed)).toBe(true);
  });
});
