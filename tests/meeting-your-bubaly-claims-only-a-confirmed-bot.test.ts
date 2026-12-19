// "Meet your Bubaly", the inline first meeting on home (components/bubaly-bot/
// meet-your-bot.tsx). The steps behind "Say hi" reuse the onboarding setup call
// and the Bot Studio save, so they are checked here against a mocked fetch:
// a slow first setup is retried (it is the same bot), an uncertain save is never
// resent and never reported as saved, and "Later" is remembered per browser.
// The card itself is rendered from each of its states under the real catalogue.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LocaleProvider } from '@/components/i18n/locale-provider';
import { localeOrDefault } from '@/lib/i18n/locales';
import { getMessages } from '@/lib/i18n/messages';
import { DEFAULT_PERSONALIZATION, type BotTarget, type Personalization } from '@/lib/bots/personalization';
import {
  MEET_SAVE_PATH, MEET_SETUP_PATH, MEET_STORAGE_KEY, meetProfile, meetYourBot, readMeetDismissal,
  suggestBotLook, suggestBotName, writeMeetDismissal, type MeetDeps, type MeetProgress,
} from '@/lib/bubaly-bot/meet-flow';
import { botAvatarKey, parseBotAvatarKey } from '@/lib/bubaly-bot/bot-look';
import { MeetYourBot, MeetYourBotView, type MeetPhase } from '@/components/bubaly-bot/meet-your-bot';

const target: BotTarget = { scopeKey: 'synthetic-scope', runtimeBotId: 'synthetic-bot-1', revision: '1', profile: DEFAULT_PERSONALIZATION };
const chosen = meetProfile('Pip', { symbol: 'orbit', palette: 'teal' }) as Personalization;

type Reply = { status: number; body?: unknown } | Error;
const json = (status: number, body?: unknown): Reply => ({ status, body });
const setupReady = (t: BotTarget = target) => json(200, { state: 'ready', target: t });
const setupRetry = () => json(503, { ok: false, state: 'retry', code: 'unconfirmed' });

/** A fetch that answers each path from its own queue, and records what it was sent. */
function fakeFetch(replies: Record<string, Reply[] | ((body: Record<string, unknown>) => Reply)>) {
  const calls: { path: string; init: RequestInit; body: Record<string, unknown> | null }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null;
    calls.push({ path, init, body });
    const source = replies[path];
    const reply = typeof source === 'function' ? source(body ?? {}) : source?.shift();
    if (!reply) throw new Error('unexpected call to ' + path);
    if (reply instanceof Error) throw reply;
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}
const confirmFor = (profile: Personalization, revision = '2') => (body: Record<string, unknown>): Reply => json(200, {
  kind: 'confirmed', scopeKey: body.scopeKey, runtimeBotId: body.runtimeBotId, attemptId: body.attemptId, revision, profile,
});

function deps(fetchFn: typeof fetch, extra: Partial<MeetDeps> = {}) {
  const progress: MeetProgress[] = [];
  const waits: number[] = [];
  let n = 0;
  const value: MeetDeps = {
    fetch: fetchFn, onProgress: step => progress.push(step), newId: () => 'attempt-' + ++n,
    sleep: async ms => { waits.push(ms); }, retryDelaysMs: [10, 20, 30], ...extra,
  };
  return { value, progress, waits };
}

