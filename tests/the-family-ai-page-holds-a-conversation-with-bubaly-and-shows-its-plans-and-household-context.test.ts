// components/modules/assistant-module.tsx — the Family AI page. A member asks
// Bubaly for something (typed, tapped from a suggestion, or spoken), the reply
// streams into the thread, its outcomes become cards in the Plan pane, and the
// household's day sits in the Context rail. Saved conversations are reopened,
// renamed and deleted from the conversation pane.
//
// The REAL AssistantModule and its real children (workspace, conversation
// pane, result pane, context rail, composer, MicButton, useVoice), rendered
// with tests/helpers/module-harness.tsx against an InMemorySupabase. Only
// boundaries are replaced: the Supabase client, app context, the locale
// provider, the network (`fetch`), the browser (storage, location, media,
// speech), the calendar read behind the rail, and the shared approval card
// (it reaches server actions).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { pluralize, translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { assistantConversationKey } from '@/lib/ai/conversation-session';
import { MAX_AI_CHAT_MESSAGE_CHARS } from '@/lib/ai/chat-request';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
type RailEvent = { id: string; title: string; starts_at: string; all_day: boolean; created_at: string };
const rail = vi.hoisted(() => ({ today: [] as unknown[], upcoming: [] as unknown[], error: null as { message: string } | null }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    SkeletonText: () => null,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
// The calendar read behind the rail (its own suite covers it): a data boundary.
vi.mock('@/lib/calendar/assistant-rail', () => ({
  readAssistantRailCalendar: async () => (rail.error
    ? { data: null, error: rail.error }
    : { data: { today: rail.today, upcoming: rail.upcoming }, error: null }),
}));
// The shared approval card decides through server actions; what this page owns
// is whether it lets the member decide.
vi.mock('@/components/approvals/approval-card', async () => {
  const { createElement: el } = await import('react');
  return {
    ApprovalCard: ({ approval, canDecide }: { approval: { id: string; title: string }; canDecide: boolean }) =>
      el('div', { 'data-approval': approval.id, 'data-can-decide': canDecide }, approval.title),
  };
});

const { AssistantModule } = await import('@/components/modules/assistant-module');

/** The en-US sentence for a key; a key the catalogue lacks fails the test rather than matching itself. */
const t = (key: string, params?: Record<string, string | number>) => {
  const value = translate(SOURCE_MESSAGES, key, params);
  if (value === key) throw new Error(`no en-US message for ${key}`);
  return value;
};
const plural = (key: string, count: number) => pluralize(SOURCE_MESSAGES, 'en-US', key, count);
const fail = { code: 'XX000', message: 'database unavailable' };

const CONV_A = '11111111-1111-4111-8111-111111111111';
const CONV_B = '22222222-2222-4222-8222-222222222222';
const CONV_BEN = '33333333-3333-4333-8333-333333333333';
const STORAGE_KEY = assistantConversationKey('user-1', FAMILY);

const CHIP_KEYS = ['assistantModule.chip.whatsHappeningToday', 'assistantModule.chip.planDinners', 'assistantModule.chip.addSoccerPractice', 'assistantModule.chip.createChores', 'assistantModule.chip.summarizeOurWeek'];

const TASKS = {
  kind: 'task_group', title: 'Saturday chores',
  tasks: [
    { id: null, title: 'Vacuum the hall', assignee: 'Ben', due: null, done: false },
    { id: null, title: 'Fold the laundry', assignee: 'Ada', due: null, done: false },
  ],
};
const MEALS = {
  kind: 'meal_plan', title: 'Dinners this week',
  days: [
    { date: '2026-10-12', label: 'Mon', meals: [{ meal_type: 'dinner', name: 'Tacos' }] },
    { date: '2026-10-13', label: 'Tue', meals: [{ meal_type: 'dinner', name: 'Lentil soup' }] },
    { date: '2026-10-14', label: 'Wed', meals: [{ meal_type: 'dinner', name: 'Pasta' }] },
  ],
};
const APPROVAL = {
  kind: 'approval', title: 'Book the plumber',
  approval: { id: 'approval-1', title: 'Book the plumber', summary: null, consequences: [], domain: 'home', requestedBy: null, requestedAt: '2026-10-10T14:00:00Z', expiresAt: null, runId: null, amountCents: null, canEdit: false },
};

type AiRequest = { headers: Record<string, string>; body: { conversationId: string; message: string }; signal: AbortSignal };
let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let session: Map<string, string>;
let local: Map<string, string>;
let ai: { requests: AiRequest[]; reply: (request: AiRequest) => Response | Promise<Response> };
let spoken: { text: string; voice: string; exchangeId?: string }[];
let synth: { speak: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> };
let keydown: ((event: { key: string }) => void)[];
let mic: { open: () => Promise<unknown>; heard: string; uploads: number };
let asked: { confirm: string[]; prompt: [string, string][]; confirmAnswer: boolean; promptAnswer: string | null };
let replaced: string[];
let desktop: boolean;
let search: string;

const sse = (...events: object[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { status: 200 });
const done = (content: string, more: object = {}) => ({ type: 'done', content, persisted: true, requestId: 'req-1', ...more });
/** The server saves the turn's conversation before it answers. */
function serverSaves(request: AiRequest) {
  if (!db.table('ai_conversations').some((row) => row.id === request.body.conversationId)) {
    db.seed('ai_conversations', [{ id: request.body.conversationId, family_id: FAMILY, user_id: 'user-1', title: request.body.message.slice(0, 30), updated_at: '2026-10-10T15:00:00Z' }]);
  }
}
const plainReply = (request: AiRequest) => { serverSaves(request); return sse({ type: 'delta', text: 'Sure. ' }, { type: 'delta', text: 'All set.' }, done('Sure. All set.')); };
const cardsReply = (...cards: object[]) => (request: AiRequest) => {
  serverSaves(request);
  return sse({ type: 'delta', text: 'Here is the plan.' }, { type: 'action', name: 'create_chores', ok: true, summary: 'Added 2 chores' },
    ...cards.map((card) => ({ type: 'card', card })), done('Here is the plan.'));
};
/** A request the server has not answered yet; it ends only when the member stops it. */
const pending = (request: AiRequest) => new Promise<Response>((_, reject) => {
  request.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
});

class FakeRecorder {
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => unknown) | null = null;
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['a spoken request']) }); void this.onstop?.(); }
}

