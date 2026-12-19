// readMemberBotSummary (lib/bubaly-bot/member-bot.ts) tells the new home page
// whether to show "Meet your Bubaly" and what the member's bot is called. It
// reads through the same server code Bot Studio uses, never throws, and gives up
// quickly on the small bot server rather than holding the page.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';
import { DEFAULT_PERSONALIZATION, type BotTarget } from '@/lib/bots/personalization';

const state = vi.hoisted(() => ({
  config: (() => ({ origin: 'https://bot.invalid', keyId: 'k', privateKey: 'p' })) as () => unknown,
  runtime: vi.fn(),
  read: vi.fn(),
}));
vi.mock('@/lib/bubaly-runtime/personal-client', () => ({ personalRuntimeConfig: () => state.config() }));
vi.mock('@/lib/bubaly-runtime/personal-server', () => ({ authenticatedPersonalRuntime: state.runtime }));

const { readMemberBotSummary } = await import('@/lib/bubaly-bot/member-bot');

const user = {
  id: 'user-1', email: 'member@example.invalid', email_confirmed_at: '2026-12-01T00:00:00Z', is_anonymous: false, app_metadata: {},
} as unknown as User;
const target = (profile = DEFAULT_PERSONALIZATION): BotTarget => ({ scopeKey: 's', runtimeBotId: 'bot-1', revision: '3', profile });

beforeEach(() => {
  state.config = () => ({ origin: 'https://bot.invalid', keyId: 'k', privateKey: 'p' });
  state.read.mockReset();
  state.runtime.mockReset();
  state.runtime.mockImplementation(async () => ({ client: { read: state.read }, authority: { accountId: 'user-1', email: user.email, scopeKey: 's' } }));
});

describe('readMemberBotSummary', () => {
  it('names a bot that has its own name and look', async () => {
    state.read.mockResolvedValue(target({ version: 1, name: 'Pip', symbol: 'orbit', palette: 'teal' }));
    expect(await readMemberBotSummary(user)).toEqual({ state: 'ready', botName: 'Pip', avatar: 'orbit:teal' });
  });

  it('offers the first meeting while the bot still wears the default look', async () => {
    state.read.mockResolvedValue(target());
    expect(await readMemberBotSummary(user)).toEqual({ state: 'none', botName: null, avatar: null });
  });

  it('offers the first meeting when the bot server has no bot for the account', async () => {
    state.read.mockRejectedValue(new Error('Bot runtime request failed (404)'));
    expect((await readMemberBotSummary(user)).state).toBe('none');
  });

  it('is unavailable when the bot server fails or reads back something else', async () => {
    state.read.mockRejectedValue(new Error('Bot runtime request failed (503)'));
    expect((await readMemberBotSummary(user)).state).toBe('unavailable');
    state.read.mockRejectedValue(new Error('Bot runtime readback mismatch'));
    expect((await readMemberBotSummary(user)).state).toBe('unavailable');
    state.read.mockResolvedValue({ ...target(), runtimeBotId: '' });
    expect((await readMemberBotSummary(user)).state).toBe('unavailable');
  });

  it('gives up on a slow bot server instead of holding the page', async () => {
    state.read.mockImplementation(() => new Promise(() => {}));
    const started = Date.now();
    expect(await readMemberBotSummary(user, { timeoutMs: 20 })).toEqual({ state: 'unavailable', botName: null, avatar: null });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('is unavailable where the bot is not offered or the account is not served', async () => {
    state.config = () => null;
    expect((await readMemberBotSummary(user)).state).toBe('unavailable');
    state.config = () => { throw new Error('Incomplete bot runtime configuration'); };
    expect((await readMemberBotSummary(user)).state).toBe('unavailable');
    expect(state.runtime).not.toHaveBeenCalled();

    state.config = () => ({ origin: 'https://bot.invalid', keyId: 'k', privateKey: 'p' });
    state.runtime.mockRejectedValue(new Error('Personal bot is not available for this account'));
    expect((await readMemberBotSummary(user)).state).toBe('unavailable');
  });

  it('skips the lookups for an account that cannot have a bot', async () => {
    for (const who of [
      null, undefined,
      { ...user, email_confirmed_at: undefined },
      { ...user, is_anonymous: true },
      { ...user, is_anonymous: undefined },
      { ...user, app_metadata: { bubaly_kid_login: true } },
    ]) expect((await readMemberBotSummary(who as User | null)).state).toBe('unavailable');
    expect(state.runtime).not.toHaveBeenCalled();
  });

  it('refuses a session that belongs to a different account than the page read', async () => {
    state.runtime.mockResolvedValue({ client: { read: state.read }, authority: { accountId: 'someone-else', email: 'x', scopeKey: 's' } });
    state.read.mockResolvedValue(target({ version: 1, name: 'Pip', symbol: 'orbit', palette: 'teal' }));
    expect((await readMemberBotSummary(user)).state).toBe('unavailable');
    expect(state.read).not.toHaveBeenCalled();
  });
});
