// lib/messages/bot/run.ts — each member's bot acts on one new family chat message.
//
// Called once per new human message (the sender's client asks right after the
// send is confirmed; repeats are harmless). For every intent in the message:
//
//   1. the owner is the member the item is for — only that member's bot acts;
//   2. the owner must be in the conversation's audience, because a bot reads
//      only what its member can read. If they are not, the item is handed to
//      the Chief of Staff instead of to another member's bot;
//   3. the owner's own switch for this conversation (on / muted / off) holds;
//   4. policy says act (reversible), approve (a parent's card) or skip, by who
//      the item is for AND who wrote the message: a bot acts alone only on its
//      member's word or a parent's; a guest or caregiver moves no one else's;
//   5. the action is claimed by a unique (message, member, item) key first, so a
//      retry never adds the same event twice;
//   6. the bot leaves a short reply to the message saying what it did, with Undo
//      (muted bots act without the note).
//
// Bots never read or answer bot notes, and never address each other.

import { decide, mayRequestFor, noteFor, type BotDecision } from '@/lib/messages/bot/policy';
import { readIntents, type BotIntent, type ChatMember, type ChatMemberRole } from '@/lib/messages/bot/intents';

export type StoredMessage = { id: string; family_id: string; conversation_id: string; sender_id: string | null; content: string | null; kind: string; deleted_at: string | null; created_at: string };
export type StoredConversation = { id: string; family_id: string; is_family_chat: boolean; participant_ids: string[]; member_ids: string[]; created_by: string | null; is_archived: boolean };
export type StoredMember = { id: string; user_id: string | null; display_name: string; role: string; is_active: boolean };
export type StoredSetting = { member_id: string; conversation_id: string | null; mode: string };

export type ActionRow = {
  family_id: string; conversation_id: string; source_message_id: string; member_id: string;
  kind: string; status: string; summary: string; dedupe_key: string; payload: Record<string, unknown>;
};

export type TargetRow =
  | { table: 'calendar_events'; row: Record<string, unknown> }
  | { table: 'reminders'; row: Record<string, unknown> }
  | { table: 'grocery_items'; row: Record<string, unknown> }
  | { table: 'chore_assignments'; chore: Record<string, unknown>; row: Record<string, unknown> };

export interface BotStore {
  loadMessage(id: string): Promise<StoredMessage | null>;
  loadConversation(id: string): Promise<StoredConversation | null>;
  loadMembers(familyId: string): Promise<StoredMember[]>;
  loadTimeZone(familyId: string): Promise<string>;
  loadSettings(familyId: string, memberIds: string[]): Promise<StoredSetting[]>;
  /** Insert unless (source_message_id, member_id, dedupe_key) exists; null when it did. */
  claimAction(row: ActionRow): Promise<string | null>;
  createTarget(familyId: string, target: TargetRow): Promise<string>;
  createApproval(row: Record<string, unknown>): Promise<string>;
  postNote(row: { family_id: string; conversation_id: string; reply_to_id: string; bot_member_id: string; bot_action_id: string; sender_name: string; content: string }): Promise<string>;
  finishAction(id: string, patch: Record<string, unknown>): Promise<void>;
}

export type BotOutcome = { member_id: string; kind: string; status: string; summary: string; action_id: string | null };

const ROLES: ChatMemberRole[] = ['adult', 'parent', 'teen', 'child', 'caregiver', 'guest'];
const asRole = (r: string): ChatMemberRole => (ROLES.includes(r as ChatMemberRole) ? (r as ChatMemberRole) : 'guest');

export function inAudience(c: StoredConversation, m: StoredMember): boolean {
  if (!m.is_active) return false;
  if (c.is_family_chat) return true;
  return c.participant_ids.includes(m.id) || (m.user_id !== null && c.member_ids.includes(m.user_id))
    || (c.participant_ids.length === 0 && c.member_ids.length === 0 && m.user_id !== null && c.created_by === m.user_id);
}

/** A member's switch: this conversation's setting, else their default, else on. */
export function modeFor(settings: StoredSetting[], memberId: string, conversationId: string): 'on' | 'muted' | 'off' {
  const here = settings.find((s) => s.member_id === memberId && s.conversation_id === conversationId);
  const all = settings.find((s) => s.member_id === memberId && s.conversation_id === null);
  const mode = (here ?? all)?.mode;
  return mode === 'muted' || mode === 'off' ? mode : 'on';
}

