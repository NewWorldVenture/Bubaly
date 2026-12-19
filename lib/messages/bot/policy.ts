// lib/messages/bot/policy.ts — what a member's bot may do on its own.
//
// Three answers:
//   act      — safe and reversible: the bot does it, leaves a short note with
//              Undo. Adding an event, a reminder, a chore, a grocery item.
//   approve  — a parent's yes first: anything that spends money, shares health
//              details outside the household, or that a child's permissions
//              do not cover. The bot files an approval card and waits.
//   skip     — nothing to do (e.g. a guest's bot does not act in the family's
//              chat, and nobody's bot takes orders from a guest).
//
// The owner is the member the item is for: only that member's bot acts, and it
// acts on its own only on its member's word or a parent's (a parent or adult
// who manages the family, as can_manage_family). A sibling's request for
// someone else waits for a parent's yes; a guest or caregiver never moves
// another member's bot at all.

import type { BotIntent, ChatMember } from '@/lib/messages/bot/intents';

export type BotDecision = { outcome: 'act' | 'approve' | 'skip'; reason: string };

const isKid = (m: ChatMember) => m.role === 'child';
const isGrownUp = (m: ChatMember) => m.role === 'parent' || m.role === 'adult';
const isOutsider = (m: ChatMember) => m.role === 'guest' || m.role === 'caregiver';

/** The owner's bot takes this sender's word as its member's own: the member, or a parent/adult. */
export function speaksFor(owner: ChatMember, sender: ChatMember): boolean {
  return sender.id === owner.id || isGrownUp(sender);
}

/** A guest or caregiver never sets another member's bot (or the Chief of Staff) to work. */
export function mayRequestFor(owner: ChatMember, sender: ChatMember): boolean {
  return speaksFor(owner, sender) || !isOutsider(sender);
}

export function decide(intent: BotIntent, owner: ChatMember, sender: ChatMember): BotDecision {
  if (owner.role === 'guest') return { outcome: 'skip', reason: 'guest' };
  if (!mayRequestFor(owner, sender)) return { outcome: 'skip', reason: 'sender_not_allowed' };
  const ownWord = speaksFor(owner, sender);
  switch (intent.kind) {
    case 'purchase':
      return { outcome: 'approve', reason: 'spending' };
    case 'share':
      return { outcome: 'approve', reason: 'health_share' };
    case 'calendar_event':
      if (isKid(owner) && !isGrownUp(sender)) return { outcome: 'approve', reason: 'child_calendar' };
      if (!ownWord) return { outcome: 'approve', reason: 'sibling_request' };
      return { outcome: 'act', reason: 'reversible' };
    case 'chore':
      // A grown-up assigning a chore is normal; a sibling assigning one is not.
      if (!ownWord) return { outcome: 'approve', reason: 'sibling_assignment' };
      return { outcome: 'act', reason: 'reversible' };
    case 'reminder':
    case 'grocery_item':
      // An approved reminder is not carried out by the approval trigger, so a
      // sibling's reminder for someone else is not filed at all.
      if (!ownWord) return { outcome: 'skip', reason: 'sender_not_allowed' };
      return { outcome: 'act', reason: 'reversible' };
    default:
      return { outcome: 'skip', reason: 'unknown' };
  }
}

/** The short line the bot leaves in the chat. */
export function noteFor(intent: BotIntent, owner: ChatMember, decision: BotDecision, fmt: (iso: string, allDay?: boolean) => string): string {
  const who = owner.name.split(' ')[0];
  const when = intent.startsAt ? ` ${fmt(intent.startsAt, intent.allDay)}` : intent.dueAt ? ` for ${fmt(intent.dueAt)}` : '';
  if (decision.outcome === 'approve') {
    const why = decision.reason === 'spending' ? 'it involves spending'
      : decision.reason === 'health_share' ? 'it shares health details outside the family'
      : decision.reason === 'child_calendar' ? `${who}'s calendar changes need a parent's OK`
      : decision.reason === 'sibling_request' ? `${who}'s bot takes requests only from ${who} or a parent`
      : `a parent assigns ${who}'s chores`;
    return `Asked a parent to approve "${intent.title}", because ${why}. Nothing happens until then.`;
  }
  switch (intent.kind) {
    case 'calendar_event': return intent.forWholeFamily ? `Added "${intent.title}"${when} to the family calendar.` : `Added "${intent.title}"${when} to ${who}'s calendar.`;
    case 'reminder': return `Set a reminder for ${who}: "${intent.title}"${when}.`;
    case 'chore': return `Gave ${who} a chore: "${intent.title}"${when}.`;
    case 'grocery_item': return `Added ${intent.title} to the grocery list.`;
    default: return intent.title;
  }
}
