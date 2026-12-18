// lib/family-os/briefings — spec §14, "Daily family intelligence".
//
// Per-recipient briefings built only from stored rows:
//   audience.ts  what one reader may be told (existing visibility rules, cited)
//   compose.ts   morning, evening, weekly_plan, deadline_alerts, task_followups,
//                conflict_warnings — structured, every item sourced
//   rows.ts      each table's columns turned into those records
//   render.ts    deterministic text in the family's zone; an optional model
//                rewrite is checked against it or discarded
//
// The family-level Daily Brief (lib/briefing/build.ts, `home_briefs`) is
// unchanged; this is the per-person layer beside it.
export * from './types';
export * from './time';
export * from './audience';
export * from './compose';
export * from './render';
export * from './rows';
// server.ts (the reader) is imported directly: it is server-only.
