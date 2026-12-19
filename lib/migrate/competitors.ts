// The family apps a family can switch from, and how to bring each one across.
//
// Two lists, on purpose:
//
//   * COMPETITORS — the five the marketing pages name (components/marketing/
//     switching-band.tsx, reference-showcases.tsx). Unchanged by the
//     switch-from-any-app work so the public pages stay as they are.
//   * SWITCH_SOURCES — every app the in-app switch page offers, in the order
//     it shows them: the five above plus the apps families tell us they are
//     leaving (Ohai, TimeTree, Skylight, Nori, Maple, Hearth, Picniic, Outlook)
//     and an "any other app" card.
//
// Every step is written from the app's OWN public help pages (the source is in
// the comment above each entry) and in our own words. Where an app documents no
// export, the steps say so and give the honest way out: its calendar sync into
// Google / Apple / Outlook (export from there), or "Paste anything"
// (lib/migrate/paste.ts). Nothing here asks for an app's password and nothing
// reads an app's site: the family brings its own export, link or copied text.
//
// Copy: the original five keep their English `blurb`/`steps` (shown as-is, the
// catalogue debt they already had). Every entry added since — and Cozi, whose
// steps were corrected — names catalogue keys instead (`blurbKey`, `stepKeys`,
// `transferKeys`) under the `switchFrom` namespace.

export type ImportFormat = 'ics' | 'csv';

export type Competitor = {
  key: string;
  /** The app's name, in plain words. No logo, no brand styling. */
  name: string;
  blurb?: string;
  blurbKey?: string;
  accent: string;       // tailwind bg for the letter chip
  transfers?: string[];  // what comes across
  transferKeys?: string[];
  /** File formats the app can hand over. Empty when it has no export at all. */
  formats: ImportFormat[];
  steps?: string[];      // how to export from the source app
  stepKeys?: string[];
  /**
   * The app gives a live calendar link (ICS / webcal) the family can SUBSCRIBE
   * to, so both calendars stay in step while they switch. `liveLinkHintKey`
   * says where that link is.
   */
  liveLink?: boolean;
  liveLinkHintKey?: string;
  /** No file export: "Paste anything" is the way across, so the page opens it. */
  pasteFirst?: boolean;
  /** The app has shut down. */
  discontinued?: boolean;
};

export const COMPETITORS: Competitor[] = [
  // Source: cozi.com/using-cozi-with-other-calendars (Settings → Shared Cozi
  // Calendars → Shared → View or send Cozi URL). Cozi documents no list export.
  {
    key: 'cozi',
    name: 'Cozi',
    blurb: 'The most popular shared family calendar.',
    blurbKey: 'switchFrom.cozi.blurb',
    accent: 'bg-emerald-600',
    transfers: ['Calendar events', 'To-do & shopping lists'],
    transferKeys: ['switchFrom.transferCalendar', 'switchFrom.transferListsByPaste'],
    formats: ['ics'],
    stepKeys: ['switchFrom.cozi.step1', 'switchFrom.cozi.step2', 'switchFrom.cozi.step3', 'switchFrom.cozi.step4'],
    liveLink: true,
    liveLinkHintKey: 'switchFrom.cozi.liveHint',
  },
  {
    key: 'familywall',
    name: 'FamilyWall',
    blurb: 'Calendar, lists, and family location in one app.',
    accent: 'bg-blue-600',
    transfers: ['Calendar events', 'Shopping & task lists'],
    formats: ['ics', 'csv'],
    steps: [
      'Open FamilyWall on the web and go to the Calendar.',
      'Open Calendar settings → Sync / Export and copy the iCal (ICS) link.',
      'Open the link to download the .ics file.',
      'Export lists as CSV from the Lists section if available.',
    ],
  },
  {
    key: 'google',
    name: 'Google Calendar',
    liveLink: true,
    liveLinkHintKey: 'switchFrom.google.liveHint',
    blurb: 'Move your existing Google family calendar over.',
    accent: 'bg-rose-600',
    transfers: ['Calendar events'],
    formats: ['ics'],
    steps: [
      'Open Google Calendar on the web (calendar.google.com).',
      'Settings (gear) → Settings → Import & export.',
      'Under “Export”, click Export — you’ll get a .zip.',
      'Unzip it and upload the .ics file for your family calendar.',
    ],
  },
  {
    key: 'apple',
    name: 'Apple Calendar',
    liveLink: true,
    liveLinkHintKey: 'switchFrom.apple.liveHint',
    blurb: 'Bring your iCloud family calendar with you.',
    accent: 'bg-zinc-600',
    transfers: ['Calendar events'],
    formats: ['ics'],
    steps: [
      'Open the Calendar app on your Mac.',
      'Select the family calendar in the sidebar.',
      'File → Export → Export… and save the .ics file.',
      'Upload that .ics file here.',
    ],
  },
  {
    key: 'ourhome',
    name: 'OurHome',
    blurb: 'Chores, rewards, groceries and a shared calendar.',
    accent: 'bg-amber-600',
    transfers: ['Tasks & chores', 'Grocery lists', 'Calendar (ICS)'],
    formats: ['ics', 'csv'],
    steps: [
      'Open OurHome and go to your Lists / Tasks.',
      'Export each list to CSV (or copy rows into a spreadsheet → Save as CSV).',
      'If you sync a calendar, export it as an .ics file.',
      'Upload the .csv and/or .ics files here.',
    ],
  },
];

