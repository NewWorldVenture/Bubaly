// components/modules/handle-it-button.tsx — HandleItButton, §51's
// "[Let Bubaly handle it]". One button that files one sentence with Bubaly
// through the same POST /api/ai/requests path Ask Bubaly uses, then shows what
// came back: a plan opens its run page, a clarifying question opens the run
// page it is answered on, a reply is said in a toast (and opens the page it
// names, when it names one), a refusal is said as an error. It is mounted on
// /dashboard/readiness (each horizon
// card), /dashboard/family-operating-index (each suggestion Bubaly can take)
// and /dashboard/family-cfo ("Explain this month").
//
// The REAL HandleItButton and the REAL submitAIRequest, rendered with
// tests/helpers/module-harness.tsx. Only the module boundaries are replaced:
// the router, the toast, the translations and the network (`fetch`).
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES, getRawMessages } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ pushed: [] as string[] }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: (href: string) => { nav.pushed.push(href); }, refresh: () => {} }) }));

const { HandleItButton } = await import('@/components/modules/handle-it-button');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const DINNER = 'Plan dinners for the week ahead and add whatever is missing to the grocery list.';
const SCHOOL = 'Check the school forms that are due this week and remind whoever has to sign them.';
const DINNER_LABEL = 'Sort out dinner';
const SCHOOL_LABEL = 'Chase the school forms';

type Reply = { status: number; body: unknown; headers?: Record<string, string> };
const requests: { url: string; init: RequestInit }[] = [];
let reply: Reply | (() => Promise<Reply>);

function respond(r: Reply): Response {
  const raw = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
  return new Response(raw, { status: r.status, headers: { 'content-type': 'application/json', ...(r.headers ?? {}) } });
}

const plan = (runId: string): Reply => ({
  status: 202,
  body: { requestId: `req-${runId}`, runId, planId: `plan-${runId}`, outcome: 'plan', summary: 'Three dinners planned.', redirect: `/dashboard/concierge/runs/${runId}` },
});

/** One button, as a page mounts it. */
function one(props: { request: string; label?: string; className?: string } = { request: DINNER, label: DINNER_LABEL }) {
  return render(h.hooks, createElement(HandleItButton, props));
}

/** Two buttons on one page, each with its own sentence. */
function two() {
  return render(h.hooks, createElement('div', null,
    createElement(HandleItButton, { key: 'dinner', request: DINNER, label: DINNER_LABEL }),
    createElement(HandleItButton, { key: 'school', request: SCHOOL, label: SCHOOL_LABEL })));
}

function onlyButton(tree: ReturnType<typeof one>): Node {
  const buttons = nodes(tree).filter((n) => n.type === 'button');
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

const spinning = (button: Node) => nodes(button).some((n) => String(n.props.className ?? '').includes('animate-spin'));
const sentBody = (index: number) => JSON.parse(String(requests[index].init.body)) as Record<string, unknown>;

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  nav.pushed = [];
  requests.length = 0;
  reply = plan('run-1');
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return respond(typeof reply === 'function' ? await reply() : reply);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the Let Bubaly handle it button', () => {
  it('CONTROL-9B1A8176AF88 is one enabled button, named by the label its page gives it, that is not a form submit', () => {
    const tree = one({ request: DINNER, label: DINNER_LABEL, className: 'mt-0 w-auto' });
    const button = onlyButton(tree);
    expect(byName(tree, DINNER_LABEL, 'button')).toBe(button);
    expect(text(button)).toBe(DINNER_LABEL);
    // Inside a form it must not submit the form: it files its own request.
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    expect(spinning(button)).toBe(false);
    // The page's own sizing wins over the full-width default (the CFO header).
    expect(String(button.props.className)).toContain('w-auto');
    expect(String(button.props.className)).toContain('mt-0');
    // Nothing is filed by rendering it.
    expect(requests).toHaveLength(0);
  });

  it('CONTROL-9B1A8176AF88 a page that gives no label gets the button named Let Bubaly handle it', () => {
    // /dashboard/family-operating-index mounts it with a request and no label.
    const tree = one({ request: SCHOOL });
    const button = onlyButton(tree);
    expect(byName(tree, 'Let Bubaly handle it', 'button')).toBe(button);
    expect(allByName(tree, DINNER_LABEL, 'button')).toHaveLength(0);
  });

  it('CONTROL-9B1A8176AF88 a press files exactly the button\u2019s sentence once, shows it is asking and cannot be pressed twice, then opens the plan\u2019s run page', async () => {
    let release: (r: Reply) => void = () => {};
    reply = () => new Promise<Reply>((resolve) => { release = resolve; });
    let tree = one();
    const button = byName(tree, DINNER_LABEL, 'button');

    const pressed = (button.props.onClick as () => Promise<void>)();
    await settle();

    // One POST to the Ask Bubaly intake, carrying this button's sentence and nothing else.
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('/api/ai/requests');
    expect(requests[0].init.method).toBe('POST');
    expect((requests[0].init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(sentBody(0)).toEqual({ text: DINNER });

    // While Bubaly is asked: disabled, a spinner, and the label gives way to a
    // pending line (its wording is not pinned: it is hard-coded English today,
    // recorded as a defect).
    tree = one();
    const pending = onlyButton(tree);
    expect(pending.props.disabled).toBe(true);
    expect(spinning(pending)).toBe(true);
    expect(text(pending)).not.toBe(DINNER_LABEL);
    expect(text(pending).trim().length).toBeGreaterThan(0);
    expect(h.toasts.success).toEqual([]);
    expect(nav.pushed).toEqual([]);

    // A second press while the first is out files nothing more.
    void (pending.props.onClick as () => Promise<void>)();
    await settle();
    expect(requests).toHaveLength(1);

    release(plan('run-7'));
    await pressed;
    await settle();
    expect(h.toasts.success).toEqual([t('handleItButton.bubalyIsOnIt')]);
    expect(h.toasts.success).toEqual(['Bubaly is on it.']);
    expect(h.toasts.error).toEqual([]);
    expect(nav.pushed).toEqual(['/dashboard/concierge/runs/run-7']);

    // And the button is itself again.
    tree = one();
    const after = onlyButton(tree);
    expect(after.props.disabled).toBe(false);
    expect(spinning(after)).toBe(false);
    expect(text(after)).toBe(DINNER_LABEL);
  });

  it('CONTROL-9B1A8176AF88 the run page it opens is the one the server named for this request', async () => {
    reply = plan('run-42');
    await click(byName(one({ request: SCHOOL, label: SCHOOL_LABEL }), SCHOOL_LABEL, 'button'));
    expect(sentBody(0)).toEqual({ text: SCHOOL });
    expect(nav.pushed).toEqual(['/dashboard/concierge/runs/run-42']);
    expect(h.toasts.success).toEqual(['Bubaly is on it.']);
  });

  it('CONTROL-9B1A8176AF88 an answer is said in a toast and the page stays where it is', async () => {
    reply = { status: 202, body: { requestId: 'r2', runId: null, planId: null, outcome: 'answer', summary: 'Dinner is planned for every night this week.', redirect: null } };
    let tree = one();
    await click(byName(tree, DINNER_LABEL, 'button'));
    expect(requests).toHaveLength(1);
    expect(h.toasts.success).toEqual(['Dinner is planned for every night this week.']);
    expect(h.toasts.error).toEqual([]);
    expect(nav.pushed).toEqual([]);
    tree = one();
    expect(byName(tree, DINNER_LABEL, 'button').props.disabled).toBe(false);
  });

  it('CONTROL-9B1A8176AF88 a recommendation is said the same way, without navigating', async () => {
    reply = { status: 202, body: { requestId: 'r3', runId: null, planId: null, outcome: 'recommendation', summary: 'Batch-cook on Sunday; it covers three nights.', redirect: null } };
    await click(byName(one(), DINNER_LABEL, 'button'));
    expect(h.toasts.success).toEqual(['Batch-cook on Sunday; it covers three nights.']);
    expect(nav.pushed).toEqual([]);
  });

  it('CONTROL-9B1A8176AF88 a reply with no words still says Bubaly looked, rather than leaving a silent button', async () => {
    reply = { status: 202, body: { requestId: 'r4', runId: null, planId: null, outcome: 'answer', summary: '', redirect: null } };
    await click(byName(one(), DINNER_LABEL, 'button'));
    expect(h.toasts.success).toEqual(['Bubaly had a look.']);
    expect(h.toasts.error).toEqual([]);
    expect(nav.pushed).toEqual([]);
  });

  it('CONTROL-9B1A8176AF88 a clarifying question opens the run page where it is answered, and says Bubaly has a question rather than that it is on it', async () => {
    // What lib/ai/runs/intake.ts answers when the planner needs one more
    // detail: a run parked on the question, and the page that run is on.
    reply = { status: 202, body: { requestId: 'r5', runId: 'run-q', planId: null, outcome: 'clarification', summary: 'Which nights should I plan dinner for?', question: 'Which nights should I plan dinner for?', redirect: '/dashboard/concierge/runs/run-q' } };
    let tree = one();
    await click(byName(tree, DINNER_LABEL, 'button'));
    expect(requests).toHaveLength(1);
    expect(sentBody(0)).toEqual({ text: DINNER });
    // The question is answered on its run page, so that is where the person
    // is taken; a toast alone is gone in seconds and leaves the run parked.
    expect(nav.pushed).toEqual(['/dashboard/concierge/runs/run-q']);
    expect(h.toasts.success).toEqual([t('handleItButton.bubalyHasAQuestionForYou')]);
    expect(h.toasts.success).toEqual(['Bubaly has a question for you.']);
    // Nothing runs until the question is answered, so it does not claim work is under way.
    expect(h.toasts.success).not.toContain('Bubaly is on it.');
    expect(h.toasts.error).toEqual([]);
    tree = one();
    const after = onlyButton(tree);
    expect(after.props.disabled).toBe(false);
    expect(text(after)).toBe(DINNER_LABEL);
  });

  it('CONTROL-9B1A8176AF88 the question line is translated in every language Bubaly ships', () => {
    const english = SOURCE_MESSAGES['handleItButton.bubalyHasAQuestionForYou'];
    expect(english).toBe('Bubaly has a question for you.');
    const translated = (['de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'] as const)
      .map((locale) => getRawMessages(locale)['handleItButton.bubalyHasAQuestionForYou']);
    expect(translated).toHaveLength(6);
    expect(translated.every((line) => typeof line === 'string' && line.includes('Bubaly') && line !== english)).toBe(true);
    expect(new Set(translated).size).toBe(6);
  });

  it('CONTROL-9B1A8176AF88 an answer that names a page says the answer and opens that page', async () => {
    // Purchase advice answers with the approval it filed (lib/ai/planner/purchase-advice.ts).
    reply = { status: 202, body: { requestId: 'r6', runId: null, planId: null, outcome: 'answer', summary: 'I asked a parent to approve the new blender.', redirect: '/dashboard/assistant/purchases/approval-3' } };
    await click(byName(one(), DINNER_LABEL, 'button'));
    expect(h.toasts.success).toEqual(['I asked a parent to approve the new blender.']);
    expect(h.toasts.error).toEqual([]);
    expect(nav.pushed).toEqual(['/dashboard/assistant/purchases/approval-3']);
  });

  it('CONTROL-9B1A8176AF88 a rate-limited request shows the route\u2019s error with how long to wait, and frees the button', async () => {
    reply = { status: 429, body: { error: 'Too many requests. Please try again shortly.', code: 'rate_limited' }, headers: { 'retry-after': '45' } };
    let tree = one();
    await click(byName(tree, DINNER_LABEL, 'button'));
    expect(h.toasts.error).toEqual([t('concierge.errorTryAgainIn', { error: 'Too many requests. Please try again shortly.', s: 45 })]);
    expect(h.toasts.error).toEqual(['Too many requests. Please try again shortly. Try again in 45s.']);
    expect(h.toasts.success).toEqual([]);
    expect(nav.pushed).toEqual([]);
    tree = one();
    const after = onlyButton(tree);
    expect(after.props.disabled).toBe(false);
    expect(text(after)).toBe(DINNER_LABEL);

    // Freed means usable: the next press files the sentence again.
    reply = plan('run-9');
    await click(after);
    expect(requests).toHaveLength(2);
    expect(sentBody(1)).toEqual({ text: DINNER });
    expect(nav.pushed).toEqual(['/dashboard/concierge/runs/run-9']);
  });

  it('CONTROL-9B1A8176AF88 a refused request shows the route\u2019s own words as an error and goes nowhere', async () => {
    reply = { status: 403, body: { error: 'Ask Bubaly is turned off for this family.', code: 'feature_disabled' } };
    let tree = one();
    await click(byName(tree, DINNER_LABEL, 'button'));
    expect(h.toasts.error).toEqual(['Ask Bubaly is turned off for this family.']);
    expect(h.toasts.success).toEqual([]);
    expect(nav.pushed).toEqual([]);
    tree = one();
    expect(onlyButton(tree).props.disabled).toBe(false);

    // A 429 that names no wait is shown as it came, with no invented number.
    h.toasts.error = [];
    reply = { status: 429, body: { error: 'Slow down a little.' } };
    await click(onlyButton(tree));
    expect(h.toasts.error).toEqual(['Slow down a little.']);
  });

  it('CONTROL-9B1A8176AF88 a server failure with no readable error still tells the person the request was not taken', async () => {
    reply = { status: 500, body: '<html>Bad gateway</html>' };
    let tree = one();
    await click(byName(tree, DINNER_LABEL, 'button'));
    expect(h.toasts.error).toEqual(['Bubaly could not take that request right now.']);
    expect(h.toasts.success).toEqual([]);
    expect(nav.pushed).toEqual([]);
    tree = one();
    expect(onlyButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-9B1A8176AF88 a request that never reaches the server says so and frees the button', async () => {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      throw new TypeError('Failed to fetch');
    });
    let tree = one();
    await click(byName(tree, DINNER_LABEL, 'button'));
    expect(requests).toHaveLength(1);
    expect(h.toasts.error).toEqual(['You appear to be offline. Try again when you are connected.']);
    expect(h.toasts.success).toEqual([]);
    expect(nav.pushed).toEqual([]);
    tree = one();
    const after = onlyButton(tree);
    expect(after.props.disabled).toBe(false);
    expect(spinning(after)).toBe(false);
    expect(text(after)).toBe(DINNER_LABEL);
  });

  it('CONTROL-9B1A8176AF88 two buttons on one page each file their own sentence, and one asking does not lock the other', async () => {
    let release: (r: Reply) => void = () => {};
    reply = () => new Promise<Reply>((resolve) => { release = resolve; });
    let tree = two();
    expect(nodes(tree).filter((n) => n.type === 'button')).toHaveLength(2);

    const pressed = (byName(tree, SCHOOL_LABEL, 'button').props.onClick as () => Promise<void>)();
    await settle();
    expect(requests).toHaveLength(1);
    expect(sentBody(0)).toEqual({ text: SCHOOL });

    tree = two();
    const [dinner, school] = nodes(tree).filter((n) => n.type === 'button');
    expect(text(dinner)).toBe(DINNER_LABEL);
    expect(dinner.props.disabled).toBe(false);
    expect(school.props.disabled).toBe(true);
    expect(spinning(school)).toBe(true);

    release(plan('run-school'));
    await pressed;
    await settle();
    expect(nav.pushed).toEqual(['/dashboard/concierge/runs/run-school']);

    reply = plan('run-dinner');
    await click(dinner);
    expect(requests).toHaveLength(2);
    expect(sentBody(1)).toEqual({ text: DINNER });
    expect(nav.pushed).toEqual(['/dashboard/concierge/runs/run-school', '/dashboard/concierge/runs/run-dinner']);
  });
});
