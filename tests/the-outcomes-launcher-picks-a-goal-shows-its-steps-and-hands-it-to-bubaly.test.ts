// components/modules/outcomes-launcher.tsx — the /dashboard/outcomes picker.
// A family picks an outcome card, sees that outcome's badged steps as links,
// and can press "Have Bubaly do it" to file a real `POST /api/ai/requests`.
// What it shows afterwards is whatever the server said it did: a run to
// follow, a question to answer, or an inline reply — or a failure line.
//
// The real OutcomesLauncher, the real lib/outcomes/launcher plans and the real
// lib/ai/chat-request client, rendered with tests/helpers/module-harness.tsx.
// Only the network (`fetch`) is replaced.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { OUTCOMES, buildOutcomePlan, outcomeUrgencyCount, type OutcomeContext, type OutcomeId } from '@/lib/outcomes/launcher';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { OutcomesLauncher } = await import('@/components/modules/outcomes-launcher');

// A family with three events today, two overdue tasks and five things on the
// shopping list: Run Today and Feed the Family both carry live badges.
const CONTEXT: OutcomeContext = { eventsToday: 3, overdueTasks: 2, birthdaysSoon: 0, openGrocery: 5 };
const plans = OUTCOMES.map((outcome) => ({
  outcome,
  steps: buildOutcomePlan(outcome.id, CONTEXT),
  urgency: outcomeUrgencyCount(outcome.id, CONTEXT),
}));

type Call = { url: string; init: RequestInit };
let calls: Call[];
let replies: ((value: Response) => void)[];
const logged = vi.spyOn(console, 'error');

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** Answer the oldest request still waiting. */
async function answer(status: number, body: unknown) {
  const reply = replies.shift();
  if (!reply) throw new Error('no request is waiting');
  reply(json(status, body));
  await settle();
  await settle();
}

let element = createElement(OutcomesLauncher, { plans, initialOutcomeId: null as OutcomeId | null });
const screen = () => render(h.hooks, element);

function mount(initialOutcomeId: OutcomeId | null = null) {
  element = createElement(OutcomesLauncher, { plans, initialOutcomeId });
  return screen();
}

const cards = (tree: ReturnType<typeof screen>) => nodes(tree).filter((node) => node.type === 'button' && 'aria-pressed' in node.props);
const card = (tree: ReturnType<typeof screen>, title: string) => {
  const found = cards(tree).filter((node) => text(node).startsWith(title));
  expect(found).toHaveLength(1);
  return found[0];
};
const launchButton = (tree: ReturnType<typeof screen>) => byName(tree, 'Have Bubaly do it', 'button');
const heading = (tree: ReturnType<typeof screen>) => text(nodes(tree).find((node) => node.type === 'h2'));
const links = (tree: ReturnType<typeof screen>) => nodes(tree).filter((node) => node.type === 'a');
const body = (call: Call) => JSON.parse(String(call.init.body)) as Record<string, unknown>;

/** Press "Have Bubaly do it" and leave the request in flight. */
async function press(): Promise<void> {
  const button: Node = launchButton(screen());
  expect(button.props.type).toBe('button');
  expect(button.props.disabled).toBe(false);
  void click(button);
  await settle();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  calls = [];
  replies = [];
  logged.mockReset().mockImplementation(() => {});
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Promise<Response>((resolve) => { replies.push(resolve); });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  logged.mockReset();
});