const keyed = (app: string, steps: number) => Array.from({ length: steps }, (_, i) => `switchFrom.${app}.step${i + 1}`);

/** The apps added for switch-from-any-app. Not on the marketing pages. */
export const MORE_SWITCH_SOURCES: Competitor[] = [
  // Source: ohai.ai/features/ai-calendar-management — connects to Google,
  // Outlook and Apple calendars; no file export or calendar link documented.
  {
    key: 'ohai',
    name: 'Ohai',
    blurbKey: 'switchFrom.ohai.blurb',
    accent: 'bg-orange-600',
    transferKeys: ['switchFrom.transferCalendarViaLinked', 'switchFrom.transferAnythingByPaste'],
    formats: [],
    stepKeys: keyed('ohai', 3),
    pasteFirst: true,
  },
  // Source: support.timetreeapp.com/hc/en-us/articles/360000629341 — "You
  // cannot export events from TimeTree"; events have to be copied one by one.
  {
    key: 'timetree',
    name: 'TimeTree',
    blurbKey: 'switchFrom.timetree.blurb',
    accent: 'bg-lime-700',
    transferKeys: ['switchFrom.transferAnythingByPaste'],
    formats: [],
    stepKeys: keyed('timetree', 3),
    pasteFirst: true,
  },
  // Source: skylight.zendesk.com/hc/en-us/articles/35986090425627 — two-way
  // sync with Google and iCloud, one-way from Outlook and Cozi; no export.
  {
    key: 'skylight',
    name: 'Skylight',
    blurbKey: 'switchFrom.skylight.blurb',
    accent: 'bg-sky-700',
    transferKeys: ['switchFrom.transferCalendarViaLinked', 'switchFrom.transferAnythingByPaste'],
    formats: [],
    stepKeys: keyed('skylight', 3),
    pasteFirst: true,
  },
  // Source: hearth.zendesk.com/hc/en-us/articles/34892380916883 — Companion
  // app → Manage Calendars → Hearth Calendar → Public Calendar → Copy Link.
  {
    key: 'hearth',
    name: 'Hearth',
    blurbKey: 'switchFrom.hearth.blurb',
    accent: 'bg-rose-700',
    transferKeys: ['switchFrom.transferCalendar', 'switchFrom.transferListsByPaste'],
    formats: ['ics'],
    stepKeys: keyed('hearth', 4),
    liveLink: true,
    liveLinkHintKey: 'switchFrom.hearth.liveHint',
  },
  // Source: heynori.com/article/family-operations-system/google-family-calendar
  // (connects a Google calendar) and the SuperNori launch coverage; no export
  // or calendar link for Nori's own calendar documented.
  {
    key: 'nori',
    name: 'Nori',
    blurbKey: 'switchFrom.nori.blurb',
    accent: 'bg-violet-700',
    transferKeys: ['switchFrom.transferCalendarViaLinked', 'switchFrom.transferAnythingByPaste'],
    formats: [],
    stepKeys: keyed('nori', 3),
    pasteFirst: true,
  },
  // Source: Maple's own blog ("integrates with Google Calendar, Apple
  // Calendar"); no export documented.
  {
    key: 'maple',
    name: 'Maple',
    blurbKey: 'switchFrom.maple.blurb',
    accent: 'bg-red-700',
    transferKeys: ['switchFrom.transferCalendarViaLinked', 'switchFrom.transferAnythingByPaste'],
    formats: [],
    stepKeys: keyed('maple', 3),
    pasteFirst: true,
  },
  // Source: support.microsoft.com "Share your calendar in Outlook.com" —
  // Settings → Calendar → Shared calendars → Publish a calendar → ICS link.
  {
    key: 'outlook',
    name: 'Outlook Calendar',
    blurbKey: 'switchFrom.outlook.blurb',
    accent: 'bg-blue-700',
    transferKeys: ['switchFrom.transferCalendar'],
    formats: ['ics'],
    stepKeys: keyed('outlook', 3),
    liveLink: true,
    liveLinkHintKey: 'switchFrom.outlook.liveHint',
  },
  // Source: alternativeto.net/software/picniic — marked discontinued ("Site no
  // longer works and the app is not available on the app store"). No export
  // could be confirmed, so the steps only point at what may survive elsewhere.
  {
    key: 'picniic',
    name: 'Picniic',
    blurbKey: 'switchFrom.picniic.blurb',
    accent: 'bg-zinc-700',
    transferKeys: ['switchFrom.transferCalendarViaLinked', 'switchFrom.transferAnythingByPaste'],
    formats: [],
    stepKeys: keyed('picniic', 3),
    pasteFirst: true,
    discontinued: true,
  },
];

