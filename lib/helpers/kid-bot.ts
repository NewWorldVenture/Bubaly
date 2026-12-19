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

/**
 * Whether a child's message is about the code word, and what they heard if
 * they say. "The code word is pineapple", "is pineapple the code word?" and
 * "Maya said the code word is pineapple" give the heard word; "what's the code
 * word?" asks for it and gives none. Such a message never goes to the bot, so
 * a word the child typed is never kept in its history.
 */
export function codeWordInMessage(text: string): { asked: boolean; heard: string | null } {
  const plain = text.replace(/[“”«»„]/g, '"').replace(/[‘’]/g, "'").trim();
  if (!CODE_WORD.test(plain)) return { asked: false, heard: null };
  for (const pattern of HEARD) {
    const m = plain.match(pattern);
    const heard = m?.[1] ? cleanHeard(m[1]) : null;
    if (heard) return { asked: true, heard };
  }
  return { asked: true, heard: null };
}

const WORD = String.raw`(?:family\s+)?(?:code\s?word|secret\s+word|safe\s+word|codewort|palabra\s+clave|mot\s+de\s+code|parola\s+in\s+codice)`;
const CODE_WORD = new RegExp(String.raw`\b${WORD}\b`, 'i');
const IS = String.raw`(?:(?:is|was|ist|war|es|era|est|\u00e9tait|\u00e8)(?![\w'])|[=:])`;
const HEARD: readonly RegExp[] = [
  // "is pineapple the code word?"
  new RegExp(String.raw`^(?:is|was)\s+"?([^"?]+?)"?\s+(?:really\s+)?(?:the|our|my)\s+(?:right\s+)?${WORD}\b`, 'i'),
  // "she said pineapple is the code word"
  new RegExp(String.raw`\b(?:said|says|told\s+me)\s+"?([^"]+?)"?\s+(?:is|was)\s+(?:the|our)\s+${WORD}\b`, 'i'),
  // "is the code word pineapple?"
  new RegExp(String.raw`^(?:is|was)\s+(?:the|our)\s+${WORD}\s+"?([^"?]+?)"?\s*\??$`, 'i'),
  // "the code word is pineapple", "Maya said the code word was "pineapple""
  new RegExp(String.raw`${WORD}\s*${IS}\s*"?([^"?!.]+)"?`, 'i'),
  // "code word: pineapple" or "code word "pineapple""
  new RegExp(String.raw`${WORD}\s+"([^"]+)"`, 'i'),
];
const NOT_A_WORD = /^(?:what|which|it|that|this|wrong|right|correct|secret|a secret|again|\?)$/i;

function cleanHeard(raw: string): string | null {
  const w = raw.replace(/^["'\s]+|["'\s.!?,]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!w || w.length > 40 || w.split(' ').length > 4 || NOT_A_WORD.test(w)) return null;
  return w;
}

/**
 * The facts a child's own bot gets about who is looking after them: first
 * name, kind of helper and the end time written in the family's own time.
 * Never the code word, the pass id, the token or anything else on the pass.
 */
export function kidBotFactsForBot(
  facts: readonly KidBotHelperFact[],
  timeZone: string,
): KidBotMemberContext['helpers'] {
  return facts.slice(0, 5).map((f) => ({
    firstName: f.helperFirstName.replace(/[<>\p{Cc}\p{Cf}]/gu, '').slice(0, 40) || '?',
    kind: f.template,
    until: endsAtInZone(f.endsAt, timeZone),
  }));
}

/** "Sat 9:00 PM" in the family's zone; UTC when the zone cannot be read. */
export function endsAtInZone(iso: string, timeZone: string): string {
  const at = new Date(iso);
  const opts: Intl.DateTimeFormatOptions = { weekday: 'short', hour: 'numeric', minute: '2-digit' };
  try {
    return new Intl.DateTimeFormat('en-US', { ...opts, timeZone: timeZone || 'UTC' }).format(at);
  } catch {
    return new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' }).format(at) + ' UTC';
  }
}

/**
 * What a child's or teen's message carries to their own bot on the bot server
 * (Bubaly_Bot's kid-bot rules): who they are and who is looking after them.
 * Never the code word, a pass id, a token, or anything else on a pass.
 */
export type KidBotMemberContext = {
  kind: 'child' | 'teen';
  helpers: { firstName: string; kind: HelperTemplate; until: string }[];
  /** The parents were already told about a worry in this message. */
  parentsTold?: boolean;
};

/** What happens to one message a child or teen sends their own bot. */
export type KidTurnPlan =
  /** Answered here: a code word check, or a request for the word. Never sent to the bot. */
  | { kind: 'answer'; lines: KidBotLine[]; tellParents: 'wrong_code_word' | 'nobody_in_charge' | null; concern: boolean }
  /** Sent to the bot with the helper facts; `concern` means the parents are told first. */
  | { kind: 'bot'; facts: KidBotHelperFact[]; concern: boolean };

/**
 * Decides, without a model, what happens to a child's message: a code word is
 * checked here and never reaches the bot; a worry about a helper in charge
 * goes to the parents (and then to the bot, which is told the parents know);
 * anything else goes to the bot with who is in charge and until when.
 */
export function planKidTurn(
  passes: readonly HelperPassRow[],
  childMemberId: string,
  text: string,
  now: Date = new Date(),
): KidTurnPlan {
  const facts = helpersLookingAfter(passes, childMemberId, now);
  const concern = facts.length > 0 && childConcernAboutHelper(text);
  const code = codeWordInMessage(text);
  if (code.heard) {
    const result = checkCodeWord(passes, childMemberId, code.heard, now);
    const lines = codeWordReply(result);
    const tellParents = result === 'wrong' ? 'wrong_code_word' : result === 'nobody_in_charge' ? 'nobody_in_charge' : null;
    if (concern && !tellParents) lines.push({ key: 'kidBotHelper.tellingParents' });
    return { kind: 'answer', lines, tellParents, concern };
  }
  if (code.asked) {
    const lines: KidBotLine[] = [{ key: 'kidBotHelper.cantSayCodeWord' }];
    if (concern) lines.push({ key: 'kidBotHelper.tellingParents' });
    return { kind: 'answer', lines, tellParents: null, concern };
  }
  return { kind: 'bot', facts, concern };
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
  'kidBotHelper.cantCheckNow': "I can't check that right now.",
  'kidBotHelper.cantSayCodeWord': "I can't tell you the code word. If a grown-up tells you one, tell me what they said and I'll check it.",
  'kidBotHelper.notifyConcernTitle': '{child} said something worrying about {name}',
  'kidBotHelper.notifyWrongCodeWordTitle': '{child} was given the wrong code word by {name}',
  'kidBotHelper.notifyNobodyInChargeTitle': '{child} checked a code word, but no helper is looking after them',
};
