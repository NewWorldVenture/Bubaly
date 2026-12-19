// components/concierge/run-timeline.tsx — the timeline on a concierge run's
// page (app/(app)/dashboard/concierge/runs/[id]/page.tsx). It shows a progress
// bar, one row per plan step with its outcome, and, for a manager
// (`showActivity`), the activity log folded under one native disclosure:
// `<details><summary>Activity (n)</summary>…</details>`. That summary is the
// component's only control. It writes nothing, so there is no role to refuse
// beyond the page deciding who is handed `showActivity`.
//
// The component also watches the run's events and steps and asks the router
// for a fresh server render when either changes; that is driven here with the
// component's own two reads against an in-memory database.
//
// The REAL RunTimeline, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the realtime hook, the router and the locale
// provider. There is no DOM in this suite, so the browser's own open/close of
// a <details> is not run; what the component contributes to it is asserted.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { SOURCE_MESSAGES, getRawMessages } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { LocaleCode } from '@/lib/i18n/locales';
import type { RunView } from '@/lib/ai/runs/detail';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).fetchedQueryModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const { RunTimeline } = await import('@/components/concierge/run-timeline');

const FAMILY = h.app.familyId;
const RUN = '11111111-0000-4000-8000-000000000001';
const PLAN = '22222222-0000-4000-8000-000000000001';

const STEPS: RunView['steps'] = [
  // Out of plan order on purpose: the timeline sorts by `sequence`.
  { id: 'step-3', sequence: 3, description: 'Book the dentist', status: 'failed', error: 'The dentist portal refused the booking.' },
  { id: 'step-1', sequence: 1, description: 'Find a free afternoon', status: 'completed', error: null },
  { id: 'step-2', sequence: 2, description: 'Ask Ben to confirm', status: 'awaiting_approval', error: null },
  { id: 'step-4', sequence: 4, description: 'Send the reminder', status: 'queued', error: null },
  { id: 'step-5', sequence: 5, description: 'Add travel time', status: 'skipped', error: null },
  { id: 'step-6', sequence: 6, description: 'Check the result', status: 'executing', error: null },
];

const EVENTS: RunView['events'] = [
  { id: 'event-1', type: 'model_call', message: 'model call', at: '2026-10-10T15:04:00Z', stepId: null, actor: 'ai', metrics: '1.2s · 850 tokens' },
  { id: 'event-2', type: 'step_completed', message: 'Thursday afternoon is free.', at: '2026-10-10T15:05:00Z', stepId: 'step-1', actor: 'ai', metrics: null },
  { id: 'event-3', type: 'run_paused', message: 'Paused the run', at: '2026-10-10T15:06:00Z', stepId: null, actor: 'member', metrics: null },
  // A blank message is not a line anyone can read, so it is not counted.
  { id: 'event-4', type: 'step_started', message: '   ', at: '2026-10-10T15:07:00Z', stepId: 'step-2', actor: 'system', metrics: null },
];

function view(over: Partial<RunView> = {}): RunView {
  return {
    id: RUN, familyId: FAMILY, planId: PLAN, requestId: null, state: 'executing',
    objective: 'Book a dentist visit', requestText: null, requestedBy: null, reasoningSummary: null, riskLevel: 'low',
    progress: { done: 1, total: 6, failed: 1, blocked: 0, awaitingApproval: 1, label: '1 of 6 steps completed. 1 failed.' },
    error: null, createdAt: '2026-10-10T15:00:00Z', completedAt: null,
    steps: STEPS, events: EVENTS, approvals: [], question: null, answered: [],
    ...over,
  } as RunView;
}

