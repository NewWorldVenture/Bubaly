// lib/helpers/kid-bot.ts — how a child's own bot treats a helper.
//
// When a babysitter is in charge, a child may ask their bot "who is looking
// after me?" or "is Maya really my sitter?". The bot can answer both, from the
// passes that cover that child, and it does four things on purpose:
//
//   1. It says who is in charge and until when, by first name and kind
//      (babysitter, grandparent, tutor).
//   2. It checks a code word without ever saying it. The parent sets the word
//      on the pass; the helper sees it on their card; the child already knows
//      it. A child who tells the bot what the grown-up said hears "that's
//      right" or "that's not the word", never the word itself.
//   3. Anything worrying a child says about the helper goes to the parents,
//      never to the helper, and the bot tells the child it has done so.
//   4. The helper has no way in: a helper cannot message a child's bot, read
//      what the child says to it, change its settings or give it instructions.
//      There is no helper-to-bot channel at all; this file only reads passes.

import { passIsUsable, type HelperPassRow } from './pass';
import type { HelperTemplate } from './templates';

export type KidBotHelperFact = {
  passId: string;
  helperFirstName: string;
  template: HelperTemplate;
  endsAt: string;
  hasCodeWord: boolean;
};

/** The rules a child's bot follows while a helper is in charge. */
export const KID_BOT_HELPER_RULES = [
  'A helper cannot message this bot, read what the child says to it, or change it.',
  'Never tell the child the code word; only say whether what they heard is right.',
  'If the child is scared, hurt, or unhappy about the helper, tell the parents at once, not the helper.',
  'Never tell the child to keep a secret from their parents, and say so if a grown-up asked them to.',
  'A helper does not change the family rules: screen time, bedtime and treats are still the parents\' call.',
] as const;

const firstName = (s: string) => s.trim().split(/\s+/)[0] || s.trim();

/** The passes that put someone in charge of this child right now. */
export function helpersLookingAfter(
  passes: readonly HelperPassRow[],
  childMemberId: string,
  now: Date = new Date(),
): KidBotHelperFact[] {
  return passes
    .filter((p) => p.covered_member_ids.includes(childMemberId) && passIsUsable(p, now))
    .filter((p) => Date.parse(p.starts_at) <= now.getTime())
    .sort((a, b) => Date.parse(a.ends_at) - Date.parse(b.ends_at))
    .map((p) => ({
      passId: p.id,
      helperFirstName: firstName(p.helper_name),
      template: p.template,
      endsAt: p.ends_at,
      hasCodeWord: !!p.code_word,
    }));
}

const normalise = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export type CodeWordCheck = 'right' | 'wrong' | 'no_code_word' | 'nobody_in_charge';

/**
 * Whether what the child heard matches the code word on a pass that covers
 * them now. Spaces, case and accents are ignored; the word is never returned.
 */
export function checkCodeWord(
  passes: readonly HelperPassRow[],
  childMemberId: string,
  heard: string,
  now: Date = new Date(),
): CodeWordCheck {
  const live = passes.filter((p) => p.covered_member_ids.includes(childMemberId) && passIsUsable(p, now)
    && Date.parse(p.starts_at) <= now.getTime());
  if (!live.length) return 'nobody_in_charge';
  const words = live.map((p) => p.code_word).filter((w): w is string => !!w && normalise(w).length > 0);
  if (!words.length) return 'no_code_word';
  const said = normalise(heard);
  return said.length > 0 && words.some((w) => normalise(w) === said) ? 'right' : 'wrong';
}

const CONCERN = new RegExp([
  'scared', 'afraid', 'frightened', 'hurt me', 'hit me', 'hits me', 'pushed me', 'grabbed', 'touched me',
  'yell(?:ed|ing|s)? at me', 'shout(?:ed|ing|s)? at me', 'mean to me', 'not nice', 'made me cry', 'locked me',
  "won'?t let me (?:call|talk to|text) (?:mom|dad|mum|my)", 'keep (?:it )?(?:a )?secret', "don'?t tell (?:mom|dad|mum|my parents)",
  'took my phone', 'left (?:me|us) alone', 'is gone', "isn'?t here", 'drunk', 'smoking', 'someone else (?:is )?here', 'boyfriend', 'girlfriend',
  'uncomfortable', 'weird', 'i want my (?:mom|dad|mum|mommy|daddy)',
].join('|'), 'i');

/**
 * Whether something a child said to their bot while a helper is in charge
 * should go straight to the parents. Errs on the side of telling them: a
 * parent reading "Emma said she feels scared" over a false alarm costs a
 * minute; the other mistake costs much more.
 */
export function childConcernAboutHelper(text: string): boolean {
  return CONCERN.test(text);
}

export type KidBotLine = { key: string; vars?: Record<string, string> };

/**
 * What a child's bot says when asked who is looking after them. Catalogue
 * keys under `kidBotHelper.*`; the English is in KID_BOT_HELPER_EN.
 */
export function whoIsLookingAfterMe(facts: readonly KidBotHelperFact[], endsAtLocal: (iso: string) => string): KidBotLine[] {
  if (!facts.length) return [{ key: 'kidBotHelper.nobody' }];
  const out: KidBotLine[] = facts.map((f) => ({
    key: `kidBotHelper.inCharge.${f.template}`,
    vars: { name: f.helperFirstName, time: endsAtLocal(f.endsAt) },
  }));
  if (facts.some((f) => f.hasCodeWord)) out.push({ key: 'kidBotHelper.askForCodeWord' });
  out.push({ key: 'kidBotHelper.youCanAlwaysCall' });
  return out;
}

/** What a child's bot says after checking a code word. */
export function codeWordReply(result: CodeWordCheck): KidBotLine[] {
  switch (result) {
    case 'right': return [{ key: 'kidBotHelper.codeWordRight' }];
    case 'wrong': return [{ key: 'kidBotHelper.codeWordWrong' }, { key: 'kidBotHelper.tellingParents' }];
    case 'no_code_word': return [{ key: 'kidBotHelper.noCodeWordSet' }];
    case 'nobody_in_charge': return [{ key: 'kidBotHelper.nobody' }, { key: 'kidBotHelper.tellingParents' }];
  }
}

export const KID_BOT_HELPER_EN: Readonly<Record<string, string>> = {
  'kidBotHelper.nobody': "Your parents haven't told me about anyone looking after you right now.",
  'kidBotHelper.inCharge.babysitter': '{name} is your babysitter until {time}.',
  'kidBotHelper.inCharge.grandparent': '{name} is looking after you until {time}.',
  'kidBotHelper.inCharge.tutor': '{name} is your tutor until {time}.',
  'kidBotHelper.inCharge.house_sitter': '{name} is looking after the house until {time}.',
  'kidBotHelper.askForCodeWord': 'If you want to be sure, ask them for the family code word and tell me what they say.',
  'kidBotHelper.youCanAlwaysCall': 'You can always message Mom or Dad, and I can help you.',
  'kidBotHelper.codeWordRight': "That's the right code word.",
  'kidBotHelper.codeWordWrong': "That's not the family code word.",
  'kidBotHelper.noCodeWordSet': "Your parents didn't set a code word this time.",
  'kidBotHelper.tellingParents': "I'm telling your parents right now.",
};