describe('Say hi', () => {
  it('sets up the bot, saves the chosen name and look, and reports the confirmed name', async () => {
    const api = fakeFetch({ [MEET_SETUP_PATH]: [setupReady()], [MEET_SAVE_PATH]: confirmFor(chosen) });
    const run = deps(api.fetch);
    expect(await meetYourBot(chosen, run.value)).toEqual({ kind: 'ready', botName: 'Pip' });
    expect(api.calls.map(c => c.path)).toEqual([MEET_SETUP_PATH, MEET_SAVE_PATH]);
    expect(api.calls[0].init.method).toBe('POST');
    expect(api.calls[0].init.body).toBeUndefined();
    // The save is Bot Studio's: conditional on the revision setup read back, for this bot only.
    expect(api.calls[1].body).toEqual({
      scopeKey: 'synthetic-scope', runtimeBotId: 'synthetic-bot-1', expectedRevision: '1', attemptId: 'attempt-1', profile: chosen,
    });
    expect(run.progress).toEqual(['waking', 'saving']);
  });

  it('keeps retrying a slow first setup, says so, and then finishes', async () => {
    const api = fakeFetch({
      [MEET_SETUP_PATH]: [setupRetry(), new Error('network'), setupReady()],
      [MEET_SAVE_PATH]: confirmFor(chosen),
    });
    const run = deps(api.fetch);
    expect(await meetYourBot(chosen, run.value)).toEqual({ kind: 'ready', botName: 'Pip' });
    expect(run.progress).toEqual(['waking', 'slow', 'slow', 'saving']);
    expect(run.waits).toEqual([10, 20]);
  });

  it('never claims a bot that setup did not confirm', async () => {
    const api = fakeFetch({ [MEET_SETUP_PATH]: [setupRetry(), setupRetry(), setupRetry(), setupRetry()] });
    const run = deps(api.fetch);
    expect(await meetYourBot(chosen, run.value)).toEqual({ kind: 'still_setting_up' });
    expect(api.calls.filter(c => c.path === MEET_SETUP_PATH)).toHaveLength(4);
    expect(api.calls.some(c => c.path === MEET_SAVE_PATH)).toBe(false);
  });

  it('treats a ready answer without a valid bot as not confirmed', async () => {
    const api = fakeFetch({ [MEET_SETUP_PATH]: [json(200, { state: 'ready', target: { ...target, runtimeBotId: '' } })] });
    expect(await meetYourBot(chosen, deps(api.fetch, { retryDelaysMs: [] }).value)).toEqual({ kind: 'still_setting_up' });
  });

  it('does not resend an uncertain save and keeps the last confirmed name', async () => {
    const api = fakeFetch({ [MEET_SETUP_PATH]: [setupReady()], [MEET_SAVE_PATH]: [json(503, { ok: false, kind: 'unknown' })] });
    expect(await meetYourBot(chosen, deps(api.fetch).value)).toEqual({ kind: 'ready_unconfirmed', botName: 'Bubaly Bot' });
    expect(api.calls.filter(c => c.path === MEET_SAVE_PATH)).toHaveLength(1);
  });

  it('reads a readback for another attempt or another name as unconfirmed', async () => {
    const other = meetProfile('Someone else', { symbol: 'orbit', palette: 'teal' }) as Personalization;
    const api = fakeFetch({ [MEET_SETUP_PATH]: [setupReady()], [MEET_SAVE_PATH]: confirmFor(other) });
    expect((await meetYourBot(chosen, deps(api.fetch).value)).kind).toBe('ready_unconfirmed');
  });

  it('lets the member change a declined name and try again', async () => {
    const api = fakeFetch({
      [MEET_SETUP_PATH]: [setupReady()],
      [MEET_SAVE_PATH]: body => json(200, { kind: 'rejected', scopeKey: body.scopeKey, runtimeBotId: body.runtimeBotId, attemptId: body.attemptId }),
    });
    expect(await meetYourBot(chosen, deps(api.fetch).value)).toEqual({ kind: 'rejected' });
  });

  it('re-reads the bot once after a conflict and saves on the fresh revision', async () => {
    let saves = 0;
    const api = fakeFetch({
      [MEET_SETUP_PATH]: [setupReady(), setupReady({ ...target, revision: '7' })],
      [MEET_SAVE_PATH]: body => ++saves === 1
        ? json(200, { kind: 'conflict', scopeKey: body.scopeKey, runtimeBotId: body.runtimeBotId, attemptId: body.attemptId })
        : confirmFor(chosen, '8')(body),
    });
    expect(await meetYourBot(chosen, deps(api.fetch).value)).toEqual({ kind: 'ready', botName: 'Pip' });
    expect(api.calls.filter(c => c.path === MEET_SAVE_PATH).map(c => c.body?.expectedRevision)).toEqual(['1', '7']);
  });

  it('skips the save when the bot already wears the chosen name and look', async () => {
    const api = fakeFetch({ [MEET_SETUP_PATH]: [setupReady({ ...target, profile: chosen })] });
    expect(await meetYourBot(chosen, deps(api.fetch).value)).toEqual({ kind: 'ready', botName: 'Pip' });
    expect(api.calls).toHaveLength(1);
  });

  it('stops at a signed-out or refused setup without retrying', async () => {
    for (const [status, kind] of [[401, 'signed_out'], [403, 'unavailable']] as const) {
      const api = fakeFetch({ [MEET_SETUP_PATH]: [json(status, { ok: false, state: 'retry' })] });
      expect(await meetYourBot(chosen, deps(api.fetch).value)).toEqual({ kind });
      expect(api.calls).toHaveLength(1);
    }
  });

  it('stops quietly when the card goes away', async () => {
    const controller = new AbortController();
    const api = fakeFetch({ [MEET_SETUP_PATH]: () => { controller.abort(); return setupRetry(); } });
    expect(await meetYourBot(chosen, deps(api.fetch, { signal: controller.signal }).value)).toEqual({ kind: 'cancelled' });
    expect(api.calls).toHaveLength(1);
  });

  it('times out a setup attempt that never answers and retries it', async () => {
    let first = true;
    const hanging: typeof fetch = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      if (first) {
        first = false;
        return await new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
      }
      return new Response(JSON.stringify({ state: 'ready', target: { ...target, profile: chosen } }), { status: 200 });
    }) as typeof fetch;
    const run = deps(hanging, { attemptTimeoutMs: 5 });
    expect(await meetYourBot(chosen, run.value)).toEqual({ kind: 'ready', botName: 'Pip' });
    expect(run.progress).toEqual(['waking', 'slow']);
  });
});

