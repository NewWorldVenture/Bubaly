import 'server-only';
// What the home page needs to know about the member's own Bubaly, read from the
// same server code Bot Studio uses. Never throws, and never waits long: the bot
// server is a small machine, so a slow read counts as "unavailable" rather than
// holding up the page.
//
//   none         the member can have their own bot and has not met it yet: the
//                bot server has no bot for them, or theirs still wears the
//                untouched default name and look. Home shows MeetYourBot.
//   ready        their bot has its own name and look (botName, avatar).
//   unavailable  not offered here, not for this account (a child login, an
//                unconfirmed email), signed out, or the bot server did not
//                answer in time. Home shows no meet card.
import type { User } from '@supabase/supabase-js';
import { personalRuntimeConfig } from '@/lib/bubaly-runtime/personal-client';
import { authenticatedPersonalRuntime } from '@/lib/bubaly-runtime/personal-server';
import { DEFAULT_PERSONALIZATION, sameProfile, validTarget } from '@/lib/bots/personalization';
import { botAvatarKey } from '@/lib/bubaly-bot/bot-look';

export type MemberBotState = 'none' | 'ready' | 'unavailable';
export type MemberBotSummary = { state: MemberBotState; botName?: string | null; avatar?: string | null };

/** How long the page waits for the bot server before it moves on. */
export const MEMBER_BOT_READ_TIMEOUT_MS = 3_000;

const UNAVAILABLE: MemberBotSummary = { state: 'unavailable', botName: null, avatar: null };
const NONE: MemberBotSummary = { state: 'none', botName: null, avatar: null };

/** Statuses the bot server may use for "no bot bound to this account". */
const NO_BOT_STATUS = /\((?:404|410)\)$/;

function configured() {
  try { return personalRuntimeConfig() !== null; } catch { return false; }
}

/** The cheap half of personalBotEligible, so most ineligible accounts cost no lookups. */
function plausiblyEligible(user: User) {
  return !!user.email && !!user.email_confirmed_at && user.is_anonymous === false && user.app_metadata?.bubaly_kid_login !== true;
}

async function read(user: User): Promise<MemberBotSummary> {
  let runtime: Awaited<ReturnType<typeof authenticatedPersonalRuntime>>;
  // Throws for an account the bot server does not serve (the full eligibility check).
  try { runtime = await authenticatedPersonalRuntime(); } catch { return UNAVAILABLE; }
  if (runtime.authority.accountId !== user.id) return UNAVAILABLE;
  let target: Awaited<ReturnType<typeof runtime.client.read>>;
  try { target = await runtime.client.read(runtime.authority); } catch (error) {
    return error instanceof Error && NO_BOT_STATUS.test(error.message) ? NONE : UNAVAILABLE;
  }
  if (!validTarget(target)) return UNAVAILABLE;
  if (sameProfile(target.profile, DEFAULT_PERSONALIZATION)) return NONE;
  return { state: 'ready', botName: target.profile.name, avatar: botAvatarKey(target.profile) };
}

export async function readMemberBotSummary(
  user: User | null | undefined,
  options: { timeoutMs?: number } = {},
): Promise<MemberBotSummary> {
  if (!user || !configured() || !plausiblyEligible(user)) return UNAVAILABLE;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<MemberBotSummary>(resolve => {
    timer = setTimeout(() => resolve(UNAVAILABLE), options.timeoutMs ?? MEMBER_BOT_READ_TIMEOUT_MS);
  });
  try {
    return await Promise.race([read(user).catch(() => UNAVAILABLE), late]);
  } finally {
    clearTimeout(timer);
  }
}
