// lib/helpers/card.ts — builds one helper card from rows already read.
//
// Pure: no database, no clock of its own. lib/helpers/load-card.ts reads the
// rows (service role, after the token and the window were checked) and hands
// them here; this file decides what of them a helper may see.
//
// The rule is narrow on purpose. A section the pass does not carry is absent
// from the card (not empty, absent), only the children the pass covers appear,
// only their events inside the window appear, and household notes marked
// sensitive never appear unless the parent ticked access codes, and then only
// the code rows. tests/a-helper-sees-only-their-card.test.ts holds every one of
// those promises.

import { passState, type HelperPassRow } from './pass';
import type { HelperCard, HelperChild } from './types';

export type CardRows = {
  family: { name: string; timezone: string | null; address: string | null };
  members: { id: string; display_name: string; role: string; birthday: string | null; phone: string | null; is_active: boolean }[];
  medical: { member_id: string; allergies: string | null; conditions: string | null }[];
  medications: { id: string; member_id: string | null; name: string; dosage: string | null; instructions: string | null; is_active: boolean }[];
  medicationSchedules: { medication_id: string; time_of_day: string; ends_on: string | null }[];
  bedtimes: { member_id: string; target_bedtime: string | null; wind_down_min: number | null; steps: string[] | null; notes: string | null; is_active: boolean; days_of_week: number[] | null }[];
  contacts: { member_id: string | null; name: string; relationship: string | null; phone: string | null; can_pickup: boolean; priority: number; status?: string | null }[];
  plans: { title: string; instructions: string | null; safe_location: string | null; is_active: boolean; status?: string | null }[];
  householdInfo: { category: string; label: string; value: string | null; note: string | null; is_sensitive: boolean; sort?: number | null }[];
  pets: { name: string; species: string | null; notes: string | null; is_active: boolean }[];
  /** Already expanded into occurrences and narrowed to the window by the loader. */
  events: { title: string; starts_at: string; ends_at: string | null; location: string | null; assignee_id: string | null }[];
};

const CHILD_ROLES = new Set(['child', 'teen']);
const PARENT_ROLES = ['parent', 'adult'];
/** Household-binder categories a helper may read as house notes. */
const HOUSE_NOTE_CATEGORIES = new Set(['emergency', 'shutoff', 'instruction', 'contact', 'other']);
const MAX_LIST = 12;

/**
 * The emergency number for the family's timezone. A rough map, not a
 * directory: the card says the number in large type, so the common cases have
 * to be right, and anything unknown falls back to 112, which most mobile
 * networks route anywhere in the world.
 */
export function emergencyNumberFor(timezone: string | null | undefined): string {
  const tz = timezone ?? '';
  if (tz === 'Europe/London' || tz === 'Europe/Dublin' || tz.startsWith('Asia/Hong_Kong') || tz === 'Asia/Singapore' || tz === 'Asia/Kuala_Lumpur') return '999';
  if (tz.startsWith('Australia/')) return '000';
  if (tz === 'Pacific/Auckland' || tz === 'Pacific/Chatham') return '111';
  if (tz === 'Asia/Tokyo' || tz === 'Asia/Seoul') return '119';
  if (tz === 'Asia/Kolkata' || tz === 'Asia/Calcutta') return '112';
  if (tz.startsWith('America/') || tz.startsWith('US/') || tz.startsWith('Canada/') || tz === 'Pacific/Honolulu') {
    // Most of South America does not use 911; Brazil and Argentina are the big ones.
    if (tz === 'America/Sao_Paulo' || tz.startsWith('America/Argentina')) return '190';
    return '911';
  }
  return '112';
}

/** Splits a free-text list ("peanuts, tree nuts; shellfish") into its items. */
export function splitList(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .split(/[,;\n•]|\band\b/i)
    .map((s) => s.trim().replace(/\.$/, ''))
    .filter((s) => s.length > 0 && !/^(none|n\/?a|no|nil|-)$/i.test(s))
    .slice(0, MAX_LIST);
}

export function firstName(displayName: string): string {
  const n = displayName.trim().split(/\s+/)[0];
  return n || displayName.trim();
}

