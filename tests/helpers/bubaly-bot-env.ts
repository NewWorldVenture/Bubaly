import { vi } from 'vitest';

// Every AI call goes to Bubaly_Bot (lib/ai/bubaly-bot-chat.ts). A test that
// needs "the AI engine is configured" stubs the bot bridge settings; the key is
// a placeholder, never a real secret, and these tests never reach the bot.
export function stubBubalyBotEnv() {
  vi.stubEnv('BOT_RUNTIME_ORIGIN', 'https://bubaly-bot.test');
  vi.stubEnv('BOT_RUNTIME_KEY_ID', 'test-key-id');
  vi.stubEnv('BOT_RUNTIME_PRIVATE_KEY', 'test-placeholder-not-a-real-key');
}

/** "The AI engine is not configured": no bot bridge settings. */
export function clearBubalyBotEnv() {
  vi.stubEnv('BOT_RUNTIME_ORIGIN', '');
  vi.stubEnv('BOT_RUNTIME_KEY_ID', '');
  vi.stubEnv('BOT_RUNTIME_PRIVATE_KEY', '');
}