const storage = (map: Map<string, string>) => ({
  getItem: (key: string) => map.get(key) ?? null,
  setItem: (key: string, value: string) => { map.set(key, String(value)); },
  removeItem: (key: string) => { map.delete(key); },
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  Object.assign(h.app, { role: 'parent' });
  rail.today = []; rail.upcoming = []; rail.error = null;
  session = new Map(); local = new Map();
  ai = { requests: [], reply: plainReply };
  spoken = []; keydown = []; replaced = [];
  synth = { speak: vi.fn(), cancel: vi.fn() };
  mic = { open: async () => ({ getTracks: () => [{ stop() {} }] }), heard: 'Add milk to the grocery list', uploads: 0 };
  asked = { confirm: [], prompt: [], confirmAnswer: true, promptAnswer: null };
  desktop = false; search = '';

  vi.stubGlobal('window', {
    sessionStorage: storage(session),
    get location() { return { search, href: `https://app.test/dashboard/assistant${search}` }; },
    history: { replaceState: (_state: unknown, _title: string, url: string) => { replaced.push(url); } },
    matchMedia: () => ({ matches: desktop, addEventListener() {}, removeEventListener() {} }),
    prompt: (message: string, current: string) => { asked.prompt.push([message, current]); return asked.promptAnswer; },
    MediaRecorder: FakeRecorder,
    speechSynthesis: synth,
    addEventListener() {}, removeEventListener() {},
  });
  vi.stubGlobal('document', {
    addEventListener: (type: string, handler: (event: { key: string }) => void) => { if (type === 'keydown') keydown.push(handler); },
    removeEventListener() {},
  });
  vi.stubGlobal('localStorage', storage(local));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => mic.open() } });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
  vi.stubGlobal('confirm', (message: string) => { asked.confirm.push(message); return asked.confirmAnswer; });
  vi.stubGlobal('fetch', async (url: string, init: { headers?: Record<string, string>; body?: unknown; signal?: AbortSignal }) => {
    if (url === '/api/ai') {
      const request = { headers: init.headers ?? {}, body: JSON.parse(String(init.body)), signal: init.signal! };
      ai.requests.push(request);
      return ai.reply(request);
    }
    // No speech key on this server: the browser's own voice speaks instead.
    if (url === '/api/ai/voice/speak') { spoken.push(JSON.parse(String(init.body))); return new Response('{}', { status: 503 }); }
    if (url === '/api/ai/voice/transcribe') { mic.uploads += 1; return new Response(JSON.stringify({ text: mic.heard }), { status: 200 }); }
    throw new Error(`unexpected request to ${url}`);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(AssistantModule));
/** Let reads, streams and the effects they feed run to completion. */
async function flush() { for (let turn = 0; turn < 6; turn += 1) await settle(); }
async function mount(): Promise<ReactNode> { screen(); await flush(); return screen(); }
async function press(node: Node): Promise<ReactNode> { await click(node); await flush(); return screen(); }

// ── where things are on the page ─────────────────────────────────────────────
const topBar = (tree: ReactNode) => (nodes(tree)[0].props.children as ReactNode[])[0];
const tab = (tree: ReactNode, key: 'chat' | 'plan' | 'context') => nodes(tree).find((node) => node.props.id === `assistant-tab-${key}`)!;
/** A phone's pane: the tab panel behind Chat | Plan | Context. */
const panel = (tree: ReactNode, key: 'chat' | 'plan' | 'context') => nodes(tree).find((node) => node.props.id === `assistant-pane-${key}`)!;
/** A desktop column, by the name a screen reader hears. */
const column = (tree: ReactNode, label: string) => nodes(tree).find((node) => (node.type === 'aside' || node.type === 'section') && node.props['aria-label'] === label)!;
const startsWith = (scope: ReactNode, start: string) => {
  const found = nodes(scope).find((node) => node.type === 'button' && text(node).trim().startsWith(start));
  if (!found) throw new Error(`no button starting "${start}"`);
  return found;
};
const composer = (scope: ReactNode, kind: 'hero' | 'bar') => (kind === 'hero'
  ? byName(scope, t('assistant.askBubaly'), 'textarea')
  : byName(scope, t('assistant.messageBubaly'), 'input'));
const sendButton = (scope: ReactNode) => byName(scope, t('assistant.send'), 'button');
const enter = (more: object = {}) => ({ key: 'Enter', shiftKey: false, keyCode: 13, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), ...more });
const keyDown = (field: Node, event: object) => (field.props.onKeyDown as (event: object) => void)(event);
const alerts = (scope: ReactNode) => nodes(scope).filter((node) => node.props.role === 'alert').map((node) => text(node));
const historyToggle = (scope: ReactNode) => nodes(scope).find((node) => node.props['aria-controls'] === 'assistant-conversation-list')!;
const historyList = (scope: ReactNode) => nodes(scope).find((node) => node.props.id === 'assistant-conversation-list')!;
const savedTitles = (scope: ReactNode) => nodes(historyList(scope)).filter((node) => node.type === 'li').map((node) => text(node));
const cardFrames = (scope: ReactNode) => nodes(scope).filter((node) => typeof node.props['data-card-id'] === 'string');

/** Type a request into the composer on screen and press Send. */
async function say(tree: ReactNode, message: string): Promise<ReactNode> {
  const scope = panel(tree, 'chat');
  const box = allByName(scope, t('assistant.askBubaly'), 'textarea')[0] ?? composer(scope, 'bar');
  change(box, message);
  return press(sendButton(panel(screen(), 'chat')));
}

function seedSavedConversations() {
  db.seed('ai_conversations', [
    { id: CONV_A, family_id: FAMILY, user_id: 'user-1', title: 'Dinner ideas', updated_at: '2026-10-10T12:00:00Z' },
    { id: CONV_B, family_id: FAMILY, user_id: 'user-1', title: 'Soccer schedule', updated_at: '2026-10-09T12:00:00Z' },
    { id: CONV_BEN, family_id: FAMILY, user_id: 'user-2', title: 'Ben’s surprise party', updated_at: '2026-10-10T13:00:00Z' },
  ]);
  db.seed('ai_messages', [
    { id: 'a-1', conversation_id: CONV_A, family_id: FAMILY, role: 'user', content: 'What is for dinner?', created_at: '2026-10-10T11:59:00Z', tool_results: null, structured_content: null },
    { id: 'a-2', conversation_id: CONV_A, family_id: FAMILY, role: 'assistant', content: 'Tacos tonight.', created_at: '2026-10-10T12:00:00Z', tool_results: null, structured_content: null },
    { id: 'b-1', conversation_id: CONV_B, family_id: FAMILY, role: 'user', content: 'When is soccer?', created_at: '2026-10-09T11:59:00Z', tool_results: null, structured_content: null },
    { id: 'b-2', conversation_id: CONV_B, family_id: FAMILY, role: 'assistant', content: 'Saturday at nine.', created_at: '2026-10-09T12:00:00Z', tool_results: [{ ok: true, summary: 'Checked the calendar' }], structured_content: { version: 1, cards: [TASKS], runIds: [] } },
  ]);
}

