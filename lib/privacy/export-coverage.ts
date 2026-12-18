// lib/privacy/export-coverage.ts — what the family export covers, and what it
// does not. Importable from the browser (no 'server-only').
//
// History: the export used to read twelve sections and name everything else
// (health, journal, locations, wallet, chores and forty more modules) as
// `notIncluded`, so a family leaving had a file that said, honestly, that most
// of their household was not in it. The export now carries every family table
// the app writes — the twelve service-built sections plus every area in
// lib/privacy/export-areas.ts — and `notIncluded` names only what is left out
// ON PURPOSE, by group: secrets, the card processor's records, rows shared with
// another family, copies of connected apps, computed scores and Bubaly's own
// system records.
//
// Two tests hold the inventory to the schema:
//   tests/a-family-can-take-everything-with-them.test.ts — every table in
//     lib/database.types.ts with a `family_id` is exported or left out on
//     purpose;
//   tests/an-export-names-what-it-leaves-out.test.ts — every table the
//     migrations give a `member_id` is too.
import { EXPORT_AREAS, EXPORT_LEFT_OUT, EXPORT_LEFT_OUT_GROUPS } from './export-areas';

/**
 * The family tables each of the twelve core sections reads
 * (lib/privacy/export.ts readSection, through its service).
 */
export const EXPORT_CORE_SECTION_TABLES: Readonly<Record<string, readonly string[]>> = {
  family: [],
  members: ['family_members'],
  calendar: ['calendar_events'],
  todos: ['todo_items'],
  memories: ['family_facts', 'family_playbook_suggestions'],
  documents: ['documents'],
  trips: ['vacations'],
  groceries: ['grocery_lists', 'grocery_items'],
  school: ['school_events', 'school_classes'],
  sports: ['teams', 'sports_events'],
  routines: ['family_automation_rules'],
  finances: ['transactions'],
};

/** Every section the file can hold, core and area, with the tables it reads. */
export const EXPORT_SECTION_TABLES: Readonly<Record<string, readonly string[]>> = {
  ...EXPORT_CORE_SECTION_TABLES,
  ...Object.fromEntries(EXPORT_AREAS.map((area) => [area.key, area.tables.map((t) => t.table)])),
};

/** The tables left out on purpose, by group. */
export const EXPORT_NOT_INCLUDED_TABLES: Readonly<Record<string, readonly string[]>> = EXPORT_LEFT_OUT;

/** The group names the export file carries as `notIncluded`, in file order. */
export const EXPORT_NOT_INCLUDED: readonly string[] = EXPORT_LEFT_OUT_GROUPS;
