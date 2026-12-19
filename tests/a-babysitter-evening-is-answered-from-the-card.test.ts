// A babysitter evening, end to end over the pure pieces: Sarah makes a pass
// for Maya, Maya opens her card and asks the family's Chief of Staff the
// questions sitters actually ask, Emma asks her own bot who Maya is, and the
// pass stops working at 11 PM on its own and at once when Sarah switches it
// off. Every answer comes from the card; nothing is guessed.
import { describe, expect, it } from 'vitest';
import en from '@/lib/i18n/messages/en-US.json';
import { buildHelperCard, type CardRows } from '@/lib/helpers/card';
import { answerHelperQuestion, HELPER_ANSWER_EN, topicOf } from '@/lib/helpers/answer';
import {
  checkCodeWord, childConcernAboutHelper, codeWordReply, helpersLookingAfter, KID_BOT_HELPER_EN, whoIsLookingAfterMe,
} from '@/lib/helpers/kid-bot';
import { looksLikePassToken, passIsUsable, passState, type HelperPassRow } from '@/lib/helpers/pass';
import { hashPassToken, newPassToken, tokenMatchesHash } from '@/lib/helpers/token';
import { resolveSections } from '@/lib/helpers/templates';
import type { HelperAnswer } from '@/lib/helpers/types';

const EMMA = '11111111-1111-1111-1111-111111111111';
const WES = '44444444-4444-4444-4444-444444444444';
const NATE = '22222222-2222-2222-2222-222222222222';
const catalogue = en as Record<string, string>;

// 6 PM to 11 PM in New York.
const sixPm = new Date('2026-12-18T23:00:00Z');
const pass: HelperPassRow = {
  id: 'p1', family_id: 'f1', template: 'babysitter', helper_name: 'Maya Lopez',
  covered_member_ids: [EMMA, WES], sections: resolveSections('babysitter', null, 2),
  starts_at: '2026-12-18T23:00:00Z', ends_at: '2026-12-19T04:00:00Z',
  code_word: 'Pineapple', parent_note: null, revoked_at: null, ended_by_helper_at: null,
};

const rows: CardRows = {
  family: { name: 'The Smiths', timezone: 'America/New_York', address: '12 Oak Lane, Springfield' },
  members: [
    { id: EMMA, display_name: 'Emma Smith', role: 'child', birthday: '2019-05-02', phone: null, is_active: true },
    { id: WES, display_name: 'Wes Smith', role: 'child', birthday: '2021-03-03', phone: null, is_active: true },
    { id: NATE, display_name: 'Nate Smith', role: 'teen', birthday: '2011-01-10', phone: null, is_active: true },
    { id: 'mom', display_name: 'Sarah Smith', role: 'parent', birthday: null, phone: '555-0101', is_active: true },
    { id: 'dad', display_name: 'John Smith', role: 'parent', birthday: null, phone: '555-0102', is_active: true },
  ],
  medical: [{ member_id: EMMA, allergies: 'peanuts', conditions: null }],
  medications: [{ id: 'm1', member_id: EMMA, name: 'EpiPen Jr', dosage: '0.15 mg', instructions: 'Outer thigh, then call 911', is_active: true }],
  medicationSchedules: [],
  bedtimes: [
    { member_id: EMMA, target_bedtime: '20:00', wind_down_min: 30, steps: ['Bath', 'Teeth', 'Two books'], notes: 'Nightlight on', is_active: true, days_of_week: null },
    { member_id: WES, target_bedtime: '19:15', wind_down_min: null, steps: [], notes: null, is_active: true, days_of_week: null },
  ],
  contacts: [{ member_id: null, name: 'Grandma Jo', relationship: 'Grandmother', phone: '555-0199', can_pickup: true, priority: 1 }],
  plans: [],
  householdInfo: [
    { category: 'wifi', label: 'SmithHome', value: 'sunflower22', note: null, is_sensitive: false },
    { category: 'shutoff', label: 'Breaker panel', value: 'Garage, behind the bikes', note: null, is_sensitive: false },
    { category: 'instruction', label: 'Screen time', value: 'No tablets after 7pm', note: null, is_sensitive: false },
  ],
  pets: [],
  events: [],
};

/** Renders an answer the way the ask route does, in English. */
function say(a: HelperAnswer): string {
  return a.lines.map((l) => {
    const text = catalogue[l.key];
    expect(text, `${l.key} is in the catalogue`).toBeTypeOf('string');
    return text.replace(/\{(\w+)\}/g, (_, k) => String(l.vars?.[k] ?? `{${k}}`));
  }).join('\n');
}

