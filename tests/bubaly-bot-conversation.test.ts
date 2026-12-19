import { readFileSync } from 'node:fs';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import enUS from '@/lib/i18n/messages/en-US.json';

// The Bubaly Bot conversation (components/bubaly-bot/conversation.tsx) and the
// transports under it. This suite has no DOM (no jsdom, happy-dom or
// testing-library), so the screen is checked two ways: server-rendered markup
// for what each state shows, and the transports and key rule it is built on,
// which are plain functions on purpose, for what a send does.

const messages = enUS as Record<string, string>;
const t = (key: string, params?: Record<string, string | number>) =>
  (messages[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`));

vi.mock('@/components/i18n/locale-provider', () => ({ useTranslations: () => t, usePlural: () => t }));
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: ComponentProps<'a'>) => createElement('a', { href, ...props }, children),
}));
vi.mock('@/components/voice/mic-button', () => ({ MicButton: () => null }));
vi.mock('@/components/app/app-context', () => ({
  useApp: () => ({ userId: 'user-1', familyId: 'fam-1', role: 'parent', selfMember: { id: 'm-1' } }),
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => { throw new Error('no database in this test'); } }));

const { BubalyConversation } = await import('@/components/bubaly-bot/conversation');
const { createPersonalChat } = await import('@/lib/bubaly-bot/personal-transport');
const { applyAssistantEvent, withPageContext, turnsFromRows } = await import('@/lib/bubaly-bot/family-transport');
const { composerSendsOnKey, composerEnterKeyHint } = await import('@/lib/bubaly-bot/composer');

type Props = ComponentProps<typeof BubalyConversation>;
const render = (props: Props) => renderToStaticMarkup(createElement(BubalyConversation, props));
const suggestions = [
  { label: "Today's plan", prompt: 'What is on our calendar today?' },
  { label: 'Groceries', prompt: 'What is on the grocery list?' },
];

describe('BubalyConversation: what each engine shows', () => {
  it('offline says so plainly, with somewhere to go, and no chat box', () => {
    const html = render({ engine: 'offline', variant: 'home', botName: 'Sunny' });
    expect(html).toContain('data-engine="offline"');
    expect(html).toContain("Sunny can&#x27;t answer right now");
    expect(html).toContain('href="/dashboard/calendar"');
    expect(html).toContain('href="/dashboard/settings"');
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('<form');
  });

  it('shows the suggestions when the thread is empty (personal engine, home)', () => {
    const html = render({ engine: 'personal', variant: 'home', memberName: 'Dana Smith', suggestions });
    expect(html).toContain('data-engine="personal"');
    expect(html).toContain("Today&#x27;s plan");
    expect(html).toContain('Groceries');
    expect(html).toContain('aria-label="Suggestions"');
    // The greeting placeholder uses the first name and the default bot name.
    expect(html).toContain('placeholder="Ask Bubaly anything, Dana"');
    // Home offers a photo, through the existing capture screen.
    expect(html).toContain('href="/capture"');
  });

  it('shows the suggestions when the thread is empty (family engine, home)', () => {
    const html = render({ engine: 'family', variant: 'home', botName: 'Pip', suggestions });
    expect(html).toContain('data-engine="family"');
    expect(html).toContain('Groceries');
    expect(html).toContain('placeholder="Ask Pip anything"');
  });

  it('shows no suggestions it was not given', () => {
    const html = render({ engine: 'personal', variant: 'home' });
    expect(html).not.toContain('aria-label="Suggestions"');
  });

  it('the sheet names the page it was opened from, and has no photo button', () => {
    const html = render({ engine: 'personal', variant: 'sheet', pageContext: 'Calendar' });
    expect(html).toContain('About: Calendar');
    expect(html).toContain('aria-label="Don&#x27;t include Calendar"');
    expect(html).not.toContain('href="/capture"');
  });

  it('meets the phone rules: 16px text in the composer and 44px controls', () => {
    const html = render({ engine: 'personal', variant: 'home', suggestions });
    expect(html).toMatch(/<textarea[^>]*class="[^"]*\btext-base\b/);
    expect(html).toMatch(/aria-label="Send"[^>]*class="[^"]*\bh-11 w-11\b|class="[^"]*\bh-11 w-11\b[^"]*"[^>]*aria-label="Send"/);
    expect(html).toContain('coarse:min-h-11');
  });

  it('wires Enter through the shared key rule and keeps the thread polite to screen readers', () => {
    const source = readFileSync('components/bubaly-bot/conversation.tsx', 'utf8');
    expect(source).toContain('if (composerSendsOnKey(');
    expect(source).toMatch(/composerSendsOnKey\([\s\S]{0,200}\)\) \{\s*event\.preventDefault\(\);\s*onSend\(\);/);
    expect(source).toContain('aria-live="polite"');
    expect(source).not.toMatch(/\bdemo\b|fakeReply|sampleReply/i);
  });
});

describe('the composer key rule', () => {
  const key = (overrides: Partial<{ key: string; shiftKey: boolean; isComposing: boolean; keyCode: number }> = {}) =>
    ({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13, ...overrides });

  it('Enter sends with a keyboard; Shift+Enter is a new line', () => {
    expect(composerSendsOnKey(key(), { touch: false })).toBe(true);
    expect(composerSendsOnKey(key({ shiftKey: true }), { touch: false })).toBe(false);
    expect(composerSendsOnKey(key({ key: 'a', keyCode: 65 }), { touch: false })).toBe(false);
  });

  it('never sends on the Enter that confirms an input-method candidate', () => {
    expect(composerSendsOnKey(key({ isComposing: true }), { touch: false })).toBe(false);
    expect(composerSendsOnKey(key({ keyCode: 229 }), { touch: false })).toBe(false);
  });

  it('on a touch screen the return key adds a line and says so', () => {
    expect(composerSendsOnKey(key(), { touch: true })).toBe(false);
    expect(composerEnterKeyHint(true)).toBe('enter');
    expect(composerEnterKeyHint(false)).toBe('send');
  });
});

describe('personal engine: sending', () => {
  const task = (overrides: Record<string, unknown> = {}) =>
    ({ id: 'task-1', status: 'working', settled: false, output: '', question: null, error: null, ...overrides });
  const reply = (body: unknown, ok = true) => new Response(JSON.stringify(body), { status: ok ? 200 : 503 });

  it('posts the message once, then follows the reply until the bot has written it', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const answers = [
      reply({ ok: true, task: task() }),
      reply({ ok: true, task: task() }),
      reply({ ok: true, task: task({ status: 'completed', settled: true, output: 'Soccer at 5:30.' }) }),
    ];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      return answers.shift()!;
    }) as unknown as typeof fetch;
    const chat = createPersonalChat({ fetch: fetchMock, sleep: async () => {}, nonce: () => '22222222-2222-4222-8222-222222222222' });

    await chat.send('  What is on today?  ');

    expect(calls[0]).toEqual({ url: '/api/bot/chat', body: { action: 'send', text: 'What is on today?', clientNonce: '22222222-2222-4222-8222-222222222222' } });
    expect(calls.slice(1).map((call) => call.body)).toEqual([{ action: 'reply', taskId: 'task-1' }, { action: 'reply', taskId: 'task-1' }]);
    const { lines, busy } = chat.getSnapshot();
    expect(busy).toBe(false);
    expect(lines).toEqual([
      { key: 'm-22222222-2222-4222-8222-222222222222', role: 'member', text: 'What is on today?', state: 'sent' },
      { key: 'b-22222222-2222-4222-8222-222222222222', role: 'bot', text: 'Soccer at 5:30.', kind: 'reply' },
    ]);
  });

  it('marks a send the server could not confirm, and never sends it again', async () => {
    const fetchMock = vi.fn(async () => reply({ ok: false, code: 'unconfirmed' }, false)) as unknown as typeof fetch;
    const chat = createPersonalChat({ fetch: fetchMock, sleep: async () => {}, nonce: () => 'n1' });
    await chat.send('Book the dentist');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(chat.getSnapshot().lines).toEqual([{ key: 'm-n1', role: 'member', text: 'Book the dentist', state: 'unconfirmed' }]);
    expect(chat.getSnapshot().busy).toBe(false);
  });

  it('says it is still working after the last poll instead of inventing a reply', async () => {
    const fetchMock = vi.fn(async () => reply({ ok: true, task: task() })) as unknown as typeof fetch;
    const chat = createPersonalChat({ fetch: fetchMock, sleep: async () => {}, nonce: () => 'n2', maxPolls: 2 });
    await chat.send('Plan dinners');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(chat.getSnapshot().lines.at(-1)).toEqual({ key: 'b-n2', role: 'bot', text: '', kind: 'slow' });
  });

  it('stops following once the screen is gone', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetchMock = vi.fn(async () => reply({ ok: true, task: task() })) as unknown as typeof fetch;
    const chat = createPersonalChat({ fetch: fetchMock, sleep: () => gate, nonce: () => 'n3' });
    const sending = chat.send('Hello');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    chat.dispose();
    release();
    await sending;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads the history and keeps a reply it is still following', async () => {
    const fetchMock = vi.fn(async () => reply({ ok: true, lines: [{ id: 'l1', role: 'member', text: 'Hi', createdAt: '2026-12-19T00:00:00Z' }] })) as unknown as typeof fetch;
    const chat = createPersonalChat({ fetch: fetchMock });
    await chat.load();
    expect(chat.getSnapshot()).toMatchObject({ loading: false, loadFailed: false, lines: [{ key: 'l1', role: 'member', text: 'Hi', state: 'sent' }] });

    const broken = createPersonalChat({ fetch: vi.fn(async () => reply({ nope: true })) as unknown as typeof fetch });
    await broken.load();
    expect(broken.getSnapshot()).toMatchObject({ loading: false, loadFailed: true, lines: [] });
  });
});

describe('family engine: what a stream event does to a reply', () => {
  const empty = { id: 'r1', role: 'assistant' as const, content: '', actions: [], cards: [], streaming: true };

  it('builds the reply from deltas, actions and cards, and finishes on done', () => {
    let turn = applyAssistantEvent(empty, { type: 'delta', text: 'Dinner ' });
    turn = applyAssistantEvent(turn, { type: 'delta', text: 'is planned.' });
    turn = applyAssistantEvent(turn, { type: 'action', name: 'meals.planWeek', ok: true, summary: 'Planned 5 dinners' });
    turn = applyAssistantEvent(turn, { type: 'run', runId: 'run-1', href: '/x', status: 'running', summary: null });
    turn = applyAssistantEvent(turn, { type: 'run', runId: 'run-1', href: '/x', status: 'running', summary: null });
    turn = applyAssistantEvent(turn, { type: 'done', content: '', persisted: true, requestId: 'req-1' });
    expect(turn.content).toBe('Dinner is planned.');
    expect(turn.actions).toEqual([{ ok: true, summary: 'Planned 5 dinners' }]);
    expect(turn.cards).toHaveLength(1);
    expect(turn.streaming).toBe(false);
    expect(turn.error).toBeUndefined();
  });

  it('says when a reply was not saved, and passes the server\'s own error through', () => {
    expect(applyAssistantEvent(empty, { type: 'done', content: 'Hi', persisted: false, requestId: null }).error).toEqual({ code: 'not_saved' });
    expect(applyAssistantEvent(empty, { type: 'error', error: 'Too many requests' }).error).toEqual({ code: 'server', message: 'Too many requests' });
  });

  it('sends the page the member was on ahead of their words', () => {
    expect(withPageContext('Move soccer to 6', "(I'm on the Calendar page)")).toBe("(I'm on the Calendar page) Move soccer to 6");
    expect(withPageContext('Move soccer to 6', null)).toBe('Move soccer to 6');
  });

  it('rehydrates saved turns oldest first, question before its answer', () => {
    const turns = turnsFromRows([
      { id: 'b', role: 'assistant', content: 'Done.', created_at: '2026-12-19T10:00:00Z', tool_results: [{ ok: true, summary: 'Added soccer' }], structured_content: { cards: [], runIds: [] } },
      { id: 'a', role: 'user', content: 'Add soccer', created_at: '2026-12-19T10:00:00Z', tool_results: null, structured_content: null },
    ]);
    expect(turns.map((turn) => turn.id)).toEqual(['a', 'b']);
    expect(turns[1].actions).toEqual([{ ok: true, summary: 'Added soccer' }]);
  });
});
