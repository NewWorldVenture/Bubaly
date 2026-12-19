import { generateKeyPairSync } from 'node:crypto';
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

/** Where the app sends a model call under `stubSigningBubalyBotEnv`. */
export const BUBALY_BOT_TEST_COMPLETE_URL = 'https://bubaly-bot.test/api/bubaly/model/complete';

/**
 * Bot bridge settings with a real, freshly generated Ed25519 key, for tests
 * that let the app sign and "send" a model call to a stubbed fetch.
 */
export function stubSigningBubalyBotEnv() {
  const { privateKey } = generateKeyPairSync('ed25519');
  vi.stubEnv('BOT_RUNTIME_ORIGIN', 'https://bubaly-bot.test');
  vi.stubEnv('BOT_RUNTIME_KEY_ID', 'test-key-id');
  vi.stubEnv('BOT_RUNTIME_PRIVATE_KEY', privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
}

/** The bot server's answer to one model call. */
export function bubalyBotAnswer(text: string): Response {
  return Response.json({ text, model: 'test/free-model' });
}