describe('the outcomes launcher', () => {
  it('CONTROL-E46F924F030B an outcome card selects that outcome: it becomes the pressed card and its plan replaces the last one', () => {
    let tree = mount();
    expect(cards(tree)).toHaveLength(8);
    // Run Today is first and selected by default.
    expect(card(tree, 'Run Today').props['aria-pressed']).toBe(true);
    expect(card(tree, 'Feed the Family').props['aria-pressed']).toBe(false);
    expect(heading(tree)).toBe('Run Today');
    expect(has(tree, "Today's schedule")).toBe(true);
    // The card's name carries its title and its tagline, and the live badge.
    expect(text(card(tree, 'Feed the Family'))).toContain('Plan meals, shop, and cook with less thinking.');
    expect(text(card(tree, 'Feed the Family'))).toContain('1');
    expect(text(card(tree, 'Plan a Trip'))).not.toMatch(/\d/);

    void click(card(tree, 'Feed the Family'));
    tree = screen();
    expect(card(tree, 'Feed the Family').props['aria-pressed']).toBe(true);
    expect(card(tree, 'Run Today').props['aria-pressed']).toBe(false);
    expect(cards(tree).filter((node) => node.props['aria-pressed'] === true)).toHaveLength(1);
    expect(heading(tree)).toBe('Feed the Family');
    expect(links(tree)[0].props.href).toBe('/dashboard/meals');
    expect(has(tree, "Today's schedule")).toBe(false);

    // And back: the other direction lands on a different plan.
    void click(card(tree, 'Plan a Trip'));
    tree = screen();
    expect(heading(tree)).toBe('Plan a Trip');
    expect(has(tree, 'Vacation planner')).toBe(true);
    expect(links(tree)[0].props.href).toBe('/dashboard/trips');
    expect(links(tree).map((link) => link.props.href)).not.toContain('/dashboard/meals');
  });

  it('an initial outcome from the URL opens on that card, and an unknown one falls back to the first', () => {
    let tree = mount('celebrate');
    expect(card(tree, 'Celebrate Together').props['aria-pressed']).toBe(true);
    expect(heading(tree)).toBe('Celebrate Together');
    resetHookSlots(h.hooks);
    tree = mount('not_an_outcome' as OutcomeId);
    expect(heading(tree)).toBe('Run Today');
  });

  it('CONTROL-05923044C676 each step of the selected plan is a link to its module, named by its label, badge and detail', async () => {
    let tree = mount();
    let steps = links(tree);
    expect(steps.map((link) => link.props.href)).toEqual(['/dashboard/calendar', '/dashboard/next-best-actions', '/dashboard/moments', '/dashboard/todos']);
    const schedule = byName(tree, /^Today's schedule3 eventsSee everything happening today\.$/, 'a');
    expect(schedule.props.href).toBe('/dashboard/calendar');
    expect(text(byName(tree, /^What needs you/, 'a'))).toContain('2 overdue');

    await click(card(tree, 'Feed the Family'));
    tree = screen();
    steps = links(tree);
    expect(steps.map((link) => link.props.href)).toEqual(['/dashboard/meals', '/dashboard/grocery', '/dashboard/pantry', '/dashboard/recipes']);
    expect(byName(tree, /^Shopping list5 items/, 'a').props.href).toBe('/dashboard/grocery');
  });

  it('CONTROL-421B30E9C497 Have Bubaly do it files the selected outcome as a request, is disabled while it files, and then says the request is in flight', async () => {
    mount();
    await click(card(screen(), 'Feed the Family'));
    await press();
    let tree = screen();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/ai/requests');
    expect(calls[0].init.method).toBe('POST');
    const sent = body(calls[0]);
    expect(sent.text).toBe("Plan our week's meals and put what we need on the shopping list.");
    expect(sent.context).toEqual({ module: 'outcomes:feed_family' });
    expect(String(sent.clientRequestId)).toMatch(/^outcome-feed_family-\d+$/);
    expect((calls[0].init.headers as Record<string, string>)['idempotency-key']).toBe(sent.clientRequestId);

    // Pending: the button is disabled and loading, so a second press files nothing.
    expect(launchButton(tree).props.disabled).toBe(true);
    expect(launchButton(tree).props['data-loading']).toBe(true);

    await answer(202, { requestId: 'req-1', runId: 'run-7', planId: 'plan-1', outcome: 'plan', summary: 'Planning meals', redirect: null });
    tree = screen();
    expect(launchButton(tree).props.disabled).toBe(false);
    expect(has(tree, 'Bubaly is working on it.')).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('CONTROL-36D3914DED29 Follow the run links to the run the server started for that outcome', async () => {
    mount();
    await press();
    await answer(202, { requestId: 'req-1', runId: 'run 7', planId: 'plan-1', outcome: 'plan', summary: '', redirect: null });
    const tree = screen();
    const follow = byName(tree, 'Follow the run', 'a');
    expect(follow.props.href).toBe('/dashboard/concierge/runs/run%207');
    expect(has(tree, 'Bubaly is working on it.')).toBe(true);
    expect(has(tree, 'Answer the question')).toBe(false);

    // The server's own redirect wins over the derived run page.
    resetHookSlots(h.hooks);
    mount('plan_trip');
    await press();
    await answer(202, { requestId: 'req-2', runId: 'run-8', planId: null, outcome: 'plan', summary: '', redirect: '/dashboard/concierge/runs/run-8?from=outcomes' });
    expect(byName(screen(), 'Follow the run', 'a').props.href).toBe('/dashboard/concierge/runs/run-8?from=outcomes');
  });

  it('CONTROL-1983DDFA4711 Answer the question links to the run that is parked on the clarifying question it shows', async () => {
    mount('celebrate');
    await press();
    await answer(202, { requestId: 'req-3', runId: 'run-9', planId: null, outcome: 'clarification', summary: 'Which holiday are we planning?', redirect: null });
    let tree = screen();
    expect(has(tree, 'Which holiday are we planning?')).toBe(true);
    expect(byName(tree, 'Answer the question', 'a').props.href).toBe('/dashboard/concierge/runs/run-9');
    expect(has(tree, 'Bubaly is working on it.')).toBe(false);

    // No question text: the generic line, still with the link.
    resetHookSlots(h.hooks);
    mount('celebrate');
    await press();
    await answer(202, { requestId: 'req-4', runId: 'run-10', planId: null, outcome: 'clarification', summary: '', redirect: null });
    tree = screen();
    expect(has(tree, 'Bubaly needs one more detail before it starts.')).toBe(true);
    expect(byName(tree, 'Answer the question', 'a').props.href).toBe('/dashboard/concierge/runs/run-10');
  });

  it('an inline answer shows the reply with nothing to follow, and never claims work is under way', async () => {
    mount('manage_money');
    await press();
    await answer(202, { requestId: 'req-5', runId: null, planId: null, outcome: 'answer', summary: 'You spent most on groceries.', redirect: null });
    const tree = screen();
    expect(has(tree, 'You spent most on groceries.')).toBe(true);
    expect(has(tree, 'Bubaly is working on it.')).toBe(false);
    expect(links(tree).map((link) => link.props.href)).not.toContain(expect.stringContaining('/concierge/runs/'));
  });

  it('a refused request shows the failure line and lets the family try again', async () => {
    mount();
    await press();
    await answer(429, { error: 'Too many requests', code: 'rate_limited' });
    let tree = screen();
    expect(has(tree, 'Bubaly could not start that. Try again.')).toBe(true);
    expect(has(tree, 'Bubaly is working on it.')).toBe(false);
    expect(logged).toHaveBeenCalledWith('[outcomes] launch request failed', 429, 'rate_limited', 'Too many requests');
    expect(launchButton(tree).props.disabled).toBe(false);

    await press();
    tree = screen();
    expect(calls).toHaveLength(2);
    expect(has(tree, 'Bubaly could not start that. Try again.')).toBe(false);
    await answer(202, { requestId: 'req-6', runId: 'run-11', planId: null, outcome: 'plan', summary: '', redirect: null });
    expect(has(screen(), 'Bubaly is working on it.')).toBe(true);
  });

  it('a launch result belongs to its outcome: another card does not show it, and going back does', async () => {
    mount();
    await press();
    await answer(202, { requestId: 'req-7', runId: 'run-12', planId: null, outcome: 'plan', summary: '', redirect: null });
    expect(has(screen(), 'Bubaly is working on it.')).toBe(true);
    await click(card(screen(), 'Plan a Trip'));
    expect(has(screen(), 'Bubaly is working on it.')).toBe(false);
    expect(launchButton(screen()).props.disabled).toBe(false);
    await click(card(screen(), 'Run Today'));
    expect(byName(screen(), 'Follow the run', 'a').props.href).toBe('/dashboard/concierge/runs/run-12');
  });
  it('a launch still filing for one outcome keeps its pending button when another outcome\'s launch answers first', async () => {
    mount();
    await press(); // Run Today, in flight
    await click(card(screen(), 'Feed the Family'));
    await press(); // Feed the Family, in flight
    expect(calls).toHaveLength(2);
    expect(launchButton(screen()).props.disabled).toBe(true);

    // Run Today answers first. Feed the Family is still filing, so its button
    // must stay disabled: an enabled button here files a duplicate request.
    await answer(202, { requestId: 'req-a', runId: 'run-a', planId: null, outcome: 'plan', summary: '', redirect: null });
    let tree = screen();
    expect(launchButton(tree).props.disabled).toBe(true);
    expect(launchButton(tree).props['data-loading']).toBe(true);

    await answer(202, { requestId: 'req-b', runId: 'run-b', planId: null, outcome: 'clarification', summary: 'For how many people?', redirect: null });
    tree = screen();
    expect(launchButton(tree).props.disabled).toBe(false);
    expect(has(tree, 'For how many people?')).toBe(true);
    expect(byName(tree, 'Answer the question', 'a').props.href).toBe('/dashboard/concierge/runs/run-b');

    // Run Today's own result was not lost to the later launch.
    await click(card(tree, 'Run Today'));
    expect(byName(screen(), 'Follow the run', 'a').props.href).toBe('/dashboard/concierge/runs/run-a');
  });
});
