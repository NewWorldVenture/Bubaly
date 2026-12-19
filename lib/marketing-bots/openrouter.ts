import 'server-only';

// The marketing bots' model call. Like every AI call bubaly.com makes, it goes
// to Bubaly_Bot's own model engine (lib/ai/bubaly-bot-chat.ts): the owner
// decided on 2026-12-18 that bubaly.com uses only Bubaly_Bot. The bot server
// runs its deployment model on the owner's OpenRouter key, free models only.
//
// A bot's configured model is a free-model choice kept for the record; the bot
// server picks the model that answers, and the run records the one it names.
// A bot that cannot reach Bubaly_Bot fails its run and says so.

import { askBubalyBot, BubalyBotError, isBubalyBotConfigured } from '@/lib/ai/bubaly-bot-chat';
import type { RunError } from './types';

/** Whether a bot run can reach a model: the Bubaly_Bot bridge is set up. */
export function isModelConfigured(): boolean {
  return isBubalyBotConfigured();
}

export async function callFreeModel(input: {
  model: string;
  system: string;
  user: string;
  maxTokens?: number;
}): Promise<{ ok: true; text: string; model: string } | { ok: false; error: RunError }> {
  if (!isBubalyBotConfigured()) return { ok: false, error: 'not_configured' };
  try {
    const answer = await askBubalyBot({
      purpose: 'marketing-bots',
      system: input.system,
      prompt: input.user,
      maxTokens: input.maxTokens ?? 4000,
    });
    const text = answer.text.trim();
    if (!text) return { ok: false, error: 'empty_output' };
    return { ok: true, text, model: answer.model };
  } catch (error) {
    console.error('[marketing-bots] model call failed', error instanceof BubalyBotError ? error.status : 'unknown');
    return { ok: false, error: 'provider_error' };
  }
}
