import 'server-only';

// Reading and writing marketing bots. Each bot is one marketing_settings row
// keyed `marketing_bot:<id>`, written only through the service client after the
// caller has passed requireMarketingAdmin (or the cron secret).

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/database.types';
import { escapeLike } from '@/lib/supabase/escape-like';
import { BOT_KEY_PREFIX, type BotState } from './types';
import { botKey, readBotState, toStoredValue } from './validate';

export type DB = SupabaseClient<Database>;
export type StoredBot = { state: BotState; updatedAt: string };

export async function listBots(supabase: DB): Promise<{ bots: StoredBot[]; error: unknown | null }> {
  const { data, error } = await supabase
    .from('marketing_settings')
    .select('key, value, updated_at')
    .like('key', `${escapeLike(BOT_KEY_PREFIX)}%`)
    .order('key', { ascending: true })
    .limit(200);
  if (error) return { bots: [], error };
  const bots = (data ?? [])
    .map((row) => {
      const state = readBotState(row.key, row.value);
      return state ? { state, updatedAt: row.updated_at } : null;
    })
    .filter((b): b is StoredBot => b !== null)
    .sort((a, b) => a.state.config.createdAt.localeCompare(b.state.config.createdAt));
  return { bots, error: null };
}

export async function getBot(supabase: DB, id: string): Promise<{ bot: StoredBot | null; error: unknown | null }> {
  const { data, error } = await supabase
    .from('marketing_settings')
    .select('key, value, updated_at')
    .eq('key', botKey(id))
    .maybeSingle();
  if (error) return { bot: null, error };
  if (!data) return { bot: null, error: null };
  const state = readBotState(data.key, data.value);
  return { bot: state ? { state, updatedAt: data.updated_at } : null, error: null };
}

/** Create a bot. Fails (duplicate key) rather than overwriting one that exists. */
export async function insertBot(supabase: DB, state: BotState, actorId: string | null) {
  return supabase
    .from('marketing_settings')
    .insert({ key: botKey(state.config.id), value: toStoredValue(state) as unknown as Json, updated_by: actorId })
    .select('key')
    .maybeSingle();
}

/**
 * Write a bot only if nobody else wrote it since `expectedUpdatedAt`. The table's
 * trigger moves updated_at on every write, so a second caller's compare-and-set
 * matches no row and returns null.
 */
export async function writeBotIfUnchanged(
  supabase: DB,
  state: BotState,
  expectedUpdatedAt: string,
  actorId: string | null,
): Promise<{ updatedAt: string | null; error: unknown | null }> {
  const { data, error } = await supabase
    .from('marketing_settings')
    .update({ value: toStoredValue(state) as unknown as Json, updated_by: actorId })
    .eq('key', botKey(state.config.id))
    .eq('updated_at', expectedUpdatedAt)
    .select('updated_at')
    .maybeSingle();
  if (error) return { updatedAt: null, error };
  return { updatedAt: data?.updated_at ?? null, error: null };
}

/** Write a bot the caller already holds (it claimed it), whatever its stamp. */
export async function writeBot(supabase: DB, state: BotState, actorId: string | null) {
  return supabase
    .from('marketing_settings')
    .update({ value: toStoredValue(state) as unknown as Json, updated_by: actorId })
    .eq('key', botKey(state.config.id))
    .select('key')
    .maybeSingle();
}

/** Remove a bot. Its drafts stay where they are, tagged with its id. */
export async function removeBot(supabase: DB, id: string) {
  return supabase.from('marketing_settings').delete().eq('key', botKey(id)).select('key').maybeSingle();
}
