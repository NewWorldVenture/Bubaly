import 'server-only';
// Whether a member may chat with their own bot here. The family switch is the
// same one the bot bridge already uses: the operator's family list in
// BOT_BRIDGE_SYNTHETIC_FAMILIES. Parent opt-in (draft PR #1219) can widen this
// once its table ships; until then every other family reads as off.
import type { User } from '@supabase/supabase-js';
import { personalRuntimeConfig } from '@/lib/bubaly-runtime/personal-client';
import { personalBotEligible } from '@/lib/bubaly-runtime/personal-server';
import { botChatState, type BotChatState } from '@/lib/bubaly-runtime/personal-chat';
import { createServer } from '@/lib/supabase/server';

function syntheticFamilies() {
  return new Set((process.env.BOT_BRIDGE_SYNTHETIC_FAMILIES ?? '').split(',').map(value => value.trim()).filter(Boolean));
}

/** Whether the family's bot switch is on. */
export function familyBotSwitch(familyId: string): boolean {
  return syntheticFamilies().has(familyId);
}

function configured() {
  try { return personalRuntimeConfig() !== null; } catch { return false; }
}

export async function readBotChatState(familyId: string, user?: User | null): Promise<BotChatState> {
  if (!configured()) return 'not_offered';
  const familyOn = familyBotSwitch(familyId);
  let eligible: boolean | null = null;
  try {
    const signedIn = user ?? (await (await createServer()).auth.getUser()).data.user;
    eligible = signedIn ? await personalBotEligible(signedIn) : false;
  } catch { eligible = null; }
  return botChatState({ configured: true, familyOn, eligible });
}