function category(title: string): string {
  const t = title.toLowerCase();
  if (/\b(dentist|doctor|orthodontist|pediatrician|checkup|check-up|therapy)\b/.test(t)) return 'medical';
  if (/\b(practice|game|tournament|match|tryouts?|soccer|baseball|basketball|football|hockey|swim|gymnastics|cheer|karate)\b/.test(t)) return 'sports';
  if (/\b(school|class|field trip|conference|graduation|tutoring)\b/.test(t)) return 'school';
  if (/\bbirthday\b/.test(t)) return 'birthday';
  if (/\b(appointment|appt|haircut|vet|interview)\b/.test(t)) return 'appointment';
  return 'family';
}

export function formatter(timeZone: string): (iso: string, allDay?: boolean) => string {
  return (iso, allDay) => {
    try {
      const opts: Intl.DateTimeFormatOptions = allDay
        ? { timeZone, weekday: 'short', month: 'short', day: 'numeric' }
        : { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
      return new Intl.DateTimeFormat('en-US', opts).format(new Date(iso));
    } catch { return iso; }
  };
}

function targetFor(intent: BotIntent, owner: StoredMember, sender: StoredMember, familyId: string, actionId: string, messageId: string): TargetRow | null {
  const createdBy = owner.user_id ?? sender.user_id;
  const key = `bot-chat:${actionId}`;
  switch (intent.kind) {
    case 'calendar_event':
      return { table: 'calendar_events', row: {
        family_id: familyId, title: intent.title, starts_at: intent.startsAt, ends_at: intent.endsAt ?? null,
        all_day: intent.allDay ?? false, assignee_id: intent.forWholeFamily ? null : owner.id, created_by: createdBy,
        category: category(intent.title), description: 'Added from the family chat', idempotency_key: key,
      } };
    case 'reminder':
      return { table: 'reminders', row: {
        family_id: familyId, title: intent.title, remind_at: intent.dueAt, member_id: owner.id,
        related_type: 'family_message', related_id: messageId, created_by: createdBy,
      } };
    case 'grocery_item':
      return { table: 'grocery_items', row: { family_id: familyId, name: intent.title, created_by: createdBy, idempotency_key: key } };
    case 'chore':
      return { table: 'chore_assignments',
        chore: { family_id: familyId, title: intent.title, created_by: sender.user_id, due_at: intent.dueAt ?? null, requires_approval: true },
        row: { family_id: familyId, member_id: owner.id, due_at: intent.dueAt ?? null, idempotency_key: key } };
    default:
      return null;
  }
}

function actionPayload(intent: BotIntent): Record<string, unknown> {
  return {
    title: intent.title, starts_at: intent.startsAt ?? null, ends_at: intent.endsAt ?? null, all_day: intent.allDay ?? false,
    due_at: intent.dueAt ?? null, amount_cents: intent.amountCents ?? null, for_whole_family: intent.forWholeFamily,
  };
}

export async function runMemberBots(store: BotStore, messageId: string, now = new Date()): Promise<BotOutcome[]> {
  const message = await store.loadMessage(messageId);
  // Bots act on what people write: never on a bot note, a deleted message, or a system post.
  if (!message || message.deleted_at || !message.sender_id || !['text', 'announcement'].includes(message.kind) || !message.content?.trim()) return [];
  const conversation = await store.loadConversation(message.conversation_id);
  if (!conversation || conversation.family_id !== message.family_id || conversation.is_archived) return [];
  const members = (await store.loadMembers(message.family_id)).filter((m) => m.is_active);
  const senderRow = members.find((m) => m.user_id === message.sender_id);
  if (!senderRow || !inAudience(conversation, senderRow)) return [];
  const timeZone = await store.loadTimeZone(message.family_id);
  const chat: ChatMember[] = members.map((m) => ({ id: m.id, userId: m.user_id, name: m.display_name, role: asRole(m.role) }));
  const sender = chat.find((m) => m.id === senderRow.id)!;
  const intents = readIntents({ text: message.content, sender, members: chat, now, timeZone });
  if (!intents.length) return [];
  const settings = await store.loadSettings(message.family_id, [...new Set(intents.map((i) => i.forMemberId))]);
  const fmt = formatter(timeZone);
  const outcomes: BotOutcome[] = [];

  for (const intent of intents) {
    const ownerRow = members.find((m) => m.id === intent.forMemberId);
    const owner = chat.find((m) => m.id === intent.forMemberId);
    if (!ownerRow || !owner) continue;
    // A guest or caregiver never sets someone else's bot, or the Chief of
    // Staff, to work — not even a handoff.
    if (!mayRequestFor(owner, sender)) continue;
    const first = owner.name.split(' ')[0];

    // The person is not in this conversation: their bot cannot read it, and no
    // other member's bot works for them. Hand it to the Chief of Staff.
    if (!inAudience(conversation, ownerRow)) {
      const summary = `Passed "${intent.title}" to the Chief of Staff for ${first}, who isn't in this chat.`;
      const id = await store.claimAction({ family_id: message.family_id, conversation_id: conversation.id, source_message_id: message.id,
        member_id: owner.id, kind: 'handoff', status: 'handed_off', summary, dedupe_key: intent.dedupeKey,
        payload: { intended_kind: intent.kind, ...actionPayload(intent) } });
      if (id) {
        const sendersMode = modeFor(settings, sender.id, conversation.id);
        if (sendersMode === 'on') {
          const note = await store.postNote({ family_id: message.family_id, conversation_id: conversation.id, reply_to_id: message.id,
            bot_member_id: sender.id, bot_action_id: id, sender_name: `${sender.name.split(' ')[0]}'s bot`, content: summary }).catch(() => null);
          if (note) await store.finishAction(id, { note_message_id: note });
        }
      }
      outcomes.push({ member_id: owner.id, kind: 'handoff', status: id ? 'handed_off' : 'duplicate', summary, action_id: id });
      continue;
    }

    const mode = modeFor(settings, owner.id, conversation.id);
    if (mode === 'off') { outcomes.push({ member_id: owner.id, kind: intent.kind, status: 'bot_off', summary: intent.title, action_id: null }); continue; }
    const decision: BotDecision = decide(intent, owner, sender);
    if (decision.outcome === 'skip') continue;
    const summary = noteFor(intent, owner, decision, fmt).slice(0, 280);
    const actionId = await store.claimAction({ family_id: message.family_id, conversation_id: conversation.id, source_message_id: message.id,
      member_id: owner.id, kind: intent.kind, status: 'failed', summary, dedupe_key: intent.dedupeKey, payload: actionPayload(intent) });
    if (!actionId) { outcomes.push({ member_id: owner.id, kind: intent.kind, status: 'duplicate', summary, action_id: null }); continue; }

    try {
      if (decision.outcome === 'approve') {
        const approvalId = await store.createApproval({
          family_id: message.family_id, domain: 'family_chat', capability: 'automate', requested_by_kind: 'ai',
          requested_by_member_id: owner.id, agent: 'member_bot', title: `${first}'s bot: ${intent.title}`.slice(0, 200),
          summary: `From the family chat: "${intent.evidence}"`.slice(0, 2000),
          payload: { source: 'family_chat_bot', conversation_id: conversation.id, message_id: message.id, action_id: actionId, reason: decision.reason, action: { kind: intent.kind, ...actionPayload(intent) } },
          amount_cents: intent.amountCents ?? null, approval_model: 'single', required_approvals: 1, priority: 'normal',
        });
        await store.finishAction(actionId, { status: 'awaiting_approval', approval_request_id: approvalId });
        outcomes.push({ member_id: owner.id, kind: intent.kind, status: 'awaiting_approval', summary, action_id: actionId });
      } else {
        const target = targetFor(intent, ownerRow, senderRow, message.family_id, actionId, message.id);
        if (!target) throw new Error('no target');
        const targetId = await store.createTarget(message.family_id, target);
        await store.finishAction(actionId, { status: 'done', target_table: target.table, target_id: targetId,
          ...(target.table === 'chore_assignments' ? { payload: { ...actionPayload(intent), chore_created: true } } : {}) });
        outcomes.push({ member_id: owner.id, kind: intent.kind, status: 'done', summary, action_id: actionId });
      }
    } catch {
      await store.finishAction(actionId, { status: 'failed' }).catch(() => undefined);
      outcomes.push({ member_id: owner.id, kind: intent.kind, status: 'failed', summary, action_id: actionId });
      continue;
    }

    if (mode === 'on') {
      try {
        const noteId = await store.postNote({ family_id: message.family_id, conversation_id: conversation.id, reply_to_id: message.id,
          bot_member_id: owner.id, bot_action_id: actionId, sender_name: `${first}'s bot`, content: summary });
        await store.finishAction(actionId, { note_message_id: noteId });
      } catch { /* the action stands; its note is cosmetic */ }
    }
  }
  return outcomes;
}
