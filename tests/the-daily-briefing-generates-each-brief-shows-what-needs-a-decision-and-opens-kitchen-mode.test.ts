// components/modules/briefing-module.tsx — the AI daily briefing at
// /dashboard/briefing. It generates a Morning, Evening or Weekly brief through
// POST /api/ai/briefing (one automatic attempt per tab, a Generate button and a
// Refresh button), shows what is waiting on a decision first (each decision a
// link, with the one-tap actions beside it where the viewer may decide), the
// cross-domain "Needs attention today" digest and the quiet "Also today"
// notices, and opens Kitchen Mode, the full-screen family display, which has its
// own Exit button and a retryable error.
//
// The REAL BriefingModule, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the network (`fetch` to the briefing route),
// the realtime hook (Kitchen Mode's calendar and reminder reads), app context,
// the locale provider, next/link, the UI primitives, and the three action
// components that call server actions (ApprovalCard, HomeApprovalActions,
// RecommendationActions), which are stubs that show the props they were handed.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
// What the next re-read of a table answers (Kitchen Mode's Try again).
const reads = vi.hoisted(() => ({ next: {} as Record<string, { rows?: Record<string, unknown>[]; error?: string }> }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// The shared ErrorState with its retry button, as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { type: 'button', onClick: onRetry }, 'Try again') : null),
  };
});
// Kitchen Mode's two live reads. What the hook holds is the screen; `refresh`
// is a re-read, which answers with whatever the test queued for that table.
vi.mock('@/lib/hooks/use-realtime-query', () => {
  const empty: unknown[] = [];
  return {
    useRealtimeQuery: ({ table }: { table: string }) => ({
      data: h.rows[table] ?? empty,
      error: h.readErrors[table] ?? null,
      loading: false,
      stale: false,
      refresh: async () => {
        h.refreshes.push(table);
        const next = reads.next[table];
        if (!next) return;
        if (next.error) h.readErrors[table] = next.error;
        else { delete h.readErrors[table]; h.rows[table] = next.rows ?? []; }
      },
    }),
  };
});
vi.mock('@/components/approvals/approval-card', async () => {
  const { createElement: el } = await import('react');
  return { ApprovalCard: function ApprovalCard(props: { approval: { id: string; title: string }; canDecide: boolean }) {
    return el('div', { 'data-stub': 'ApprovalCard', 'data-id': props.approval.id, 'data-can-decide': props.canDecide }, props.approval.title);
  } };
});
vi.mock('@/components/dashboard/home-approval-actions', async () => {
  const { createElement: el } = await import('react');
  return { HomeApprovalActions: function HomeApprovalActions(props: { approvalId: string; kind: string }) {
    return el('div', { 'data-stub': 'HomeApprovalActions', 'data-id': props.approvalId, 'data-kind': props.kind });
  } };
});
vi.mock('@/components/family/record-actions', async () => {
  const { createElement: el } = await import('react');
  return { RecommendationActions: function RecommendationActions(props: { id: string }) {
    return el('div', { 'data-stub': 'RecommendationActions', 'data-id': props.id });
  } };
});

const { BriefingModule } = await import('@/components/modules/briefing-module');

const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
const ADA = { id: 'member-1', family_id: FAMILY, user_id: 'user-1', display_name: 'Ada', role: 'parent', is_active: true, updated_at: '2026-09-01T00:00:00Z' };
const BEN = { id: 'member-2', family_id: FAMILY, user_id: 'user-2', display_name: 'Ben', role: 'parent', is_active: true, updated_at: '2026-09-01T00:00:00Z' };

type Kind = 'morning' | 'evening' | 'weekly';
type Extra = { decisions?: unknown; digest?: unknown; alsoToday?: unknown; alsoTodayUnavailable?: boolean };

