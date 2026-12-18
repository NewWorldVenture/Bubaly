import 'server-only';

// The marketing bots' model call: OpenRouter, free models only, the same engine
// Bubaly_Bot runs on. There is deliberately no fallback to the paid OpenAI key
// the rest of the app uses: a bot that cannot reach a free model fails its run
// and says so, rather than quietly spending.

import { fetchWithDeadline } from '@/lib/server/fetch-with-deadline';
import { readBoundedResponseJson } from '@/lib/server/bounded-response-body';
import { isFreeModel } from './validate';
import type { RunError } from './types';

const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEADLINE_MS = 90_000;
const MAX_RESPONSE_BYTES = 512 * 1024;

export function isOpenRouterConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY?.trim());
}

type ChatResponse = { model?: string; choices?: { message?: { content?: unknown } }[] };

export async function callFreeModel(input: {
  model: string;
  system: string;
  user: string;
  maxTokens?: number;
}): Promise<{ ok: true; text: string; model: string } | { ok: false; error: RunError }> {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) return { ok: false, error: 'not_configured' };
  if (!isFreeModel(input.model)) return { ok: false, error: 'not_configured' };
  try {
    const res = await fetchWithDeadline(
      OPENROUTER_CHAT_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://bubaly.com',
          'X-Title': 'Bubaly Marketing Bots',
        },
        body: JSON.stringify({
          model: input.model,
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.user },
          ],
          temperature: 0.7,
          max_tokens: input.maxTokens ?? 4000,
        }),
      },
      DEADLINE_MS,
    );
    if (!res.ok) {
      console.error('[marketing-bots] model call refused', res.status);
      return { ok: false, error: 'provider_error' };
    }
    const json = await readBoundedResponseJson<ChatResponse>(res, MAX_RESPONSE_BYTES);
    const content = json.choices?.[0]?.message?.content;
    const text = typeof content === 'string' ? content.trim() : '';
    if (!text) return { ok: false, error: 'empty_output' };
    // OpenRouter names the model that answered; a free route only ever answers with a free one.
    const answered = typeof json.model === 'string' && json.model ? json.model : input.model;
    return { ok: true, text, model: answered };
  } catch (error) {
    console.error('[marketing-bots] model call failed', error instanceof Error ? error.name : 'unknown');
    return { ok: false, error: 'provider_error' };
  }
}
