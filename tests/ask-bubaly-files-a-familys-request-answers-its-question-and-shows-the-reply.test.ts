// components/concierge/ask-bubaly.tsx — the shared "How can I help your family?"
// entry mounted on Home, the dashboard, the calendar and grocery pages and the
// wall display. A typed, spoken or suggested request is filed with
// POST /api/ai/requests; a page name navigates instead; a clarifying question
// is answered inline and continues the same run; an answer or a suggestion is
// shown inline.
//
// The REAL component is rendered with tests/helpers/module-harness.tsx, along
// with the real MicButton, mic flow, request-attempt and chat-request helpers.
// Only the boundaries are faked: the network (`fetch`), the router, the toast,
// and the browser's audio capture (`useVoice` / `useSpeechRecognition`).
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, change, click, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { ReactNode } from 'react';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ pathname: '/home', push: [] as string[] }));
const mic = vi.hoisted(() => ({
  /** What the next recording transcribes to; null with a failure is a capture error. */
  transcript: null as string | null,
  failure: null as { reason: 'permission' | 'capture' | 'transcribe'; status?: number } | null,
  onError: null as ((msg: string, info?: unknown) => void) | null,
  recordings: 0,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => {
  const router = { push: (href: string) => { nav.push.push(href); }, replace: () => {}, refresh: () => {} };
  return { useRouter: () => router, usePathname: () => nav.pathname };
});
// The microphone hardware and the transcribe call: a recording that yields a
// fixed transcript, or fails the way the real hook reports a failure.
vi.mock('@/lib/hooks/use-voice', () => ({
  useVoice: (opts: { onError?: (msg: string, info?: unknown) => void } = {}) => {
    mic.onError = opts.onError ?? null;
    return {
      supported: true,
      startRecording: async () => {
        mic.recordings += 1;
        if (mic.failure) { mic.onError?.('failed', mic.failure); return null; }
        return mic.transcript;
      },
      stopRecording: () => {},
      cancelRecording: () => {},
    };
  },
}));
vi.mock('@/lib/hooks/use-speech-recognition', () => ({
  useSpeechRecognition: () => ({ supported: false, listening: false, error: null, transcript: '', start: () => {}, stop: () => {}, reset: () => {} }),
}));

const { AskBubaly } = await import('@/components/concierge/ask-bubaly');

type Call = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
let calls: Call[] = [];
let replies: (() => Promise<Response>)[] = [];

const json = (body: unknown, status = 202, headers: Record<string, string> = {}) =>
  async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const outcomes: unknown[] = [];
let element = createElement(AskBubaly, { variant: 'hero' as const, onOutcome: (o: unknown) => { outcomes.push(o); } });
const mount = (props: Parameters<typeof AskBubaly>[0]) => {
  element = createElement(AskBubaly, { onOutcome: (o: unknown) => { outcomes.push(o); }, ...props });
  return view();
};
const view = () => render(h.hooks, element);

const searchForm = (tree: ReactNode) => {
  const found = nodes(tree).filter((n) => n.type === 'form' && n.props.role === 'search');
  expect(found).toHaveLength(1);
  return found[0];
};
const questionForm = (tree: ReactNode) => byName(tree, 'Bubaly has a question', 'form');
const requestInput = (tree: ReactNode) => byName(tree, 'How can I help your family?', 'input');
const askButton = (tree: ReactNode) => byName(tree, 'Ask Bubaly', 'button');
const alertText = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'alert').map((n) => text(n)).join(' | ');
const within = (outer: Node, inner: Node) => nodes(outer).includes(inner);

/** Type into a field, the way a person does, and re-render. */
function type(field: Node, value: string): ReactNode {
  change(field, value);
  return view();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  nav.pathname = '/home';
  nav.push = [];
  mic.transcript = null;
  mic.failure = null;
  mic.recordings = 0;
  calls = [];
  replies = [];
  outcomes.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const next = replies.shift();
    if (!next) throw new Error(`unexpected request to ${url}`);
    return next();
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('Ask Bubaly', () => {
  it('CONTROL-67F4C2313837 the search form files the typed request and takes the person to the run Bubaly started', async () => {
    let tree = mount({ variant: 'hero' });
    expect(has(tree, 'How can I help your family?')).toBe(true);
    const formNode = searchForm(tree);
    expect(within(formNode, requestInput(tree))).toBe(true);
    expect(within(formNode, askButton(tree))).toBe(true);

    tree = type(requestInput(tree), 'Book a plumber for Thursday morning');
    replies.push(json({ requestId: 'req-1', runId: 'run-1', planId: 'plan-1', outcome: 'plan', summary: 'Booking a plumber', redirect: '/dashboard/concierge/runs/run-1' }));
    await submit(searchForm(tree));
    tree = view();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/ai/requests');
    expect(calls[0].body.text).toBe('Book a plumber for Thursday morning');
    expect(calls[0].body).not.toHaveProperty('context');
    expect(calls[0].body).not.toHaveProperty('conversationId');
    // One logical send carries one idempotency key, in the header and the body.
    expect(typeof calls[0].body.clientRequestId).toBe('string');
    expect(calls[0].headers['idempotency-key']).toBe(calls[0].body.clientRequestId);

    expect(nav.push).toEqual(['/dashboard/concierge/runs/run-1']);
    expect(h.toasts.success).toEqual(['Bubaly is on it.']);
    expect(outcomes).toHaveLength(1);
    expect(requestInput(tree).props.value).toBe('');
    expect(alertText(tree)).toBe('');
  });

  it('CONTROL-67F4C2313837 the search form sends the page the person is on and the records they are looking at as context', async () => {
    nav.pathname = '/dashboard/meals/plan';
    const entity = '123e4567-e89b-12d3-a456-426614174000';
    let tree = mount({ variant: 'compact', conversationId: '9b2f2c1e-1a2b-4c3d-8e9f-001122334455', entityIds: [entity] });
    tree = type(requestInput(tree), 'Swap Tuesday dinner for tacos');
    replies.push(json({ requestId: 'req-2', runId: 'run-2', planId: null, outcome: 'plan', summary: 'Swapping', redirect: null }));
    await submit(searchForm(tree));
    tree = view();

    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({
      text: 'Swap Tuesday dinner for tacos',
      conversationId: '9b2f2c1e-1a2b-4c3d-8e9f-001122334455',
      context: { module: 'meals', entityIds: [entity] },
    });
    // A plan with nowhere to go stays put and says so.
    expect(nav.push).toEqual([]);
    expect(h.toasts.success).toEqual(['Bubaly is on it.']);
  });

  it('CONTROL-67F4C2313837 the search form opens a page by its name instead of filing a request', async () => {
    let tree = mount({ variant: 'hero' });
    tree = type(requestInput(tree), 'Calendar');
    await submit(searchForm(tree));
    tree = view();
    expect(nav.push).toEqual(['/dashboard/calendar']);
    expect(calls).toHaveLength(0);
    expect(requestInput(tree).props.value).toBe('');
  });

  it('CONTROL-3652943405A8 the request box is named, takes what the person types, and keeps it when the request fails', async () => {
    let tree = mount({ variant: 'hero' });
    const input = requestInput(tree);
    expect(input.props['aria-label']).toBe('How can I help your family?');
    expect(input.props.value).toBe('');
    expect(input.props.enterKeyHint).toBe('go');

    tree = type(input, 'Find a babysitter for Saturday night');
    expect(requestInput(tree).props.value).toBe('Find a babysitter for Saturday night');

    replies.push(json({ error: 'Bubaly is busy right now.' }, 429, { 'retry-after': '30' }));
    await submit(searchForm(tree));
    tree = view();
    expect(calls[0].body.text).toBe('Find a babysitter for Saturday night');
    expect(alertText(tree)).toBe('Bubaly is busy right now. Try again in 30s.');
    // Nothing was filed, so the words stay for a retry.
    expect(requestInput(tree).props.value).toBe('Find a babysitter for Saturday night');
    expect(nav.push).toEqual([]);

    // A retry of the same words reuses the same idempotency key.
    replies.push(async () => { throw new TypeError('Failed to fetch'); });
    await submit(searchForm(tree));
    tree = view();
    expect(calls).toHaveLength(2);
    expect(calls[1].body.clientRequestId).toBe(calls[0].body.clientRequestId);
    expect(alertText(tree)).toBe('You appear to be offline. Try again when you are connected.');
  });

  it('CONTROL-FD20210EA198 the Ask Bubaly button is the form submit, waits for words, and shows the request is under way', async () => {
    let tree = mount({ variant: 'hero' });
    const button = askButton(tree);
    expect(button.props.type).toBe('submit');
    expect(button.props['aria-label']).toBe('Ask Bubaly');
    expect(button.props.disabled).toBe(true);
    tree = type(requestInput(tree), '   ');
    expect(askButton(tree).props.disabled).toBe(true);

    tree = type(requestInput(tree), 'Plan a picnic for Sunday');
    expect(askButton(tree).props.disabled).toBe(false);
    expect(within(searchForm(tree), askButton(tree))).toBe(true);

    let release: () => void = () => {};
    replies.push(() => new Promise<Response>((resolve) => {
      release = () => resolve(new Response(JSON.stringify({ requestId: 'r', runId: 'run-3', planId: null, outcome: 'recommendation', summary: 'Try the park by the lake.', redirect: null }), { status: 202 }));
    }));
    const pending = submit(searchForm(tree));
    await settle();
    tree = view();
    // While Bubaly works: the section is busy, the box and button are locked.
    const section = nodes(tree).find((n) => n.type === 'section')!;
    expect(section.props['aria-busy']).toBe(true);
    expect(has(tree, 'Bubaly is looking at your family’s week…')).toBe(true);
    expect(askButton(tree).props.disabled).toBe(true);
    expect(requestInput(tree).props.disabled).toBe(true);

    release();
    await pending;
    tree = view();
    expect(nodes(tree).find((n) => n.type === 'section')!.props['aria-busy']).toBe(false);
    expect(has(tree, 'Bubaly is looking at your family’s week…')).toBe(false);
    expect(has(tree, 'Try the park by the lake.')).toBe(true);
    expect(has(tree, 'Bubaly left this as a suggestion for you to decide on — it is waiting under Needs your attention.')).toBe(true);
    // A suggestion has no "View" link.
    expect(allByName(tree, 'View', 'a')).toHaveLength(0);
  });

  it('CONTROL-58A1A6029A1A the microphone sends what the person said as the request', async () => {
    let tree = mount({ variant: 'compact' });
    const micButton = byName(tree, 'Speak your request', 'button');
    expect(within(searchForm(tree), micButton)).toBe(true);
    expect(micButton.props.disabled).toBe(false);

    mic.transcript = 'Order pizza for Friday night';
    replies.push(json({ requestId: 'r', runId: 'run-4', planId: null, outcome: 'plan', summary: 'Ordering', redirect: '/dashboard/concierge/runs/run-4' }));
    await click(micButton);
    await settle();
    tree = view();

    expect(mic.recordings).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.text).toBe('Order pizza for Friday night');
    expect(nav.push).toEqual(['/dashboard/concierge/runs/run-4']);
    expect(h.toasts.success).toEqual(['Bubaly is on it.']);
  });

  it('CONTROL-58A1A6029A1A the microphone shows why it could not listen and files nothing', async () => {
    let tree = mount({ variant: 'compact' });
    mic.failure = { reason: 'permission' };
    await click(byName(tree, 'Speak your request', 'button'));
    tree = view();
    expect(mic.recordings).toBe(1);
    expect(calls).toHaveLength(0);
    expect(alertText(tree)).toContain('Microphone access was denied. Enable it in your browser settings.');
  });

  it('CONTROL-A7603487D8C9 the question form sends the answer to the same run and shows what Bubaly answered', async () => {
    let tree = mount({ variant: 'hero' });
    tree = type(requestInput(tree), 'Book the dentist for the kids');
    replies.push(json({ requestId: 'r', runId: 'run-9', planId: null, outcome: 'clarification', summary: 'Which week?', question: 'Which week works for the dentist?', redirect: null }));
    await submit(searchForm(tree));
    tree = view();

    const question = questionForm(tree);
    expect(text(question)).toContain('Which week works for the dentist?');
    // The original request is not re-typed: the request box is cleared.
    expect(requestInput(tree).props.value).toBe('');

    tree = type(byName(tree, 'Your answer', 'input'), 'The week of the 14th');
    replies.push(json({ requestId: 'r', runId: 'run-9', planId: null, outcome: 'answer', summary: 'Booked for Tuesday the 15th at 4pm.', redirect: '/dashboard/calendar' }));
    await submit(questionForm(tree));
    tree = view();

    expect(calls).toHaveLength(2);
    expect(calls[1].url).toBe('/api/ai/runs/run-9/answer');
    expect(calls[1].body).toEqual({ answer: 'The week of the 14th' });
    expect(allByName(tree, 'Bubaly has a question', 'form')).toHaveLength(0);
    expect(has(tree, 'Booked for Tuesday the 15th at 4pm.')).toBe(true);
    expect(outcomes).toHaveLength(2);
  });

  it('CONTROL-A7603487D8C9 the question form says Bubaly lost track when the question has no run, and closes', async () => {
    let tree = mount({ variant: 'hero' });
    tree = type(requestInput(tree), 'Sort out the weekend');
    replies.push(json({ requestId: 'r', runId: null, planId: null, outcome: 'clarification', summary: 'Which weekend?', redirect: null }));
    await submit(searchForm(tree));
    tree = view();
    // The summary stands in for a missing question.
    expect(text(questionForm(tree))).toContain('Which weekend?');

    tree = type(byName(tree, 'Your answer', 'input'), 'Next weekend');
    await submit(questionForm(tree));
    tree = view();
    expect(calls).toHaveLength(1);
    expect(h.toasts.error).toEqual(['Bubaly lost track of that question. Ask again.']);
    expect(allByName(tree, 'Bubaly has a question', 'form')).toHaveLength(0);
  });

  it('CONTROL-AE7FA96DC0C2 the answer box is named, takes the reply, and keeps it with the question when sending fails', async () => {
    let tree = mount({ variant: 'compact' });
    tree = type(requestInput(tree), 'Plan a birthday party');
    replies.push(json({ requestId: 'r', runId: 'run-5', planId: null, outcome: 'clarification', summary: 'For whom?', question: 'Whose birthday is it?', redirect: null }));
    await submit(searchForm(tree));
    tree = view();

    const answerBox = byName(tree, 'Your answer', 'input');
    expect(within(questionForm(tree), answerBox)).toBe(true);
    expect(answerBox.props.placeholder).toBe('Your answer');
    expect(answerBox.props.value).toBe('');
    tree = type(answerBox, '  Mia, turning seven  ');
    expect(byName(tree, 'Your answer', 'input').props.value).toBe('  Mia, turning seven  ');

    replies.push(json({ error: 'That run already finished.', code: 'conflict' }, 409));
    await submit(questionForm(tree));
    tree = view();
    // Sent trimmed, to the run that asked.
    expect(calls[1].url).toBe('/api/ai/runs/run-5/answer');
    expect(calls[1].body).toEqual({ answer: 'Mia, turning seven' });
    expect(alertText(tree)).toBe('That run already finished.');
    expect(text(questionForm(tree))).toContain('Whose birthday is it?');
    expect(byName(tree, 'Your answer', 'input').props.value).toBe('  Mia, turning seven  ');
  });

  it('CONTROL-387540F5485E the Answer button is the question form submit and waits for an answer', async () => {
    let tree = mount({ variant: 'hero' });
    tree = type(requestInput(tree), 'Get the car serviced');
    replies.push(json({ requestId: 'r', runId: 'run-6', planId: null, outcome: 'clarification', summary: 'Which garage?', question: 'Which garage do you use?', redirect: null }));
    await submit(searchForm(tree));
    tree = view();

    const button = byName(tree, 'Answer', 'button');
    expect(button.props.type).toBe('submit');
    expect(within(questionForm(tree), button)).toBe(true);
    expect(button.props.disabled).toBe(true);
    tree = type(byName(tree, 'Your answer', 'input'), '   ');
    expect(byName(tree, 'Answer', 'button').props.disabled).toBe(true);
    tree = type(byName(tree, 'Your answer', 'input'), 'Main Street Motors');
    expect(byName(tree, 'Answer', 'button').props.disabled).toBe(false);

    replies.push(json({ requestId: 'r', runId: 'run-6', planId: 'p', outcome: 'plan', summary: 'Booking', redirect: '/dashboard/concierge/runs/run-6' }));
    await submit(questionForm(tree));
    tree = view();
    expect(calls[1].body).toEqual({ answer: 'Main Street Motors' });
    expect(nav.push).toEqual(['/dashboard/concierge/runs/run-6']);
    expect(allByName(tree, 'Answer', 'button')).toHaveLength(0);
  });

  it('CONTROL-069BEAED2B79 the View link opens where Bubaly\'s answer lives', async () => {
    let tree = mount({ variant: 'hero' });
    tree = type(requestInput(tree), 'When is the next school holiday?');
    replies.push(json({ requestId: 'r', runId: 'run-7', planId: null, outcome: 'answer', summary: 'Half term starts on the 20th.', redirect: '/dashboard/school' }));
    await submit(searchForm(tree));
    tree = view();

    expect(has(tree, 'Half term starts on the 20th.')).toBe(true);
    const links = allByName(tree, 'View', 'a');
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('/dashboard/school');

    // An answer with nowhere to go has no link.
    tree = type(requestInput(tree), 'How many days until the trip?');
    replies.push(json({ requestId: 'r', runId: 'run-8', planId: null, outcome: 'answer', summary: 'Twelve days.', redirect: null }));
    await submit(searchForm(tree));
    tree = view();
    expect(has(tree, 'Twelve days.')).toBe(true);
    expect(has(tree, 'Half term starts on the 20th.')).toBe(false);
    expect(allByName(tree, 'View', 'a')).toHaveLength(0);
  });

  it('CONTROL-0E3AE7A59AAC a suggested prompt files itself as the request, with prompts for the page the person is on', async () => {
    nav.pathname = '/dashboard/meals';
    let tree = mount({ variant: 'hero' });
    const group = nodes(tree).find((n) => n.props['aria-label'] === 'Suggested prompts')!;
    const chips = nodes(group).filter((n) => n.type === 'button');
    expect(chips).toHaveLength(6);
    expect(text(chips[0])).toBe('Plan dinners for this week');
    expect(chips.every((c) => c.props.type === 'button' && c.props.disabled === false)).toBe(true);

    replies.push(json({ requestId: 'r', runId: 'run-10', planId: null, outcome: 'plan', summary: 'Planning', redirect: '/dashboard/concierge/runs/run-10' }));
    await click(byName(tree, 'Plan dinners for this week', 'button'));
    tree = view();
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ text: 'Plan dinners for this week', context: { module: 'meals' } });
    expect(nav.push).toEqual(['/dashboard/concierge/runs/run-10']);
  });

  it('CONTROL-0E3AE7A59AAC the compact entry has no heading and no suggested prompts', () => {
    const tree = mount({ variant: 'compact' });
    expect(nodes(tree).some((n) => n.type === 'h2')).toBe(false);
    expect(nodes(tree).some((n) => n.props['aria-label'] === 'Suggested prompts')).toBe(false);
    expect(requestInput(tree).props.placeholder).toBe('How can I help your family?');
  });
});