describe('the name and look', () => {
  it('suggests the same first name on the server and in the browser', () => {
    expect(suggestBotName('Daniel')).toBe(suggestBotName(' daniel '));
    expect(suggestBotName('Daniel', 1)).not.toBe(suggestBotName('Daniel'));
    expect(suggestBotName(null)).toBe('Pip');
    expect(suggestBotLook('Ava')).toEqual(suggestBotLook('ava'));
  });
  it('saves only names and looks Bot Studio accepts', () => {
    expect(meetProfile('  Pip  ', { symbol: 'leaf', palette: 'amber' })).toEqual({ version: 1, name: 'Pip', symbol: 'leaf', palette: 'amber' });
    expect(meetProfile('   ', { symbol: 'leaf', palette: 'amber' })).toBeNull();
    expect(meetProfile('x'.repeat(33), { symbol: 'leaf', palette: 'amber' })).toBeNull();
    expect(meetProfile('Pip', { symbol: 'remote', palette: 'amber' } as never)).toBeNull();
  });
  it('round-trips an avatar key and refuses anything else', () => {
    expect(parseBotAvatarKey(botAvatarKey({ symbol: 'bot', palette: 'blue' }))).toEqual({ symbol: 'bot', palette: 'blue' });
    for (const value of [null, '', 'bot', 'bot:red', 'url:teal', 'bot:blue:x']) expect(parseBotAvatarKey(value)).toBeNull();
  });
});

describe('Later', () => {
  function memoryStorage() {
    const map = new Map<string, string>();
    return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, map };
  }
  it('is remembered for this browser, like having said hi', () => {
    const storage = memoryStorage();
    expect(readMeetDismissal(storage)).toBeNull();
    writeMeetDismissal(storage, 'later');
    expect(storage.map.get(MEET_STORAGE_KEY)).toBe('later');
    expect(readMeetDismissal(storage)).toBe('later');
    writeMeetDismissal(storage, 'met');
    expect(readMeetDismissal(storage)).toBe('met');
  });
  it('ignores other values and storage that refuses', () => {
    const storage = memoryStorage();
    storage.map.set(MEET_STORAGE_KEY, 'yes');
    expect(readMeetDismissal(storage)).toBeNull();
    const refusing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(readMeetDismissal(refusing)).toBeNull();
    expect(() => writeMeetDismissal(refusing, 'later')).not.toThrow();
    expect(readMeetDismissal(null)).toBeNull();
  });
});

describe('the card', () => {
  const look = { symbol: 'orbit', palette: 'teal' } as const;
  function render(phase: MeetPhase, extra: Record<string, unknown> = {}) {
    const view = createElement(MeetYourBotView, { memberName: 'Daniel Smith', name: 'Pip', look, phase, ...extra });
    return renderToStaticMarkup(createElement(LocaleProvider,
      { locale: localeOrDefault('en-US'), source: 'default' as const, messages: getMessages('en-US') } as Parameters<typeof LocaleProvider>[0], view));
  }

  it('greets the member and offers a name, a look and one button', () => {
    const html = render('idle');
    expect(html).toContain('Meet your Bubaly');
    expect(html).toContain('Hi Daniel!');
    expect(html).toContain('value="Pip"');
    expect(html.match(/type="radio"/g)).toHaveLength(8);
    expect(html).toContain('>Say hi<');
    expect(html).toContain('>Later<');
    expect(html).toContain('href="/bot-studio"');
    expect(html).toContain('aria-label="Pip, Orbit, Teal"');
    expect(html).not.toContain('bubalyBot.meet.');
  });

  it('shows the slow first setup honestly and locks the choices', () => {
    const html = render('slow');
    expect(html).toContain('Still setting up Pip. The first time can take a minute.');
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/<button type="submit" disabled=""/);
    expect(html).toMatch(/<fieldset disabled=""/);
  });

  it('offers to start chatting when the bot is ready but the name is unconfirmed', () => {
    const html = render('ready_unconfirmed', { readyName: 'Bubaly Bot' });
    expect(html).toContain('aren&#x27;t confirmed yet');
    expect(html).toContain('>Start chatting<');
    expect(html).not.toContain('>Later<');
    expect(html).not.toContain('>Say hi<');
  });

  it('says plainly when setup is not ready, declined, refused or signed out', () => {
    expect(render('still_setting_up')).toContain('>Try again<');
    expect(render('rejected')).toContain('wasn&#x27;t accepted');
    expect(render('unavailable')).toContain('isn&#x27;t available for this account');
    const signedOut = render('signed_out');
    expect(signedOut).toContain('href="/login?redirect=/home"');
    expect(signedOut).not.toContain('>Try again<');
  });

  it('flags an invalid name next to the field', () => {
    const html = render('idle', { invalid: true, name: '' });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('Pick a name of 1 to 32 characters.');
  });

  it('renders nothing on the server, so a dismissed card never flashes', () => {
    expect(renderToStaticMarkup(createElement(MeetYourBot, { memberName: 'Daniel' }))).toBe('');
  });

  it('has every string it uses in the English catalogue', () => {
    const messages = getMessages('en-US') as unknown as Record<string, string>;
    const source = readFileSync(join(process.cwd(), 'components/bubaly-bot/meet-your-bot.tsx'), 'utf8');
    const keys = [...source.matchAll(/t\('(bubalyBot\.meet\.[\w.]+)'/g)].map(m => m[1]);
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) expect(messages[key], key).toBeTypeOf('string');
  });
});
