// components/concierge/working-on.tsx — the "Bubaly is working on" card on
// the home page and the AI home dashboard. It shows every run that is not
// finished as one link to that run's page ("Planning next week's meals — 2 of 3
// steps complete"), with an "All runs" link to the run history in its header.
// The server hands it the first list; one Realtime read keyed on the runs table
// then rebuilds the same list in the browser through the pure workingRunsFrom,
// and a plain channel on the plan steps table asks that read to run again.
//
// It writes nothing, so there is no role to refuse: every member who can see
// the home page sees the family's runs.
//
// The real WorkingOn (and its real StatusBadge and Badge), rendered with
// tests/helpers/module-harness.tsx against an in-memory database.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
// Every channel the card opens itself, so a test can deliver a step change.
type OpenChannel = { name: string; table?: string; filter?: string; onChange?: () => void; removed: boolean };
const channels = vi.hoisted(() => [] as OpenChannel[]);

vi.mock('@/lib/hooks/use-realtime-query', async () => {
  const base = (await import('./helpers/module-harness')).fetchedQueryModule(h);
  type Options = Parameters<typeof base.useRealtimeQuery>[0];
  // The real hook's `refresh` is one function for a key (useCallback), and the
  // card's steps channel is keyed on it; a new function each render would
  // reopen that channel on every pass.
  const refreshes = new Map<string, () => Promise<void>>();
  return {
    useRealtimeQuery: (options: Options) => {
      const live = base.useRealtimeQuery(options);
      const key = `${options.table}:${JSON.stringify(options.deps ?? [])}`;
      if (!refreshes.has(key)) refreshes.set(key, async () => { await h.realtime[options.table](); });
      return { ...live, refresh: refreshes.get(key)! };
    },
  };
});
vi.mock('@/lib/supabase/client', async () => {
  const { clientFor } = await import('./helpers/module-harness');
  return {
    createClient: () => ({
      ...clientFor(h),
      channel: (name: string) => {
        const record: OpenChannel = { name, removed: false };
        channels.push(record);
        const channel = {
          record,
          on: (_kind: string, config: { table: string; filter: string }, onChange: () => void) => {
            record.table = config.table; record.filter = config.filter; record.onChange = onChange;
            return channel;
          },
          subscribe: () => channel,
        };
        return channel;
      },
      removeChannel: async (channel: { record: OpenChannel }) => { channel.record.removed = true; return 'ok'; },
    }),
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { WorkingOn } = await import('@/components/concierge/working-on');
const { workingRunsFrom } = await import('@/lib/home/today');
type Props = Parameters<typeof WorkingOn>[0];

const FAMILY = h.app.familyId;
const OTHER_FAMILY = '0f0f0f0f-0000-4000-8000-000000000099';
let db: InMemorySupabase;

const run = (id: string, summary: string | null, state: string, planId: string | null, updatedAt: string, family = FAMILY) => ({
  id, family_id: family, summary, state, plan_id: planId, updated_at: updatedAt, created_at: '2026-12-01T00:00:00Z',
});
const step = (planId: string, status: string, family = FAMILY) => ({ family_id: family, plan_id: planId, status });

/** Mount, then let the Realtime read answer, as the browser would. */
async function card(props: Partial<Props> = {}): Promise<ReactNode> {
  const element = () => createElement(WorkingOn, { familyId: FAMILY, initial: [], historyHref: '/dashboard/concierge/runs', ...props });
  let tree = render(h.hooks, element());
  for (let i = 0; i < 4; i++) { await settle(); tree = render(h.hooks, element()); }
  return tree;
}
const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
const rowLinks = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li').map((li) => links(li.props.children as ReactNode)[0]);

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null; h.realtime = {};
  channels.length = 0;
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the working on card', () => {
  it('CONTROL-D4095E380980 the All runs link in the header is named "All runs" and goes to the run history page', async () => {
    const tree = await card({ historyHref: '/dashboard/concierge/runs' });

    // Reachable: the card's own heading names the section the link sits in.
    const section = nodes(tree).find((node) => node.type === 'section')!;
    expect(section.props['aria-labelledby']).toBe('working-on-heading');
    const heading = nodes(tree).find((node) => node.type === 'h2')!;
    expect(heading.props.id).toBe('working-on-heading');
    expect(text(heading)).toBe('Bubaly is working on');

    const allRuns = byName(tree, 'All runs', 'a');
    expect(allRuns.props.href).toBe('/dashboard/concierge/runs');
    expect(existsSync('app/(app)/dashboard/concierge/runs/page.tsx')).toBe(true);
    // The chevron beside the words is decorative, so the name is just the words.
    const icons = nodes(allRuns).filter((node) => node.props['aria-hidden']);
    expect(icons).toHaveLength(1);
    expect(String(allRuns.props.className)).toContain('min-h-11');
    // With nothing running, the only link is the header's.
    expect(links(tree)).toEqual([allRuns]);
    expect(text(tree)).toContain('Nothing in progress');
  });

  it('CONTROL-D4095E380980 the All runs link is left out when the card is given no history page', async () => {
    const tree = await card({ historyHref: null });
    expect(allByName(tree, 'All runs')).toHaveLength(0);
    expect(links(tree)).toHaveLength(0);
  });

  it('CONTROL-4FD971DC53EC each unfinished run is one link to its own run page, named by its title and progress, waiting-on-you first', async () => {
    db.seed('family_automation_runs', [
      run('run-meals', "Planning next week's meals", 'executing', 'plan-meals', '2026-12-18T10:00:00Z'),
      run('run-beach', 'Preparing beach vacation', 'awaiting_approval', null, '2026-12-17T09:00:00Z'),
      run('run-done', 'Booked the dentist', 'completed', null, '2026-12-18T11:00:00Z'),
      run('run-theirs', 'Another family run', 'executing', null, '2026-12-18T12:00:00Z', OTHER_FAMILY),
    ]);
    db.seed('ai_plan_steps', [
      step('plan-meals', 'completed'), step('plan-meals', 'completed'), step('plan-meals', 'executing'),
      step('plan-meals', 'completed', OTHER_FAMILY),
    ]);

    const tree = await card();
    const rows = rowLinks(tree);
    expect(rows).toHaveLength(2);

    // The run waiting for the family's OK outranks the one Bubaly is still doing,
    // although the meals run was updated later.
    const [beach, meals] = rows;
    expect(beach.props.href).toBe('/dashboard/concierge/runs/run-beach');
    expect(text(beach)).toContain('Preparing beach vacation');
    expect(text(beach)).toContain('waiting for your OK');
    expect(text(beach)).toContain('Needs your OK');

    expect(meals.props.href).toBe('/dashboard/concierge/runs/run-meals');
    expect(text(meals)).toContain("Planning next week's meals");
    // Two of the family's three steps; the other family's step is not counted.
    expect(text(meals)).toContain('2 of 3 steps complete');
    expect(byName(tree, /^Planning next week's meals/, 'a')).toBe(meals);

    // A finished run and another family's run are not on the card.
    expect(text(tree)).not.toContain('Booked the dentist');
    expect(text(tree)).not.toContain('Another family run');
    expect(text(tree)).not.toContain('Nothing in progress');

    // The live pulse and the trailing chevron are decorative; the link itself is a 44px target.
    expect(nodes(meals).filter((node) => node.props['aria-hidden'])).toHaveLength(2);
    expect(nodes(beach).filter((node) => node.props['aria-hidden'])).toHaveLength(1);
    expect(String(meals.props.className)).toContain('min-h-[44px]');
  });

  it('CONTROL-4FD971DC53EC the run links show the server list first and follow a step finishing, and a run finishing, without a reload', async () => {
    db.seed('family_automation_runs', [run('run-meals', "Planning next week's meals", 'executing', 'plan-meals', '2026-12-18T10:00:00Z')]);
    db.seed('ai_plan_steps', [step('plan-meals', 'completed'), step('plan-meals', 'executing')]);
    const initial = workingRunsFrom(
      [run('run-server', 'Server-rendered run', 'queued', null, '2026-12-18T09:00:00Z')], [],
    );

    // First paint: the list the server rendered, before the read answers.
    const element = () => createElement(WorkingOn, { familyId: FAMILY, initial, historyHref: null });
    const first = render(h.hooks, element());
    expect(rowLinks(first).map((link) => link.props.href)).toEqual(['/dashboard/concierge/runs/run-server']);

    let tree: ReactNode = first;
    for (let i = 0; i < 4; i++) { await settle(); tree = render(h.hooks, element()); }
    expect(rowLinks(tree).map((link) => link.props.href)).toEqual(['/dashboard/concierge/runs/run-meals']);
    expect(text(rowLinks(tree)[0])).toContain('1 of 2 steps complete');

    // The card opened one channel of its own, on this family's plan steps.
    expect(channels.map((channel) => [channel.table, channel.filter])).toEqual([['ai_plan_steps', `family_id=eq.${FAMILY}`]]);
    const readsBefore = h.refreshes.length;

    // The executor finishes a step: the steps channel asks the one read to run again.
    db.table('ai_plan_steps')[1].status = 'completed';
    channels[0].onChange!();
    await settle();
    tree = render(h.hooks, element());
    expect(h.refreshes.slice(readsBefore)).toEqual(['family_automation_runs']);
    expect(text(rowLinks(tree)[0])).toContain('2 of 2 steps complete');

    // The run finishes: the run subscription re-reads and the link is gone.
    db.table('family_automation_runs')[0].state = 'completed';
    await h.realtime.family_automation_runs();
    tree = render(h.hooks, element());
    expect(rowLinks(tree)).toHaveLength(0);
    expect(text(tree)).toContain('Nothing in progress');
  });

  it('keeps the list it has when a live read fails, rather than emptying the card', async () => {
    db.seed('family_automation_runs', [run('run-meals', "Planning next week's meals", 'executing', null, '2026-12-18T10:00:00Z')]);
    const initial = workingRunsFrom([run('run-meals', "Planning next week's meals", 'executing', null, '2026-12-18T10:00:00Z')], []);
    h.fault = (table) => (table === 'family_automation_runs' ? { message: 'network down' } : null);

    const tree = await card({ initial });
    expect(rowLinks(tree).map((link) => link.props.href)).toEqual(['/dashboard/concierge/runs/run-meals']);
    expect(text(tree)).not.toContain('Nothing in progress');
  });
});
