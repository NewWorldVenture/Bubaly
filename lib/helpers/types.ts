// lib/helpers/types.ts — the shapes shared by the helper card, the helper's
// Chief of Staff and the screens. Pure types, importable anywhere.

import type { HelperSection, HelperTemplate } from './templates';
import type { PassState } from './pass';

export type HelperChild = {
  memberId: string;
  firstName: string;
  /** Whole years, from the birthday; null when no birthday is on file. */
  age: number | null;
  /** Present only when the pass carries `allergies`. */
  allergies?: string[];
  /** Present only when the pass carries `conditions`. */
  conditions?: string[];
  /** Present only when the pass carries `medications`. */
  medications?: { name: string; dosage: string | null; instructions: string | null; times: string[] }[];
  /** Present only when the pass carries `bedtime`. "HH:MM" local time. */
  bedtime?: { time: string | null; windDownMinutes: number | null; steps: string[]; notes: string | null } | null;
};

export type HelperCard = {
  passId: string;
  familyName: string;
  helperName: string;
  template: HelperTemplate;
  state: PassState;
  startsAt: string;
  endsAt: string;
  timezone: string;
  sections: HelperSection[];
  parentNote: string | null;
  /** Shown to the helper so a child can check it; see lib/helpers/kid-bot.ts. */
  codeWord: string | null;
  children: HelperChild[];
  emergency: {
    /** The local emergency number (911, 112, 999 …) from the family's timezone. */
    number: string;
    address: string | null;
    parents: { name: string; phone: string | null }[];
    contacts: { name: string; relationship: string | null; phone: string | null; canPickup: boolean }[];
    plans: { title: string; instructions: string | null; safeLocation: string | null }[];
  };
  /** Present only when the pass carries `schedule`; only events inside the window for covered children. */
  schedule?: { title: string; startsAt: string; endsAt: string | null; location: string | null; who: string[] }[];
  /** Present only when the pass carries `house_notes`; never rows marked sensitive. */
  houseNotes?: { category: string; label: string; value: string | null; note: string | null }[];
  /** Present only when the pass carries `wifi`. */
  wifi?: { network: string; password: string | null }[];
  /** Present only when the pass carries `access_codes`: household notes marked sensitive in code/alarm categories. */
  accessCodes?: { label: string; value: string | null }[];
  /** Present only when the pass carries `pets`. */
  pets?: { name: string; species: string | null; notes: string | null }[];
};

/**
 * One line of an answer. The screen renders it with t(key, vars), so the
 * helper reads it in the language their browser asks for. Values copied from
 * the card (a bedtime, a name, an allergy) go in `vars` untranslated.
 */
export type HelperLine = { key: string; vars?: Record<string, string | number> };

export type HelperTopic =
  | 'emergency'
  | 'allergies'
  | 'medications'
  | 'conditions'
  | 'bedtime'
  | 'food'
  | 'schedule'
  | 'contacts'
  | 'wifi'
  | 'access_codes'
  | 'house'
  | 'pets'
  | 'pass'
  | 'unknown';

export type HelperAnswer = {
  topic: HelperTopic;
  /** True when the answer came from the card; false when it goes to the parents. */
  answered: boolean;
  /** True for a possible emergency: the screen shows the call button first. */
  urgent: boolean;
  /** What to show, in order: catalogue keys under `helperAnswer.*` with their values. */
  lines: HelperLine[];
  /** When true the screen offers "Ask the parents" with the question pre-filled. */
  offerToAskParents: boolean;
};

export type HelperEventKind =
  | 'opened'
  | 'asked'
  | 'forwarded'
  | 'emergency'
  | 'note'
  | 'ended_by_helper'
  | 'created'
  | 'extended'
  | 'revoked'
  | 'link_rotated'
  /** A child told their own bot something worrying about the helper. Parents only: never on the helper's card. */
  | 'child_concern';
