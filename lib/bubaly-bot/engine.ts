import 'server-only';
// Which engine answers a member on the Bubaly Bot surfaces (the signed-in home
// conversation and the Ask Bubaly sheet on every page).
//
// The order is the design brief's: the member's own bot first, because that is
// the bot that is theirs (it knows their name, look and private notes); then
// the family assistant, the same one /dashboard/assistant opens; and only when
// neither can answer, `offline`, which the screen says plainly instead of
// showing a chat box that would fail on the first send.
//
// Each question is asked exactly the way the endpoint behind it asks it, so the
// screen never offers what the endpoint would refuse:
//   personal  ← readBotChatState(), the gate /api/bot/chat applies
//   family    ← readChiefChatState() (the /dashboard/assistant plan gate, with
//               the super-administrator pass requireFeature gives) and
//               isAIConfigured(), the two refusals POST /api/ai makes before
//               spending anything
//
// It never throws. A home page must render even when the bot server, the plan
// read or the AI settings read is down, so every failure falls through to the
// next option and, at the end, to `offline`.
import type { User } from '@supabase/supabase-js';
import { readBotChatState } from '@/lib/family-os/bot-chat-access';
import { readChiefChatState } from '@/lib/family-os/chief-chat-access';
import { isAIConfigured } from '@/lib/ai/provider';
import type { BubalyEngine } from '@/lib/bubaly-bot/types';

export type { BubalyEngine } from '@/lib/bubaly-bot/types';

async function personalReady(familyId: string, user?: User | null): Promise<boolean> {
  try {
    return (await readBotChatState(familyId, user)) === 'ready';
  } catch {
    return false;
  }
}

async function familyAssistantReady(familyId: string): Promise<boolean> {
  try {
    // Plan first: a family the plan refuses never needs the settings read.
    if ((await readChiefChatState(familyId)) !== 'ready') return false;
    return await isAIConfigured();
  } catch {
    return false;
  }
}

export async function resolveBubalyEngine(familyId: string, user?: User | null): Promise<BubalyEngine> {
  if (!familyId) return 'offline';
  // Both questions at once: this runs on the first screen after sign-in, and
  // the family answer is wanted whenever the personal one is no.
  const [personal, family] = await Promise.all([personalReady(familyId, user), familyAssistantReady(familyId)]);
  if (personal) return 'personal';
  if (family) return 'family';
  return 'offline';
}