let db: ReturnType<typeof createInMemorySupabase>;
// `window.setTimeout` as the debounce uses it: a callback waits until the test
// lets the 300 ms pass, and a cleared one never runs.
let timers: Map<number, { run: () => void; delay: number }>;
let nextTimer: number;
const elapse = () => { const due = [...timers.values()]; timers.clear(); for (const timer of due) timer.run(); };

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.realtime = {}; h.calls = []; h.fault = null;
  h.timeZone = 'UTC';
  router.refresh.mockReset();
  timers = new Map();
  nextTimer = 0;
  vi.stubGlobal('window', {
    setTimeout: (run: () => void, delay: number) => { nextTimer += 1; timers.set(nextTimer, { run, delay }); return nextTimer; },
    clearTimeout: (id: number) => { timers.delete(id); },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

type Props = { view: RunView; showActivity: boolean; stepSources?: Record<string, { tool: string; domain: string }> };
const screen = (props: Props) => render(h.hooks, createElement(RunTimeline, props));
const only = (tree: ReactNode, type: string): Node => {
  const found = nodes(tree).filter((node) => node.type === type);
  expect(found).toHaveLength(1);
  return found[0];
};
const tidy = (value: string) => value.replace(/\s+/g, ' ').trim();

describe('the run timeline', () => {
  it('CONTROL-DAA2B0987077 the Activity summary is the one toggle of a closed disclosure, named with the number of lines it reveals', () => {
    const tree = screen({ view: view(), showActivity: true });

    const details = only(tree, 'details');
    const summary = only(tree, 'summary');
    // The summary is the disclosure's first child, which is what makes the
    // browser treat it as the toggle; nothing else on the timeline is clickable.
    const children = (details.props.children as ReactNode[]).filter(Boolean) as Node[];
    expect(children[0]).toBe(summary);
    expect(nodes(tree).filter((node) => node.type === 'button' || node.type === 'a')).toHaveLength(0);
    // Closed until the reader opens it, and the browser owns the toggle: the
    // component neither forces it open nor intercepts the click.
    expect(details.props.open).toBeUndefined();
    expect(summary.props.onClick).toBeUndefined();
    expect(summary.props.tabIndex).toBeUndefined();
    // Three events carry a message; the blank one is not counted.
    expect(tidy(text(summary))).toBe('Activity (3)');
    // A 44px target with a visible focus ring; the clock beside it is decoration.
    expect(String(summary.props.className)).toContain('min-h-11');
    expect(String(summary.props.className)).toContain('focus-ring');
    const icons = nodes(summary).filter((node) => node !== summary);
    expect(icons).toHaveLength(1);
    expect(icons[0].props['aria-hidden']).toBe(true);

    // What opening it reveals: one line per counted event, oldest first, each
    // with its time, inside the same disclosure.
    const log = children[1];
    expect(log.type).toBe('ol');
    // The log is named as a whole word, not as the summary's "Activity (" prefix.
    expect(log.props['aria-label']).toBe('Activity');
    expect(byName(tree, 'Activity', 'ol')).toBe(log);
    const lines = nodes(log).filter((node) => node.type === 'li').map((line) => tidy(text(line)));
    expect(lines).toEqual([
      '3:04 PMThinking · 1.2s · 850 tokens',
      '3:05 PMThursday afternoon is free.',
      '3:06 PMPaused the run· by a family member',
    ]);
  });

  it('the activity times are told in the family zone, whatever zone the reader is in', () => {
    h.timeZone = 'Asia/Tokyo';
    const tokyo = screen({ view: view(), showActivity: true });
    const times = (tree: ReactNode) => nodes(only(tree, 'details')).filter((node) => node.type === 'li')
      .map((line) => tidy(text((line.props.children as Node[])[0])));
    expect(times(tokyo)).toEqual(['12:04 AM', '12:05 AM', '12:06 AM']);

    resetHookSlots(h.hooks);
    h.timeZone = 'America/Los_Angeles';
    expect(times(screen({ view: view(), showActivity: true }))).toEqual(['8:04 AM', '8:05 AM', '8:06 AM']);
  });

  it('a reader who is not shown the activity, or a run with nothing said yet, gets no disclosure at all', () => {
    const hidden = screen({ view: view(), showActivity: false });
    expect(nodes(hidden).filter((node) => node.type === 'details' || node.type === 'summary')).toHaveLength(0);
    expect(text(hidden)).not.toContain('Activity (');
    expect(text(hidden)).not.toContain('Paused the run');

    resetHookSlots(h.hooks);
    const silent = screen({ view: view({ events: [EVENTS[3]] }), showActivity: true });
    expect(nodes(silent).filter((node) => node.type === 'details' || node.type === 'summary')).toHaveLength(0);
    expect(text(silent)).not.toContain('Activity (');
  });

  it('each step is one row in plan order with its state named, its outcome underneath and the tool that ran it', () => {
    const tree = screen({
      view: view(), showActivity: false,
      stepSources: { 'step-1': { tool: 'calendar.findFreeTime', domain: 'calendar' } },
    });
    const steps = byName(tree, 'Steps', 'ol');
    const rows = nodes(steps).filter((node) => node.type === 'li');
    expect(rows.map((row) => row.props['data-step-status'])).toEqual(
      ['completed', 'awaiting_approval', 'failed', 'queued', 'skipped', 'executing']);
    const state = (row: Node) => nodes(row).filter((node) => node.props.role === 'img').map((node) => node.props['aria-label']);
    expect(rows.map(state)).toEqual([['Done'], ['Waiting'], ['Needs a look'], ['Not started'], ['Skipped'], ['In progress']]);

    const paragraphs = (row: Node) => nodes(row).filter((node) => node.type === 'p').map((p) => tidy(text(p)));
    // A finished step reads as its outcome; the source chip names the tool's domain.
    expect(paragraphs(rows[0])).toEqual(['Find a free afternoonTool Calendar', 'Thursday afternoon is free.']);
    const chip = nodes(rows[0]).filter((node) => node.props['data-testid'] === 'step-source');
    expect(chip).toHaveLength(1);
    expect(chip[0].props.title).toBe('calendar.findFreeTime');
    expect(nodes(tree).filter((node) => node.props['data-testid'] === 'step-source')).toHaveLength(1);
    // A failed step shows the executor's own failure line, in the danger colour.
    expect(paragraphs(rows[2])).toEqual(['Book the dentist', 'The dentist portal refused the booking.']);
    const failure = nodes(rows[2]).filter((node) => node.type === 'p')[1];
    expect(String(failure.props.className)).toContain('text-danger');
    // A step nothing was said about has no second line; a skipped one is struck through.
    expect(paragraphs(rows[3])).toEqual(['Send the reminder']);
    expect(String(nodes(rows[4]).filter((node) => node.type === 'p')[0].props.className)).toContain('line-through');
  });

  it('the progress bar says how many steps are done, as a percentage and as a sentence when something needs attention', () => {
    const tree = screen({ view: view(), showActivity: false });
    const bar = nodes(tree).filter((node) => node.props.role === 'progressbar');
    expect(bar).toHaveLength(1);
    expect(bar[0].props['aria-valuenow']).toBe(17);
    expect(bar[0].props['aria-valuemin']).toBe(0);
    expect(bar[0].props['aria-valuemax']).toBe(100);
    expect(text(tree)).toContain('1 of 6 steps complete');
    expect(text(tree)).toContain('17%');
    expect(text(tree)).toContain('1 of 6 steps completed. 1 failed.');

    resetHookSlots(h.hooks);
    const clean = screen({
      view: view({ progress: { done: 1, total: 1, failed: 0, blocked: 0, awaitingApproval: 0, label: '1 of 1 steps completed.' } }),
      showActivity: false,
    });
    expect(text(clean)).toContain('1 of 1 step complete');
    expect(text(clean)).toContain('100%');
    expect(text(clean)).not.toContain('1 of 1 steps completed.');
  });

  it('the disclosure and its log are named in the reader\'s language, with the count inside the sentence', () => {
    const tree = screen({ view: view(), showActivity: true });
    expect(tidy(text(only(tree, 'summary')))).toBe(translate(SOURCE_MESSAGES, 'runTimeline.activityCount', { count: 3 }));
    const names = (locale: LocaleCode) => {
      const messages = getRawMessages(locale);
      return [translate(messages, 'runTimeline.activityCount', { count: 3 }), translate(messages, 'runTimeline.activity')];
    };
    expect(names('en-US')).toEqual(['Activity (3)', 'Activity']);
    expect(names('de-DE')).toEqual(['Aktivität (3)', 'Aktivität']);
    expect(names('es-ES')).toEqual(['Actividad (3)', 'Actividad']);
    expect(names('fr-FR')).toEqual(['Activité (3)', 'Activité']);
    expect(names('it-IT')).toEqual(['Attività (3)', 'Attività']);
    expect(names('nl-NL')).toEqual(['Activiteit (3)', 'Activiteit']);
    expect(names('pt-PT')).toEqual(['Atividade (3)', 'Atividade']);
  });

  it('a run with no steps says why, by the state it is in, instead of an empty list', () => {
    const none = { steps: [], events: [], progress: { done: 0, total: 0, failed: 0, blocked: 0, awaitingApproval: 0, label: '' } };
    const said = (state: RunView['state']) => {
      resetHookSlots(h.hooks);
      const tree = screen({ view: view({ ...none, state }), showActivity: true });
      expect(allByName(tree, 'Steps', 'ol')).toHaveLength(0);
      expect(text(tree)).toContain('Getting started');
      expect(text(tree)).not.toContain('%');
      return text(tree);
    };
    expect(said('planning')).toContain('Bubaly is working out the steps.');
    expect(said('queued')).toContain('Bubaly is working out the steps.');
    expect(said('awaiting_context')).toContain('Bubaly needs one answer before it can plan this.');
    expect(said('completed')).toContain('There were no steps to run.');
  });

  it('a new event and a changed step in the same moment ask the server for one fresh render, 300 ms later', async () => {
    db.seed('ai_run_events', [
      { id: 'event-1', family_id: FAMILY, run_id: RUN, created_at: '2026-10-10T15:04:00Z' },
      { id: 'other-run', family_id: FAMILY, run_id: '11111111-0000-4000-8000-000000000099', created_at: '2026-10-10T15:30:00Z' },
    ]);
    db.seed('ai_plan_steps', [
      { id: 'step-1', family_id: FAMILY, plan_id: PLAN, sequence: 1, status: 'executing', updated_at: '2026-10-10T15:04:00Z' },
      { id: 'step-2', family_id: FAMILY, plan_id: PLAN, sequence: 2, status: 'pending', updated_at: '2026-10-10T15:04:00Z' },
    ]);
    const props = { view: view(), showActivity: true };
    screen(props);
    await settle();
    screen(props);
    // Both stamps are read, scoped to this family, this run and this plan.
    expect(h.rows[`ai_run_events:${JSON.stringify([RUN])}`]).toEqual([{ id: 'event-1', created_at: '2026-10-10T15:04:00Z' }]);
    expect(h.rows[`ai_plan_steps:${JSON.stringify([PLAN])}`]).toEqual([
      { id: 'step-1', status: 'executing', updated_at: '2026-10-10T15:04:00Z' },
      { id: 'step-2', status: 'pending', updated_at: '2026-10-10T15:04:00Z' },
    ]);
    // The first read is the baseline, not a change.
    expect(timers.size).toBe(0);
    expect(router.refresh).not.toHaveBeenCalled();

    // The executor finishes a step: one event row and one step update.
    db.seed('ai_run_events', [{ id: 'event-2', family_id: FAMILY, run_id: RUN, created_at: '2026-10-10T15:05:00Z' }]);
    db.table('ai_plan_steps').find((row) => row.id === 'step-1')!.status = 'completed';
    await h.realtime.ai_run_events();
    screen(props);
    await h.realtime.ai_plan_steps();
    screen(props);

    expect([...timers.values()].map((timer) => timer.delay)).toEqual([300]);
    expect(router.refresh).not.toHaveBeenCalled();
    elapse();
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // Nothing new: a re-render alone does not ask again.
    screen(props);
    expect(timers.size).toBe(0);
    elapse();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('a failed read of the liveness stamps leaves the server-rendered timeline on screen and asks for nothing', async () => {
    h.fault = (table) => (table === 'ai_run_events' || table === 'ai_plan_steps' ? { message: 'database unavailable' } : null);
    const props = { view: view(), showActivity: true };
    screen(props);
    await settle();
    const tree = screen(props);
    expect(Object.keys(h.readErrors).sort()).toEqual([`ai_plan_steps:${JSON.stringify([PLAN])}`, `ai_run_events:${JSON.stringify([RUN])}`]);
    expect(nodes(byName(tree, 'Steps', 'ol')).filter((node) => node.type === 'li')).toHaveLength(6);
    expect(tidy(text(only(tree, 'summary')))).toBe('Activity (3)');
    expect(timers.size).toBe(0);
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
