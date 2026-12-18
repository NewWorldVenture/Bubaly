import { readFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createPersonalRuntimeClient } from '@/lib/bubaly-runtime/personal-client';
import { botChatState, botTurnText, parseChatLines, parseChatTask, type BotChatTask } from '@/lib/bubaly-runtime/personal-chat';
import { DASHBOARD_TABS, parseTab } from '@/lib/family-os/dashboard';

const read = (path: string) => readFileSync(path, 'utf8');
const task = (overrides: Partial<BotChatTask> = {}): BotChatTask => ({
  id: 'task-1', status: 'working', settled: false, output: '', question: null, error: null, ...overrides,
});

describe('chat with your own bot: who may open it', () => {
  it('stays closed until the bot server, the family switch and the account all allow it', () => {
    expect(botChatState({ configured: false, familyOn: true, eligible: true })).toBe('not_offered');
    expect(botChatState({ configured: true, familyOn: false, eligible: true })).toBe('family_off');
    expect(botChatState({ configured: true, familyOn: true, eligible: false })).toBe('not_eligible');
    expect(botChatState({ configured: true, familyOn: null, eligible: true })).toBe('unavailable');
    expect(botChatState({ configured: true, familyOn: true, eligible: null })).toBe('unavailable');
    expect(botChatState({ configured: true, familyOn: true, eligible: true })).toBe('ready');
  });

  it('reads the same family switch as the bot bridge', () => {
    const source = read('lib/family-os/bot-chat-access.ts');
    expect(source).toContain('process.env.BOT_BRIDGE_SYNTHETIC_FAMILIES');
    expect(source).toContain('personalBotEligible(signedIn)');
    expect(read('lib/bubaly-runtime/dispatch-client.ts')).toContain('process.env.BOT_BRIDGE_SYNTHETIC_FAMILIES');
  });

  it('opens only for a family on the switch list', async () => {
    const { familyBotSwitch } = await import('@/lib/family-os/bot-chat-access');
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', ' f-1 , f-2 ');
    expect(familyBotSwitch('f-1')).toBe(true);
    expect(familyBotSwitch('f-3')).toBe(false);
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', '');
    expect(familyBotSwitch('f-1')).toBe(false);
    vi.unstubAllEnvs();
  });

  it('is a dashboard tab', () => {
    expect(DASHBOARD_TABS).toContain('chat');
    expect(parseTab('chat')).toBe('chat');
  });
});

describe('chat with your own bot: what the screen shows', () => {
  it('never shows a reply the bot has not written', () => {
    expect(botTurnText(task())).toEqual({ kind: 'waiting', text: '' });
    expect(botTurnText(task({ status: 'completed', settled: true, output: 'Done' }))).toEqual({ kind: 'reply', text: 'Done' });
    expect(botTurnText(task({ status: 'completed', settled: true }))).toEqual({ kind: 'failed', text: '' });
    expect(botTurnText(task({ status: 'needs_input', settled: true, question: 'Which day?' }))).toEqual({ kind: 'question', text: 'Which day?' });
    expect(botTurnText(task({ status: 'failed', settled: true }))).toEqual({ kind: 'failed', text: '' });
  });

  it('checks what the bot server returns before using it', () => {
    expect(parseChatTask(task())).toEqual(task());
    expect(parseChatTask({ ...task(), status: 'done' })).toBeNull();
    expect(parseChatTask({ ...task(), settled: 'yes' })).toBeNull();
    expect(parseChatTask(null)).toBeNull();
    expect(parseChatLines([{ id: 'l1', role: 'member', text: 'Hi', createdAt: 'x' }])).toHaveLength(1);
    expect(parseChatLines([{ id: 'l1', role: 'chief', text: 'Hi', createdAt: 'x' }])).toBeNull();
    expect(parseChatLines('nope')).toBeNull();
  });

  it('marks an unconfirmed send instead of sending it twice', () => {
    const source = read('components/family-os/bot-chat.tsx');
    expect(source).toContain("state: 'unconfirmed'");
    expect(source).toContain("t('botChat.unconfirmed')");
    expect(source).not.toMatch(/\bdemo\b|fakeReply/i);
  });
});

describe('chat with your own bot: the signed bridge', () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const config = { origin: 'http://127.0.0.1:55430', keyId: 'fixture-key', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
  const authority = { accountId: '11111111-1111-4111-8111-111111111111', email: 'member@synthetic.test', scopeKey: 'a'.repeat(64) };

  it('signs chat, reply and history to fixed endpoints with no bot named', async () => {
    const send = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ kind: 'ok' }));
    const client = createPersonalRuntimeClient(config, send);
    await client.chat(authority, { text: 'Plan dinner', clientNonce: '22222222-2222-4222-8222-222222222222' });
    await client.reply(authority, { taskId: 'task-1' });
    await client.history(authority);
    const calls = send.mock.calls.map(([url, init]) => ({ url: String(url), body: JSON.parse(String(init?.body)) }));
    expect(calls.map((call) => call.url)).toEqual(['chat', 'reply', 'history'].map((action) => config.origin + '/api/bubaly/personal/' + action));
    expect(calls[0].body).toEqual({ ...authority, payload: { text: 'Plan dinner', clientNonce: '22222222-2222-4222-8222-222222222222' } });
    expect(calls[2].body).toEqual({ ...authority, payload: null });
    expect(JSON.stringify(calls)).not.toContain('botId');
  });

  it('the route checks origin and the family switch before reaching the bot server', () => {
    const source = read('app/api/bot/chat/route.ts');
    const originCheck = source.indexOf("request.headers.get('origin')");
    const gate = source.indexOf('await admitted()', originCheck);
    const runtime = source.indexOf('authenticatedPersonalRuntime()', gate);
    expect(originCheck).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(originCheck);
    expect(runtime).toBeGreaterThan(gate);
    expect(source).toContain('readBotChatState(context.active.familyId)');
    expect(source).toContain('Object.keys(body).length === 3');
    expect(source).not.toContain('botId');
  });
});
