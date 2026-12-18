// lib/onboarding/finish-later.ts — when to point a family back at the rest of
// setup (pure, unit-tested).
//
// The wizard now lets a parent "Finish later" from any screen once the first
// one is filled in: finalize saves the family and marks onboarding_progress
// 'completed', and the optional pieces (calendar, household details, members,
// PIN) are left to /dashboard/setup. The Home and dashboard setup nudges used to
// show only while progress was NOT completed, so exactly those families never
// saw them. A recently finished run now also qualifies for a while; the nudge
// itself still appears only when the completeness check finds something left.

/** How long after finishing a family is still offered "Finish setting up". */
export const FINISH_SETUP_WINDOW_DAYS = 14;

type ProgressLike = { status?: string | null; completed_at?: string | null } | null | undefined;

/**
 * Whether it is worth resolving completeness for a setup nudge. True while
 * onboarding is not completed (no row, in progress, reset), and for
 * FINISH_SETUP_WINDOW_DAYS after it was completed; false after that, or when a
 * completed row carries no readable completion time.
 */
export function offersFinishSetup(progress: ProgressLike, now: Date): boolean {
  if (progress?.status !== 'completed') return true;
  const at = Date.parse(progress.completed_at ?? '');
  if (!Number.isFinite(at)) return false;
  const age = now.getTime() - at;
  return age >= 0 && age <= FINISH_SETUP_WINDOW_DAYS * 86_400_000;
}
