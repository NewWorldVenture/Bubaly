// lib/helpers/answer.ts — the Chief of Staff, answering a helper.
//
// A babysitter asks "what time is bedtime?", "can Emma have peanut butter?",
// "what's the wifi?". The answer comes from the helper's card and nothing
// else: no model, no tool, no other table. That keeps it free, instant and
// unable to say anything the parent did not put on the card.
//
// Three rules shape every answer:
//   1. Danger first. A question that sounds like an emergency gets the local
//      emergency number before anything else, then the home address and the
//      parents' phones, and the route tells the parents at once.
//   2. Never a false "it's fine". No allergies on file is said as exactly
//      that, with "ask the parents if you're unsure", never as "no allergies".
//   3. Not on the card means "I'll ask the parents", never a guess.
//
// Lines are catalogue keys under `helperAnswer.*` (lib/i18n/messages), with
// the card's own words as values, so a helper reads them in their language.

import type { HelperAnswer, HelperCard, HelperChild, HelperLine, HelperTopic } from './types';
import type { HelperSection } from './templates';

// ── Recognising the question ─────────────────────────────────────────────────

const DANGER = new RegExp([
  "not breathing", "can'?t breathe", "cannot breathe", "trouble breathing", "stopped breathing",
  "chok(?:e|es|ing|ed)", "unconscious", "passed out", "won'?t wake", "not waking", "unresponsive",
  "seizure", "convuls", "bleeding", "anaphyla", "epi-?pen", "throat (?:is )?(?:closing|swelling)",
  "swelling up", "lips? (?:are |is )?swelling", "allergic reaction", "poison", "swallowed",
  "hit (?:his|her|their|my) head", "head injury", "broke(?:n)? (?:his|her|their|an?)? ?(?:arm|leg|bone|wrist)",
  "fell down the stairs", "burn(?:ed|t) (?:him|her|them|themselves|his|her|their)", "on fire", "\\bfire\\b", "smoke alarm",
  "gas leak", "smell (?:of )?gas", "intruder", "break-?in", "someone (?:is )?trying to get in", "stranger (?:at|in)",
  "drown", "ambulance", "\\bhelp me\\b", "\\bemergency\\b(?! (?:number|numbers|contact|contacts|plan|plans|info))",
  "can'?t find (?:him|her|them)", "(?:is|are) missing", "went missing", "ran away",
].join('|'), 'i');

const TOPIC_PATTERNS: [HelperTopic, RegExp][] = [
  ['wifi', /\bwi-?fi\b|\binternet\b|\bwifi password\b|\bnetwork\b/i],
  ['access_codes', /\b(door|garage|gate|alarm|lock(?:box)?|key ?pad|entry)\b.*\bcode\b|\bcode\b.*\b(door|garage|gate|alarm)\b|\balarm\b/i],
  ['medications', /\bmed(?:s|icine|ication|ications)?\b|\binhaler\b|\bpills?\b|\bdose\b|\btylenol|\bibuprofen|\bmotrin|\bcalpol|\bantibiotic/i],
  ['allergies', /\ballerg/i],
  ['food', /\b(eat|eats|eating|food|snack|snacks|dinner|lunch|breakfast|dessert|candy|sweets|treat|nuts?|peanut|dairy|milk|gluten|egg)\b|\bhave (?:some|a|an)\b/i],
  ['conditions', /\basthma\b|\bdiabet|\bepilep|\bcondition|\bADHD\b|\bautis/i],
  ['bedtime', /\bbed ?time\b|\bbed\b|\bsleep|\bnap\b|\blights? out\b|\bwind ?down\b/i],
  ['pets', /\b(dog|dogs|cat|cats|pet|pets|puppy|kitten|fish|hamster|walk (?:the|him|her))\b/i],
  ['pass', /\bhow long\b|\buntil when\b|\bwhen (?:do|does|am) (?:i|my shift)\b|\bwhen (?:are|will) (?:the parents|they|mom|dad) (?:be )?(?:back|home)\b|\bcode ?word\b|\bsafe ?word\b|\bpassword word\b/i],
  ['contacts', /\b(phone|number|call|text|contact|reach)\b|\bemergency (?:number|contact|plan)/i],
  ['schedule', /\bpick ?up\b|\bdrop ?off\b|\bpractice\b|\bschedule\b|\bplans?\b|\btonight\b|\btoday\b|\btomorrow\b|\bwhat time\b|\bwhen is\b|\bappointment\b|\blesson\b|\bgame\b/i],
  ['house', /\bwhere (?:is|are|do)\b|\bbreaker\b|\bfuse\b|\bshut ?off\b|\bthermostat\b|\bheat(?:ing)?\b|\bwater\b|\brules?\b|\bscreen ?time\b|\btv\b|\btrash\b|\bbins?\b|\bkeys?\b/i],
];

