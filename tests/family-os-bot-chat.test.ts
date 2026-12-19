import { readFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createPersonalRuntimeClient } from '@/lib/bubaly-runtime/personal-client';
import { botChatState, botTurnText, parseChatLines, parseChatTask, type BotChatTask } from '@/lib/bubaly-runtime/personal-chat';
import { DASHBOARD_TABS, parseChatPartner, parseTab } from '@/lib/family-os/dashboard';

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
    expect(read('lib/family-os/switch.ts')).toContain('process.env.BOT_BRIDGE_SYNTHETIC_FAMILIES');
    expect(source).toContain("from '@/lib/family-os/switch'");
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
    // The transport is shared with the Bubaly Bot conversation
    // (lib/bubaly-bot/personal-transport.ts); the screen only says it.
    const source = read('components/family-os/bot-chat.tsx');
    const transport = read('lib/bubaly-bot/personal-transport.ts');
    expect(source).toContain('usePersonalChat()');
    expect(transport).toContain("state: 'unconfirmed'");
    expect(source).toContain("t('botChat.unconfirmed')");
    expect(source).not.toMatch(/\bdemo\b|fakeReply/i);
    expect(transport).not.toMatch(/\bdemo\b|fakeReply/i);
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

describe('Family OS opens for every family, with a one-step off', () => {
  it('is open to every family by default, while the bot stays per family', async () => {
    const { withFamilyOsSwitch, familyOsOpen, familyBotSwitch, FAMILY_OS_HREF } = await import('@/lib/family-os/switch');
    vi.stubEnv('FAMILY_OS_ROLLOUT', '');
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', 'fam-on');
    const tiers = { '/dashboard/meals': 'free', [FAMILY_OS_HREF]: 'free' };
    expect(familyOsOpen('fam-off')).toBe(true);
    expect(withFamilyOsSwitch(tiers, 'fam-off', 'off')).toEqual(tiers);
    expect(familyBotSwitch('fam-off')).toBe(false);
    vi.stubEnv('FAMILY_OS_ROLLOUT', 'all');
    expect(familyOsOpen('fam-off')).toBe(true);
    vi.unstubAllEnvs();
  });

  it('FAMILY_OS_ROLLOUT=listed turns the nav entry Off for an unlisted family, and leaves the rest alone', async () => {
    const { withFamilyOsSwitch, FAMILY_OS_HREF } = await import('@/lib/family-os/switch');
    vi.stubEnv('FAMILY_OS_ROLLOUT', ' Listed ');
    vi.stubEnv('BOT_BRIDGE_SYNTHETIC_FAMILIES', 'fam-on');
    const tiers = { '/dashboard/meals': 'free', [FAMILY_OS_HREF]: 'free' };
    expect(withFamilyOsSwitch(tiers, 'fam-on', 'off')).toEqual(tiers);
    expect(withFamilyOsSwitch(tiers, 'fam-off', 'off')).toEqual({ '/dashboard/meals': 'free', [FAMILY_OS_HREF]: 'off' });
    expect(tiers[FAMILY_OS_HREF]).toBe('free');
    vi.unstubAllEnvs();
  });

  it('gates both Family OS pages and the nav with the same switch', () => {
    expect(read('app/(app)/dashboard/family-os/page.tsx')).toContain('requireFamilyOs()');
    expect(read('app/(app)/dashboard/family-os/controls/page.tsx')).toContain('await requireFamilyOs()');
    expect(read('components/app/app-frame.tsx')).toContain('withFamilyOsSwitch(await getFeatureTiersByHref(supabase), ctx.active.familyId, \'off\')');
    const gate = read('lib/family-os/switch.ts');
    expect(gate).toContain('if (!admin) notFound();');
  });
});

describe('parents and adults also chat with the Chief of Staff', () => {
  it('gives every other member their own bot, whatever the link asks for', () => {
    expect(parseChatPartner('chief', true)).toBe('chief');
    expect(parseChatPartner('chief', false)).toBe('bot');
    expect(parseChatPartner(undefined, true)).toBe('bot');
    expect(parseChatPartner('someone-else', true)).toBe('bot');
  });

  it('is the family assistant behind its own plan gate', () => {
    const access = read('lib/family-os/chief-chat-access.ts');
    expect(access).toContain("CHIEF_OF_STAFF_FEATURE = '/dashboard/assistant'");
    expect(access).toContain('resolveFeatureEntitlement(');
    const page = read('app/(app)/dashboard/family-os/page.tsx');
    expect(page).toContain('parseChatPartner(rawPartner, canManage)');
    expect(page).toContain("{tab === 'chat' && canManage && <ChatPartnerSwitch");
    expect(page).toContain("{state === 'ready' && <AssistantModule />}");
  });
});

describe('chat screens on a phone', () => {
  it('keeps Send clear of the floating buttons and the composer above the keyboard', () => {
    const css = read('app/globals.css');
    expect(css).toContain('html[data-chat-screen] .app-fab');
    expect(read('components/app/ai-orb.tsx')).toContain('app-fab ');
    expect(read('components/app/quick-capture.tsx')).toContain('app-fab ');
    const chat = read('components/family-os/bot-chat.tsx');
    expect(chat).toContain('<ChatScreen />');
    // 16px text so iOS does not zoom the page on focus, and 44px tap targets.
    expect(chat).toContain('text-base');
    expect(chat).toMatch(/min-h-11 min-w-11/);
    expect(chat).toContain('enterKeyHint="send"');
  });
});
