/**
 * Monthly AI requests per access level. `null` means unlimited.
 *
 * One plan (owner's rule, 2026-12-18): "everyone gets everything", so AI is
 * unlimited at every level. Free used to be capped at 10 a month (F19); that
 * cap is gone, for grandfathered families and old Family Basic families alike.
 * A family whose trial ended unpaid, or whose account is closed, still gets no
 * AI at all: the lock refuses it before any allowance is read.
 *
 * The meter behind this table (the monthly count in `lib/server/ai-access.ts`,
 * which re-exports it, and `withAiRequest`'s filing rule) is kept, so a cap set
 * here again would be enforced as before. It sits here, free of server
 * imports, so `withAiRequest` can tell a capped family from an unlimited one
 * without importing the access module.
 */
export const AI_MONTHLY_ALLOWANCE: Readonly<Record<0 | 1 | 2, number | null>> = { 0: null, 1: null, 2: null };

/** The allowance for a plan level, clamped to the three levels. */
export function monthlyAllowanceFor(planLevel: number): number | null {
  return AI_MONTHLY_ALLOWANCE[planLevel >= 2 ? 2 : planLevel >= 1 ? 1 : 0];
}
