// components/vacations/trip-concierge.tsx — the AI Vacation Concierge tab of a
// trip. It loads the trip's latest conversation, lets the family ask a quick
// prompt or type a question (sent to /api/vacations/ai as `concierge`), and has
// an "Auto-build trip" button (`build`) that asks before adding a plan to a
// trip that already has one.
//
// The REAL TripConcierge, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// Supabase client, app context, toast, the locale provider, the UI primitives,
// the sibling confirmation-import panel (its own suite covers it), the network
// (`fetch`) and the browser's `confirm`.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/vacations/trip-confirmation-import', async () => {
  const { createElement: el } = await import('react');
  return { TripConfirmationImport: ({ vacationId }: { vacationId: string }) => el('section', { 'data-import-for': vacationId }) };
});

const { TripConcierge } = await import('@/components/vacations/trip-concierge');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const TRIP = 'trip-1';
const CONVO = 'convo-1';
const QUICK = [
  'Build a day-by-day itinerary for this trip',
  'Suggest family-friendly restaurants near our hotel',
  'What rainy-day activities do you recommend?',
  'Help us stay within budget',
];

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => { message: string } | null) | null;
/** While set, the conversation read waits for it: the history is still loading. */
let gate: Promise<void> | null;

type Reply = { status: number; body: unknown };
let replies: Reply[];
let pendingReply: { resolve: (reply: Reply) => void } | null;
const fetchMock = vi.fn(async (url: string, _init: RequestInit) => {
  if (url !== '/api/vacations/ai') throw new Error(`unexpected request to ${url}`);
  const reply = pendingReply
    ? await new Promise<Reply>((resolve) => { pendingReply!.resolve = resolve; })
    : replies.shift();
  if (!reply) throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } });
});
const bodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)) as Record<string, unknown>);
let questions: string[];
let answer: boolean;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  gate = null;
  const faulted = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  // The conversation read can be held open, as a slow network would.
  h.db = new Proxy(faulted, {
    get(target, property, receiver) {
      if (property !== 'from') return Reflect.get(target, property, receiver);
      return (table: string) => {
        const builder = (target as typeof db).from(table) as unknown as Record<string, unknown>;
        if (table !== 'vacation_ai_conversations') return builder;
        const self: object = new Proxy(builder, {
          get(object, key) {
            const value = Reflect.get(object, key);
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
              const result = Reflect.apply(value, object, args);
              if (key === 'maybeSingle') {
                const held = gate;
                return { then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => (held ?? Promise.resolve()).then(() => result as PromiseLike<unknown>).then(res, rej) };
              }
              return result === object ? self : result;
            };
          },
        });
        return self;
      };
    },
  });
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  replies = [];
  pendingReply = null;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  questions = [];
  answer = true;
  vi.stubGlobal('confirm', (question: string) => { questions.push(question); return answer; });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = (vacationId = TRIP) => render(h.hooks, createElement(TripConcierge, { vacationId }));
/** Mount and let the history read land. */
async function mounted(vacationId = TRIP): Promise<ReactNode> {
  screen(vacationId);
  await settle();
  return screen(vacationId);
}
function seedConversation() {
  db.seed('vacation_ai_conversations', [{ id: CONVO, family_id: FAMILY, vacation_id: TRIP, updated_at: '2026-09-01T10:00:00Z' }]);
  db.seed('vacation_ai_messages', [
    { id: 'm1', family_id: FAMILY, conversation_id: CONVO, role: 'user', content: 'Is the museum open on Monday?', created_at: '2026-09-01T09:00:00Z' },
    { id: 'm2', family_id: FAMILY, conversation_id: CONVO, role: 'assistant', content: 'It is closed on Mondays.', created_at: '2026-09-01T09:00:05Z' },
  ]);
}
/** The chat box, found by what the user reads in it. */
function chatInput(tree: ReactNode): Node {
  const found = nodes(tree).filter((node) => node.type === 'input' && node.props.placeholder === t('tripConcierge.askYourConcierge'));
  expect(found).toHaveLength(1);
  return found[0];
}
const sendButton = (tree: ReactNode) => byName(tree, t('a11y.send'), 'button');
const bubbles = (tree: ReactNode) => nodes(tree).filter((node) => typeof node.props.className === 'string' && (node.props.className as string).includes('whitespace-pre-wrap')).map(text);
const autoBuildButton = (tree: ReactNode) => {
  const found = nodes(tree).filter((node) => node.type === 'button' && text(node).trim() === t('tripConcierge.autoBuildTrip'));
  expect(found).toHaveLength(1);
  return found[0];
};

