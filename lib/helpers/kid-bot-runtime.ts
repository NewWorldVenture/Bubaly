// lib/helpers/kid-bot-runtime.ts — a child's or teen's chat with their own bot
// while a helper is in charge (server only).
//
// The bot server cannot read this database, so this is where the helper rules
// in ./kid-bot.ts meet the real chat (app/api/bot/chat):
//
//   loadPassesCoveringChild  the family's passes that name this child and have
//                            not ended, read with the service role and scoped
//                            to the family; ./kid-bot.ts then keeps the ones in
//                            force now (passIsUsable, and started).
//   prepareKidTurn           decides each message without a model: a code word
//                            is checked here and never sent to the bot; a worry
//                            about the helper goes to the parents first; the
//                            bot gets only the helper's first name, kind and
//                            end time in the family's time.
//
// The helper is never told anything: the parents' notification goes to the
// family's managers, and the log row is of kind 'child_concern', which the
// helper's card never reads.

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, MemberRole } from '@/lib/database.types';
import { SOURCE_MESSAGES, translate, type Messages } from '@/lib/i18n/messages';
import { notify } from '@/lib/services/notifications';
import { systemScopeForFamily } from '@/lib/services/scope';
import {
  codeWordInMessage, helpersLookingAfter, kidBotFactsForBot, planKidTurn, type KidBotLine, type KidBotMemberContext,
} from './kid-bot';
import type { HelperPassRow } from './pass';

type DB = SupabaseClient<Database>;

export type KidTurn =
  /** Answer the child here; the message does not go to the bot. */
  | { kind: 'answer'; text: string }
  /** Send to the bot with this context; `parentsTold` means a worry was already passed on. */
  | { kind: 'bot'; member: KidBotMemberContext; fallback: string | null };

export function isKidRole(role: MemberRole | null | undefined): role is 'child' | 'teen' {
  return role === 'child' || role === 'teen';
}

const PASS_COLUMNS =
  'id, family_id, template, helper_name, covered_member_ids, sections, starts_at, ends_at, code_word, parent_note, revoked_at, ended_by_helper_at';

/**
 * Passes of this family that name this child and have not ended, or null when
 * the read failed. The code word is read so it can be checked here; it never
 * leaves this server.
 */
export async function loadPassesCoveringChild(
  db: DB,
  familyId: string,
  childMemberId: string,
  now: Date = new Date(),
): Promise<HelperPassRow[] | null> {
  const { data, error } = await db
    .from('helper_passes')
    .select(PASS_COLUMNS)
    .eq('family_id', familyId)
    .contains('covered_member_ids', [childMemberId])
    .is('revoked_at', null)
    .is('ended_by_helper_at', null)
    .gt('ends_at', now.toISOString())
    .order('ends_at', { ascending: true })
    .limit(20);
  if (error) {
    console.error('[kid-bot] pass read failed', { code: (error as { code?: string }).code });
    return null;
  }
  return ((data ?? []) as unknown as HelperPassRow[]).filter((p) => p.family_id === familyId);
}

const firstName = (s: string) => s.trim().split(/\s+/)[0] || s.trim();

function say(messages: Messages, lines: readonly KidBotLine[]): string {
  return lines.map((l) => translate(messages, l.key, l.vars)).join(' ');
}

type ParentNotice = 'concern' | 'wrong_code_word' | 'nobody_in_charge';

const NOTICE_TITLE: Record<ParentNotice, string> = {
  concern: 'kidBotHelper.notifyConcernTitle',
  wrong_code_word: 'kidBotHelper.notifyWrongCodeWordTitle',
  nobody_in_charge: 'kidBotHelper.notifyNobodyInChargeTitle',
};

/**
 * Tell the family's parents and adults, urgently, and log it on each pass in
 * force. Never the helper: the notice goes to managers, and 'child_concern'
 * rows are not on the helper's card. A wrong or checked code word is never
 * written down. Best-effort; never throws; answers whether a notice landed.
 */