/** "Any other app": the generic way across, never named on a marketing page. */
export const OTHER_SOURCE: Competitor = {
  key: 'other',
  name: 'Another app',
  blurbKey: 'switchFrom.other.blurb',
  accent: 'bg-slate-600',
  transferKeys: ['switchFrom.transferCalendar', 'switchFrom.transferAnythingByPaste'],
  formats: ['ics', 'csv'],
  stepKeys: keyed('other', 3),
  liveLink: true,
  liveLinkHintKey: 'switchFrom.other.liveHint',
};

/** Every app the switch page offers, in the order it shows them. */
export const SWITCH_SOURCES: Competitor[] = (() => {
  const byKey = new Map([...COMPETITORS, ...MORE_SWITCH_SOURCES].map((c) => [c.key, c]));
  const order = ['cozi', 'ohai', 'skylight', 'hearth', 'timetree', 'nori', 'maple', 'familywall', 'ourhome', 'google', 'apple', 'outlook', 'picniic'];
  return [...order.map((k) => byKey.get(k)!).filter(Boolean), OTHER_SOURCE];
})();

export const competitorByKey = (key: string) => SWITCH_SOURCES.find((c) => c.key === key);

export type ImportTarget = 'events' | 'tasks' | 'grocery' | 'notes' | 'contacts';

/** English label + the catalogue key the UI renders it through. */
export const TARGET_LABELS: Record<ImportTarget, { label: string; labelKey: string }> = {
  events: { label: 'Calendar events', labelKey: 'migrateWizard.targetEvents' },
  tasks: { label: 'Tasks & chores', labelKey: 'migrateWizard.targetTasks' },
  grocery: { label: 'Grocery items', labelKey: 'migrateWizard.targetGrocery' },
  notes: { label: 'Notes', labelKey: 'migrateWizard.targetNotes' },
  contacts: { label: 'Contacts', labelKey: 'migrateWizard.targetContacts' },
};

// Likely CSV header names per target, for auto-mapping. Contacts have their own
// multi-column mapping (`csvToContacts`) — this entry is the fallback name
// column only, so the target list stays complete.
export const CSV_NAME_COLUMNS: Record<ImportTarget, string[]> = {
  events: ['subject', 'title', 'name', 'event'],
  tasks: ['task', 'title', 'name', 'chore', 'to-do', 'todo', 'item'],
  grocery: ['item', 'name', 'product', 'grocery'],
  notes: ['note', 'title', 'name', 'text'],
  contacts: ['name', 'full name', 'display name', 'contact name'],
};
