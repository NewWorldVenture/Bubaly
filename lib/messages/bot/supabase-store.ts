// lib/messages/bot/supabase-store.ts — the member bots' store, over the
// service-role client. SERVER ONLY. The route that calls it has already
// checked that the signed-in person sent the message; everything after that
// is bounded by run.ts (owner's audience, owner's switch, policy).

import type { SupabaseClient } from '@supabase/supabase-js';
import { ensureDefaultGroceryListId } from '@/lib/services/groceries';
import type { ActionRow, BotStore, StoredConversation, StoredMember, StoredMessage, StoredSetting, TargetRow } from '@/lib/messages/bot/run';

const DUPLICATE = '23505';

export function supabaseBotStore(client: unknown): BotStore {
  const db = client as SupabaseClient;
  const one = async <R>(q: PromiseLike<{ data: R | null; error: { message: string } | null }>): Promise<R | null> => {
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data;
  };

  return {
    async loadMessage(id) {
      return one<StoredMessage>(db.from('family_messages')
        .select('id, family_id, conversation_id, sender_id, content, kind, deleted_at, created_at').eq('id', id).maybeSingle());
    },
    async loadConversation(id) {
      const row = await one<Record<string, unknown>>(db.from('family_conversations').select('*').eq('id', id).maybeSingle());
      if (!row) return null;
      return {
        id: String(row.id), family_id: String(row.family_id), is_family_chat: row.is_family_chat === true,
        participant_ids: (row.participant_ids as string[] | null) ?? [], member_ids: (row.member_ids as string[] | null) ?? [],
        created_by: (row.created_by as string | null) ?? null, is_archived: row.is_archived === true,
      } satisfies StoredConversation;
    },
    async loadMembers(familyId) {
      return (await one<StoredMember[]>(db.from('family_members')
        .select('id, user_id, display_name, role, is_active').eq('family_id', familyId))) ?? [];
    },
    async loadTimeZone(familyId) {
      const row = await one<{ timezone: string | null }>(db.from('families').select('timezone').eq('id', familyId).maybeSingle());
      return row?.timezone || 'UTC';
    },
    async loadSettings(familyId, memberIds) {
      if (!memberIds.length) return [];
      return (await one<StoredSetting[]>(db.from('family_chat_bot_settings')
        .select('member_id, conversation_id, mode').eq('family_id', familyId).in('member_id', memberIds))) ?? [];
    },
    async claimAction(row: ActionRow) {
      const { data, error } = await db.from('family_chat_bot_actions').insert(row).select('id').single();
      if (error) { if ((error as { code?: string }).code === DUPLICATE) return null; throw new Error(error.message); }
      return (data as { id: string }).id;
    },
    async createTarget(familyId, target: TargetRow) {
      if (target.table === 'chore_assignments') {
        const chore = await one<{ id: string }>(db.from('chores').insert(target.chore).select('id').single());
        const row = await one<{ id: string }>(db.from('chore_assignments').insert({ ...target.row, chore_id: chore!.id }).select('id').single());
        return row!.id;
      }
      if (target.table === 'grocery_items') {
        // The family's one default list, made under 0443's lock where it exists.
        const list = await ensureDefaultGroceryListId(client as Parameters<typeof ensureDefaultGroceryListId>[0], familyId, (target.row.created_by as string | null) ?? null);
        if (list.error || !list.id) throw new Error('grocery list');
        const row = await one<{ id: string }>(db.from('grocery_items').insert({ ...target.row, list_id: list.id }).select('id').single());
        return row!.id;
      }
      const row = await one<{ id: string }>(db.from(target.table).insert(target.row).select('id').single());
      return row!.id;
    },
    async createApproval(row) {
      return (await one<{ id: string }>(db.from('approval_requests').insert(row).select('id').single()))!.id;
    },
    async postNote(row) {
      const inserted = await one<{ id: string }>(db.from('family_messages').insert({
        family_id: row.family_id, conversation_id: row.conversation_id, reply_to_id: row.reply_to_id,
        kind: 'bot_note', sender_id: null, sender_name: row.sender_name, content: row.content,
        bot_member_id: row.bot_member_id, bot_action_id: row.bot_action_id,
      }).select('id').single());
      return inserted!.id;
    },
    async finishAction(id, patch) {
      const { data, error } = await db.from('family_chat_bot_actions').update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', id).select('id').maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error('bot action vanished before it could be finished');
    },
  };
}
