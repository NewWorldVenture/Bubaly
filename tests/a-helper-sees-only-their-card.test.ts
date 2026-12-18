// A helper pass shows one card, and the card holds only what the pass allows
// (lib/helpers/card.ts, lib/helpers/templates.ts). These are the promises the
// parent reads on the create screen: allergies always travel with the
// children, sections the pass does not carry are absent, other children and
// the parents' own events never appear, and household notes marked sensitive
// stay off unless access codes were ticked — and then only the code rows.
import { describe, expect, it } from 'vitest';
import { buildHelperCard, emergencyNumberFor, splitList, type CardRows } from '@/lib/helpers/card';
import { resolveSections, clampMinutes, TEMPLATE_SPECS, HELPER_TEMPLATES } from '@/lib/helpers/templates';
import type { HelperPassRow } from '@/lib/helpers/pass';

const EMMA = '11111111-1111-1111-1111-111111111111';
const NATE = '22222222-2222-2222-2222-222222222222';
const MOM = '33333333-3333-3333-3333-333333333333';
const now = new Date('2026-12-18T23:00:00Z');

function pass(over: Partial<HelperPassRow> = {}): HelperPassRow {
  return {
    id: 'p1', family_id: 'f1', template: 'babysitter', helper_name: 'Maya Lopez',
    covered_member_ids: [EMMA], sections: resolveSections('babysitter', null, 1),
    starts_at: '2026-12-18T22:30:00Z', ends_at: '2026-12-19T04:00:00Z',
    code_word: 'pineapple', parent_note: 'Pizza money is on the counter.',
    revoked_at: null, ended_by_helper_at: null, ...over,
  };
}

const rows: CardRows = {
  family: { name: 'The Smiths', timezone: 'America/New_York', address: '12 Oak Lane' },
  members: [
    { id: EMMA, display_name: 'Emma Smith', role: 'child', birthday: '2019-05-02', phone: null, is_active: true },
    { id: NATE, display_name: 'Nate Smith', role: 'teen', birthday: '2011-01-10', phone: '555-0103', is_active: true },
    { id: MOM, display_name: 'Sarah Smith', role: 'parent', birthday: null, phone: '555-0101', is_active: true },
  ],
  medical: [
    { member_id: EMMA, allergies: 'peanuts, tree nuts', conditions: 'mild asthma' },
    { member_id: NATE, allergies: 'penicillin', conditions: 'ADHD' },
  ],
  medications: [
    { id: 'm1', member_id: EMMA, name: 'Albuterol inhaler', dosage: '2 puffs', instructions: 'Only if wheezing', is_active: true },
    { id: 'm2', member_id: NATE, name: 'Ritalin', dosage: '10mg', instructions: null, is_active: true },
  ],
  medicationSchedules: [{ medication_id: 'm1', time_of_day: '19:00:00', ends_on: null }],
  bedtimes: [{ member_id: EMMA, target_bedtime: '20:00:00', wind_down_min: 30, steps: ['Bath', 'Teeth', 'Two books'], notes: null, is_active: true, days_of_week: [0, 1, 2, 3, 4, 5, 6] }],
  contacts: [
    { member_id: null, name: 'Grandma Jo', relationship: 'Grandmother', phone: '555-0199', can_pickup: true, priority: 1, status: 'active' },
    { member_id: NATE, name: "Nate's coach", relationship: 'Coach', phone: '555-0177', can_pickup: false, priority: 2, status: 'active' },
  ],
  plans: [{ title: 'Fire', instructions: 'Meet at the mailbox', safe_location: 'Mailbox', is_active: true, status: 'active' }],
  householdInfo: [
    { category: 'wifi', label: 'SmithHome', value: 'sunflower22', note: null, is_sensitive: true },
    { category: 'code', label: 'Garage door', value: '4321', note: null, is_sensitive: true },
    { category: 'instruction', label: 'Screen time', value: 'No tablets after 7pm', note: null, is_sensitive: false },
    { category: 'account', label: 'Netflix login', value: 'secret', note: null, is_sensitive: false },
    { category: 'shutoff', label: 'Water shut-off', value: 'Basement, left of the boiler', note: null, is_sensitive: false },
    { category: 'emergency', label: 'Spare key', value: 'Under the blue pot', note: null, is_sensitive: true },
  ],
  pets: [{ name: 'Biscuit', species: 'dog', notes: 'Walk at 9pm', is_active: true }],
  events: [
    { title: 'Swim lesson', starts_at: '2026-12-18T23:30:00Z', ends_at: '2026-12-19T00:15:00Z', location: 'YMCA', assignee_id: EMMA },
    { title: "Nate's party", starts_at: '2026-12-19T00:00:00Z', ends_at: null, location: null, assignee_id: NATE },
    { title: "Mom's dinner", starts_at: '2026-12-19T00:00:00Z', ends_at: null, location: 'Bistro', assignee_id: MOM },
    { title: 'Next week swim', starts_at: '2026-12-25T23:30:00Z', ends_at: null, location: null, assignee_id: EMMA },
  ],
};