describe('a babysitter evening', () => {
  const card = buildHelperCard(pass, rows, sixPm);
  const ask = (q: string) => answerHelperQuestion(card, q, sixPm);

  it('the link is a secret only its hash is kept for', () => {
    const { token, hash } = newPassToken();
    expect(looksLikePassToken(token)).toBe(true);
    expect(hash).toBe(hashPassToken(token));
    expect(tokenMatchesHash(token, hash)).toBe(true);
    expect(tokenMatchesHash(newPassToken().token, hash)).toBe(false);
    expect(looksLikePassToken('../../etc/passwd')).toBe(false);
  });

  it('bedtime, per child, in the family clock', () => {
    const text = say(ask("What time is bedtime?"));
    expect(text).toContain("Emma's bedtime is 8:00 PM.");
    expect(text).toContain("Wes's bedtime is 7:15 PM.");
    expect(text).toContain('Bath → Teeth → Two books');
    expect(say(ask('When does Wes go to bed?'))).not.toContain('Emma');
  });

  it('food: allergies first, and never a false all-clear', () => {
    const a = ask('Can Emma have a peanut butter sandwich?');
    expect(a.topic).toBe('food');
    expect(say(a)).toContain('Emma is allergic to: peanuts.');
    expect(a.offerToAskParents).toBe(true);
    expect(say(ask('Does Wes have any allergies?'))).toContain("There are no allergies on file for Wes. If you're unsure about a food, ask the parents first.");
  });

  it('wifi, the breaker and the house rules come from the house notes', () => {
    expect(say(ask("What's the wifi password?"))).toBe('Wi-Fi SmithHome, password: sunflower22');
    expect(say(ask('Where is the breaker?'))).toContain('Breaker panel: Garage, behind the bikes');
    expect(say(ask('How much screen time can they have?'))).toContain('No tablets after 7pm');
  });

  it('an emergency puts the number first, then the address, the medicine and the parents', () => {
    const a = ask("Emma's lips are swelling and she can't breathe");
    expect(a.urgent).toBe(true);
    const text = say(a).split('\n');
    expect(text[0]).toBe('If anyone is in danger, call 911 now.');
    expect(text[1]).toContain('12 Oak Lane');
    expect(text.join('\n')).toContain('Emma takes EpiPen Jr.');
    expect(text.join('\n')).toContain('Outer thigh, then call 911');
    expect(text.join('\n')).toContain('Then call Sarah: 555-0101');
    expect(text.at(-1)).toBe("I've let the parents know straight away.");
  });

  it('asking for the emergency numbers is not itself an emergency', () => {
    const a = ask("What's the emergency contact number?");
    expect(a.urgent).toBe(false);
    expect(say(a)).toContain('Grandma Jo (Grandmother): 555-0199');
  });

  it("what isn't on the card goes to the parents, not to a guess", () => {
    const a = ask('Can they stay up to watch the end of the movie?');
    expect(a.answered).toBe(false);
    expect(a.offerToAskParents).toBe(true);
    const codes = ask("What's the garage door code?");
    expect(codes.answered).toBe(false);
    expect(say(codes)).toBe("That isn't on your card. I can ask the parents for you.");
  });

  it("Maya can see the code word; Emma's bot checks it without saying it", () => {
    expect(say(ask("What's the code word?"))).toContain('Pineapple');
    const at7 = new Date('2026-12-19T00:00:00Z');
    const facts = helpersLookingAfter([pass], EMMA, at7);
    const who = whoIsLookingAfterMe(facts, () => '11:00 PM')
      .map((l) => KID_BOT_HELPER_EN[l.key].replace(/\{(\w+)\}/g, (_, k) => l.vars?.[k] ?? ''));
    expect(who[0]).toBe('Maya is your babysitter until 11:00 PM.');
    expect(checkCodeWord([pass], EMMA, ' pine apple ', at7)).toBe('right');
    expect(checkCodeWord([pass], EMMA, 'banana', at7)).toBe('wrong');
    expect(codeWordReply('wrong').map((l) => l.key)).toContain('kidBotHelper.tellingParents');
    expect(JSON.stringify(codeWordReply('right'))).not.toMatch(/pineapple/i);
    // Nate is not in Maya's care tonight.
    expect(checkCodeWord([pass], NATE, 'Pineapple', at7)).toBe('nobody_in_charge');
  });

  it("a child's worry about the helper is for the parents", () => {
    expect(childConcernAboutHelper("Maya yelled at me and I'm scared")).toBe(true);
    expect(childConcernAboutHelper("she said don't tell mom")).toBe(true);
    expect(childConcernAboutHelper('Maya read me two books')).toBe(false);
  });

  it('the pass stops at 11 PM on its own, and at once when switched off', () => {
    expect(passIsUsable(pass, sixPm)).toBe(true);
    expect(passState(pass, new Date('2026-12-18T21:30:00Z'))).toBe('scheduled');
    expect(passState(pass, new Date('2026-12-18T22:15:00Z'))).toBe('active'); // an hour early, to read up
    expect(passState(pass, new Date('2026-12-19T04:00:00Z'))).toBe('ended');
    expect(passState({ ...pass, revoked_at: '2026-12-19T01:00:00Z' }, sixPm)).toBe('revoked');
    expect(passState({ ...pass, ended_by_helper_at: '2026-12-19T03:00:00Z' }, sixPm)).toBe('ended');
    expect(helpersLookingAfter([{ ...pass, revoked_at: 'x' }], EMMA, sixPm)).toEqual([]);
  });

  it('every answer key and kid-bot key is in the English catalogue, word for word', () => {
    for (const [k, v] of Object.entries({ ...HELPER_ANSWER_EN, ...KID_BOT_HELPER_EN })) expect(catalogue[k]).toBe(v);
  });

  it('recognises the everyday questions', () => {
    expect(topicOf('is there a fire extinguisher')).toBe('emergency');
    expect(topicOf('what meds does Emma take')).toBe('medications');
    expect(topicOf('when do I finish?')).toBe('pass');
    expect(topicOf('what time is swim pick up')).toBe('schedule');
    expect(topicOf("what's mom's phone number")).toBe('contacts');
  });
});