describe('the Family AI page', () => {
  describe('before a conversation: the welcome composer', () => {
    it('CONTROL-81E22083517D the welcome box, named "Ask Bubaly", holds what is typed and sends it on Enter but not on Shift+Enter', async () => {
      const tree = await mount();
      expect(has(tree, t('assistant.whatCanIHelpYouWith'))).toBe(true);
      const box = composer(panel(tree, 'chat'), 'hero');
      expect(box.props.value).toBe('');
      expect(box.props.disabled).toBe(false);
      expect(box.props.placeholder).toBe(t('assistant.describeWhatYouNeed'));
      expect(box.props.enterKeyHint).toBe('send');

      change(box, 'Plan a picnic for Sunday');
      const typed = composer(panel(screen(), 'chat'), 'hero');
      expect(typed.props.value).toBe('Plan a picnic for Sunday');

      // Shift+Enter is a new line, not a send.
      const newline = enter({ shiftKey: true });
      keyDown(typed, newline);
      await flush();
      expect(newline.preventDefault).not.toHaveBeenCalled();
      expect(ai.requests).toEqual([]);

      const sent = enter();
      keyDown(typed, sent);
      await flush();
      expect(sent.preventDefault).toHaveBeenCalled();
      expect(ai.requests).toHaveLength(1);
      expect(ai.requests[0].body).toEqual({ conversationId: session.get(STORAGE_KEY), message: 'Plan a picnic for Sunday' });
      expect(ai.requests[0].headers['X-Bubaly-Family-Id']).toBe(FAMILY);
      expect(ai.requests[0].headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);

      // The welcome gives way to the thread: the request, then the streamed reply.
      const after = screen();
      expect(has(after, t('assistant.whatCanIHelpYouWith'))).toBe(false);
      expect(has(panel(after, 'chat'), 'Plan a picnic for Sunday')).toBe(true);
      expect(has(panel(after, 'chat'), 'Sure. All set.')).toBe(true);
      expect(composer(panel(after, 'chat'), 'bar').props.value).toBe('');
    });

    it('CONTROL-81E22083517D Enter that only confirms an input-method candidate (Japanese, Chinese, Korean typing) does not send the half-written request from the welcome box', async () => {
      const tree = await mount();
      change(composer(panel(tree, 'chat'), 'hero'), 'にちようび');
      const typed = composer(panel(screen(), 'chat'), 'hero');

      const composing = enter({ nativeEvent: { isComposing: true } });
      keyDown(typed, composing);
      // Safari reports the confirming Enter after composition has ended, as key code 229.
      const safari = enter({ keyCode: 229 });
      keyDown(typed, safari);
      await flush();
      expect(composing.preventDefault).not.toHaveBeenCalled();
      expect(safari.preventDefault).not.toHaveBeenCalled();
      expect(ai.requests).toEqual([]);
      expect(composer(panel(screen(), 'chat'), 'hero').props.value).toBe('にちようび');

      // The Enter after the candidate is chosen is the send.
      keyDown(typed, enter());
      await flush();
      expect(ai.requests.map((request) => request.body.message)).toEqual(['にちようび']);
    });

    it('CONTROL-66D22605D694 the welcome Send button stays off until there is something to send, then posts it and the saved chat appears in the list', async () => {
      desktop = true;
      const tree = await mount();
      const centre = column(tree, t('workspace.planAndResults'));
      const send = sendButton(centre);
      expect(send.props.type).toBe('button');
      expect(send.props.disabled).toBe(true);
      expect(savedTitles(column(tree, t('workspace.conversation')))).toEqual([]);

      change(composer(centre, 'hero'), '   ');
      expect(sendButton(column(screen(), t('workspace.planAndResults'))).props.disabled).toBe(true);

      change(composer(column(screen(), t('workspace.planAndResults')), 'hero'), '  Remind me to call Grandma  ');
      const ready = sendButton(column(screen(), t('workspace.planAndResults')));
      expect(ready.props.disabled).toBe(false);

      const after = await press(ready);
      expect(ai.requests.map((request) => request.body.message)).toEqual(['Remind me to call Grandma']);
      const left = column(after, t('workspace.conversation'));
      expect(has(left, 'Remind me to call Grandma')).toBe(true);
      expect(has(left, 'Sure. All set.')).toBe(true);
      // The list is re-read once the turn is saved: the new chat is there, and is the open one.
      expect(savedTitles(left)).toEqual(['Remind me to call Grandma']);
      expect(text(historyToggle(left))).toContain('Remind me to call Grandma');
    });

    it('CONTROL-344F7CC5EC3F a popular-request card sends its own prompt as the member’s message', async () => {
      const tree = await mount();
      const hero = panel(tree, 'chat');
      const titles = ['todaysPlan', 'planDinners', 'assignChores', 'groceryList', 'setAReminder'].map((id) => t(`assistantModule.popular.${id}.title`));
      expect(new Set(titles).size).toBe(5);
      expect(titles.map((title) => startsWith(hero, title).props.disabled)).toEqual([false, false, false, false, false]);

      const grocery = startsWith(hero, t('assistantModule.popular.groceryList.title'));
      expect(text(grocery)).toBe(t('assistantModule.popular.groceryList.title') + t('assistantModule.popular.groceryList.sub'));
      const after = await press(grocery);

      expect(ai.requests.map((request) => request.body.message)).toEqual([t('assistantModule.popular.groceryList.prompt')]);
      expect(t('assistantModule.popular.groceryList.prompt')).not.toBe(t('assistantModule.popular.todaysPlan.prompt'));
      expect(has(panel(after, 'chat'), t('assistantModule.popular.groceryList.prompt'))).toBe(true);
      expect(has(panel(after, 'chat'), 'Sure. All set.')).toBe(true);
    });

    it('a question carried by a link waits in the welcome box, says where it came from, and is sent only by Send', async () => {
      search = '?q=Cancel%20every%20event%20this%20week';
      const tree = await mount();
      expect(ai.requests).toEqual([]);
      expect(composer(panel(tree, 'chat'), 'hero').props.value).toBe('Cancel every event this week');
      expect(has(tree, t('assistantModule.draftFromLink'))).toBe(true);
      expect(replaced).toEqual(['https://app.test/dashboard/assistant']);

      const after = await press(sendButton(panel(tree, 'chat')));
      expect(ai.requests.map((request) => request.body.message)).toEqual(['Cancel every event this week']);
      expect(has(after, t('assistantModule.draftFromLink'))).toBe(false);
    });
  });

  describe('in a conversation: the thread and its docked composer', () => {
    it('CONTROL-078883D1A8F0 the docked box, named "Message Bubaly", holds what is typed and sends it on Enter but not on Shift+Enter', async () => {
      const tree = await say(await mount(), 'Hello');
      const box = composer(panel(tree, 'chat'), 'bar');
      expect(box.props.value).toBe('');
      expect(box.props.disabled).toBe(false);
      expect(box.props.placeholder).toBe(t('assistant.askAnythingOrGiveA'));
      expect(box.props.enterKeyHint).toBe('send');

      change(box, 'Who is picking up Mia?');
      const typed = composer(panel(screen(), 'chat'), 'bar');
      expect(typed.props.value).toBe('Who is picking up Mia?');

      const newline = enter({ shiftKey: true });
      keyDown(typed, newline);
      await flush();
      expect(newline.preventDefault).not.toHaveBeenCalled();
      expect(ai.requests).toHaveLength(1);

      const sent = enter();
      keyDown(typed, sent);
      await flush();
      expect(sent.preventDefault).toHaveBeenCalled();
      expect(ai.requests.map((request) => request.body.message)).toEqual(['Hello', 'Who is picking up Mia?']);
      // The same conversation, a new turn key.
      expect(ai.requests[1].body.conversationId).toBe(ai.requests[0].body.conversationId);
      expect(ai.requests[1].headers['Idempotency-Key']).not.toBe(ai.requests[0].headers['Idempotency-Key']);
      const after = screen();
      expect(has(panel(after, 'chat'), 'Who is picking up Mia?')).toBe(true);
      expect(composer(panel(after, 'chat'), 'bar').props.value).toBe('');
    });

    it('CONTROL-078883D1A8F0 Enter that only confirms an input-method candidate does not send the half-written message from the docked box', async () => {
      const tree = await say(await mount(), 'Hello');
      change(composer(panel(tree, 'chat'), 'bar'), 'らいしゅう');
      const typed = composer(panel(screen(), 'chat'), 'bar');

      const composing = enter({ nativeEvent: { isComposing: true } });
      keyDown(typed, composing);
      const safari = enter({ keyCode: 229 });
      keyDown(typed, safari);
      await flush();
      expect(composing.preventDefault).not.toHaveBeenCalled();
      expect(safari.preventDefault).not.toHaveBeenCalled();
      expect(ai.requests.map((request) => request.body.message)).toEqual(['Hello']);
      expect(composer(panel(screen(), 'chat'), 'bar').props.value).toBe('らいしゅう');

      keyDown(typed, enter());
      await flush();
      expect(ai.requests.map((request) => request.body.message)).toEqual(['Hello', 'らいしゅう']);
    });

    it('CONTROL-BFCE616AF1FE the docked Send button posts the message, locks the composer while Bubaly answers, and Stop ends the wait', async () => {
      let tree: ReactNode = await say(await mount(), 'Hello');
      const idle = sendButton(panel(tree, 'chat'));
      expect(idle.props.type).toBe('button');
      expect(idle.props.disabled).toBe(true);

      ai.reply = pending;
      change(composer(panel(tree, 'chat'), 'bar'), 'Plan the school run');
      const ready = sendButton(panel(screen(), 'chat'));
      expect(ready.props.disabled).toBe(false);
      tree = await press(ready);

      expect(ai.requests.map((request) => request.body.message)).toEqual(['Hello', 'Plan the school run']);
      expect(has(panel(tree, 'chat'), 'Plan the school run')).toBe(true);
      // Waiting: thinking dots, a locked composer, and a way out.
      expect(nodes(panel(tree, 'chat')).some((node) => node.props.role === 'status' && node.props['aria-label'] === t('assistant.bubalyIsThinking'))).toBe(true);
      expect(composer(panel(tree, 'chat'), 'bar').props.disabled).toBe(true);
      expect(sendButton(panel(tree, 'chat')).props.disabled).toBe(true);
      const stop = startsWith(tree, t('assistantModule.session.stop'));

      tree = await press(stop);
      expect(ai.requests[1].signal.aborted).toBe(true);
      expect(alerts(panel(tree, 'chat')).some((message) => message.includes(t('assistantModule.session.stopped')))).toBe(true);
      expect(composer(panel(tree, 'chat'), 'bar').props.disabled).toBe(false);
      expect(nodes(tree).some((node) => node.type === 'button' && text(node).trim() === t('assistantModule.session.stop'))).toBe(false);
    });

    it('a refused request shows the server’s reason, and Edit & retry puts the words back in the box', async () => {
      let tree: ReactNode = await say(await mount(), 'Hello');
      ai.reply = () => new Response(JSON.stringify({ error: 'You have used this month’s 10 requests.' }), { status: 429 });
      tree = await say(tree, 'Plan our whole summer');

      expect(alerts(panel(tree, 'chat')).some((message) => message.includes('You have used this month’s 10 requests.'))).toBe(true);
      expect(composer(panel(tree, 'chat'), 'bar').props.value).toBe('');

      await click(startsWith(panel(tree, 'chat'), t('assistantModule.session.editRetry')));
      expect(composer(panel(screen(), 'chat'), 'bar').props.value).toBe('Plan our whole summer');
    });

    it('a reply that breaks off mid-stream is marked interrupted instead of passing for a whole answer', async () => {
      const tree = await mount();
      ai.reply = () => sse({ type: 'delta', text: 'Half an ans' });
      const after = await say(tree, 'Tell me everything');
      expect(has(panel(after, 'chat'), 'Half an ans')).toBe(true);
      expect(alerts(panel(after, 'chat')).some((message) => message.includes(t('assistantModule.session.interrupted')))).toBe(true);
    });

    it('a message longer than the limit is refused on the page, with the limit named, and nothing is sent', async () => {
      const tree = await mount();
      const after = await say(tree, 'x'.repeat(MAX_AI_CHAT_MESSAGE_CHARS + 1));
      expect(ai.requests).toEqual([]);
      expect(alerts(after)).toContain(t('validation.messageTooLong', { max: MAX_AI_CHAT_MESSAGE_CHARS }));
    });

    it('CONTROL-DC7016178372 a suggestion chip above the thread sends its own sentence, each chip a different one', async () => {
      let tree: ReactNode = await say(await mount(), 'Hello');
      const today = t('assistantModule.chip.whatsHappeningToday');
      const week = t('assistantModule.chip.summarizeOurWeek');
      expect(today).not.toBe(week);
      expect(byName(panel(tree, 'chat'), today, 'button').props.type).toBe('button');

      tree = await press(byName(panel(tree, 'chat'), today, 'button'));
      tree = await press(byName(panel(tree, 'chat'), week, 'button'));

      expect(ai.requests.map((request) => request.body.message)).toEqual(['Hello', today, week]);

      // While Bubaly is still answering, a chip is off rather than a tap that does nothing.
      ai.reply = pending;
      change(composer(panel(tree, 'chat'), 'bar'), 'Plan the school run');
      tree = await press(sendButton(panel(screen(), 'chat')));
      expect(CHIP_KEYS.map((key) => byName(panel(tree, 'chat'), t(key), 'button').props.disabled)).toEqual([true, true, true, true, true]);
      tree = await press(startsWith(tree, t('assistantModule.session.stop')));
      expect(CHIP_KEYS.map((key) => byName(panel(tree, 'chat'), t(key), 'button').props.disabled)).toEqual([false, false, false, false, false]);
      const bubbles = text(panel(tree, 'chat'));
      expect(bubbles.split(today).length - 1).toBeGreaterThanOrEqual(2); // the chip, and the member's own bubble
      expect(nodes(panel(tree, 'chat')).filter((node) => typeof node.props.className === 'string' && node.props.className.includes('bg-brand px-4') && text(node) === week)).toHaveLength(1);
    });

    it('CONTROL-46597CC81E90 on a phone, a result chip in the thread opens the Plan tab with its own card highlighted', async () => {
      ai.reply = cardsReply(TASKS, MEALS);
      let tree: ReactNode = await say(await mount(), 'Sort out the weekend');
      const chat = panel(tree, 'chat');
      const tasksChip = byName(chat, plural('assistantModule.chipLabel.tasks', 2), 'button');
      const mealsChip = byName(chat, plural('assistantModule.chipLabel.mealPlanDays', 3), 'button');
      expect(text(nodes(chat).find((node) => node.props['aria-label'] === t('assistant.whatBubalyDid')))).toContain('Added 2 chores');
      expect(panel(tree, 'plan').props.hidden).toBe(true);
      expect(cardFrames(panel(tree, 'plan')).map((frame) => String(frame.props.className).includes('ring-2'))).toEqual([false, false]);

      tree = await press(mealsChip);
      expect(panel(tree, 'plan').props.hidden).toBe(false);
      expect(panel(tree, 'chat').props.hidden).toBe(true);
      expect(tab(tree, 'plan').props['aria-selected']).toBe(true);
      let frames = cardFrames(panel(tree, 'plan'));
      expect(frames.map((frame) => text(frame).includes('Dinners this week'))).toEqual([false, true]);
      expect(frames.map((frame) => String(frame.props.className).includes('ring-2'))).toEqual([false, true]);
      expect(String(byName(panel(tree, 'chat'), plural('assistantModule.chipLabel.mealPlanDays', 3), 'button').props.className)).toContain('border-brand/60');

      // The other chip points at the other card.
      tree = await press(tasksChip);
      frames = cardFrames(panel(tree, 'plan'));
      expect(frames.map((frame) => text(frame).includes('Saturday chores'))).toEqual([true, false]);
      expect(frames.map((frame) => String(frame.props.className).includes('ring-2'))).toEqual([true, false]);
    });

    it('CONTROL-46597CC81E90 on a desktop, a result chip highlights its card beside the thread without changing pane', async () => {
      desktop = true;
      ai.reply = cardsReply(TASKS, MEALS);
      let tree: ReactNode = await say(await mount(), 'Sort out the weekend');
      const left = column(tree, t('workspace.conversation'));
      tree = await press(byName(left, plural('assistantModule.chipLabel.tasks', 2), 'button'));

      expect(tab(tree, 'chat').props['aria-selected']).toBe(true);
      const frames = cardFrames(column(tree, t('workspace.planAndResults')));
      expect(frames.map((frame) => text(frame).includes('Saturday chores'))).toEqual([true, false]);
      expect(frames.map((frame) => String(frame.props.className).includes('ring-2'))).toEqual([true, false]);
    });
  });

  describe('the top bar', () => {
    it('CONTROL-6219ED1C910B the Voice settings button opens the voice menu and closes it again, and Escape closes it too', async () => {
      let tree: ReactNode = await mount();
      const toggle = () => byName(topBar(screen()), t('assistant.voiceSettings'), 'button');
      expect(toggle().props['aria-expanded']).toBe(false);
      expect(has(tree, t('assistant.assistantVoiceThisDevice'))).toBe(false);

      tree = await press(toggle());
      expect(toggle().props['aria-expanded']).toBe(true);
      expect(has(tree, t('assistant.assistantVoiceThisDevice'))).toBe(true);
      expect(['Text only', 'Text + voice', 'Voice first'].map((label) => text(startsWith(topBar(tree), label)))).toEqual([
        'Text onlyRead replies. No spoken audio.', 'Text + voiceRead and hear replies.', 'Voice firstHear replies spoken aloud.',
      ]);

      tree = await press(toggle());
      expect(toggle().props['aria-expanded']).toBe(false);
      expect(has(tree, t('assistant.assistantVoiceThisDevice'))).toBe(false);

      tree = await press(toggle());
      expect(has(tree, t('assistant.assistantVoiceThisDevice'))).toBe(true);
      expect(keydown.length).toBeGreaterThan(0);
      keydown[keydown.length - 1]({ key: 'Escape' });
      expect(has(screen(), t('assistant.assistantVoiceThisDevice'))).toBe(false);
    });

    it('CONTROL-C8EFDF97AB9D a click away from the voice menu closes it and leaves the voice mode as it was', async () => {
      local.set('ai-voice-mode', 'both');
      let tree: ReactNode = await mount();
      tree = await press(byName(topBar(tree), t('assistant.voiceSettings'), 'button'));
      const away = nodes(topBar(tree)).find((node) => node.type === 'div' && node.props['aria-hidden'] === 'true' && typeof node.props.onClick === 'function')!;
      expect(String(away.props.className)).toContain('fixed inset-0');

      tree = await press(away);
      expect(has(tree, t('assistant.assistantVoiceThisDevice'))).toBe(false);
      expect(byName(topBar(tree), t('assistant.voiceSettings'), 'button').props['aria-expanded']).toBe(false);
      expect(local.get('ai-voice-mode')).toBe('both');
    });

    it('CONTROL-4B5300875AC0 a voice mode is kept on this device, closes the menu, and decides whether the next reply is spoken', async () => {
      let tree: ReactNode = await mount();
      const openMenu = async () => press(byName(topBar(screen()), t('assistant.voiceSettings'), 'button'));

      // Text only (the default): a reply is read, not spoken.
      tree = await say(tree, 'Hello');
      expect(spoken).toEqual([]);

      tree = await openMenu();
      tree = await press(startsWith(topBar(tree), 'Text + voice'));
      expect(local.get('ai-voice-mode')).toBe('both');
      expect(has(tree, t('assistant.assistantVoiceThisDevice'))).toBe(false);

      tree = await say(tree, 'And again');
      expect(spoken).toEqual([{ text: 'Sure. All set.', voice: 'nova', exchangeId: 'req-1' }]);
      expect(synth.speak).toHaveBeenCalledTimes(1);
      expect(startsWith(panel(tree, 'chat'), t('assistant.stopSpeaking'))).toBeTruthy();

      // Back to text only: saved, and the voice stops mid-sentence.
      const cancelled = synth.cancel.mock.calls.length;
      tree = await openMenu();
      tree = await press(startsWith(topBar(tree), 'Text only'));
      expect(local.get('ai-voice-mode')).toBe('text');
      expect(synth.cancel.mock.calls.length).toBeGreaterThan(cancelled);
      expect(nodes(tree).some((node) => node.type === 'button' && text(node).trim() === t('assistant.stopSpeaking'))).toBe(false);

      await say(tree, 'A third time');
      expect(spoken).toHaveLength(1);

      // The third mode is its own value, not an alias of the second.
      tree = await openMenu();
      await press(startsWith(topBar(tree), 'Voice first'));
      expect(local.get('ai-voice-mode')).toBe('voice');
    });

    it('CONTROL-1854A93B6668 New chat, named for what it does, leaves the thread for a fresh conversation with an empty box', async () => {
      let tree: ReactNode = await say(await mount(), 'Plan a picnic for Sunday');
      const first = session.get(STORAGE_KEY);
      expect(first).toBe(ai.requests[0].body.conversationId);
      change(composer(panel(tree, 'chat'), 'bar'), 'half a thought');
      tree = screen();
      const fresh = byName(topBar(tree), t('assistant.newChat'), 'button');
      expect(fresh.props.type).toBe('button');

      tree = await press(fresh);
      expect(has(tree, t('assistant.whatCanIHelpYouWith'))).toBe(true);
      // The old thread is gone; its title stays only as a saved chat to come back to.
      expect(nodes(panel(tree, 'chat')).filter((node) => typeof node.props.className === 'string' && node.props.className.includes('bg-brand px-4') && text(node) === 'Plan a picnic for Sunday')).toEqual([]);
      expect(savedTitles(panel(tree, 'chat'))).toEqual(['Plan a picnic for Sunday']);
      expect(composer(panel(tree, 'chat'), 'hero').props.value).toBe('');
      const second = session.get(STORAGE_KEY);
      expect(second).toMatch(/^[0-9a-f-]{36}$/);
      expect(second).not.toBe(first);

      // The next request starts that new conversation.
      await say(tree, 'Something else');
      expect(ai.requests[1].body).toEqual({ conversationId: second, message: 'Something else' });
    });
  });

  describe('speaking and listening', () => {
    it('CONTROL-5C10D96ECC62 the microphone records on one tap, and on the next sends what was said as the member’s message', async () => {
      let tree: ReactNode = await mount();
      const micButton = () => byName(panel(screen(), 'chat'), new RegExp(`^(${t('micButton.speak')}|${t('micButton.stopAndSend')}|${t('micButton.transcribing')})$`), 'button');
      expect(micButton().props['aria-label']).toBe(t('micButton.speak'));
      expect(micButton().props.disabled).toBe(false);
      expect(micButton().props['aria-pressed']).toBe(false);

      tree = await press(micButton());
      expect(micButton().props['aria-label']).toBe(t('micButton.stopAndSend'));
      expect(micButton().props['aria-pressed']).toBe(true);
      expect(has(panel(tree, 'chat'), t('assistant.listeningTapTheMicToSend'))).toBe(true);
      expect(ai.requests).toEqual([]);

      tree = await press(micButton());
      expect(mic.uploads).toBe(1);
      expect(ai.requests.map((request) => request.body.message)).toEqual(['Add milk to the grocery list']);
      expect(has(panel(tree, 'chat'), 'Add milk to the grocery list')).toBe(true);
      expect(has(panel(tree, 'chat'), 'Sure. All set.')).toBe(true);
      expect(has(panel(tree, 'chat'), t('assistant.listeningTapTheMicToSend'))).toBe(false);
    });

    it('CONTROL-5C10D96ECC62 the microphone is off while Bubaly is answering', async () => {
      let tree: ReactNode = await say(await mount(), 'Hello');
      expect(byName(panel(tree, 'chat'), t('micButton.speak'), 'button').props.disabled).toBe(false);
      ai.reply = pending;
      tree = await say(tree, 'Plan the school run');
      expect(byName(panel(tree, 'chat'), t('micButton.speak'), 'button').props.disabled).toBe(true);
    });

    it('CONTROL-B0D48572DA2E a microphone problem is said beside the composer, and its Dismiss button clears it', async () => {
      mic.open = async () => { throw new DOMException('denied', 'NotAllowedError'); };
      let tree: ReactNode = await mount();
      expect(allByName(tree, t('assistant.dismiss'), 'button')).toEqual([]);

      tree = await press(byName(panel(tree, 'chat'), t('micButton.speak'), 'button'));
      expect(has(panel(tree, 'chat'), t('micButton.errorPermission'))).toBe(true);
      const dismiss = byName(panel(tree, 'chat'), t('assistant.dismiss'), 'button');
      expect(dismiss.props.type).toBe('button');
      expect(ai.requests).toEqual([]);

      tree = await press(dismiss);
      expect(allByName(tree, t('assistant.dismiss'), 'button')).toEqual([]);
      const banner = nodes(panel(tree, 'chat')).filter((node) => typeof node.props.className === 'string' && node.props.className.includes('border-amber-500/30'));
      expect(banner).toEqual([]);
    });

    it('CONTROL-027100B9B141 Stop speaking appears while a reply is read aloud and silences it', async () => {
      local.set('ai-voice-mode', 'voice');
      let tree: ReactNode = await mount();
      expect(nodes(tree).some((node) => node.type === 'button' && text(node).trim() === t('assistant.stopSpeaking'))).toBe(false);

      tree = await say(tree, 'Read me the plan');
      expect(synth.speak).toHaveBeenCalledTimes(1);
      expect((synth.speak.mock.calls[0][0] as { text: string }).text).toBe('Sure. All set.');
      const stop = startsWith(panel(tree, 'chat'), t('assistant.stopSpeaking'));
      expect(stop.props.type).toBe('button');
      const cancelled = synth.cancel.mock.calls.length;

      tree = await press(stop);
      expect(synth.cancel.mock.calls.length).toBe(cancelled + 1);
      expect(nodes(tree).some((node) => node.type === 'button' && text(node).trim() === t('assistant.stopSpeaking'))).toBe(false);
    });
  });

  describe('the workspace', () => {
    it('CONTROL-66736E4FB505 on a phone, Chat | Plan | Context show one pane at a time and Plan counts the cards not yet looked at', async () => {
      ai.reply = cardsReply(TASKS, MEALS);
      let tree: ReactNode = await mount();
      expect(['chat', 'plan', 'context'].map((key) => panel(tree, key as 'chat').props.hidden)).toEqual([false, true, true]);
      expect(['chat', 'plan', 'context'].map((key) => tab(tree, key as 'chat').props['aria-selected'])).toEqual([true, false, false]);
      expect(nodes(tree).find((node) => node.props.role === 'tablist')!.props['aria-label']).toBe(t('workspace.assistantWorkspace'));

      tree = await say(tree, 'Sort out the weekend');
      const badge = () => nodes(tab(screen(), 'plan')).filter((node) => node.type === 'span' && typeof node.props['aria-label'] === 'string');
      expect(badge().map((node) => [node.props['aria-label'], text(node)])).toEqual([[t('assistantWorkspace.newCount', { count: 2 }), '2']]);
      expect(text(nodes(tree).find((node) => node.type === 'p' && node.props['aria-live'] === 'polite'))).toBe(t('assistantModule.planResultsMany', { n: 2 }));

      tree = await press(tab(tree, 'context'));
      expect(['chat', 'plan', 'context'].map((key) => panel(tree, key as 'chat').props.hidden)).toEqual([true, true, false]);
      expect(tab(tree, 'context').props['aria-selected']).toBe(true);
      expect(badge()).toHaveLength(1);

      tree = await press(tab(tree, 'plan'));
      expect(['chat', 'plan', 'context'].map((key) => panel(tree, key as 'chat').props.hidden)).toEqual([true, false, true]);
      expect(has(panel(tree, 'plan'), 'Saturday chores')).toBe(true);
      // Looked at: nothing is new any more.
      expect(badge()).toEqual([]);

      tree = await press(tab(tree, 'chat'));
      expect(['chat', 'plan', 'context'].map((key) => panel(tree, key as 'chat').props.hidden)).toEqual([false, true, true]);
      expect(badge()).toEqual([]);
    });

    it('CONTROL-DD5FD52FF750 the conversation pane lists only this member’s saved chats, and opening one shows that chat’s own messages and results', async () => {
      desktop = true;
      seedSavedConversations();
      let tree: ReactNode = await mount();
      const left = () => column(screen(), t('workspace.conversation'));
      expect(historyToggle(left()).props['aria-expanded']).toBe(false);
      expect(historyList(left()).props.hidden).toBe(true);

      await click(historyToggle(left()));
      expect(historyToggle(left()).props['aria-expanded']).toBe(true);
      expect(historyList(left()).props.hidden).toBe(false);
      // Newest first, and never another member's conversation.
      expect(savedTitles(left())).toEqual(['Dinner ideas', 'Soccer schedule']);

      tree = await press(startsWith(historyList(left()), 'Soccer schedule'));
      expect(has(left(), 'When is soccer?')).toBe(true);
      expect(has(left(), 'Saturday at nine.')).toBe(true);
      expect(has(left(), 'Checked the calendar')).toBe(true);
      expect(has(left(), 'What is for dinner?')).toBe(false);
      expect(text(historyToggle(left()))).toContain('Soccer schedule');
      expect(historyList(left()).props.hidden).toBe(true);
      expect(session.get(STORAGE_KEY)).toBe(CONV_B);
      expect(nodes(historyList(left())).find((node) => node.props['aria-current'] === 'true') && text(nodes(historyList(left())).find((node) => node.props['aria-current'] === 'true'))).toBe('Soccer schedule');
      // Its saved card is back in the plan, with the chip that points at it.
      expect(cardFrames(column(tree, t('workspace.planAndResults'))).map((frame) => text(frame).includes('Saturday chores'))).toEqual([true]);
      expect(byName(left(), plural('assistantModule.chipLabel.tasks', 2), 'button')).toBeTruthy();

      await click(historyToggle(left()));
      tree = await press(startsWith(historyList(left()), 'Dinner ideas'));
      expect(has(left(), 'Tacos tonight.')).toBe(true);
      expect(has(left(), 'When is soccer?')).toBe(false);
      expect(session.get(STORAGE_KEY)).toBe(CONV_A);
      expect(cardFrames(column(tree, t('workspace.planAndResults')))).toEqual([]);

      // A message sent now joins the conversation that is open.
      await say(tree, 'And tomorrow?');
      expect(ai.requests[0].body).toEqual({ conversationId: CONV_A, message: 'And tomorrow?' });
    });

    it('CONTROL-DD5FD52FF750 on a phone, the saved chats can be opened from the Chat tab before anything is sent', async () => {
      seedSavedConversations();
      let tree: ReactNode = await mount();
      const chat = () => panel(screen(), 'chat');
      // The welcome composer is there, and so is the saved-chat switcher above it.
      expect(composer(chat(), 'hero')).toBeTruthy();
      expect(historyToggle(chat())).toBeTruthy();
      expect(historyList(chat()).props.hidden).toBe(true);
      expect(has(chat(), t('assistant.yourConversationWithBubalyShowsUp'))).toBe(false);

      await click(historyToggle(chat()));
      expect(historyList(chat()).props.hidden).toBe(false);
      expect(savedTitles(chat())).toEqual(['Dinner ideas', 'Soccer schedule']);

      tree = await press(startsWith(historyList(chat()), 'Soccer schedule'));
      expect(has(panel(tree, 'chat'), 'Saturday at nine.')).toBe(true);
      expect(has(tree, t('assistant.whatCanIHelpYouWith'))).toBe(false);
      expect(session.get(STORAGE_KEY)).toBe(CONV_B);
      expect(ai.requests).toEqual([]);
    });

    it('CONTROL-DD5FD52FF750 a tab that had a conversation open comes back to it', async () => {
      seedSavedConversations();
      session.set(STORAGE_KEY, CONV_B);
      const tree = await mount();
      expect(has(panel(tree, 'chat'), 'Saturday at nine.')).toBe(true);
      expect(has(tree, t('assistant.whatCanIHelpYouWith'))).toBe(false);
    });

    it('CONTROL-DD5FD52FF750 the pane’s pencil renames a chat: the new title is saved trimmed and shown, a refusal is said, a cancel writes nothing', async () => {
      desktop = true;
      seedSavedConversations();
      await mount();
      const left = () => column(screen(), t('workspace.conversation'));
      await click(historyToggle(left()));
      const pencil = () => byName(left(), t('itemAction.renameTitled', { name: 'Soccer schedule' }), 'button');
      const title = () => db.table('ai_conversations').find((row) => row.id === CONV_B)!.title;

      asked.promptAnswer = null;
      await press(pencil());
      expect(asked.prompt).toEqual([[t('assistantModule.renameConversation'), 'Soccer schedule']]);
      expect(title()).toBe('Soccer schedule');

      faultOn = (table, calls) => (table === 'ai_conversations' && calls.some((call) => call.method === 'update') ? fail : null);
      asked.promptAnswer = 'Autumn league';
      await press(pencil());
      expect(title()).toBe('Soccer schedule');
      expect(alerts(left())).toEqual([describeDbError(fail, t('assistantModule.couldNotRenameThatConversation')) + 'Try again']);

      faultOn = null;
      await press(byName(left(), 'Try again', 'button'));
      expect(alerts(left())).toEqual([]);
      asked.promptAnswer = '  Autumn league fixtures  ';
      await press(pencil());
      expect(title()).toBe('Autumn league fixtures');
      expect(savedTitles(left())).toEqual(['Dinner ideas', 'Autumn league fixtures']);
      expect(db.table('ai_conversations').find((row) => row.id === CONV_A)!.title).toBe('Dinner ideas');
    });

    it('CONTROL-DD5FD52FF750 the pane’s bin asks first, then deletes that chat and takes it off the list; deleting the open chat starts a new one', async () => {
      desktop = true;
      seedSavedConversations();
      await mount();
      const left = () => column(screen(), t('workspace.conversation'));
      await click(historyToggle(left()));
      await press(startsWith(historyList(left()), 'Dinner ideas'));
      await click(historyToggle(left()));
      const bin = (name: string) => byName(left(), t('itemAction.deleteTitled', { name }), 'button');
      const ids = () => db.table('ai_conversations').map((row) => row.id);

      asked.confirmAnswer = false;
      await press(bin('Soccer schedule'));
      expect(asked.confirm).toEqual([t('assistantModule.deleteThisConversation')]);
      expect(ids()).toEqual([CONV_A, CONV_B, CONV_BEN]);

      asked.confirmAnswer = true;
      faultOn = (table, calls) => (table === 'ai_conversations' && calls.some((call) => call.method === 'delete') ? fail : null);
      await press(bin('Soccer schedule'));
      expect(ids()).toEqual([CONV_A, CONV_B, CONV_BEN]);
      expect(alerts(left())).toEqual([describeDbError(fail, t('assistantModule.couldNotDeleteThatConversation')) + 'Try again']);
      faultOn = null;
      await press(byName(left(), 'Try again', 'button'));

      await press(bin('Soccer schedule'));
      expect(ids()).toEqual([CONV_A, CONV_BEN]);
      expect(savedTitles(left())).toEqual(['Dinner ideas']);
      // The open chat was not the one deleted: it is still on screen.
      expect(has(left(), 'Tacos tonight.')).toBe(true);

      const tree = await press(bin('Dinner ideas'));
      expect(ids()).toEqual([CONV_BEN]);
      expect(has(tree, 'Tacos tonight.')).toBe(false);
      expect(has(tree, t('assistant.whatCanIHelpYouWith'))).toBe(true);
      expect(has(left(), t('conversationPane.noSavedChatsYet'))).toBe(true);
      expect(session.get(STORAGE_KEY)).not.toBe(CONV_A);
    });

    it('CONTROL-DD5FD52FF750 the pane’s New chat leaves the open chat, More chats reads the next page, and a failed list read can be retried', async () => {
      desktop = true;
      db.seed('ai_conversations', Array.from({ length: 27 }, (_, index) => ({
        id: `44444444-4444-4444-8444-${String(index).padStart(12, '0')}`, family_id: FAMILY, user_id: 'user-1',
        title: `Chat ${String(index).padStart(2, '0')}`, updated_at: `2026-10-${String(index + 1).padStart(2, '0')}T08:00:00Z`,
      })));
      db.seed('ai_messages', [{ id: 'm-1', conversation_id: '44444444-4444-4444-8444-000000000026', family_id: FAMILY, role: 'user', content: 'The newest chat', created_at: '2026-10-27T08:00:00Z', tool_results: null, structured_content: null }]);
      faultOn = (table, calls) => (table === 'ai_conversations' && calls.some((call) => call.method === 'range') ? fail : null);
      await mount();
      const left = () => column(screen(), t('workspace.conversation'));
      await click(historyToggle(left()));
      expect(alerts(left())).toEqual([describeDbError(fail, t('assistantModule.couldNotLoadYourConversations')) + 'Try again']);

      faultOn = null;
      await press(byName(left(), 'Try again', 'button'));
      expect(alerts(left())).toEqual([]);
      expect(savedTitles(left())).toHaveLength(25);
      expect(savedTitles(left())[0]).toBe('Chat 26');
      expect(savedTitles(left())).not.toContain('Chat 01');

      await press(byName(left(), t('assistantModule.session.moreChats'), 'button'));
      expect(savedTitles(left())).toHaveLength(27);
      expect(savedTitles(left()).slice(-2)).toEqual(['Chat 01', 'Chat 00']);
      expect(allByName(left(), t('assistantModule.session.moreChats'), 'button')).toEqual([]);

      await press(startsWith(historyList(left()), 'Chat 26'));
      expect(has(left(), 'The newest chat')).toBe(true);
      const tree = await press(byName(left(), t('conversationPane.newChat'), 'button'));
      expect(has(left(), 'The newest chat')).toBe(false);
      expect(has(tree, t('assistant.whatCanIHelpYouWith'))).toBe(true);
    });

    it('CONTROL-FB8E1F3A3D37 the result pane shows each turn’s cards under the request that made them, and a card’s follow-up is sent as a new message', async () => {
      desktop = true;
      let tree: ReactNode = await mount();
      const centre = () => column(screen(), t('workspace.planAndResults'));
      // Nothing planned yet behind the welcome; once there is a thread with no cards, the pane says so.
      tree = await say(tree, 'Hello');
      expect(has(centre(), t('resultPane.nothingPlannedYet'))).toBe(true);

      ai.reply = cardsReply(MEALS);
      tree = await say(tree, 'Plan dinners');
      expect(has(centre(), t('resultPane.nothingPlannedYet'))).toBe(false);
      const group = nodes(centre()).find((node) => node.type === 'section' && node.props['aria-label'] === 'Plan dinners')!;
      expect(has(group, 'Dinners this week')).toBe(true);
      expect(has(group, 'Lentil soup')).toBe(true);
      expect(text(nodes(tree).find((node) => node.type === 'p' && node.props['aria-live'] === 'polite'))).toBe(t('assistantModule.planResultsOne'));

      const swaps = allByName(centre(), t('mealPlan.swap'), 'button');
      expect(swaps).toHaveLength(3);
      ai.reply = plainReply;
      tree = await press(swaps[1]);
      expect(ai.requests.map((request) => request.body.message)).toEqual(['Hello', 'Plan dinners', t('aiCards.swapDinner', { day: 'Tue' })]);
      expect(has(column(tree, t('workspace.conversation')), t('aiCards.swapDinner', { day: 'Tue' }))).toBe(true);
    });

    it('CONTROL-FB8E1F3A3D37 the result pane lets a parent decide an approval and shows a child the same card without the decision', async () => {
      ai.reply = cardsReply(APPROVAL);
      let tree: ReactNode = await say(await mount(), 'Book the plumber');
      const card = (scope: ReactNode) => nodes(scope).find((node) => node.props['data-approval'] === 'approval-1')!;
      expect(byName(panel(tree, 'chat'), t('assistantModule.chipLabel.needsYourApproval'), 'button')).toBeTruthy();
      expect(card(panel(tree, 'plan')).props['data-can-decide']).toBe(true);

      Object.assign(h.app, { role: 'child' });
      resetHookSlots(h.hooks);
      tree = await say(await mount(), 'Book the plumber');
      expect(card(panel(tree, 'plan')).props['data-can-decide']).toBe(false);
    });

    it('CONTROL-97FFB8A0591A the context rail counts the family’s day, lists what is coming up, and a Try asking prompt is sent from the Chat tab', async () => {
      rail.today = [
        { id: 'e-1', title: 'Dentist', starts_at: '2026-10-10T16:00:00Z', all_day: false, created_at: '2026-10-09T15:00:00Z' },
        { id: 'e-2', title: 'Choir', starts_at: '2026-10-10T18:00:00Z', all_day: false, created_at: '2026-10-08T15:00:00Z' },
      ] satisfies RailEvent[];
      rail.upcoming = [
        { id: 'e-3', title: 'Science fair', starts_at: '2026-10-12T17:30:00Z', all_day: false, created_at: '2026-10-01T00:00:00Z' },
        { id: 'e-4', title: 'School holiday', starts_at: '2026-10-16T00:00:00Z', all_day: true, created_at: '2026-10-01T00:00:00Z' },
      ] satisfies RailEvent[];
      // Due means due by the end of the family's today: overdue and later today
      // count; tomorrow's, an undated one, a done one and another family's do not.
      db.seed('chore_assignments', [
        { id: 'c-1', family_id: FAMILY, status: 'todo', due_at: '2026-10-10T23:30:00.000Z' },
        { id: 'c-2', family_id: FAMILY, status: 'in_progress', due_at: '2026-10-08T12:00:00.000Z' },
        { id: 'c-3', family_id: FAMILY, status: 'todo', due_at: '2026-10-11T00:30:00.000Z' },
        { id: 'c-6', family_id: FAMILY, status: 'todo', due_at: null },
        { id: 'c-4', family_id: FAMILY, status: 'done', due_at: '2026-10-10T12:00:00.000Z' },
        { id: 'c-5', family_id: 'another-family', status: 'todo', due_at: '2026-10-10T12:00:00.000Z' },
      ]);
      db.seed('reminders', [
        { id: 'r-1', family_id: FAMILY, is_done: false, remind_at: '2026-10-10T20:00:00Z' },
        { id: 'r-2', family_id: FAMILY, is_done: true, remind_at: '2026-10-10T09:00:00Z' },
        { id: 'r-3', family_id: FAMILY, is_done: false, remind_at: '2026-10-11T09:00:00Z' },
      ]);
      db.seed('medications', [
        { id: 'm-1', family_id: FAMILY, is_active: true }, { id: 'm-2', family_id: FAMILY, is_active: true },
        { id: 'm-3', family_id: FAMILY, is_active: true }, { id: 'm-4', family_id: FAMILY, is_active: true },
        { id: 'm-5', family_id: FAMILY, is_active: false },
      ]);
      let tree: ReactNode = await mount();
      tree = await press(tab(tree, 'context'));
      const context = () => panel(screen(), 'context');
      const glance = (label: string) => {
        const tile = nodes(context()).find((node) => node.type === 'div' && Array.isArray(node.props.children) && nodes(node.props.children as ReactNode).some((child) => child.type === 'p' && text(child) === label) && String(node.props.className).includes('rounded-xl'))!;
        return text(nodes(tile).find((node) => node.type === 'p'));
      };
      expect(glance(t('assistantModule.glance.eventsToday'))).toBe('2');
      expect(glance(t('assistantModule.glance.tasksDue'))).toBe('2');
      expect(glance(t('assistantModule.glance.remindersDue'))).toBe('1');
      expect(glance(t('assistantModule.glance.activeMeds'))).toBe('4');
      const coming = nodes(context()).filter((node) => node.type === 'li' && (has(node, 'Science fair') || has(node, 'School holiday'))).map((node) => text(node));
      expect(coming).toHaveLength(2);
      expect(coming[0]).toContain('Science fairMon, Oct 12');
      expect(coming[0]).toMatch(/5:30/);
      expect(coming[1]).toBe('School holidayFri, Oct 16');
      expect(has(context(), t('assistantModule.addedToCalendar', { title: 'Dentist' }))).toBe(true);

      const prompts = ['assistantModule.popular.todaysPlan.prompt', 'assistantModule.popular.planDinners.prompt', 'assistantModule.popular.groceryList.prompt', 'assistantModule.tryAsking.choresDueThisWeek'].map((key) => t(key));
      expect(new Set(prompts).size).toBe(4);
      expect(prompts.map((prompt) => byName(context(), prompt, 'button').props.type)).toEqual(['button', 'button', 'button', 'button']);
      tree = await press(byName(context(), prompts[3], 'button'));
      expect(ai.requests.map((request) => request.body.message)).toEqual([prompts[3]]);
      // Asking from Context brings the member back to the conversation.
      expect(panel(tree, 'chat').props.hidden).toBe(false);
      expect(tab(tree, 'chat').props['aria-selected']).toBe(true);
      expect(has(panel(tree, 'chat'), 'Sure. All set.')).toBe(true);
    });

    it('CONTROL-97FFB8A0591A Tasks due ends the day on the family’s clock, not the device’s', async () => {
      // 15:00 UTC is 08:00 in Los Angeles; the family's day ends at 07:00 UTC tomorrow.
      h.timeZone = 'America/Los_Angeles';
      db.seed('chore_assignments', [
        { id: 'c-1', family_id: FAMILY, status: 'todo', due_at: '2026-10-11T05:00:00.000Z' },
        { id: 'c-2', family_id: FAMILY, status: 'todo', due_at: '2026-10-11T06:59:00.000Z' },
        { id: 'c-3', family_id: FAMILY, status: 'todo', due_at: '2026-10-11T07:30:00.000Z' },
        { id: 'c-4', family_id: FAMILY, status: 'todo', due_at: null },
      ]);
      let tree: ReactNode = await mount();
      tree = await press(tab(tree, 'context'));
      const tile = nodes(panel(tree, 'context')).find((node) => node.type === 'div' && String(node.props.className).includes('rounded-xl') && has(node, t('assistantModule.glance.tasksDue')))!;
      expect(text(nodes(tile).find((node) => node.type === 'p'))).toBe('2');
    });

    it('CONTROL-97FFB8A0591A a failed context read is an error with a retry, never a row of zeros', async () => {
      db.seed('medications', [{ id: 'm-1', family_id: FAMILY, is_active: true }]);
      faultOn = (table) => (table === 'medications' ? fail : null);
      let tree: ReactNode = await mount();
      const context = () => panel(screen(), 'context');
      expect(alerts(context())).toEqual([describeDbError(fail, t('assistantModule.couldNotLoadTodayS')) + 'Try again']);
      const values = () => nodes(context()).filter((node) => node.type === 'p' && String(node.props.className).includes('text-2xl')).map((node) => text(node));
      expect(values()).toEqual(['—', '—', '—', '—']);

      faultOn = null;
      tree = await press(byName(context(), 'Try again', 'button'));
      expect(alerts(panel(tree, 'context'))).toEqual([]);
      expect(values()).toEqual(['0', '0', '0', '1']);
    });
  });
});
