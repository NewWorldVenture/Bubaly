// components/messages/bot-client.ts — the browser's side of the member bots.

'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { ownChannel } from '@/lib/realtime/own-channel';
import { settle } from '@/lib/supabase/settle';
import type { Tables } from '@/lib/database.types';

export type BotAction = Tables<'family_chat_bot_actions'>;
export type BotMode = 'on' | 'muted' | 'off';

/** Wake the members' bots for a message the signed-in person just sent. Fire and forget. */
export function wakeMemberBots(messageId: string): void {
  if (typeof fetch !== 'function') return;
  void fetch('/api/messages/bot', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messageId }), keepalive: true, credentials: 'same-origin',
  }).catch(() => undefined);
}

/** The bots' actions in one conversation, kept live. Empty until the database has them. */
export function useBotActions(conversationId: string | null): Map<string, BotAction> {
  const [rows, setRows] = useState<Map<string, BotAction>>(() => new Map());
  useEffect(() => {
    setRows(new Map());
    if (!conversationId) return;
    let alive = true;
    const supabase = createClient();
    void settle(supabase.from('family_chat_bot_actions').select('*').eq('conversation_id', conversationId)
      .order('created_at', { ascending: false }).limit(300))
      .then(({ data }) => {
        if (!alive || !data) return;
        setRows((prev) => { const next = new Map(prev); for (const a of data as BotAction[]) if (!next.has(a.id)) next.set(a.id, a); return next; });
      });
    const ch = ownChannel(supabase, `bot-actions:${conversationId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'family_chat_bot_actions', filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          const row = payload.new as BotAction | undefined;
          if (!alive || !row?.id) return;
          setRows((prev) => new Map(prev).set(row.id, row));
        })
      .subscribe();
    return () => { alive = false; void supabase.removeChannel(ch); };
  }, [conversationId]);
  return rows;
}

export async function undoBotAction(actionId: string): Promise<BotAction> {
  const { data, error } = await createClient().rpc('undo_family_chat_bot_action', { p_action_id: actionId });
  if (error || !data) throw error ?? new Error('undo');
  return data as BotAction;
}

/** The signed-in member's switch for their own bot in one conversation. */
export async function readBotMode(familyId: string, memberId: string, conversationId: string): Promise<BotMode> {
  const { data } = await createClient().from('family_chat_bot_settings').select('conversation_id, mode')
    .eq('family_id', familyId).eq('member_id', memberId);
  const rows = (data ?? []) as { conversation_id: string | null; mode: string }[];
  const mode = (rows.find((r) => r.conversation_id === conversationId) ?? rows.find((r) => r.conversation_id === null))?.mode;
  return mode === 'muted' || mode === 'off' ? mode : 'on';
}

export async function saveBotMode(familyId: string, memberId: string, conversationId: string, mode: BotMode): Promise<void> {
  // Update first, insert only when no row exists: the table's uniqueness is
  // NULLS NOT DISTINCT over (member_id, conversation_id), which an upsert's
  // conflict target cannot name.
  const supabase = createClient();
  const updated = await supabase.from('family_chat_bot_settings').update({ mode })
    .eq('family_id', familyId).eq('member_id', memberId).eq('conversation_id', conversationId).select('id');
  if (updated.error) throw updated.error;
  if ((updated.data ?? []).length > 0) return;
  const inserted = await supabase.from('family_chat_bot_settings')
    .insert({ family_id: familyId, member_id: memberId, conversation_id: conversationId, mode }).select('id').single();
  if (inserted.error) throw inserted.error;
}
