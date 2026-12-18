// lib/helpers/templates.ts — what each kind of temporary helper may see.
//
// A helper pass lets a parent give a babysitter, a grandparent, a tutor or a
// house sitter a time-limited link to one card of household information and
// to the family's Chief of Staff, which answers their questions from that
// card and nothing else. The helper is not a family member: no login, no
// `family_members` row, no role. Everything they can reach is listed here.
//
// Three lists per template:
//   - `defaults`: the sections a new pass starts with.
//   - `optional`: sections a parent may tick on for this kind of helper.
//   - anything in neither list is never available to this kind of helper,
//     whatever the parent ticks (a tutor never gets the door codes).
//
// And one rule for every template: a pass that covers children always shows
// those children's allergies. Somebody feeding a child has to know.

export const HELPER_TEMPLATES = ['babysitter', 'grandparent', 'tutor', 'house_sitter'] as const;
export type HelperTemplate = (typeof HELPER_TEMPLATES)[number];

/** The sections a helper card can hold. */
export const HELPER_SECTIONS = [
  'children',      // first names and ages of the children in the helper's care
  'allergies',     // those children's allergies (forced on whenever `children` is)
  'medications',   // those children's medicines: name, dose, instructions, times
  'conditions',    // care-critical conditions a parent chooses to share (e.g. asthma)
  'bedtime',       // those children's bedtime and wind-down steps
  'schedule',      // calendar events for those children inside the pass window
  'emergency',     // emergency number, home address, parents' phones, emergency contacts and plans
  'house_notes',   // household notes that are not marked sensitive (rules, shut-offs, where things are)
  'wifi',          // the wifi network and password
  'access_codes',  // door, garage and alarm codes (household notes marked sensitive) — opt-in only
  'pets',          // pets and their care notes
] as const;
export type HelperSection = (typeof HELPER_SECTIONS)[number];

export type TemplateSpec = {
  defaults: readonly HelperSection[];
  optional: readonly HelperSection[];
  /** Whether this kind of helper looks after children at all. */
  caresForChildren: boolean;
  /** The length a new pass starts with, in minutes. */
  defaultMinutes: number;
  /** The longest a single pass of this kind may run, in minutes. */
  maxMinutes: number;
};

const HOUR = 60;
const DAY = 24 * HOUR;

export const TEMPLATE_SPECS: Readonly<Record<HelperTemplate, TemplateSpec>> = {
  babysitter: {
    defaults: ['children', 'allergies', 'medications', 'bedtime', 'schedule', 'emergency', 'house_notes', 'wifi'],
    optional: ['conditions', 'pets', 'access_codes'],
    caresForChildren: true,
    defaultMinutes: 5 * HOUR,
    maxMinutes: 24 * HOUR,
  },
  grandparent: {
    defaults: ['children', 'allergies', 'bedtime', 'schedule', 'emergency', 'house_notes', 'wifi'],
    optional: ['medications', 'conditions', 'pets', 'access_codes'],
    caresForChildren: true,
    defaultMinutes: 3 * DAY,
    maxMinutes: 14 * DAY,
  },
  tutor: {
    defaults: ['children', 'allergies', 'schedule', 'emergency'],
    optional: ['wifi'],
    caresForChildren: true,
    defaultMinutes: 90,
    maxMinutes: 4 * HOUR,
  },
  house_sitter: {
    defaults: ['emergency', 'house_notes', 'wifi', 'pets'],
    optional: ['access_codes', 'schedule'],
    caresForChildren: false,
    defaultMinutes: 3 * DAY,
    maxMinutes: 30 * DAY,
  },
};

/** The longest any pass may run: the database holds the same ceiling. */
export const MAX_PASS_MINUTES = 30 * DAY;

/**
 * Never on any helper card, for any template, whatever a parent ticks. Shown
 * to the parent on the create screen so the promise is visible, and checked by
 * tests/a-helper-sees-only-their-card.test.ts against the card builder.
 */
export const NEVER_SHARED = [
  'money',        // wallet, bills, banking, allowances
  'documents',    // IDs, passports, insurance, legal papers
  'locations',    // anyone's live or past whereabouts
  'messages',     // inbox, texts, email, the family's chats
  'journals',     // journals, care and behaviour notes, therapy, school reports
  'health_records', // medical history beyond what is listed above
  'other_calendars', // the parents' own events and anything outside the window
  'bot_settings', // nobody's bot can be changed, paused or read from a helper card
] as const;
export type NeverShared = (typeof NEVER_SHARED)[number];

export function isHelperTemplate(v: unknown): v is HelperTemplate {
  return typeof v === 'string' && (HELPER_TEMPLATES as readonly string[]).includes(v);
}

export function isHelperSection(v: unknown): v is HelperSection {
  return typeof v === 'string' && (HELPER_SECTIONS as readonly string[]).includes(v);
}

/**
 * The sections a pass really carries: what was asked for, narrowed to what
 * the template allows, with allergies forced on whenever children are in it,
 * and children's sections dropped when the template is not about children or
 * the pass covers nobody. Order follows HELPER_SECTIONS so the result is
 * stable whatever order the form sent.
 */
export function resolveSections(
  template: HelperTemplate,
  requested: readonly string[] | null | undefined,
  coveredChildCount: number,
): HelperSection[] {
  const spec = TEMPLATE_SPECS[template];
  const allowed = new Set<HelperSection>([...spec.defaults, ...spec.optional]);
  const want = new Set<HelperSection>(
    (requested ?? spec.defaults).filter(isHelperSection).filter((s) => allowed.has(s)),
  );
  const childSections: HelperSection[] = ['children', 'allergies', 'medications', 'conditions', 'bedtime'];
  if (!spec.caresForChildren || coveredChildCount === 0) {
    for (const s of childSections) want.delete(s);
  } else {
    // A helper who looks after children always knows who they are and what
    // they must not eat.
    want.add('children');
    want.add('allergies');
  }
  // Every helper can reach help.
  want.add('emergency');
  return HELPER_SECTIONS.filter((s) => want.has(s));
}

/** Clamp a requested length to the template's ceiling (and at least 15 minutes). */
export function clampMinutes(template: HelperTemplate, minutes: number | null | undefined): number {
  const spec = TEMPLATE_SPECS[template];
  const m = Number.isFinite(minutes) && (minutes as number) > 0 ? Math.round(minutes as number) : spec.defaultMinutes;
  return Math.min(Math.max(m, 15), spec.maxMinutes);
}