describe('the trip concierge', () => {
  it('CONTROL-A6673EB56BDB the Auto-build trip button builds the plan, shows it is working, and reports what was added', async () => {
    const tree = await mounted();
    expect(has(tree, t('tripConcierge.aiVacationConcierge'))).toBe(true);
    const button = autoBuildButton(tree);
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    pendingReply = { resolve: () => {} };
    const clicking = click(button);
    // While the build runs the button shows it is loading and cannot be pressed again.
    expect(autoBuildButton(screen()).props['data-loading']).toBe(true);
    expect(autoBuildButton(screen()).props.disabled).toBe(true);
    const resolveBuild = pendingReply.resolve;
    pendingReply = null;
    resolveBuild({ status: 200, body: { ok: true, added: { activities: 4, items: 9, budget: 3, packing: 12 } } });
    await clicking;

    expect(bodies()).toEqual([{ action: 'build', vacationId: TRIP }]);
    expect(h.toasts.success).toEqual([t('trips.conciergeAdded', { activities: 4, items: 9, budget: 3, packing: 12 })]);
    expect(h.toasts.success[0]).toBe('Added 4 activities, 9 itinerary items, 3 budget lines, 12 packing items');
    expect(autoBuildButton(screen()).props['data-loading']).toBe(false);
    expect(questions).toEqual([]);
  });

  it('CONTROL-A6673EB56BDB the Auto-build trip button asks before replacing a plan, rebuilds on yes and writes nothing on no', async () => {
    const tree = await mounted();

    // A plan the builder stamped: the question is the replace one; a no stops there.
    answer = false;
    replies = [{ status: 409, body: { error: 'This trip already has a plan', code: 'has_plan', replaces: true } }];
    await click(autoBuildButton(tree));
    expect(questions).toEqual([t('tripConcierge.rebuildExistingPlan')]);
    expect(bodies()).toEqual([{ action: 'build', vacationId: TRIP }]);
    expect(h.toasts.error).toEqual([]);
    expect(h.toasts.success).toEqual([]);
    expect(autoBuildButton(screen()).props.disabled).toBe(false);

    // A plan written by hand: the add-alongside question; a yes sends the rebuild.
    answer = true;
    fetchMock.mockClear();
    replies = [
      { status: 409, body: { error: 'This trip already has a plan', code: 'has_plan', replaces: false } },
      { status: 200, body: { ok: true, added: { activities: 1, items: 2, budget: 0, packing: 5 } } },
    ];
    await click(autoBuildButton(screen()));
    expect(questions.at(-1)).toBe(t('tripConcierge.addAlongsideExistingPlan'));
    expect(bodies()).toEqual([{ action: 'build', vacationId: TRIP }, { action: 'build', vacationId: TRIP, rebuild: true }]);
    expect(h.toasts.success).toEqual([t('trips.conciergeAdded', { activities: 1, items: 2, budget: 0, packing: 5 })]);

    // A 409 to the rebuild itself is an error, not a second question.
    fetchMock.mockClear();
    replies = [
      { status: 409, body: { error: 'Has plan', code: 'has_plan', replaces: true } },
      { status: 409, body: { error: 'Another tab already rebuilt this trip.', code: 'has_plan', replaces: true } },
    ];
    await click(autoBuildButton(screen()));
    expect(questions).toHaveLength(3);
    expect(h.toasts.error).toEqual(['Another tab already rebuilt this trip.']);
  });

  it('CONTROL-A6673EB56BDB the Auto-build trip button reports a refused build and a network failure, and frees the button', async () => {
    const tree = await mounted();
    replies = [{ status: 502, body: { error: 'The AI builder is temporarily unavailable.' } }];
    await click(autoBuildButton(tree));
    expect(h.toasts.error).toEqual(['The AI builder is temporarily unavailable.']);
    expect(autoBuildButton(screen()).props.disabled).toBe(false);

    replies = [];
    await click(autoBuildButton(screen()));
    expect(h.toasts.error).toEqual(['The AI builder is temporarily unavailable.', t('tripConcierge.networkError')]);
    expect(h.toasts.success).toEqual([]);
    expect(autoBuildButton(screen()).props.disabled).toBe(false);
  });

  it('CONTROL-F38E3FA2CD01 a quick prompt button asks the concierge that question and shows the answer in a new conversation', async () => {
    const tree = await mounted();
    expect(has(tree, t('tripConcierge.yourPersonalTravelAgentAskAnything'))).toBe(true);
    for (const prompt of QUICK) expect(allByName(tree, prompt, 'button')).toHaveLength(1);

    replies = [{ status: 200, body: { conversationId: 'convo-new', reply: 'Try the harbour café.' } }];
    await click(byName(tree, QUICK[1], 'button'));

    expect(bodies()).toEqual([{ action: 'concierge', vacationId: TRIP, conversationId: null, message: QUICK[1] }]);
    const after = screen();
    expect(bubbles(after)).toEqual([QUICK[1], 'Try the harbour café.']);
    // The prompts give way to the conversation.
    expect(allByName(after, QUICK[0], 'button')).toHaveLength(0);

    // The next question continues the conversation the route created.
    replies = [{ status: 200, body: { conversationId: 'convo-new', reply: 'Yes, book ahead.' } }];
    change(chatInput(after), 'Do we need a booking?');
    await submit(form(screen()));
    expect(bodies()[1]).toEqual({ action: 'concierge', vacationId: TRIP, conversationId: 'convo-new', message: 'Do we need a booking?' });
  });

  it('CONTROL-F38E3FA2CD01 a quick prompt pressed while the history is still loading waits for it instead of starting a second conversation', async () => {
    seedConversation();
    let open!: () => void;
    gate = new Promise<void>((resolve) => { open = resolve; });
    const loading = screen();
    // The empty state is on screen while the read is in flight.
    const prompt = byName(loading, QUICK[2], 'button');
    replies = [{ status: 200, body: { conversationId: 'convo-new', reply: 'Visit the aquarium.' } }];
    await click(prompt);
    expect(prompt.props.disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    open();
    await settle();
    const loaded = screen();
    expect(bubbles(loaded)).toEqual(['Is the museum open on Monday?', 'It is closed on Mondays.']);
    // Once it is known, asking continues the family's existing conversation.
    change(chatInput(loaded), 'And on Tuesday?');
    await submit(form(screen()));
    expect(bodies()).toEqual([{ action: 'concierge', vacationId: TRIP, conversationId: CONVO, message: 'And on Tuesday?' }]);
    expect(bubbles(screen())).toEqual(['Is the museum open on Monday?', 'It is closed on Mondays.', 'And on Tuesday?', 'Visit the aquarium.']);
  });

  it('CONTROL-544A09EB5DEF submitting the chat form sends the typed question in the existing conversation and shows the reply', async () => {
    seedConversation();
    const tree = await mounted();
    expect(bubbles(tree)).toEqual(['Is the museum open on Monday?', 'It is closed on Mondays.']);

    change(chatInput(tree), 'Where can we park near the museum?');
    const typed = screen();
    const chat = form(typed);
    expect(nodes(chat.props.children as ReactNode)).toContain(chatInput(typed));

    pendingReply = { resolve: () => {} };
    const sending = submit(chat);
    const waiting = screen();
    // The question is on screen at once, the box is cleared, and the concierge is "thinking".
    expect(bubbles(waiting)).toEqual(['Is the museum open on Monday?', 'It is closed on Mondays.', 'Where can we park near the museum?']);
    expect(chatInput(waiting).props.value).toBe('');
    expect(chatInput(waiting).props.disabled).toBe(true);
    expect(has(waiting, 'Thinking…')).toBe(true);
    const resolveReply = pendingReply.resolve;
    pendingReply = null;
    resolveReply({ status: 200, body: { conversationId: CONVO, reply: 'The garage on Elm Street.' } });
    await sending;

    expect(bodies()).toEqual([{ action: 'concierge', vacationId: TRIP, conversationId: CONVO, message: 'Where can we park near the museum?' }]);
    const after = screen();
    expect(bubbles(after)).toEqual(['Is the museum open on Monday?', 'It is closed on Mondays.', 'Where can we park near the museum?', 'The garage on Elm Street.']);
    expect(has(after, 'Thinking…')).toBe(false);
    expect(chatInput(after).props.disabled).toBe(false);
  });

  it('CONTROL-544A09EB5DEF a refused or failed question is reported, taken off the screen, and the typed text is kept to try again', async () => {
    const tree = await mounted();
    change(chatInput(tree), 'Plan a beach day');
    replies = [{ status: 502, body: { error: 'AI is temporarily unavailable.' } }];
    await submit(form(screen()));
    expect(h.toasts.error).toEqual(['AI is temporarily unavailable.']);
    let after = screen();
    expect(bubbles(after)).toEqual([]);
    expect(chatInput(after).props.value).toBe('Plan a beach day');
    expect(sendButton(after).props.disabled).toBe(false);

    replies = [];
    await submit(form(after));
    expect(h.toasts.error).toEqual(['AI is temporarily unavailable.', t('tripConcierge.networkError')]);
    after = screen();
    expect(bubbles(after)).toEqual([]);
    expect(chatInput(after).props.value).toBe('Plan a beach day');
    expect(bodies().map((b) => b.message)).toEqual(['Plan a beach day', 'Plan a beach day']);
  });

  it('CONTROL-544A09EB5DEF a failed history read shows an alert and the form refuses to start a second conversation', async () => {
    seedConversation();
    faultOn = (table) => (table === 'vacation_ai_messages' ? { message: 'network down' } : null);
    const tree = await mounted();
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(text(alert)).toBe(t('tripConcierge.couldNotLoadConversation'));
    expect(chatInput(tree).props.disabled).toBe(true);
    expect(sendButton(tree).props.disabled).toBe(true);
    await submit(form(tree));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('CONTROL-32E5E399ECFF the chat box takes the typed question and is the field the form sends', async () => {
    const tree = await mounted();
    const box = chatInput(tree);
    expect(box.props.value).toBe('');
    expect(box.props.disabled).toBe(false);
    change(box, 'Which beach has lifeguards?');
    const typed = screen();
    expect(chatInput(typed).props.value).toBe('Which beach has lifeguards?');
    expect(nodes(form(typed).props.children as ReactNode)).toContain(chatInput(typed));

    replies = [{ status: 200, body: { conversationId: 'convo-new', reply: 'North Beach.' } }];
    await submit(form(typed));
    expect(bodies()).toEqual([{ action: 'concierge', vacationId: TRIP, conversationId: null, message: 'Which beach has lifeguards?' }]);
    expect(bubbles(screen())).toEqual(['Which beach has lifeguards?', 'North Beach.']);
  });

  it('CONTROL-B2A17A7292F3 the Send button is the form submit, named Send, disabled until something is typed and loading while it sends', async () => {
    const tree = await mounted();
    const empty = sendButton(tree);
    expect(empty.props.type).toBe('submit');
    expect(empty.props.disabled).toBe(true);
    expect(nodes(form(tree).props.children as ReactNode)).toContain(empty);

    change(chatInput(tree), '   ');
    expect(sendButton(screen()).props.disabled).toBe(true);
    await submit(form(screen()));
    expect(fetchMock).not.toHaveBeenCalled();

    change(chatInput(screen()), 'Best ice cream nearby?');
    const ready = sendButton(screen());
    expect(ready.props.disabled).toBe(false);
    expect(ready.props['data-loading']).toBe(false);

    pendingReply = { resolve: () => {} };
    const sending = submit(form(screen()));
    expect(sendButton(screen()).props['data-loading']).toBe(true);
    expect(sendButton(screen()).props.disabled).toBe(true);
    const resolveReply = pendingReply.resolve;
    pendingReply = null;
    resolveReply({ status: 200, body: { conversationId: 'convo-new', reply: 'Gelato Bar.' } });
    await sending;
    expect(bubbles(screen())).toEqual(['Best ice cream nearby?', 'Gelato Bar.']);
    expect(sendButton(screen()).props['data-loading']).toBe(false);
  });
});