describe('a helper sees only their card', () => {
  it('shows the covered child with allergies, medicines and bedtime, and nobody else', () => {
    const card = buildHelperCard(pass(), rows, now);
    expect(card.children.map((c) => c.firstName)).toEqual(['Emma']);
    expect(card.children[0].allergies).toEqual(['peanuts', 'tree nuts']);
    expect(card.children[0].medications?.[0]).toMatchObject({ name: 'Albuterol inhaler', times: ['19:00'] });
    expect(card.children[0].bedtime).toMatchObject({ time: '20:00', steps: ['Bath', 'Teeth', 'Two books'] });
    expect(JSON.stringify(card)).not.toMatch(/Ritalin|penicillin|ADHD/);
  });

  it('leaves conditions off unless the parent ticked them', () => {
    expect(buildHelperCard(pass(), rows, now).children[0].conditions).toBeUndefined();
    const ticked = pass({ sections: resolveSections('babysitter', [...TEMPLATE_SPECS.babysitter.defaults, 'conditions'], 1) });
    expect(buildHelperCard(ticked, rows, now).children[0].conditions).toEqual(['mild asthma']);
  });

  it("lists only the covered children's events inside the window", () => {
    const card = buildHelperCard(pass(), rows, now);
    expect(card.schedule?.map((e) => e.title)).toEqual(['Swim lesson']);
  });

  it('never shows sensitive household notes, accounts or codes unless codes were ticked', () => {
    const card = buildHelperCard(pass(), rows, now);
    expect(card.houseNotes?.map((n) => n.label)).toEqual(['Screen time', 'Water shut-off']);
    expect(card.accessCodes).toBeUndefined();
    expect(JSON.stringify(card)).not.toMatch(/4321|Netflix|blue pot/);
    // wifi was ticked (a babysitter default), so the wifi row is on it.
    expect(card.wifi).toEqual([{ network: 'SmithHome', password: 'sunflower22' }]);

    const withCodes = buildHelperCard(pass({ sections: resolveSections('babysitter', [...TEMPLATE_SPECS.babysitter.defaults, 'access_codes'], 1) }), rows, now);
    expect(withCodes.accessCodes).toEqual([{ label: 'Garage door', value: '4321' }]);
    expect(JSON.stringify(withCodes)).not.toMatch(/blue pot|Netflix/);
  });

  it("always carries help: the local number, the address, the parents' phones and the contacts for these children", () => {
    const card = buildHelperCard(pass(), rows, now);
    expect(card.emergency.number).toBe('911');
    expect(card.emergency.address).toBe('12 Oak Lane');
    expect(card.emergency.parents).toEqual([{ name: 'Sarah', phone: '555-0101' }]);
    expect(card.emergency.contacts.map((c) => c.name)).toEqual(['Grandma Jo']);
  });

  it('a house sitter gets the house and the pets, and no child at all', () => {
    const p = pass({ template: 'house_sitter', covered_member_ids: [EMMA], sections: resolveSections('house_sitter', ['children', 'allergies', 'pets', 'wifi', 'house_notes'], 1) });
    const card = buildHelperCard(p, rows, now);
    expect(card.children).toEqual([]);
    expect(card.pets?.map((x) => x.name)).toEqual(['Biscuit']);
    expect(JSON.stringify(card)).not.toMatch(/peanuts|Emma/);
  });

  it('a section the pass does not carry is absent, not empty', () => {
    const tutor = pass({ template: 'tutor', sections: resolveSections('tutor', null, 1) });
    const card = buildHelperCard(tutor, rows, now);
    expect(card.wifi).toBeUndefined();
    expect(card.houseNotes).toBeUndefined();
    expect(card.pets).toBeUndefined();
    expect(card.children[0].medications).toBeUndefined();
    expect(card.children[0].bedtime).toBeUndefined();
    expect(card.children[0].allergies).toEqual(['peanuts', 'tree nuts']);
  });
});

describe('what each kind of helper may be given', () => {
  it('allergies are forced on with children, and emergency is always on', () => {
    for (const t of HELPER_TEMPLATES) {
      const s = resolveSections(t, ['children'], 1);
      expect(s).toContain('emergency');
      if (TEMPLATE_SPECS[t].caresForChildren) expect(s).toContain('allergies');
      else expect(s).not.toContain('children');
    }
  });

  it('a section outside the template is dropped whatever the form sent', () => {
    expect(resolveSections('tutor', ['access_codes', 'medications', 'pets'], 1)).toEqual(['children', 'allergies', 'emergency']);
  });

  it('a pass length is clamped to the template ceiling', () => {
    expect(clampMinutes('babysitter', 60 * 48)).toBe(24 * 60);
    expect(clampMinutes('tutor', 1)).toBe(15);
    expect(clampMinutes('house_sitter', undefined)).toBe(TEMPLATE_SPECS.house_sitter.defaultMinutes);
  });

  it('the emergency number follows the family timezone', () => {
    expect(emergencyNumberFor('America/Chicago')).toBe('911');
    expect(emergencyNumberFor('Europe/London')).toBe('999');
    expect(emergencyNumberFor('Europe/Berlin')).toBe('112');
    expect(emergencyNumberFor('Australia/Sydney')).toBe('000');
    expect(emergencyNumberFor(null)).toBe('112');
  });

  it('free-text lists split cleanly and drop "none"', () => {
    expect(splitList('Peanuts; shellfish and eggs.')).toEqual(['Peanuts', 'shellfish', 'eggs']);
    expect(splitList('None')).toEqual([]);
  });
});
