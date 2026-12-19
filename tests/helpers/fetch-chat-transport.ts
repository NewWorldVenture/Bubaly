// A chat transport for provider tests: it sends the provider's chat-completions
// body through the global fetch, which each test stubs with the answer it wants.
// Production uses lib/ai/bubaly-bot-chat.ts (Bubaly_Bot) instead.
export const TEST_CHAT_URL = 'https://bubaly-bot.test/v1/chat/completions';

export const fetchChatTransport = (body: string, signal?: AbortSignal): Promise<Response> =>
  fetch(TEST_CHAT_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal });
