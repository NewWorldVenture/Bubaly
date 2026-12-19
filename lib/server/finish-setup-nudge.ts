// lib/server/finish-setup-nudge.ts — the dashboard's "Finish setting up" card.
//
// Reads with the service role, as the Home nudge does (onboarding_progress and
// the completeness facts are per account; cross-table reads are server-only).
// The nudge is an offer: any read that does not answer, or anything thrown,
// means no card, never a guessed score.
import { createServiceClient } from '@/lib/supabase/server';
import { getOnboardingProgress, resolveCompleteness } from '@/lib/server/onboarding-progress';
import { offersFinishSetup } from '@/lib/onboarding/finish-later';

export async function loadFinishSetupNudge(userId: string, familyId: string, now: Date = new Date()): Promise<{ score: number } | null> {
  try {
    const admin = createServiceClient();
    const progress = await getOnboardingProgress(admin, userId);
    if (!offersFinishSetup(progress, now)) return null;
    const { result, readFailures } = await resolveCompleteness(admin, userId, familyId);
    if (readFailures.length > 0 || result.isComplete) return null;
    return { score: result.score };
  } catch {
    return null;
  }
}