function brief(greeting: string, extra: Extra = {}) {
  return {
    generatedAt: '2026-09-10T11:58:00Z',
    briefing: {
      greeting, subtitle: `${greeting} subtitle`, familySummary: [], schedule: [], conflicts: [], kidsNeeds: [], meals: [], reminders: [],
      operationsScore: { overall: 82, categories: [], stressLevel: 'low', stressReason: null, recommendation: '' },
    },
    ...extra,
  };
}

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const ok = (body: unknown): Reply => ({ ok: true, status: 200, json: async () => body });
const refused = (status: number, body: unknown): Reply => ({ ok: false, status, json: async () => body });

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Reply>>();
const requested = () => fetchMock.mock.calls.map(([url, init]) => ({ url, method: init.method, type: (JSON.parse(String(init.body)) as { type: Kind }).type }));
/** Every brief the route is asked for answers with `<Kind> brief <n>`, n counting that kind's requests. */
function answerEachKind(extra: Extra = {}) {
  const asked: Record<string, number> = {};
  fetchMock.mockImplementation(async (_url, init) => {
    const { type } = JSON.parse(String(init.body)) as { type: Kind };
    asked[type] = (asked[type] ?? 0) + 1;
    return ok(brief(`${type} brief ${asked[type]}`, extra));
  });
}
function deferred() {
  let resolve!: (value: Reply) => void;
  const promise = new Promise<Reply>((yes) => { resolve = yes; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-09-10T12:00:00Z'));
  resetHookSlots(h.hooks);
  h.rows = {}; h.readErrors = {}; h.refreshes = [];
  reads.next = {};
  h.timeZone = 'UTC';
  Object.assign(h.app, {
    familyId: FAMILY, userId: 'user-1', role: 'parent', isSuperAdmin: false, planLevel: 2, featureTiers: {},
    members: [ADA, BEN], selfMember: ADA,
  });
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = (props: { preview?: boolean } = {}) => render(h.hooks, createElement(BriefingModule as (p: { preview?: boolean }) => ReactNode, props));
/** Mount, let the automatic generate land, and draw again. */
async function mounted(props: { preview?: boolean } = {}) {
  screen(props);
  await settle();
  return screen(props);
}
const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
const link = (tree: ReactNode, href: string) => {
  const found = links(tree).filter((node) => node.props.href === href);
  expect(found).toHaveLength(1);
  return found[0];
};
const stub = (tree: ReactNode, name: string) => nodes(tree).filter((node) => node.props['data-stub'] === name);
const routeExists = (href: string) => existsSync(`app/(app)${href}/page.tsx`);
const tabs = (tree: ReactNode) => ['Morning', 'Evening', 'This Week', 'Kitchen Mode'].map((name) => byName(tree, new RegExp(`^${name}$`), 'button'));

// ── fixtures for the brief's sections ────────────────────────────────────────

const item = (id: string, kind: string, title: string, href: string) => ({ id, kind, title, href, urgency: 'normal', createdAt: '2026-09-10T08:00:00Z' });
const CARD = {
  id: 'card-7', title: 'Book the dentist for Ben', summary: null, consequences: [], domain: 'health', requestedBy: null,
  requestedAt: '2026-09-10T08:00:00Z', expiresAt: null, runId: 'run-7', amountCents: null, canEdit: false,
};
function decisions(canDecide: boolean, extraItems = 0) {
  const items = [
    item('ai_approval:card-7', 'ai_approval', 'Book the dentist for Ben', '/dashboard/approvals?focus=card-7'),
    item('approval:pay-42', 'approval', 'Ben wants $25 for the school trip', '/wallet/approvals/pay-42'),
    item('recommendation:rec-9', 'recommendation', 'Switch the internet plan', '/dashboard/next-best-actions?focus=rec-9'),
    item('run_awaiting_answer:run-3', 'run_awaiting_answer', 'Which Saturday suits the plumber?', '/dashboard/agents/runs/run-3'),
  ];
  for (let n = 1; n <= extraItems; n++) items.push(item(`run_awaiting_approval:run-x${n}`, 'run_awaiting_approval', `Waiting run ${n}`, `/dashboard/agents/runs/run-x${n}`));
  return { items, approvals: { 'card-7': CARD }, moneyApprovalKinds: { 'pay-42': 'allowance_request' }, canDecide };
}
const DIGEST = {
  items: [
    { domain: 'medication', urgency: 'today', title: 'Amoxicillin for Ben', detail: 'Ben · 8:00 PM', dueLabel: 'Today', dayOffset: 0 },
    { domain: 'trip', urgency: 'soon', title: 'Lisbon trip', detail: 'Departs in 4 days', dueLabel: 'In 4 days', dayOffset: 4 },
  ],
  counts: { overdue: 0, today: 1, soon: 1, total: 2 },
  byDomain: [{ domain: 'medication', count: 1 }, { domain: 'trip', count: 1 }],
  headline: '2 things need attention',
};
const ALSO_TODAY = [
  { id: 'n-1', title: 'Grandma liked your photo', detail: 'Lake weekend album', href: '/dashboard/photos', at: '2026-09-10T07:00:00Z' },
  { id: 'n-2', title: 'The pantry list was updated', detail: null, href: '/dashboard/pantry', at: '2026-09-10T07:30:00Z' },
];

// ── Kitchen Mode fixtures ────────────────────────────────────────────────────

const KITCHEN_EVENTS = [
  { id: 'ev-standup', title: 'School run', starts_at: '2026-09-10T11:30:00.000Z', ends_at: '2026-09-10T12:30:00.000Z', all_day: false, assignee_id: 'member-2', location: null },
  { id: 'ev-swim', title: 'Swim practice', starts_at: '2026-09-10T15:00:00.000Z', ends_at: '2026-09-10T16:00:00.000Z', all_day: false, assignee_id: 'member-1', location: 'Leisure centre' },
  { id: 'ev-tomorrow', title: 'Tomorrow only', starts_at: '2026-09-11T15:00:00.000Z', ends_at: '2026-09-11T16:00:00.000Z', all_day: false, assignee_id: 'member-1', location: null },
];
const KITCHEN_REMINDERS = [
  { id: 'r-1', family_id: FAMILY, title: 'Put the bins out', remind_at: '2026-09-10T08:00:00Z', is_done: false },
  { id: 'r-2', family_id: FAMILY, title: 'Renew the passport', remind_at: '2026-09-20T08:00:00Z', is_done: false },
];

describe('the daily briefing', () => {
  it('CONTROL-C364790F68C2 CONTROL-66D767C983D2 the Generate button asks the route for the open tab\'s brief, shows Generating… while it runs, then shows the brief', async () => {
    // The automatic attempt runs on mount: the call-to-action says so and cannot be pressed twice.
    const automatic = deferred();
    const pressed = deferred();
    fetchMock.mockReturnValueOnce(automatic.promise).mockReturnValueOnce(pressed.promise);
    let tree: ReactNode = await mounted();
    expect(requested()).toEqual([{ url: '/api/ai/briefing', method: 'POST', type: 'morning' }]);
    expect(byName(tree, /^Generating…$/, 'button').props.disabled).toBe(true);
    expect(has(tree, 'Analyzing your family data with AI')).toBe(true);
    automatic.resolve(refused(503, { error: 'The briefing service is busy.' }));
    await settle();
    tree = screen();
    expect(has(tree, 'The briefing service is busy.')).toBe(true);
    expect(has(tree, 'Morning Briefing')).toBe(true);

    const generate = byName(tree, /^Generate Morning Briefing$/, 'button');
    expect(generate.props.type).toBe('button');
    expect(generate.props.disabled).toBe(false);
    // Pressed, not awaited: the request is still open while the button is read.
    void (generate.props.onClick as () => Promise<void>)();
    await settle();
    expect(requested()).toEqual([
      { url: '/api/ai/briefing', method: 'POST', type: 'morning' },
      { url: '/api/ai/briefing', method: 'POST', type: 'morning' },
    ]);

    tree = screen();
    const busy = byName(tree, /^Generating…$/, 'button');
    expect(busy.props.disabled).toBe(true);
    expect(has(tree, 'Analyzing your family data with AI')).toBe(true);
    expect(has(tree, 'The briefing service is busy.')).toBe(false);

    pressed.resolve(ok(brief('Good morning, Ada')));
    await settle();
    tree = screen();
    expect(has(tree, 'Good morning, Ada')).toBe(true);
    expect(has(tree, 'Good morning, Ada subtitle')).toBe(true);
    expect(nodes(tree).some((node) => node.type === 'button' && /^(Generate |Generating)/.test(text(node).trim()))).toBe(false);
  });

  it('CONTROL-C364790F68C2 a refused generate shows the route\'s own reason and the Generate button tries again', async () => {
    fetchMock
      .mockResolvedValueOnce(refused(429, { error: 'You have asked for a lot of briefings. Try again in a minute.' }))
      .mockResolvedValueOnce(refused(503, {}))
      .mockResolvedValueOnce(ok(brief('Third time lucky')));
    let tree: ReactNode = await mounted();
    // The automatic attempt was refused: its reason is on screen, and the button is live again.
    expect(requested().map((r) => r.type)).toEqual(['morning']);
    expect(has(tree, 'You have asked for a lot of briefings. Try again in a minute.')).toBe(true);
    await click(byName(tree, /^Generate Morning Briefing$/, 'button'));
    tree = screen();
    // No reason in the body: the reader's own catalogue words the failure.
    expect(has(tree, 'Failed to generate briefing')).toBe(true);
    expect(has(tree, 'You have asked for a lot of briefings')).toBe(false);
    await click(byName(tree, /^Generate Morning Briefing$/, 'button'));
    tree = screen();
    expect(requested().map((r) => r.type)).toEqual(['morning', 'morning', 'morning']);
    expect(has(tree, 'Third time lucky')).toBe(true);
    expect(has(tree, 'Failed to generate briefing')).toBe(false);
  });

  it('CONTROL-BDDAF245715E the Refresh button asks the route again for the open tab and replaces the brief with the new one', async () => {
    answerEachKind();
    let tree: ReactNode = await mounted();
    expect(has(tree, 'morning brief 1')).toBe(true);
    expect(has(tree, 'Generated')).toBe(true);
    expect(has(tree, '11:58 AM')).toBe(true);

    const refresh = byName(tree, /^Refresh$/, 'button');
    expect(refresh.props.type).toBe('button');
    expect(refresh.props.disabled).toBe(false);
    await click(refresh);
    tree = screen();
    expect(requested().map((r) => r.type)).toEqual(['morning', 'morning']);
    expect(has(tree, 'morning brief 2')).toBe(true);
    expect(has(tree, 'morning brief 1')).toBe(false);
  });

  it('CONTROL-9D58500DA514 the tab buttons switch between the Morning, Evening and Weekly briefs, each generated once', async () => {
    answerEachKind();
    let tree: ReactNode = await mounted();
    expect(tabs(tree).map((tab) => text(tab).trim())).toEqual(['Morning', 'Evening', 'This Week', 'Kitchen Mode']);
    expect(has(tree, 'morning brief 1')).toBe(true);

    await click(byName(tree, /^Evening$/, 'button'));
    tree = screen();
    await settle();
    tree = screen();
    expect(has(tree, 'evening brief 1')).toBe(true);
    expect(has(tree, 'morning brief 1')).toBe(false);

    await click(byName(tree, /^This Week$/, 'button'));
    tree = screen();
    await settle();
    tree = screen();
    expect(has(tree, 'weekly brief 1')).toBe(true);

    // Back to Morning: the brief already generated is shown, not asked for again.
    await click(byName(tree, /^Morning$/, 'button'));
    tree = screen();
    await settle();
    tree = screen();
    expect(has(tree, 'morning brief 1')).toBe(true);
    expect(has(tree, 'weekly brief 1')).toBe(false);
    expect(requested().map((r) => r.type)).toEqual(['morning', 'evening', 'weekly']);
  });

  it('CONTROL-DB24F477BC16 each "Needs attention today" row is a link to the page that owns it, named by its title, detail and urgency', async () => {
    answerEachKind({ digest: DIGEST });
    const tree = await mounted();
    expect(has(tree, 'Needs Attention Today')).toBe(true);
    const medication = link(tree, '/dashboard/medications');
    expect(text(medication)).toContain('Amoxicillin for Ben');
    expect(text(medication)).toContain('Ben · 8:00 PM');
    expect(text(medication)).toContain('Today');
    const trip = link(tree, '/dashboard/vacations');
    expect(text(trip)).toContain('Lisbon trip');
    expect(text(trip)).toContain('Coming up');
    for (const href of ['/dashboard/medications', '/dashboard/vacations']) expect(routeExists(href)).toBe(true);
  });

  it('CONTROL-E5135A5A175E a money approval\'s title links to the approval, with the one-tap actions for that approval beside it when the viewer may decide', async () => {
    answerEachKind({ decisions: decisions(true) });
    let tree: ReactNode = await mounted();
    expect(has(tree, '4 decisions need you')).toBe(true);
    const title = link(tree, '/wallet/approvals/pay-42');
    expect(text(title)).toContain('Ben wants $25 for the school trip');
    expect(text(title)).toContain('A family member is waiting on your approval.');
    // The buttons sit beside the link, not inside it.
    expect(stub(title, 'HomeApprovalActions')).toHaveLength(0);
    const actions = stub(tree, 'HomeApprovalActions');
    expect(actions.map((node) => [node.props['data-id'], node.props['data-kind']])).toEqual([['pay-42', 'allowance_request']]);
    // The AI approval is the shared card, given the same right to decide.
    expect(stub(tree, 'ApprovalCard').map((node) => [node.props['data-id'], node.props['data-can-decide']])).toEqual([['card-7', true]]);

    // A viewer who may not decide gets the row as a plain "Review" link and no buttons.
    resetHookSlots(h.hooks);
    answerEachKind({ decisions: decisions(false) });
    tree = await mounted();
    const review = link(tree, '/wallet/approvals/pay-42');
    expect(text(review)).toContain('Review');
    expect(stub(tree, 'HomeApprovalActions')).toHaveLength(0);
    expect(stub(tree, 'ApprovalCard').map((node) => node.props['data-can-decide'])).toEqual([false]);
  });

  it('CONTROL-0FE2E4600446 a recommendation\'s title links to it, with Accept and Dismiss for that recommendation beside it when the viewer may decide', async () => {
    answerEachKind({ decisions: decisions(true) });
    let tree: ReactNode = await mounted();
    const title = link(tree, '/dashboard/next-best-actions?focus=rec-9');
    expect(text(title)).toContain('Switch the internet plan');
    expect(text(title)).toContain('Bubaly suggests this; accept it and it gets done.');
    expect(stub(title, 'RecommendationActions')).toHaveLength(0);
    expect(stub(tree, 'RecommendationActions').map((node) => node.props['data-id'])).toEqual(['rec-9']);

    resetHookSlots(h.hooks);
    answerEachKind({ decisions: decisions(false) });
    tree = await mounted();
    expect(text(link(tree, '/dashboard/next-best-actions?focus=rec-9'))).toContain('View');
    expect(stub(tree, 'RecommendationActions')).toHaveLength(0);
  });

  it('CONTROL-FB811CE69A98 a run waiting on an answer is one link to its question, named with an Answer call to action', async () => {
    answerEachKind({ decisions: decisions(true) });
    const tree = await mounted();
    const row = link(tree, '/dashboard/agents/runs/run-3');
    expect(text(row)).toContain('Which Saturday suits the plumber?');
    expect(text(row)).toContain('One quick answer and Bubaly can finish this.');
    expect(text(row).trim().endsWith('Answer')).toBe(true);
    expect(nodes(row).filter((node) => node.type === 'button')).toHaveLength(0);
  });

  it('CONTROL-050032156E76 past six decisions the rest are one "+N more on Home" link to Home', async () => {
    answerEachKind({ decisions: decisions(true, 4) });
    let tree: ReactNode = await mounted();
    expect(has(tree, '8 decisions need you')).toBe(true);
    // Six shown: the four above and the first two waiting runs.
    expect(links(tree).some((node) => node.props.href === '/dashboard/agents/runs/run-x2')).toBe(true);
    expect(links(tree).some((node) => node.props.href === '/dashboard/agents/runs/run-x3')).toBe(false);
    const more = link(tree, '/home');
    expect(text(more).trim()).toBe('+2 more on Home');
    expect(existsSync('app/(app)/home/page.tsx')).toBe(true);

    // Six or fewer: no such link.
    resetHookSlots(h.hooks);
    answerEachKind({ decisions: decisions(true, 2) });
    tree = await mounted();
    expect(links(tree).some((node) => node.props.href === '/home')).toBe(false);
  });

  it('CONTROL-FA0079330784 each "Also today" notice links to the thing it is about, and a failed read says the list is incomplete instead', async () => {
    answerEachKind({ alsoToday: ALSO_TODAY });
    let tree: ReactNode = await mounted();
    expect(has(tree, 'Also today')).toBe(true);
    const photo = link(tree, '/dashboard/photos');
    expect(text(photo)).toContain('Grandma liked your photo');
    expect(text(photo)).toContain('Lake weekend album');
    expect(text(link(tree, '/dashboard/pantry'))).toContain('The pantry list was updated');

    resetHookSlots(h.hooks);
    answerEachKind({ alsoToday: [], alsoTodayUnavailable: true });
    tree = await mounted();
    expect(has(tree, 'Your notifications could not be read, so this list is incomplete.')).toBe(true);
    expect(links(tree)).toHaveLength(0);
  });

  it('CONTROL-55562BEA75A7 the Kitchen Mode tab opens the family display: who is where now, what is coming up today and what not to forget', async () => {
    answerEachKind();
    h.rows.calendar_events = KITCHEN_EVENTS;
    h.rows.reminders = KITCHEN_REMINDERS;
    let tree: ReactNode = await mounted();
    await click(byName(tree, /^Kitchen Mode$/, 'button'));
    tree = screen();
    // Kitchen Mode is a display, not a brief: nothing more is asked of the route.
    expect(requested().map((r) => r.type)).toEqual(['morning']);
    expect(has(tree, 'Who\'s Where Now')).toBe(true);
    expect(has(tree, '12:00 PM')).toBe(true);
    expect(has(tree, 'Thursday, September 10')).toBe(true);
    // Ben is at the school run now; Ada's next thing is swim practice.
    expect(has(tree, 'School run')).toBe(true);
    expect(has(tree, 'Next: Swim practice at 3:00 PM')).toBe(true);
    // Coming up: what is still to start today, not what started or tomorrow's.
    expect(has(tree, 'Coming Up Today')).toBe(true);
    expect(has(tree, '📍 Leisure centre')).toBe(true);
    expect(has(tree, 'Tomorrow only')).toBe(false);
    // Don't forget: today's reminder, not the one later this month.
    expect(has(tree, 'Put the bins out')).toBe(true);
    expect(has(tree, 'Renew the passport')).toBe(false);
    // The brief's tab bar is gone behind the full-screen display.
    expect(nodes(tree).some((node) => node.type === 'button' && text(node).trim() === 'Evening')).toBe(false);
  });

  it('CONTROL-A5F6F56DA0C3 the Exit Kitchen Mode button returns to the Morning brief without asking for it again', async () => {
    answerEachKind();
    h.rows.calendar_events = KITCHEN_EVENTS;
    h.rows.reminders = KITCHEN_REMINDERS;
    let tree: ReactNode = await mounted();
    await click(byName(tree, /^Evening$/, 'button'));
    screen(); await settle();
    tree = screen();
    expect(has(tree, 'evening brief 1')).toBe(true);
    await click(byName(tree, /^Kitchen Mode$/, 'button'));
    tree = screen();
    const exit = byName(tree, /^Exit Kitchen Mode$/, 'button');
    expect(nodes(tree).filter((node) => node.type === 'button')).toEqual([exit]);
    await click(exit);
    tree = screen();
    await settle();
    tree = screen();
    expect(has(tree, 'Exit Kitchen Mode')).toBe(false);
    expect(has(tree, 'morning brief 1')).toBe(true);
    expect(tabs(tree)).toHaveLength(4);
    expect(requested().map((r) => r.type)).toEqual(['morning', 'evening']);
  });

  it('CONTROL-31BEC792E150 when Kitchen Mode\'s reads fail it says so, and Try again re-reads the calendar and reminders and opens the display', async () => {
    answerEachKind();
    h.rows.calendar_events = [];
    h.rows.reminders = [];
    h.readErrors.calendar_events = 'calendar unavailable';
    let tree: ReactNode = await mounted();
    await click(byName(tree, /^Kitchen Mode$/, 'button'));
    tree = screen();
    const alert = nodes(tree).find((node) => node.props.role === 'alert') as Node;
    expect(text(alert)).toContain('Could not load Kitchen Mode context. Refresh and try again.');
    expect(has(tree, 'Who\'s Where Now')).toBe(false);

    // A retry that fails again keeps the error.
    reads.next = { calendar_events: { error: 'still down' }, reminders: { rows: [] } };
    await click(byName(tree, /^Try again$/, 'button'));
    expect(h.refreshes).toEqual(['calendar_events', 'reminders']);
    tree = screen();
    expect(has(tree, 'Could not load Kitchen Mode context.')).toBe(true);

    // A retry that reads: the display opens with what it read.
    reads.next = { calendar_events: { rows: KITCHEN_EVENTS }, reminders: { rows: KITCHEN_REMINDERS } };
    await click(byName(tree, /^Try again$/, 'button'));
    expect(h.refreshes).toEqual(['calendar_events', 'reminders', 'calendar_events', 'reminders']);
    tree = screen();
    expect(has(tree, 'Could not load Kitchen Mode context.')).toBe(false);
    expect(has(tree, 'Next: Swim practice at 3:00 PM')).toBe(true);
    expect(has(tree, 'Put the bins out')).toBe(true);
  });

  it('CONTROL-C364790F68C2 CONTROL-66D767C983D2 in a site admin\'s preview nothing generates on its own and the Generate button is live, not stuck on Generating…', async () => {
    fetchMock.mockResolvedValueOnce(refused(403, { error: 'This family\'s plan does not include the daily briefing.' }));
    let tree: ReactNode = await mounted({ preview: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(nodes(tree).find((node) => node.props.role === 'status')?.props.children).toContain('previewing this as a site admin');
    expect(has(tree, 'Generating…')).toBe(false);
    expect(has(tree, 'Analyzing your family data with AI')).toBe(false);
    const generate = byName(tree, /^Generate Morning Briefing$/, 'button');
    expect(generate.props.type).toBe('button');
    expect(generate.props.disabled).toBe(false);

    // Pressed on purpose, it asks; the route's refusal is what the admin reads.
    await click(generate);
    tree = screen({ preview: true });
    expect(requested()).toEqual([{ url: '/api/ai/briefing', method: 'POST', type: 'morning' }]);
    expect(has(tree, 'This family\'s plan does not include the daily briefing.')).toBe(true);
    expect(byName(tree, /^Generate Morning Briefing$/, 'button').props.disabled).toBe(false);

    // Another tab in the preview does not generate on its own either.
    await click(byName(tree, /^Evening$/, 'button'));
    tree = screen({ preview: true });
    expect(byName(tree, /^Generate Evening Recap$/, 'button').props.disabled).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-31BEC792E150 when Kitchen Mode cannot load, Exit Kitchen Mode still leads back to the brief', async () => {
    answerEachKind();
    h.rows.calendar_events = [];
    h.rows.reminders = [];
    h.readErrors.reminders = 'reminders unavailable';
    let tree: ReactNode = await mounted();
    await click(byName(tree, /^Kitchen Mode$/, 'button'));
    tree = screen();
    expect(has(tree, 'Could not load Kitchen Mode context. Refresh and try again.')).toBe(true);
    const exit = byName(tree, /^Exit Kitchen Mode$/, 'button');
    expect(exit.props.type).toBe('button');
    await click(exit);
    tree = screen();
    expect(has(tree, 'Could not load Kitchen Mode context.')).toBe(false);
    expect(has(tree, 'morning brief 1')).toBe(true);
    expect(tabs(tree)).toHaveLength(4);
    expect(requested().map((r) => r.type)).toEqual(['morning']);
  });
});