/** Whole years on `now`'s calendar day (UTC is close enough for a sitter's card). */
export function ageOn(birthday: string | null, now: Date): number | null {
  if (!birthday) return null;
  const b = new Date(`${birthday.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(b.getTime())) return null;
  let age = now.getUTCFullYear() - b.getUTCFullYear();
  const m = now.getUTCMonth() - b.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < b.getUTCDate())) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

const hhmm = (t: string | null | undefined): string | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? '');
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
};

const isLive = (status: string | null | undefined) => !status || status === 'active';

export function buildHelperCard(pass: HelperPassRow, rows: CardRows, now: Date): HelperCard {
  const has = new Set(pass.sections);
  const covered = new Set(pass.covered_member_ids);
  const timezone = rows.family.timezone || 'UTC';
  const today = now.toISOString().slice(0, 10);

  const childRows = has.has('children')
    ? rows.members.filter((m) => m.is_active && covered.has(m.id) && CHILD_ROLES.has(m.role))
    : [];
  const childIds = new Set(childRows.map((m) => m.id));

  const children: HelperChild[] = childRows.map((m) => {
    const child: HelperChild = { memberId: m.id, firstName: firstName(m.display_name), age: ageOn(m.birthday, now) };
    const medical = rows.medical.find((r) => r.member_id === m.id);
    if (has.has('allergies')) child.allergies = splitList(medical?.allergies);
    if (has.has('conditions')) child.conditions = splitList(medical?.conditions);
    if (has.has('medications')) {
      child.medications = rows.medications
        .filter((med) => med.is_active && med.member_id === m.id)
        .slice(0, MAX_LIST)
        .map((med) => ({
          name: med.name,
          dosage: med.dosage,
          instructions: med.instructions,
          times: rows.medicationSchedules
            .filter((s) => s.medication_id === med.id && (!s.ends_on || s.ends_on >= today))
            .map((s) => hhmm(s.time_of_day))
            .filter((t): t is string => !!t)
            .sort(),
        }));
    }
    if (has.has('bedtime')) {
      const routine = rows.bedtimes.find((b) => b.member_id === m.id && b.is_active);
      child.bedtime = routine
        ? {
            time: hhmm(routine.target_bedtime),
            windDownMinutes: routine.wind_down_min ?? null,
            steps: (routine.steps ?? []).filter(Boolean).slice(0, MAX_LIST),
            notes: routine.notes,
          }
        : null;
    }
    return child;
  });

  // Parents' phones are always on the card: whoever is in charge has to be
  // able to reach the people who put them there.
  const parents = rows.members
    .filter((m) => m.is_active && PARENT_ROLES.includes(m.role))
    .sort((a, b) => PARENT_ROLES.indexOf(a.role) - PARENT_ROLES.indexOf(b.role))
    .slice(0, 4)
    .map((m) => ({ name: firstName(m.display_name), phone: m.phone }));

  const contacts = rows.contacts
    .filter((c) => isLive(c.status) && (c.member_id === null || childIds.has(c.member_id) || covered.has(c.member_id)))
    .sort((a, b) => a.priority - b.priority)
    .slice(0, 8)
    .map((c) => ({ name: c.name, relationship: c.relationship, phone: c.phone, canPickup: c.can_pickup }));

  const plans = rows.plans
    .filter((p) => p.is_active && isLive(p.status))
    .slice(0, 6)
    .map((p) => ({ title: p.title, instructions: p.instructions, safeLocation: p.safe_location }));

  const card: HelperCard = {
    passId: pass.id,
    familyName: rows.family.name,
    helperName: pass.helper_name,
    template: pass.template,
    state: passState(pass, now),
    startsAt: pass.starts_at,
    endsAt: pass.ends_at,
    timezone,
    sections: [...pass.sections],
    parentNote: pass.parent_note,
    codeWord: pass.code_word,
    children,
    emergency: {
      number: emergencyNumberFor(timezone),
      address: rows.family.address,
      parents,
      contacts,
      plans,
    },
  };

  if (has.has('schedule')) {
    const start = Date.parse(pass.starts_at);
    const end = Date.parse(pass.ends_at);
    const names = new Map(childRows.map((m) => [m.id, firstName(m.display_name)]));
    card.schedule = rows.events
      .filter((e) => e.assignee_id !== null && covered.has(e.assignee_id))
      .filter((e) => {
        const s = Date.parse(e.starts_at);
        const f = e.ends_at ? Date.parse(e.ends_at) : s;
        return f >= start && s < end;
      })
      .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
      .slice(0, 20)
      .map((e) => ({
        title: e.title,
        startsAt: e.starts_at,
        endsAt: e.ends_at,
        location: e.location,
        who: e.assignee_id && names.has(e.assignee_id) ? [names.get(e.assignee_id)!] : [],
      }));
  }

  const info = [...rows.householdInfo].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  if (has.has('house_notes')) {
    card.houseNotes = info
      .filter((r) => !r.is_sensitive && HOUSE_NOTE_CATEGORIES.has(r.category))
      .slice(0, 30)
      .map((r) => ({ category: r.category, label: r.label, value: r.value, note: r.note }));
  }
  if (has.has('wifi')) {
    // The parent ticked "wifi" on this pass, which is the one thing a sitter
    // asks for first; the wifi rows are shared even when marked sensitive.
    card.wifi = info
      .filter((r) => r.category === 'wifi')
      .slice(0, 4)
      .map((r) => ({ network: r.label, password: r.value }));
  }
  if (has.has('access_codes')) {
    card.accessCodes = info
      .filter((r) => r.category === 'code')
      .slice(0, 10)
      .map((r) => ({ label: r.label, value: r.value }));
  }
  if (has.has('pets')) {
    card.pets = rows.pets
      .filter((p) => p.is_active)
      .slice(0, MAX_LIST)
      .map((p) => ({ name: p.name, species: p.species, notes: p.notes }));
  }
  return card;
}