const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'do', 'does', 'where', 'what', 'how', 'can', 'i', 'we', 'you',
  'to', 'of', 'in', 'on', 'for', 'it', 'they', 'my', 'your', 'and', 'or', 'there', 'any', 'some', 'with', 'at', 'be', 'when']);

function words(s: string): string[] {
  return s.toLowerCase().split(/[^a-z0-9à-ÿ]+/i).filter((w) => w.length > 2 && !STOP.has(w));
}

export function isDangerQuestion(question: string): boolean {
  return DANGER.test(question);
}

export function topicOf(question: string): HelperTopic {
  if (isDangerQuestion(question)) return 'emergency';
  for (const [topic, re] of TOPIC_PATTERNS) if (re.test(question)) return topic;
  return 'unknown';
}

// ── Formatting the card's values ─────────────────────────────────────────────

function clockLocale(timezone: string): string {
  return timezone.startsWith('America/') || timezone.startsWith('US/') || timezone.startsWith('Australia/') ? 'en-US' : 'en-GB';
}

/** "20:30" (a wall-clock time from the card) → "8:30 PM" or "20:30". */
export function wallClock(hhmm: string, timezone: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return hhmm;
  const d = new Date(Date.UTC(2000, 0, 1, Number(m[1]), Number(m[2])));
  return new Intl.DateTimeFormat(clockLocale(timezone), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(d);
}

/** An instant → the family's local time, with the weekday when `withDay`. */
export function localTime(iso: string, timezone: string, withDay = false): string {
  const opts: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', timeZone: timezone };
  if (withDay) opts.weekday = 'short';
  try { return new Intl.DateTimeFormat(clockLocale(timezone), opts).format(new Date(iso)); }
  catch { return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(new Date(iso)); }
}

const list = (items: string[]) => items.join(', ');

// ── Building the answer ──────────────────────────────────────────────────────

/** The children the question names, or all of them when it names none. */
function childrenAskedAbout(card: HelperCard, question: string): HelperChild[] {
  const q = question.toLowerCase();
  const named = card.children.filter((c) => new RegExp(`\\b${c.firstName.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(q));
  return named.length ? named : card.children;
}

const line = (key: string, vars?: HelperLine['vars']): HelperLine => (vars ? { key: `helperAnswer.${key}`, vars } : { key: `helperAnswer.${key}` });

function emergencyLines(card: HelperCard, question: string): HelperLine[] {
  const out: HelperLine[] = [line('callEmergency', { number: card.emergency.number })];
  if (card.emergency.address) out.push(line('homeAddress', { address: card.emergency.address }));
  // An allergic reaction: the responder needs the allergy, and the helper
  // needs to know whether there is medicine on the card for it.
  if (/allerg|anaphyla|epi-?pen|swell|hives|throat|breath/i.test(question)) {
    for (const c of childrenAskedAbout(card, question)) {
      if (c.allergies?.length) out.push(line('allergiesFor', { name: c.firstName, allergies: list(c.allergies) }));
      for (const med of c.medications ?? []) {
        if (/epi|adrenalin|epinephrin|auvi|inhaler|antihistamin|benadryl|cetirizin|zyrtec/i.test(med.name)) {
          out.push(line('medFor', { name: c.firstName, medicine: med.name }));
          if (med.instructions) out.push(line('medDetail', { detail: med.instructions }));
        }
      }
    }
  }
  for (const p of card.emergency.parents) if (p.phone) out.push(line('thenCallParent', { name: p.name, phone: p.phone }));
  out.push(line('parentsNotified'));
  return out;
}

function sectionMissing(card: HelperCard, s: HelperSection): boolean {
  return !card.sections.includes(s);
}

function notOnCard(topic: HelperTopic): HelperAnswer {
  return { topic, answered: false, urgent: false, lines: [line('notOnYourCard')], offerToAskParents: true };
}

function allergyLines(children: HelperChild[]): HelperLine[] {
  return children.map((c) => (c.allergies?.length
    ? line('allergiesFor', { name: c.firstName, allergies: list(c.allergies) })
    : line('noAllergiesOnFile', { name: c.firstName })));
}

function medicationLines(card: HelperCard, children: HelperChild[]): HelperLine[] {
  const out: HelperLine[] = [];
  for (const c of children) {
    const meds = c.medications ?? [];
    if (!meds.length) { out.push(line('noMedicationsOnFile', { name: c.firstName })); continue; }
    for (const m of meds) {
      out.push(line('medFor', { name: c.firstName, medicine: m.name }));
      const detail = [m.dosage, m.instructions].filter(Boolean).join(' · ');
      if (detail) out.push(line('medDetail', { detail }));
      if (m.times.length) out.push(line('medTimes', { times: list(m.times.map((t) => wallClock(t, card.timezone))) }));
    }
  }
  out.push(line('medCheckFirst'));
  return out;
}

function bedtimeLines(card: HelperCard, children: HelperChild[]): HelperLine[] {
  const out: HelperLine[] = [];
  for (const c of children) {
    const b = c.bedtime;
    if (!b || !b.time) { out.push(line('noBedtimeOnFile', { name: c.firstName })); continue; }
    out.push(line('bedtimeAt', { name: c.firstName, time: wallClock(b.time, card.timezone) }));
    if (b.windDownMinutes) out.push(line('bedtimeWindDown', { minutes: b.windDownMinutes }));
    if (b.steps.length) out.push(line('bedtimeSteps', { steps: b.steps.join(' → ') }));
    if (b.notes) out.push(line('parentsSay', { note: b.notes }));
  }
  return out;
}

function contactLines(card: HelperCard): HelperLine[] {
  const out: HelperLine[] = [];
  for (const p of card.emergency.parents) {
    out.push(p.phone ? line('personPhone', { name: p.name, phone: p.phone }) : line('personNoPhone', { name: p.name }));
  }
  for (const c of card.emergency.contacts) {
    out.push(line('contactLine', { name: c.name, relationship: c.relationship ?? '', phone: c.phone ?? '' }));
    if (c.canPickup) out.push(line('canPickUp', { name: c.name }));
  }
  out.push(line('emergencyNumber', { number: card.emergency.number }));
  return out;
}

function scheduleLines(card: HelperCard, children: HelperChild[]): HelperLine[] {
  const names = new Set(children.map((c) => c.firstName));
  const long = Date.parse(card.endsAt) - Date.parse(card.startsAt) > 20 * 3_600_000;
  const items = (card.schedule ?? []).filter((e) => !e.who.length || e.who.some((w) => names.has(w)));
  if (!items.length) return [line('nothingScheduled')];
  return items.slice(0, 8).map((e) => {
    const time = localTime(e.startsAt, card.timezone, long);
    const who = e.who.length ? ` (${e.who.join(', ')})` : '';
    return e.location
      ? line('scheduleItemAt', { time, title: `${e.title}${who}`, location: e.location })
      : line('scheduleItem', { time, title: `${e.title}${who}` });
  });
}

/** House notes that share a meaningful word with the question. */
function matchingNotes(card: HelperCard, question: string) {
  const qw = new Set(words(question));
  return (card.houseNotes ?? [])
    .map((n) => ({ n, score: words(`${n.label} ${n.note ?? ''} ${n.category}`).filter((w) => qw.has(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((x) => x.n);
}

export function answerHelperQuestion(card: HelperCard, question: string, now: Date = new Date()): HelperAnswer {
  const q = question.trim();
  const topic = topicOf(q);
  const answered = (lines: HelperLine[], extra: Partial<HelperAnswer> = {}): HelperAnswer => (
    { topic, answered: true, urgent: false, lines, offerToAskParents: false, ...extra });
  const kids = childrenAskedAbout(card, q);

  switch (topic) {
    case 'emergency':
      return { topic, answered: true, urgent: true, lines: emergencyLines(card, q), offerToAskParents: false };

    case 'allergies':
      if (!card.children.length || sectionMissing(card, 'allergies')) return notOnCard(topic);
      return answered(allergyLines(kids), { offerToAskParents: kids.some((c) => !c.allergies?.length) });

    case 'food': {
      if (!card.children.length) return notOnCard(topic);
      // Allergies first, always; whether a treat is allowed is the parents' call.
      const lines = allergyLines(kids);
      lines.push(line('foodAskParents'));
      return answered(lines, { offerToAskParents: true });
    }

    case 'medications':
      if (!card.children.length || sectionMissing(card, 'medications')) return notOnCard(topic);
      return answered(medicationLines(card, kids), { offerToAskParents: true });

    case 'conditions': {
      if (!card.children.length || sectionMissing(card, 'conditions')) return notOnCard(topic);
      const lines = kids.filter((c) => c.conditions?.length)
        .map((c) => line('conditionsFor', { name: c.firstName, conditions: list(c.conditions!) }));
      return lines.length ? answered(lines) : notOnCard(topic);
    }

    case 'bedtime':
      if (!card.children.length || sectionMissing(card, 'bedtime')) return notOnCard(topic);
      return answered(bedtimeLines(card, kids));

    case 'schedule':
      if (sectionMissing(card, 'schedule')) return notOnCard(topic);
      return answered(scheduleLines(card, kids));

    case 'contacts':
      return answered(contactLines(card));

    case 'wifi': {
      if (!card.wifi?.length) return notOnCard(topic);
      return answered(card.wifi.map((w) => (w.password
        ? line('wifiLine', { network: w.network, password: w.password })
        : line('wifiNoPassword', { network: w.network }))));
    }

    case 'access_codes': {
      if (!card.accessCodes?.length) return notOnCard(topic);
      const qw = new Set(words(q));
      const hits = card.accessCodes.filter((c) => words(c.label).some((w) => qw.has(w)));
      return answered((hits.length ? hits : card.accessCodes).map((c) => line('codeLine', { label: c.label, value: c.value ?? '' })));
    }

    case 'pets': {
      if (!card.pets?.length) return notOnCard(topic);
      return answered(card.pets.map((p) => (p.notes
        ? line('petLine', { name: p.name, notes: p.notes })
        : line('petNoNotes', { name: p.name }))));
    }

    case 'pass': {
      if (/code ?word|safe ?word|password word/i.test(q)) {
        return card.codeWord
          ? answered([line('codeWordIs', { word: card.codeWord }), line('codeWordUse')])
          : answered([line('noCodeWord')], { offerToAskParents: true });
      }
      const long = Date.parse(card.endsAt) - now.getTime() > 20 * 3_600_000;
      return answered([line('passEndsAt', { time: localTime(card.endsAt, card.timezone, long) })]);
    }

    case 'house':
    case 'unknown': {
      const notes = matchingNotes(card, q);
      if (notes.length) {
        return { topic: 'house', answered: true, urgent: false, offerToAskParents: false,
          lines: notes.map((n) => line('houseNote', { label: n.label, value: [n.value, n.note].filter(Boolean).join(' · ') })) };
      }
      return { topic, answered: false, urgent: false, lines: [line('dontKnow')], offerToAskParents: true };
    }
  }
}

/** The English for every key above: the en-US catalogue holds the same text. */
export const HELPER_ANSWER_EN: Readonly<Record<string, string>> = {
  'helperAnswer.callEmergency': 'If anyone is in danger, call {number} now.',
  'helperAnswer.homeAddress': 'The address to give them: {address}',
  'helperAnswer.thenCallParent': 'Then call {name}: {phone}',
  'helperAnswer.parentsNotified': "I've let the parents know straight away.",
  'helperAnswer.allergiesFor': '{name} is allergic to: {allergies}.',
  'helperAnswer.noAllergiesOnFile': "There are no allergies on file for {name}. If you're unsure about a food, ask the parents first.",
  'helperAnswer.foodAskParents': 'Whether a snack or treat is OK is up to the parents. I can ask them for you.',
  'helperAnswer.medFor': '{name} takes {medicine}.',
  'helperAnswer.medDetail': '{detail}',
  'helperAnswer.medTimes': 'Usually given at {times}.',
  'helperAnswer.medCheckFirst': 'Only give medicine the parents asked you to give, and log it in your shift notes.',
  'helperAnswer.noMedicationsOnFile': 'There are no medicines on file for {name}.',
  'helperAnswer.conditionsFor': 'Good to know about {name}: {conditions}.',
  'helperAnswer.bedtimeAt': "{name}'s bedtime is {time}.",
  'helperAnswer.bedtimeWindDown': 'Start winding down about {minutes} minutes before.',
  'helperAnswer.bedtimeSteps': 'The routine: {steps}',
  'helperAnswer.parentsSay': 'The parents say: {note}',
  'helperAnswer.noBedtimeOnFile': "There's no bedtime on file for {name}.",
  'helperAnswer.personPhone': '{name}: {phone}',
  'helperAnswer.personNoPhone': '{name}: no phone number on file',
  'helperAnswer.contactLine': '{name} ({relationship}): {phone}',
  'helperAnswer.canPickUp': '{name} may pick the children up.',
  'helperAnswer.emergencyNumber': 'Emergency services: {number}',
  'helperAnswer.nothingScheduled': "Nothing is on the calendar while you're here.",
  'helperAnswer.scheduleItem': '{time}: {title}',
  'helperAnswer.scheduleItemAt': '{time}: {title}, at {location}',
  'helperAnswer.wifiLine': 'Wi-Fi {network}, password: {password}',
  'helperAnswer.wifiNoPassword': 'Wi-Fi {network} (no password on file)',
  'helperAnswer.codeLine': '{label}: {value}',
  'helperAnswer.petLine': '{name}: {notes}',
  'helperAnswer.petNoNotes': '{name} (no care notes on file)',
  'helperAnswer.codeWordIs': "The family's code word is “{word}”.",
  'helperAnswer.codeWordUse': 'If a child asks who you are, tell them the code word. Their own Bubaly bot can check it for them.',
  'helperAnswer.noCodeWord': "The parents didn't set a code word for this visit.",
  'helperAnswer.passEndsAt': 'Your time here ends at {time}.',
  'helperAnswer.houseNote': '{label}: {value}',
  'helperAnswer.notOnYourCard': "That isn't on your card. I can ask the parents for you.",
  'helperAnswer.dontKnow': "I don't know that one. I can ask the parents for you.",
};