export async function tellParentsAboutChild(
  db: DB,
  input: {
    familyId: string;
    childName: string;
    passes: readonly Pick<HelperPassRow, 'id' | 'family_id' | 'helper_name'>[];
    notice: ParentNotice;
    /** The child's own words, for a worry; nothing for a code word. */
    words: string | null;
  },
): Promise<boolean> {
  try {
    const eventIds: string[] = [];
    for (const pass of input.passes) {
      const { data, error } = await db.from('helper_pass_events').insert({
        pass_id: pass.id,
        family_id: input.familyId,
        kind: 'child_concern',
        topic: input.notice === 'concern' ? null : input.notice.slice(0, 40),
        detail: input.words ? input.words.slice(0, 500) : null,
      }).select('id').single();
      if (error) console.error('[kid-bot] concern not logged', { code: (error as { code?: string }).code });
      else if (data?.id) eventIds.push(data.id as string);
    }
    const scope = await systemScopeForFamily(db, input.familyId);
    if (!scope) return false;
    const helper = input.passes[0]?.helper_name ? firstName(input.passes[0].helper_name) : '';
    const sent = await notify(scope, {
      recipients: 'managers',
      type: 'system',
      title: translate(SOURCE_MESSAGES, NOTICE_TITLE[input.notice], { child: input.childName, name: helper }),
      body: input.words ? input.words.slice(0, 500) : null,
      // Each worry is its own notice: keyed by its log row when one was written.
      relatedType: eventIds[0] ? 'helper_pass_events' : 'helper_passes',
      relatedId: eventIds[0] ?? null,
      urgent: true,
    });
    if (!sent.ok) {
      console.error('[kid-bot] parent notification not written', { notice: input.notice });
      return false;
    }
    return sent.data.created + sent.data.duplicates > 0;
  } catch (e) {
    console.error('[kid-bot] parent notification threw', { error: e instanceof Error ? e.message : 'unknown' });
    return false;
  }
}

/**
 * What to do with one message a child or teen sends their own bot. When the
 * passes cannot be read, a code word is not judged (a failed read must not
 * read as "nobody is in charge"): the child is told it can't be checked now,
 * and any other message goes on to the bot with no helper facts.
 */
export async function prepareKidTurn(
  db: DB,
  input: {
    familyId: string;
    timeZone: string | null;
    member: { id: string; role: 'child' | 'teen'; displayName: string };
    text: string;
    messages: Messages;
    now?: Date;
  },
): Promise<KidTurn> {
  const now = input.now ?? new Date();
  const read = await loadPassesCoveringChild(db, input.familyId, input.member.id, now);
  if (!read && codeWordInMessage(input.text).asked) {
    return { kind: 'answer', text: say(input.messages, [{ key: 'kidBotHelper.cantCheckNow' }, { key: 'kidBotHelper.youCanAlwaysCall' }]) };
  }
  const passes = read ?? [];
  const plan = planKidTurn(passes, input.member.id, input.text, now);
  const live = helpersLookingAfter(passes, input.member.id, now);
  const livePasses = passes.filter((p) => live.some((f) => f.passId === p.id));
  const childName = firstName(input.member.displayName);
  let parentsTold = false;
  if (plan.concern) {
    parentsTold = await tellParentsAboutChild(db, {
      familyId: input.familyId, childName, passes: livePasses, notice: 'concern', words: input.text,
    });
  }
  if (plan.kind === 'answer') {
    if (plan.tellParents) {
      await tellParentsAboutChild(db, {
        familyId: input.familyId, childName, passes: livePasses, notice: plan.tellParents, words: null,
      });
    }
    return { kind: 'answer', text: say(input.messages, plan.lines) };
  }
  return {
    kind: 'bot',
    member: {
      kind: input.member.role,
      helpers: kidBotFactsForBot(plan.facts, input.timeZone || 'UTC'),
      ...(plan.concern ? { parentsTold } : {}),
    },
    // If the bot cannot answer a worried child, they still hear that their parents know.
    fallback: plan.concern
      ? say(input.messages, [{ key: 'kidBotHelper.tellingParents' }, { key: 'kidBotHelper.youCanAlwaysCall' }])
      : null,
  };
}
